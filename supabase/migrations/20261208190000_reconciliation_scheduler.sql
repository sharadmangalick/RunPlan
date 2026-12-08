ALTER TABLE public.fitness_scheduler_runs DROP CONSTRAINT fitness_scheduler_runs_component_check;
ALTER TABLE public.fitness_scheduler_runs ADD CONSTRAINT fitness_scheduler_runs_component_check CHECK (component IN ('ingestion','weekly_email','email_recovery','reconciliation','watchdog'));
ALTER TABLE public.fitness_automation_config ADD COLUMN reconciliation_enabled_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp();
CREATE FUNCTION public.fitness_scheduler_health_v2() RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('enabled',config.enabled,'enabled_at',config.enabled_at,'components',(
    SELECT jsonb_agg(jsonb_build_object('component',component,'source',source,'last_started_at',last_started,'last_succeeded_at',last_success,
      'overdue',config.enabled AND clock_timestamp() - coalesce(last_success,CASE WHEN component = 'reconciliation' THEN greatest(config.enabled_at,config.reconciliation_enabled_at) ELSE config.enabled_at END) > interval '45 minutes'))
    FROM (SELECT components.component,sources.source,max(r.started_at) AS last_started,max(r.completed_at) FILTER (WHERE r.status = 'succeeded') AS last_success
      FROM unnest(ARRAY['ingestion','weekly_email','email_recovery','reconciliation']) components(component)
      CROSS JOIN unnest(ARRAY['github','supabase']) sources(source)
      LEFT JOIN fitness_scheduler_runs r ON r.component = components.component AND r.source = sources.source AND r.started_at >= config.enabled_at
      GROUP BY components.component,sources.source) observations)) FROM fitness_automation_config config WHERE id;
$$;
CREATE OR REPLACE FUNCTION public.invoke_fitness_job(p_component TEXT) RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE secret TEXT; path TEXT; response_status INTEGER;
BEGIN
  IF NOT (SELECT enabled FROM fitness_automation_config WHERE id) THEN RETURN NULL; END IF;
  path := CASE p_component WHEN 'ingestion' THEN 'process-garmin-webhooks' WHEN 'weekly_email' THEN 'send-emails'
    WHEN 'email_recovery' THEN 'recover-emails' WHEN 'watchdog' THEN 'scheduler-watchdog' WHEN 'reconciliation' THEN 'reconcile-fitness' END;
  IF path IS NULL THEN RAISE EXCEPTION 'Unsupported scheduler component'; END IF;
  SELECT decrypted_secret INTO secret FROM vault.decrypted_secrets WHERE name = 'fitness_cron_secret';
  IF secret IS NULL THEN RAISE EXCEPTION 'Independent scheduler secret is not configured'; END IF;
  PERFORM extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','310000');
  SELECT status INTO response_status FROM extensions.http(ROW('GET','https://www.runplan.fun/api/cron/' || path,
    ARRAY[extensions.http_header('Authorization','Bearer ' || secret),extensions.http_header('X-Fitness-Scheduler','supabase')],NULL,NULL)::extensions.http_request);
  IF response_status < 200 OR response_status >= 300 THEN RAISE EXCEPTION 'Scheduler component % returned HTTP %',p_component,response_status; END IF;
  DELETE FROM fitness_scheduler_runs WHERE started_at < now() - interval '30 days';
  RETURN response_status;
END;
$$;
CREATE OR REPLACE FUNCTION public.configure_fitness_automation(p_cron_secret TEXT,p_webhook_secret TEXT,p_enabled BOOLEAN) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  IF p_enabled AND NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'fitness-independent-reconciliation') THEN
    UPDATE fitness_automation_config SET reconciliation_enabled_at = clock_timestamp() WHERE id;
  END IF;
  UPDATE fitness_automation_config SET enabled = p_enabled,enabled_at = CASE WHEN p_enabled AND NOT enabled THEN clock_timestamp() ELSE enabled_at END WHERE id;
  FOR job IN SELECT jobid FROM cron.job WHERE jobname IN ('fitness-independent-dispatch','fitness-independent-watchdog','fitness-independent-ingestion','fitness-independent-weekly','fitness-independent-recovery','fitness-independent-reconciliation') LOOP PERFORM cron.unschedule(job); END LOOP;
  IF p_enabled THEN
    PERFORM cron.schedule('fitness-independent-ingestion','*/15 * * * *',$job$SELECT public.invoke_fitness_job('ingestion')$job$);
    PERFORM cron.schedule('fitness-independent-weekly','2,17,32,47 * * * *',$job$SELECT public.invoke_fitness_job('weekly_email')$job$);
    PERFORM cron.schedule('fitness-independent-recovery','4,19,34,49 * * * *',$job$SELECT public.invoke_fitness_job('email_recovery')$job$);
    PERFORM cron.schedule('fitness-independent-watchdog','8,23,38,53 * * * *',$job$SELECT public.invoke_fitness_job('watchdog')$job$);
    PERFORM cron.schedule('fitness-independent-reconciliation','10,25,40,55 * * * *',$job$SELECT public.invoke_fitness_job('reconciliation')$job$);
  END IF;
END;
$$;
CREATE OR REPLACE FUNCTION public.fitness_automation_status() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN jsonb_build_object('enabled',(SELECT enabled FROM fitness_automation_config WHERE id),
    'cron_secret_configured',EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'fitness_cron_secret'),
    'webhook_secret_configured',EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'fitness_resend_webhook'),
    'transport','synchronous_http_no_request_queue',
    'jobs',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',j.jobname,'active',j.active,'schedule',j.schedule,
      'last_status',r.status,'last_started_at',r.start_time,'last_finished_at',r.end_time)),'[]'::jsonb)
      FROM cron.job j LEFT JOIN LATERAL (SELECT status,start_time,end_time FROM cron.job_run_details WHERE jobid = j.jobid ORDER BY runid DESC LIMIT 1) r ON true
      WHERE j.jobname IN ('fitness-independent-ingestion','fitness-independent-weekly','fitness-independent-recovery','fitness-independent-watchdog','fitness-independent-reconciliation')));
END;
$$;
REVOKE ALL ON FUNCTION public.fitness_scheduler_health_v2() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_scheduler_health_v2() TO service_role;
NOTIFY pgrst,'reload schema';
