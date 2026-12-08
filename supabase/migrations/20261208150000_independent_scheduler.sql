CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;

CREATE FUNCTION public.fitness_webhook_signing_secret() RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE secret TEXT;
BEGIN
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name = 'fitness_resend_webhook';
  IF secret IS NULL THEN RAISE EXCEPTION 'Email webhook signing secret is not configured'; END IF;
  RETURN secret;
END;
$$;
CREATE FUNCTION public.dispatch_fitness_jobs(p_include_email BOOLEAN DEFAULT true) RETURNS BIGINT[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE secret TEXT; path TEXT; requests BIGINT[] := '{}';
BEGIN
  IF NOT (SELECT enabled FROM fitness_automation_config WHERE id) THEN RETURN requests; END IF;
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name = 'fitness_cron_secret';
  IF secret IS NULL THEN RAISE EXCEPTION 'Independent scheduler secret is not configured'; END IF;
  FOREACH path IN ARRAY CASE WHEN p_include_email THEN ARRAY['process-garmin-webhooks','send-emails','recover-emails'] ELSE ARRAY['process-garmin-webhooks'] END LOOP
    requests := array_append(requests,net.http_get(url := 'https://www.runplan.fun/api/cron/' || path,
      headers := jsonb_build_object('Authorization','Bearer ' || secret,'X-Fitness-Scheduler','supabase'),timeout_milliseconds := 310000));
  END LOOP;
  DELETE FROM fitness_scheduler_runs WHERE started_at < now() - interval '30 days';
  RETURN requests;
END;
$$;
CREATE FUNCTION public.dispatch_fitness_watchdog() RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE secret TEXT;
BEGIN
  IF NOT (SELECT enabled FROM fitness_automation_config WHERE id) THEN RETURN NULL; END IF;
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name = 'fitness_cron_secret';
  IF secret IS NULL THEN RAISE EXCEPTION 'Independent scheduler secret is not configured'; END IF;
  RETURN net.http_get(url := 'https://www.runplan.fun/api/cron/scheduler-watchdog',
    headers := jsonb_build_object('Authorization','Bearer ' || secret,'X-Fitness-Scheduler','supabase'),timeout_milliseconds := 120000);
END;
$$;
CREATE FUNCTION public.configure_fitness_automation(p_cron_secret TEXT,p_webhook_secret TEXT,p_enabled BOOLEAN) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE secret_id UUID; job BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('fitness-automation-config',0));
  IF p_cron_secret IS NOT NULL THEN
    IF length(p_cron_secret) < 16 THEN RAISE EXCEPTION 'Invalid scheduler secret'; END IF;
    SELECT id INTO secret_id FROM vault.secrets WHERE name = 'fitness_cron_secret';
    IF secret_id IS NULL THEN PERFORM vault.create_secret(p_cron_secret,'fitness_cron_secret'); ELSE PERFORM vault.update_secret(secret_id,p_cron_secret); END IF;
  END IF;
  IF p_webhook_secret IS NOT NULL THEN
    IF left(p_webhook_secret,6) <> 'whsec_' THEN RAISE EXCEPTION 'Invalid webhook secret'; END IF;
    SELECT id INTO secret_id FROM vault.secrets WHERE name = 'fitness_resend_webhook';
    IF secret_id IS NULL THEN PERFORM vault.create_secret(p_webhook_secret,'fitness_resend_webhook'); ELSE PERFORM vault.update_secret(secret_id,p_webhook_secret); END IF;
  END IF;
  IF p_enabled AND NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'fitness_cron_secret') THEN RAISE EXCEPTION 'Scheduler secret is required'; END IF;
  UPDATE fitness_automation_config SET enabled = p_enabled,enabled_at = CASE WHEN p_enabled AND NOT enabled THEN clock_timestamp() ELSE enabled_at END WHERE id;
  FOR job IN SELECT jobid FROM cron.job WHERE jobname IN ('fitness-independent-dispatch','fitness-independent-watchdog') LOOP PERFORM cron.unschedule(job); END LOOP;
  IF p_enabled THEN
    PERFORM cron.schedule('fitness-independent-dispatch','*/15 * * * *','SELECT public.dispatch_fitness_jobs()');
    PERFORM cron.schedule('fitness-independent-watchdog','8,23,38,53 * * * *','SELECT public.dispatch_fitness_watchdog()');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.fitness_webhook_signing_secret(),public.dispatch_fitness_jobs(BOOLEAN),public.dispatch_fitness_watchdog(),public.configure_fitness_automation(TEXT,TEXT,BOOLEAN) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_webhook_signing_secret(),public.dispatch_fitness_jobs(BOOLEAN),public.dispatch_fitness_watchdog(),public.configure_fitness_automation(TEXT,TEXT,BOOLEAN) TO service_role;
REVOKE ALL ON net.http_request_queue FROM anon,authenticated;
NOTIFY pgrst,'reload schema';
