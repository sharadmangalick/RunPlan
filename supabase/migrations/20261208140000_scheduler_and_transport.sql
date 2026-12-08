CREATE TABLE public.fitness_scheduler_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  component TEXT NOT NULL CHECK (component IN ('ingestion','weekly_email','email_recovery','watchdog')),
  source TEXT NOT NULL CHECK (source IN ('github','supabase','manual')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','succeeded','failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX fitness_scheduler_recent ON public.fitness_scheduler_runs(component,source,started_at DESC);
CREATE TABLE public.fitness_automation_config (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id), enabled BOOLEAN NOT NULL DEFAULT false, enabled_at TIMESTAMPTZ
);
INSERT INTO public.fitness_automation_config DEFAULT VALUES;
CREATE TABLE public.fitness_scheduler_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), recovered_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX one_scheduler_incident ON public.fitness_scheduler_incidents((true)) WHERE recovered_at IS NULL;
CREATE TABLE public.email_provider_events (
  event_id TEXT PRIMARY KEY, provider_id TEXT NOT NULL, recipient_email TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('email.sent','email.delivered','email.delivery_delayed','email.bounced','email.complained','email.failed','email.suppressed')),
  occurred_at TIMESTAMPTZ NOT NULL, received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX email_provider_event_lookup ON public.email_provider_events(provider_id,occurred_at DESC);
CREATE TABLE public.email_suppressions (
  recipient_email TEXT PRIMARY KEY CHECK (recipient_email = lower(btrim(recipient_email))),
  reason TEXT NOT NULL CHECK (reason IN ('email.bounced','email.complained','email.suppressed')),
  event_id TEXT NOT NULL REFERENCES public.email_provider_events(event_id), created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
DO $$ DECLARE name TEXT; BEGIN
  FOREACH name IN ARRAY ARRAY['fitness_scheduler_runs','fitness_automation_config','fitness_scheduler_incidents','email_provider_events','email_suppressions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',name);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO service_role',name);
  END LOOP;
END $$;

ALTER TABLE public.email_deliveries DROP CONSTRAINT email_deliveries_status_check;
ALTER TABLE public.email_deliveries ADD CONSTRAINT email_deliveries_status_check CHECK (status IN ('pending','sent','suppressed'));
ALTER TABLE public.email_deliveries ADD COLUMN recipient_email TEXT,
  ADD COLUMN provider_status TEXT CHECK (provider_status IN ('accepted','delivered','delivery_delayed','bounced','complained','failed','suppressed')),
  ADD COLUMN provider_event_at TIMESTAMPTZ;
UPDATE public.email_deliveries SET recipient_email = lower(btrim(payload->>'to')) WHERE payload->>'to' IS NOT NULL;
ALTER TABLE public.email_deliveries DROP CONSTRAINT email_deliveries_message_type_check;
ALTER TABLE public.email_history DROP CONSTRAINT email_history_message_type_check;
ALTER TABLE public.email_deliveries ADD CONSTRAINT email_deliveries_message_type_check CHECK (message_type IN ('weekly','first_week','welcome','signup_notification','nudge_connect_platform','nudge_set_goals','garmin_migration','scheduler_alert'));
ALTER TABLE public.email_history ADD CONSTRAINT email_history_message_type_check CHECK (message_type IN ('weekly','first_week','welcome','signup_notification','nudge_connect_platform','nudge_set_goals','garmin_migration','scheduler_alert'));

CREATE FUNCTION public.email_event_priority(p_type TEXT) RETURNS INTEGER LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE p_type WHEN 'email.complained' THEN 7 WHEN 'email.suppressed' THEN 6 WHEN 'email.bounced' THEN 5 WHEN 'email.failed' THEN 4 WHEN 'email.delivered' THEN 3 WHEN 'email.delivery_delayed' THEN 2 ELSE 1 END;
$$;
CREATE FUNCTION public.record_fitness_email_event(p_event_id TEXT,p_provider_id TEXT,p_recipient TEXT,p_type TEXT,p_occurred_at TIMESTAMPTZ)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE latest email_provider_events;
BEGIN
  IF p_event_id = '' OR p_provider_id = '' OR p_recipient IS NULL OR btrim(p_recipient) = '' OR p_occurred_at IS NULL THEN RAISE EXCEPTION 'Invalid email event'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('resend:' || p_provider_id,0));
  INSERT INTO email_provider_events(event_id,provider_id,recipient_email,event_type,occurred_at)
  VALUES (p_event_id,p_provider_id,lower(btrim(p_recipient)),p_type,p_occurred_at) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_type IN ('email.bounced','email.complained','email.suppressed') THEN
    INSERT INTO email_suppressions(recipient_email,reason,event_id) VALUES (lower(btrim(p_recipient)),p_type,p_event_id)
    ON CONFLICT (recipient_email) DO UPDATE SET reason = EXCLUDED.reason,event_id = EXCLUDED.event_id
    WHERE email_event_priority(EXCLUDED.reason) > email_event_priority(email_suppressions.reason);
  END IF;
  SELECT * INTO latest FROM email_provider_events WHERE provider_id = p_provider_id ORDER BY email_event_priority(event_type) DESC,occurred_at DESC LIMIT 1;
  UPDATE email_deliveries SET provider_status = CASE WHEN latest.event_type = 'email.sent' THEN 'accepted' ELSE substring(latest.event_type FROM 7) END,provider_event_at = latest.occurred_at
  WHERE provider_id = p_provider_id AND (recipient_email IS NULL OR recipient_email = latest.recipient_email);
