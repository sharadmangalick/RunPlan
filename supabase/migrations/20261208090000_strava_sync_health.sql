CREATE TABLE public.fitness_provider_syncs (
  connection_id UUID PRIMARY KEY REFERENCES public.platform_connections(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL,
  last_attempt_at TIMESTAMPTZ NOT NULL,
  last_success_at TIMESTAMPTZ,
  last_error_code TEXT CHECK (last_error_code IN ('authorization','rate_limited','provider_unavailable','invalid_data','sync_failed')),
  lease_until TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE public.fitness_provider_syncs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fitness_provider_syncs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fitness_provider_syncs TO service_role;
CREATE TRIGGER fitness_coverage_revision AFTER INSERT OR UPDATE OR DELETE ON public.fitness_sync_coverage
  FOR EACH ROW EXECUTE FUNCTION public.invalidate_fitness_plan();

CREATE FUNCTION public.begin_strava_sync(p_connection_id UUID, p_force BOOLEAN DEFAULT false)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE existing fitness_provider_syncs; owner UUID := gen_random_uuid();
BEGIN
  PERFORM 1 FROM platform_connections WHERE id = p_connection_id AND platform = 'strava' AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Strava connection is not active'; END IF;
  SELECT * INTO existing FROM fitness_provider_syncs WHERE connection_id = p_connection_id FOR UPDATE;
  IF existing.lease_until > clock_timestamp() OR (NOT p_force AND existing.next_attempt_at > clock_timestamp()) THEN RETURN NULL; END IF;
  INSERT INTO fitness_provider_syncs(connection_id,attempt_id,last_attempt_at,lease_until,next_attempt_at)
  VALUES (p_connection_id,owner,clock_timestamp(),clock_timestamp() + interval '5 minutes',clock_timestamp())
  ON CONFLICT (connection_id) DO UPDATE SET attempt_id = owner,last_attempt_at = clock_timestamp(),lease_until = clock_timestamp() + interval '5 minutes';
  RETURN owner;
END;
$$;

CREATE FUNCTION public.complete_strava_sync(p_connection_id UUID,p_attempt_id UUID,p_records JSONB,p_complete_dates DATE[])
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE connection platform_connections; state fitness_provider_syncs; record JSONB;
BEGIN
  SELECT * INTO connection FROM platform_connections WHERE id = p_connection_id FOR UPDATE;
  IF NOT FOUND OR connection.platform <> 'strava' OR connection.status <> 'active' THEN RAISE EXCEPTION 'Strava connection is not active'; END IF;
  SELECT * INTO state FROM fitness_provider_syncs WHERE connection_id = p_connection_id FOR UPDATE;
  IF NOT FOUND OR state.attempt_id IS DISTINCT FROM p_attempt_id OR state.lease_until IS NULL OR state.lease_until <= clock_timestamp() THEN RAISE EXCEPTION 'Strava sync lease expired'; END IF;
  IF p_records IS NULL OR jsonb_typeof(p_records) <> 'array' OR jsonb_array_length(p_records) > 2000
    OR p_complete_dates IS NULL OR cardinality(p_complete_dates) > 45 THEN RAISE EXCEPTION 'Invalid Strava snapshot'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(connection.user_id::text,0));
  FOR record IN SELECT value FROM jsonb_array_elements(p_records) LOOP
    IF record->>'kind' IS NULL OR record->>'kind' NOT IN ('activity','daily') OR COALESCE(record->>'source_id','') = ''
      OR jsonb_typeof(record->'data') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid Strava measurement'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(record->'data') WHERE CASE WHEN jsonb_typeof(value) = 'number' THEN (value::text)::numeric < 0 ELSE false END)
      THEN RAISE EXCEPTION 'Invalid negative Strava measurement'; END IF;
    IF record->>'kind' = 'daily' THEN
      -- Activity-derived daily rows are complete snapshots, not partial wellness deliveries.
      UPDATE fitness_source_records SET data = '{}',field_observed_at = '{}'
      WHERE user_id = connection.user_id AND provider = 'strava' AND kind = 'daily' AND source_id = record->>'source_id'
        AND observed_at <= state.last_attempt_at AND data IS DISTINCT FROM jsonb_strip_nulls(record->'data');
    END IF;
    PERFORM upsert_fitness_source(connection.user_id,'strava',record->>'kind',record->>'source_id',record->'data',state.last_attempt_at);
  END LOOP;
  INSERT INTO fitness_sync_coverage(user_id,provider,date)
  SELECT connection.user_id,'strava',date FROM unnest(p_complete_dates) AS date
  ON CONFLICT (user_id,provider,date) DO NOTHING;
  UPDATE fitness_provider_syncs SET last_success_at = clock_timestamp(),last_error_code = NULL,
    lease_until = NULL,next_attempt_at = clock_timestamp() + interval '6 hours' WHERE connection_id = p_connection_id;
END;
$$;

CREATE FUNCTION public.fail_strava_sync(p_connection_id UUID,p_attempt_id UUID,p_error_code TEXT,p_retry_after_seconds INTEGER DEFAULT 3600)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_error_code IS NULL OR p_error_code NOT IN ('authorization','rate_limited','provider_unavailable','invalid_data','sync_failed')
    OR p_retry_after_seconds IS NULL OR p_retry_after_seconds < 60 OR p_retry_after_seconds > 86400 THEN RAISE EXCEPTION 'Invalid sync failure'; END IF;
  UPDATE fitness_provider_syncs SET last_error_code = p_error_code,lease_until = NULL,
    next_attempt_at = clock_timestamp() + make_interval(secs => p_retry_after_seconds)
  WHERE connection_id = p_connection_id AND attempt_id = p_attempt_id AND lease_until IS NOT NULL AND lease_until > clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'Strava sync lease expired'; END IF;
END;
$$;

ALTER FUNCTION public.fitness_ingestion_health() RENAME TO fitness_ingestion_health_without_strava_sync;
CREATE FUNCTION public.fitness_ingestion_health()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE health JSONB; sources JSONB;
BEGIN
  health := fitness_ingestion_health_without_strava_sync();
  SELECT COALESCE(jsonb_agg(source || jsonb_build_object(
    'last_sync_attempt_at',sync.last_attempt_at,'last_sync_success_at',sync.last_success_at,'last_sync_error_code',sync.last_error_code
  )),'[]') INTO sources
  FROM jsonb_array_elements(health->'sources') AS source
  LEFT JOIN platform_connections connection ON connection.user_id = (source->>'user_id')::uuid
    AND connection.platform = source->>'provider' AND connection.status = 'active'
  LEFT JOIN fitness_provider_syncs sync ON sync.connection_id = connection.id;
  RETURN jsonb_set(health,'{sources}',sources);
END;
$$;

REVOKE ALL ON FUNCTION public.begin_strava_sync(UUID,BOOLEAN),public.complete_strava_sync(UUID,UUID,JSONB,DATE[]),
  public.fail_strava_sync(UUID,UUID,TEXT,INTEGER),public.fitness_ingestion_health() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_strava_sync(UUID,BOOLEAN),public.complete_strava_sync(UUID,UUID,JSONB,DATE[]),
  public.fail_strava_sync(UUID,UUID,TEXT,INTEGER),public.fitness_ingestion_health() TO service_role;
NOTIFY pgrst, 'reload schema';
