CREATE FUNCTION public.fitness_dataset_sync_health() RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('failed_syncs',count(*) FILTER (WHERE s.pull_status IN ('failed','push_only') OR s.reconcile_status IN ('failed','needs_attention')),
    'paused_datasets',count(*) FILTER (WHERE s.pull_failures >= 8 OR s.reconcile_failures >= 8))
  FROM fitness_dataset_sync s JOIN platform_connections c ON c.id = s.connection_id AND c.user_id = s.user_id
    AND c.platform = 'garmin' AND c.status = 'active' AND c.garmin_user_id = s.garmin_user_id AND c.sync_generation = s.connection_generation;
$$;
REVOKE ALL ON FUNCTION public.fitness_dataset_sync_health() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_dataset_sync_health() TO service_role;
NOTIFY pgrst,'reload schema';