END;
$$;

CREATE FUNCTION public.prepare_fitness_email_send(p_delivery_id UUID,p_owner UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE delivery email_deliveries; lease_key TEXT;
BEGIN
  SELECT * INTO STRICT delivery FROM email_deliveries WHERE id = p_delivery_id FOR UPDATE;
  lease_key := CASE WHEN delivery.message_type IN ('weekly','first_week') THEN 'email:' || delivery.user_id ELSE 'email:' || delivery.message_type || ':' || delivery.user_id END;
  PERFORM 1 FROM fitness_operation_leases WHERE key = lease_key AND owner = p_owner AND expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Email delivery lease expired or replaced'; END IF;
  IF delivery.status <> 'pending' THEN RAISE EXCEPTION 'Delivery is not pending'; END IF;
  IF EXISTS (SELECT 1 FROM email_suppressions WHERE recipient_email = lower(btrim(delivery.payload->>'to'))) THEN
    UPDATE email_deliveries SET status = 'suppressed',recipient_email = lower(btrim(payload->>'to')),payload = NULL,last_error = 'Recipient suppressed after provider bounce or complaint' WHERE id = p_delivery_id;
    RETURN false;
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_fitness_email(p_delivery_id UUID,p_owner UUID,p_provider_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE delivery email_deliveries; lease_key TEXT; latest email_provider_events;
BEGIN
  IF p_provider_id IS NULL OR p_provider_id = '' THEN RAISE EXCEPTION 'Missing provider receipt'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('resend:' || p_provider_id,0));
  SELECT * INTO STRICT delivery FROM email_deliveries WHERE id = p_delivery_id FOR UPDATE;
  lease_key := CASE WHEN delivery.message_type IN ('weekly','first_week') THEN 'email:' || delivery.user_id ELSE 'email:' || delivery.message_type || ':' || delivery.user_id END;
  PERFORM 1 FROM fitness_operation_leases WHERE key = lease_key AND owner = p_owner AND expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Email delivery lease expired or replaced'; END IF;
  IF delivery.status = 'sent' THEN RETURN; END IF;
  IF delivery.status <> 'pending' THEN RAISE EXCEPTION 'Delivery is not pending'; END IF;
  SELECT * INTO latest FROM email_provider_events WHERE provider_id = p_provider_id AND recipient_email = lower(btrim(delivery.payload->>'to')) ORDER BY email_event_priority(event_type) DESC,occurred_at DESC LIMIT 1;
  INSERT INTO email_history(user_id,platform,status,error_message,sent_at,message_type)
  VALUES (delivery.user_id,delivery.platform,'sent',delivery.history_note,clock_timestamp(),delivery.message_type);
  UPDATE email_deliveries SET status = 'sent',provider_id = p_provider_id,sent_at = clock_timestamp(),
    recipient_email = lower(btrim(payload->>'to')),provider_status = CASE WHEN latest.event_type = 'email.sent' THEN 'accepted' ELSE coalesce(substring(latest.event_type FROM 7),'accepted') END,provider_event_at = latest.occurred_at,
    payload = NULL,last_error = NULL WHERE id = delivery.id;
END;
$$;

CREATE FUNCTION public.fitness_scheduler_health() RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('enabled',config.enabled,'enabled_at',config.enabled_at,'components',(
    SELECT jsonb_agg(jsonb_build_object('component',component,'source',source,'last_started_at',last_started,'last_succeeded_at',last_success,
      'overdue',config.enabled AND clock_timestamp() - coalesce(last_success,config.enabled_at) > interval '45 minutes'))
    FROM (SELECT components.component,sources.source,max(r.started_at) AS last_started,max(r.completed_at) FILTER (WHERE r.status = 'succeeded') AS last_success
      FROM unnest(ARRAY['ingestion','weekly_email','email_recovery']) components(component)
      CROSS JOIN unnest(ARRAY['github','supabase']) sources(source)
      LEFT JOIN fitness_scheduler_runs r ON r.component = components.component AND r.source = sources.source AND r.started_at >= config.enabled_at
      GROUP BY components.component,sources.source) observations)) FROM fitness_automation_config config WHERE id;
$$;
CREATE FUNCTION public.fitness_scheduler_incident(p_unhealthy BOOLEAN) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE incident UUID;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('fitness-scheduler-incident',0));
  IF p_unhealthy THEN
    INSERT INTO fitness_scheduler_incidents DEFAULT VALUES ON CONFLICT DO NOTHING;
    SELECT id INTO incident FROM fitness_scheduler_incidents WHERE recovered_at IS NULL;
  ELSE
    UPDATE fitness_scheduler_incidents SET recovered_at = clock_timestamp() WHERE recovered_at IS NULL;
  END IF;
  RETURN incident;
