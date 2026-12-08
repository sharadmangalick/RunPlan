ALTER TABLE public.platform_connections VALIDATE CONSTRAINT no_new_strava_connections;
DROP FUNCTION public.fitness_ingestion_health();
ALTER FUNCTION public.fitness_ingestion_health_without_strava_sync() RENAME TO fitness_ingestion_health;
DROP FUNCTION public.begin_strava_sync(UUID,BOOLEAN),public.complete_strava_sync(UUID,UUID,JSONB,DATE[]),
  public.fail_strava_sync(UUID,UUID,TEXT,INTEGER);
DROP TABLE public.fitness_provider_syncs;
REVOKE ALL ON FUNCTION public.fitness_ingestion_health() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_ingestion_health() TO service_role;
NOTIFY pgrst, 'reload schema';
