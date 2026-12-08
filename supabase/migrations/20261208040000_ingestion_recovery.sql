ALTER TABLE public.garmin_webhook_deliveries DROP CONSTRAINT garmin_webhook_deliveries_processing_status_check;
ALTER TABLE public.garmin_webhook_deliveries ADD CONSTRAINT garmin_webhook_deliveries_processing_status_check
  CHECK (processing_status IN ('pending','processed','failed','ignored','quarantined'));
ALTER TABLE public.garmin_webhook_deliveries ADD COLUMN quarantine_reason TEXT;
CREATE INDEX garmin_actionable_queue_idx ON public.garmin_webhook_deliveries(garmin_user_id,created_at,id)
  WHERE processed = false AND processing_status IN ('pending','failed');
CREATE INDEX garmin_quarantine_idx ON public.garmin_webhook_deliveries(garmin_user_id,created_at)
  WHERE processing_status = 'quarantined';

CREATE FUNCTION public.classify_garmin_backlog(p_limit INTEGER DEFAULT 1000)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result JSONB;
BEGIN
  IF p_limit < 1 OR p_limit > 10000 THEN RAISE EXCEPTION 'Invalid classification batch size'; END IF;
  WITH candidates AS (
    SELECT d.id,
      CASE WHEN d.webhook_type = 'heart_rate' THEN 'unused_epochs'
        WHEN d.webhook_type = 'user_metrics' AND d.payload->>'vo2MaxRunning' IS NULL AND d.payload->>'vo2Max' IS NULL THEN 'optional_metrics'
        WHEN d.webhook_type NOT IN ('activity','daily_summary','sleep','stress','user_metrics','health_snapshot','user_permission','deregistration') THEN 'unsupported_type'
        ELSE 'unmatched_identity' END AS reason
    FROM garmin_webhook_deliveries d
    WHERE NOT d.processed AND d.processing_status IN ('pending','failed') AND (
      d.webhook_type = 'heart_rate'
      OR (d.webhook_type = 'user_metrics' AND d.payload->>'vo2MaxRunning' IS NULL AND d.payload->>'vo2Max' IS NULL)
      OR d.webhook_type NOT IN ('activity','daily_summary','sleep','stress','user_metrics','health_snapshot','user_permission','deregistration')
      OR NOT EXISTS (SELECT 1 FROM platform_connections c WHERE c.platform = 'garmin' AND c.status = 'active' AND c.garmin_user_id = d.garmin_user_id))
    LIMIT p_limit FOR UPDATE OF d SKIP LOCKED
  ), changed AS (
    UPDATE garmin_webhook_deliveries d SET
      processing_status = CASE WHEN reason IN ('unused_epochs','optional_metrics') THEN 'ignored' ELSE 'quarantined' END,
      processed = reason IN ('unused_epochs','optional_metrics'),
      processed_at = CASE WHEN reason IN ('unused_epochs','optional_metrics') THEN clock_timestamp() ELSE NULL END,
      quarantine_reason = CASE WHEN reason IN ('unused_epochs','optional_metrics') THEN NULL ELSE reason END,
      error_message = CASE reason WHEN 'unused_epochs' THEN 'Intensity epochs are not resting heart-rate measurements'
        WHEN 'optional_metrics' THEN 'No supported VO2 measurement; optional fitness-age/cycling-only event retained'
        WHEN 'unsupported_type' THEN 'Unsupported Garmin event retained for review'
        ELSE 'No verified active Garmin identity; retained until reconnect or operator attribution' END
    FROM candidates WHERE d.id = candidates.id RETURNING d.processing_status
  ) SELECT jsonb_build_object('ignored',count(*) FILTER (WHERE processing_status = 'ignored'),
      'quarantined',count(*) FILTER (WHERE processing_status = 'quarantined')) INTO result FROM changed;
  RETURN result;
END;
$$;