END;
$$;
CREATE FUNCTION public.fitness_email_transport_health() RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('delivered',count(*) FILTER (WHERE provider_status = 'delivered'),'bounced',count(*) FILTER (WHERE provider_status = 'bounced'),
    'complained',count(*) FILTER (WHERE provider_status = 'complained'),'failed',count(*) FILTER (WHERE provider_status = 'failed'),'delayed',count(*) FILTER (WHERE provider_status = 'delivery_delayed'),
    'accepted_unconfirmed',count(*) FILTER (WHERE provider_status = 'accepted' AND sent_at < now() - interval '1 hour'),
    'suppressed_recipients',(SELECT count(*) FROM email_suppressions),
    'unmatched_events',(SELECT count(DISTINCT e.provider_id) FROM email_provider_events e WHERE e.received_at >= now() - interval '7 days' AND NOT EXISTS (SELECT 1 FROM email_deliveries d WHERE d.provider_id = e.provider_id))) FROM email_deliveries WHERE first_attempt_at >= now() - interval '7 days';
$$;
REVOKE ALL ON FUNCTION public.email_event_priority(TEXT),public.record_fitness_email_event(TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ),public.prepare_fitness_email_send(UUID,UUID),public.complete_fitness_email(UUID,UUID,TEXT),public.fitness_scheduler_health(),public.fitness_scheduler_incident(BOOLEAN),public.fitness_email_transport_health() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_fitness_email_event(TEXT,TEXT,TEXT,TEXT,TIMESTAMPTZ),public.prepare_fitness_email_send(UUID,UUID),public.complete_fitness_email(UUID,UUID,TEXT),public.fitness_scheduler_health(),public.fitness_scheduler_incident(BOOLEAN),public.fitness_email_transport_health() TO service_role;
NOTIFY pgrst,'reload schema';
