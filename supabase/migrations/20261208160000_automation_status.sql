CREATE FUNCTION public.fitness_automation_status() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN jsonb_build_object(
    'enabled',(SELECT enabled FROM fitness_automation_config WHERE id),
    'cron_secret_configured',EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'fitness_cron_secret'),
    'webhook_secret_configured',EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'fitness_resend_webhook'),
    'request_headers_private',NOT has_table_privilege('anon','net.http_request_queue','SELECT') AND NOT has_table_privilege('authenticated','net.http_request_queue','SELECT'),
    'jobs',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',j.jobname,'active',j.active,'schedule',j.schedule,
      'last_status',r.status,'last_started_at',r.start_time,'last_finished_at',r.end_time)),'[]'::jsonb)
      FROM cron.job j LEFT JOIN LATERAL (SELECT status,start_time,end_time FROM cron.job_run_details WHERE jobid = j.jobid ORDER BY runid DESC LIMIT 1) r ON true
      WHERE j.jobname IN ('fitness-independent-dispatch','fitness-independent-watchdog')));
END;
$$;
REVOKE ALL ON FUNCTION public.fitness_automation_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_automation_status() TO service_role;
NOTIFY pgrst,'reload schema';