CREATE FUNCTION public.ingest_garmin_batch(p_items JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE item JSONB; record JSONB; delivery garmin_webhook_deliveries; connection platform_connections;
  n_processed INTEGER := 0; n_failed INTEGER := 0; n_quarantined INTEGER := 0; n_ignored INTEGER := 0; attempt INTEGER; failure TEXT;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) > 200 THEN RAISE EXCEPTION 'Invalid ingestion batch'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO delivery FROM garmin_webhook_deliveries WHERE id = (item->>'id')::uuid
      AND NOT processed AND processing_status IN ('pending','failed') AND next_attempt_at <= clock_timestamp()
      FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN CONTINUE; END IF;
    attempt := delivery.attempts + 1;
    BEGIN
      IF delivery.webhook_type = 'heart_rate' OR (delivery.webhook_type = 'user_metrics'
        AND delivery.payload->>'vo2MaxRunning' IS NULL AND delivery.payload->>'vo2Max' IS NULL) THEN
        UPDATE garmin_webhook_deliveries SET processed = true,processed_at = clock_timestamp(),processing_status = 'ignored',
          error_message = 'No supported measurements in optional Garmin event',quarantine_reason = NULL,attempts = attempt WHERE id = delivery.id;
        n_ignored := n_ignored + 1; CONTINUE;
      END IF;
      SELECT * INTO connection FROM platform_connections WHERE platform = 'garmin' AND status = 'active'
        AND garmin_user_id = delivery.garmin_user_id;
      IF NOT FOUND THEN
        UPDATE garmin_webhook_deliveries SET processing_status = 'quarantined',quarantine_reason = 'unmatched_identity',
          error_message = 'No verified active Garmin identity',attempts = attempt WHERE id = delivery.id;
        n_quarantined := n_quarantined + 1; CONTINUE;
      END IF;
      IF item->>'error' IS NOT NULL THEN
        UPDATE garmin_webhook_deliveries SET user_id = connection.user_id,processing_status = 'quarantined',quarantine_reason = 'invalid_payload',
          error_message = item->>'error',attempts = attempt WHERE id = delivery.id;
        n_quarantined := n_quarantined + 1; CONTINUE;
      END IF;
      IF delivery.webhook_type = 'deregistration' THEN
        UPDATE platform_connections SET status = 'deregistered',updated_at = clock_timestamp() WHERE id = connection.id;
      ELSIF delivery.webhook_type <> 'user_permission' THEN
        IF jsonb_typeof(item->'records') IS DISTINCT FROM 'array' OR jsonb_array_length(item->'records') = 0 THEN
          RAISE EXCEPTION 'Missing normalized measurements' USING ERRCODE = '22023';
        END IF;
        FOR record IN SELECT value FROM jsonb_array_elements(item->'records') LOOP
          IF EXISTS (SELECT 1 FROM jsonb_each(record->'data') WHERE jsonb_typeof(value) = 'number' AND value::text::numeric < 0) THEN
            RAISE EXCEPTION 'Negative measurement' USING ERRCODE = '22023';
          END IF;
          PERFORM upsert_fitness_source(connection.user_id,'garmin',record->>'kind',record->>'source_id',record->'data',delivery.created_at);
        END LOOP;
      END IF;
      UPDATE garmin_webhook_deliveries SET user_id = connection.user_id,processed = true,processed_at = clock_timestamp(),
        processing_status = 'processed',quarantine_reason = NULL,error_message = NULL,attempts = attempt WHERE id = delivery.id;
      n_processed := n_processed + 1;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS failure = MESSAGE_TEXT;
      UPDATE garmin_webhook_deliveries SET attempts = attempt,processed = false,
        processing_status = CASE WHEN attempt >= 8 OR SQLSTATE LIKE '22%' OR SQLSTATE = '23514' THEN 'quarantined' ELSE 'failed' END,
        quarantine_reason = CASE WHEN attempt >= 8 THEN 'retry_exhausted' WHEN SQLSTATE LIKE '22%' OR SQLSTATE = '23514' THEN 'invalid_payload' END,
        error_message = failure,next_attempt_at = clock_timestamp() + make_interval(secs => least(3600,60 * power(2,least(attempt,6))::integer))
        WHERE id = delivery.id;
      IF attempt >= 8 OR SQLSTATE LIKE '22%' OR SQLSTATE = '23514' THEN n_quarantined := n_quarantined + 1;
      ELSE n_failed := n_failed + 1; END IF;
    END;
  END LOOP;
  RETURN jsonb_build_object('processed',n_processed,'failed',n_failed,'quarantined',n_quarantined,'ignored',n_ignored);
END;
$$;

CREATE FUNCTION public.requeue_garmin_identity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.platform = 'garmin' AND NEW.status = 'active' AND NEW.garmin_user_id IS NOT NULL THEN
    UPDATE garmin_webhook_deliveries SET user_id = NEW.user_id,processing_status = 'pending',quarantine_reason = NULL,
      error_message = NULL,attempts = 0,next_attempt_at = now()
      WHERE garmin_user_id = NEW.garmin_user_id AND processing_status = 'quarantined' AND quarantine_reason = 'unmatched_identity';
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER garmin_reconnect_requeue AFTER INSERT OR UPDATE OF garmin_user_id,status ON public.platform_connections
  FOR EACH ROW EXECUTE FUNCTION public.requeue_garmin_identity();
REVOKE ALL ON FUNCTION public.classify_garmin_backlog(INTEGER) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.ingest_garmin_batch(JSONB) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.requeue_garmin_identity() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.classify_garmin_backlog(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.ingest_garmin_batch(JSONB) TO service_role;
NOTIFY pgrst, 'reload schema';
