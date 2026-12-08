ALTER TABLE public.apple_health_workouts ADD COLUMN canonical_processed_at TIMESTAMPTZ;
ALTER TABLE public.apple_health_daily_metrics ADD COLUMN canonical_processed_at TIMESTAMPTZ;
CREATE FUNCTION public.stamp_canonical_processing() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT NEW.canonical_processed THEN NEW.canonical_processed_at := NULL;
  ELSIF TG_OP = 'INSERT' THEN NEW.canonical_processed_at := clock_timestamp();
  ELSIF NOT OLD.canonical_processed THEN NEW.canonical_processed_at := clock_timestamp();
  ELSE NEW.canonical_processed_at := OLD.canonical_processed_at; END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.queue_apple_canonical_upload() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR (to_jsonb(NEW) - ARRAY['canonical_processed','canonical_processed_at','canonical_error','canonical_attempts','canonical_next_attempt_at','synced_at'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['canonical_processed','canonical_processed_at','canonical_error','canonical_attempts','canonical_next_attempt_at','synced_at']) THEN
    NEW.canonical_processed := false; NEW.canonical_error := NULL; NEW.canonical_attempts := 0; NEW.canonical_next_attempt_at := now();
    IF TG_OP = 'UPDATE' AND NEW.synced_at IS NOT DISTINCT FROM OLD.synced_at THEN NEW.synced_at := now(); END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER zz_apple_workout_processing_time BEFORE INSERT OR UPDATE ON public.apple_health_workouts FOR EACH ROW EXECUTE FUNCTION public.stamp_canonical_processing();
CREATE TRIGGER zz_apple_daily_processing_time BEFORE INSERT OR UPDATE ON public.apple_health_daily_metrics FOR EACH ROW EXECUTE FUNCTION public.stamp_canonical_processing();
REVOKE ALL ON FUNCTION public.stamp_canonical_processing() FROM PUBLIC,anon,authenticated;

CREATE INDEX fitness_source_ingestion_lookup ON public.fitness_source_records(user_id,received_at DESC) WHERE provider IN ('garmin','apple_health');
CREATE FUNCTION public.fitness_user_source_status(p_user_id UUID)
RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH owned AS (
    SELECT d.* FROM garmin_webhook_deliveries d WHERE EXISTS (
      SELECT 1 FROM platform_connections c WHERE c.user_id = p_user_id AND c.platform = 'garmin'
        AND c.garmin_user_id = d.garmin_user_id AND c.status IN ('active','expired','error')
    ) AND d.webhook_type IN ('activity','daily_summary','sleep','stress','health_snapshot','user_metrics')
  ), uploads AS (
    SELECT created_at AS delivered,CASE WHEN processing_status = 'processed' THEN processed_at END AS ingested,
      NOT processed AND processing_status IN ('pending','failed') AS pending,
      NOT processed AND processing_status IN ('pending','failed') AND created_at < now() - interval '30 minutes' AS overdue,
      processing_status = 'quarantined' AND created_at >= now() - interval '43 days' AS quarantined FROM owned
    UNION ALL SELECT synced_at,canonical_processed_at,NOT canonical_processed AND canonical_attempts < 8,
      NOT canonical_processed AND canonical_attempts < 8 AND synced_at < now() - interval '30 minutes',
      NOT canonical_processed AND canonical_attempts >= 8 FROM apple_health_workouts WHERE user_id = p_user_id AND start_time >= now() - interval '43 days'
    UNION ALL SELECT synced_at,canonical_processed_at,NOT canonical_processed AND canonical_attempts < 8,
      NOT canonical_processed AND canonical_attempts < 8 AND synced_at < now() - interval '30 minutes',
      NOT canonical_processed AND canonical_attempts >= 8 FROM apple_health_daily_metrics WHERE user_id = p_user_id AND date >= current_date - 43
  ) SELECT jsonb_build_object('last_delivery_at',max(delivered),'last_ingested_at',greatest(max(ingested),
      (SELECT max(received_at) FROM fitness_source_records WHERE user_id = p_user_id AND provider IN ('garmin','apple_health'))),
    'pending',count(*) FILTER (WHERE pending),'overdue',count(*) FILTER (WHERE overdue),'quarantined',count(*) FILTER (WHERE quarantined),
    'reconnect_required',EXISTS(SELECT 1 FROM platform_connections WHERE user_id = p_user_id AND platform = 'garmin' AND status IN ('expired','error')))
  FROM uploads;
$$;
REVOKE ALL ON FUNCTION public.fitness_user_source_status(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_user_source_status(UUID) TO service_role;

CREATE TABLE public.fitness_recovery_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('retry_garmin','retry_apple_workout','retry_apple_daily','retry_email','verify_email')),
  target_id UUID NOT NULL, reason TEXT NOT NULL CHECK (length(reason) BETWEEN 8 AND 500),
  status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started','succeeded','failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), completed_at TIMESTAMPTZ
);
ALTER TABLE public.fitness_recovery_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fitness_recovery_audit FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.fitness_recovery_audit TO service_role;
CREATE INDEX fitness_recovery_audit_recent ON public.fitness_recovery_audit(created_at DESC);
CREATE UNIQUE INDEX one_delivery_per_provider_receipt ON public.email_deliveries(provider_id) WHERE provider_id IS NOT NULL;

CREATE FUNCTION public.requeue_fitness_upload(p_kind TEXT,p_id UUID,p_actor UUID,p_reason TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed UUID;
BEGIN
  IF p_actor IS NULL THEN RAISE EXCEPTION 'Recovery actor is required'; END IF;
  IF p_kind = 'garmin' THEN
    UPDATE garmin_webhook_deliveries d SET processing_status = 'pending',quarantine_reason = NULL,error_message = NULL,
      attempts = 0,next_attempt_at = clock_timestamp()
    WHERE d.id = p_id AND NOT d.processed AND d.processing_status IN ('failed','quarantined')
      AND EXISTS(SELECT 1 FROM platform_connections c WHERE c.platform = 'garmin' AND c.status = 'active' AND c.garmin_user_id = d.garmin_user_id)
      AND d.webhook_type IN ('activity','daily_summary','sleep','stress','health_snapshot','user_metrics') RETURNING d.id INTO changed;
  ELSIF p_kind = 'apple_workout' THEN
    UPDATE apple_health_workouts SET canonical_attempts = 0,canonical_next_attempt_at = clock_timestamp(),canonical_error = NULL
      WHERE id = p_id AND NOT canonical_processed AND canonical_attempts > 0 RETURNING id INTO changed;
  ELSIF p_kind = 'apple_daily' THEN
    UPDATE apple_health_daily_metrics SET canonical_attempts = 0,canonical_next_attempt_at = clock_timestamp(),canonical_error = NULL
      WHERE id = p_id AND NOT canonical_processed AND canonical_attempts > 0 RETURNING id INTO changed;
  ELSE RAISE EXCEPTION 'Unsupported recovery kind'; END IF;
  IF changed IS NULL THEN RAISE EXCEPTION 'Upload is no longer retryable or lacks a verified active owner'; END IF;
  INSERT INTO fitness_recovery_audit(actor_id,action,target_id,reason,status,completed_at)
    VALUES (p_actor,'retry_' || p_kind,p_id,p_reason,'succeeded',clock_timestamp());
END;
$$;
REVOKE ALL ON FUNCTION public.requeue_fitness_upload(TEXT,UUID,UUID,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_fitness_upload(TEXT,UUID,UUID,TEXT) TO service_role;
NOTIFY pgrst,'reload schema';
