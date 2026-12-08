ALTER TABLE public.platform_connections ADD COLUMN sync_generation UUID NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE public.fitness_sync_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL,garmin_user_id TEXT NOT NULL,connection_generation UUID NOT NULL,owner UUID NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('foreground','reconcile')),
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','complete','partial','failed','abandoned')),
  usable BOOLEAN NOT NULL DEFAULT false,started_at TIMESTAMPTZ NOT NULL DEFAULT date_trunc('second',clock_timestamp()),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp() + interval '240 seconds',completed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX one_active_fitness_sync ON public.fitness_sync_jobs(user_id) WHERE status = 'running';
CREATE INDEX fitness_sync_job_history ON public.fitness_sync_jobs(user_id,started_at DESC);
CREATE TABLE public.fitness_dataset_sync (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,dataset TEXT NOT NULL CHECK (dataset IN ('activities','sleep','daily')),
  connection_id UUID NOT NULL,garmin_user_id TEXT NOT NULL,connection_generation UUID NOT NULL,
  pull_status TEXT NOT NULL DEFAULT 'unknown' CHECK (pull_status IN ('unknown','pulled','push_only','failed')),
  last_attempt_at TIMESTAMPTZ,last_success_at TIMESTAMPTZ,live_cursor TIMESTAMPTZ,pull_error TEXT,
  pull_failures INTEGER NOT NULL DEFAULT 0,next_pull_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reconcile_cursor TIMESTAMPTZ,reconcile_status TEXT NOT NULL DEFAULT 'pending' CHECK (reconcile_status IN ('pending','checked','failed','needs_attention')),
  last_reconciled_at TIMESTAMPTZ,reconcile_error TEXT,reconcile_failures INTEGER NOT NULL DEFAULT 0,next_reconcile_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,dataset)
);
CREATE TABLE public.fitness_sync_windows (
  job_id UUID NOT NULL REFERENCES public.fitness_sync_jobs(id) ON DELETE CASCADE,dataset TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('live','history')),window_start TIMESTAMPTZ NOT NULL,window_end TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pulled','failed')),records_imported INTEGER NOT NULL DEFAULT 0,error_code TEXT,
  PRIMARY KEY(job_id,dataset,phase,window_start,window_end)
);
DO $$ DECLARE name TEXT; BEGIN
  FOREACH name IN ARRAY ARRAY['fitness_sync_jobs','fitness_dataset_sync','fitness_sync_windows'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',name);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO service_role',name);
  END LOOP;
END $$;

CREATE FUNCTION public.claim_fitness_sync(p_user_id UUID,p_owner UUID,p_mode TEXT) RETURNS SETOF public.fitness_sync_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE job fitness_sync_jobs; connection platform_connections;
BEGIN
  IF p_mode NOT IN ('foreground','reconcile') OR p_owner IS NULL THEN RAISE EXCEPTION 'Invalid fitness sync claim'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('fitness-sync:' || p_user_id,0));
  SELECT * INTO STRICT connection FROM platform_connections WHERE user_id = p_user_id AND platform = 'garmin' AND status = 'active';
  IF coalesce(connection.garmin_user_id,'') = '' THEN RAISE EXCEPTION 'Verified Garmin routing is required'; END IF;
  UPDATE fitness_sync_jobs SET status = 'abandoned',completed_at = clock_timestamp() WHERE user_id = p_user_id AND status = 'running'
    AND (expires_at <= clock_timestamp() OR connection_id <> connection.id OR garmin_user_id <> connection.garmin_user_id OR connection_generation <> connection.sync_generation);
  SELECT * INTO job FROM fitness_sync_jobs WHERE user_id = p_user_id AND status = 'running' ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN RETURN NEXT job; RETURN; END IF;
  SELECT * INTO job FROM fitness_sync_jobs WHERE user_id = p_user_id AND status IN ('complete','partial','failed')
    AND completed_at >= clock_timestamp() - interval '5 minutes' AND connection_id = connection.id AND garmin_user_id = connection.garmin_user_id AND connection_generation = connection.sync_generation ORDER BY started_at DESC LIMIT 1;
  IF FOUND THEN RETURN NEXT job; RETURN; END IF;
  DELETE FROM fitness_dataset_sync WHERE user_id = p_user_id AND (connection_id <> connection.id OR garmin_user_id <> connection.garmin_user_id OR connection_generation <> connection.sync_generation);
  INSERT INTO fitness_dataset_sync(user_id,dataset,connection_id,garmin_user_id,connection_generation)
    SELECT p_user_id,dataset,connection.id,connection.garmin_user_id,connection.sync_generation FROM unnest(ARRAY['activities','sleep','daily']) dataset ON CONFLICT DO NOTHING;
  IF p_mode = 'foreground' THEN
    UPDATE fitness_dataset_sync SET reconcile_failures = 0,reconcile_status = 'pending' WHERE user_id = p_user_id AND reconcile_failures >= 8;
  END IF;
  INSERT INTO fitness_sync_jobs(user_id,connection_id,garmin_user_id,connection_generation,owner,mode) VALUES (p_user_id,connection.id,connection.garmin_user_id,connection.sync_generation,p_owner,p_mode) RETURNING * INTO job;
  RETURN NEXT job;
END;
$$;
CREATE FUNCTION public.assert_fitness_sync_owner(p_job_id UUID,p_owner UUID) RETURNS public.fitness_sync_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE job fitness_sync_jobs;
BEGIN
  SELECT * INTO STRICT job FROM fitness_sync_jobs WHERE id = p_job_id FOR UPDATE;
  IF p_owner IS NULL OR job.owner <> p_owner OR job.status <> 'running' OR job.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Fitness sync ownership expired or replaced'; END IF;
  PERFORM 1 FROM platform_connections WHERE id = job.connection_id AND user_id = job.user_id AND platform = 'garmin' AND status = 'active' AND garmin_user_id = job.garmin_user_id AND sync_generation = job.connection_generation FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Garmin routing changed during sync'; END IF;
  RETURN job;
END;
$$;
CREATE FUNCTION public.commit_fitness_sync_window(p_job_id UUID,p_owner UUID,p_dataset TEXT,p_phase TEXT,p_start TIMESTAMPTZ,p_end TIMESTAMPTZ,p_records JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE job fitness_sync_jobs; record JSONB; next_cursor TIMESTAMPTZ;
BEGIN
  job := assert_fitness_sync_owner(p_job_id,p_owner);
  IF p_dataset NOT IN ('activities','sleep','daily') OR p_phase NOT IN ('live','history') OR p_start IS NULL OR p_end IS NULL
    OR p_end <= p_start OR p_end - p_start > interval '24 hours' OR p_end > job.started_at OR p_start < job.started_at - interval '36 days'
    OR p_records IS NULL OR jsonb_typeof(p_records) <> 'array' OR jsonb_array_length(p_records) > 1000 THEN RAISE EXCEPTION 'Invalid Garmin upload window'; END IF;
  IF EXISTS (SELECT 1 FROM fitness_sync_windows WHERE job_id = p_job_id AND dataset = p_dataset AND phase = p_phase AND window_start = p_start AND window_end = p_end AND status = 'pulled') THEN RETURN; END IF;
  IF p_phase = 'history' AND p_start IS DISTINCT FROM (SELECT greatest(coalesce(reconcile_cursor,job.started_at - interval '35 days'),job.started_at - interval '35 days') FROM fitness_dataset_sync WHERE user_id = job.user_id AND dataset = p_dataset) THEN RAISE EXCEPTION 'Reconciliation checkpoint changed; cannot skip a window'; END IF;
  FOR record IN SELECT value FROM jsonb_array_elements(p_records) LOOP
    PERFORM upsert_fitness_source(job.user_id,'garmin',CASE WHEN p_dataset = 'activities' THEN 'activity' ELSE 'daily' END,record->>'source_id',record->'data',p_end);
  END LOOP;
  INSERT INTO fitness_sync_windows(job_id,dataset,phase,window_start,window_end,status,records_imported)
  VALUES (p_job_id,p_dataset,p_phase,p_start,p_end,'pulled',jsonb_array_length(p_records))
  ON CONFLICT (job_id,dataset,phase,window_start,window_end) DO UPDATE SET status = 'pulled',records_imported = EXCLUDED.records_imported,error_code = NULL;
  IF p_phase = 'live' THEN
    UPDATE fitness_dataset_sync SET pull_status = 'pulled',last_attempt_at = clock_timestamp(),last_success_at = clock_timestamp(),
      live_cursor = greatest(live_cursor,p_end),pull_error = NULL,pull_failures = 0,next_pull_at = clock_timestamp() + interval '15 minutes'
      WHERE user_id = job.user_id AND dataset = p_dataset;
  ELSE
    next_cursor := CASE WHEN p_end >= job.started_at - interval '1 day' THEN job.started_at - interval '35 days' ELSE p_end END;
    UPDATE fitness_dataset_sync SET reconcile_cursor = next_cursor,reconcile_status = 'checked',last_reconciled_at = clock_timestamp(),
      reconcile_error = NULL,reconcile_failures = 0,next_reconcile_at = clock_timestamp() + interval '15 minutes'
      WHERE user_id = job.user_id AND dataset = p_dataset;
  END IF;
END;
$$;
CREATE FUNCTION public.fail_fitness_sync_window(p_job_id UUID,p_owner UUID,p_dataset TEXT,p_phase TEXT,p_start TIMESTAMPTZ,p_end TIMESTAMPTZ,p_error TEXT,p_recent_push BOOLEAN,p_retry_seconds INTEGER DEFAULT 900)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE job fitness_sync_jobs;
BEGIN
  job := assert_fitness_sync_owner(p_job_id,p_owner);
  IF p_dataset NOT IN ('activities','sleep','daily') OR p_error IS NULL OR p_error NOT IN ('unauthorized','forbidden','rate_limited','unavailable','invalid_data','ingestion_failed') OR p_retry_seconds IS NULL OR p_retry_seconds < 0 THEN RAISE EXCEPTION 'Invalid sync failure classification'; END IF;
  IF EXISTS (SELECT 1 FROM fitness_sync_windows WHERE job_id = p_job_id AND dataset = p_dataset AND phase = p_phase AND window_start = p_start AND window_end = p_end AND status = 'pulled') THEN RETURN; END IF;
  INSERT INTO fitness_sync_windows(job_id,dataset,phase,window_start,window_end,status,error_code) VALUES (p_job_id,p_dataset,p_phase,p_start,p_end,'failed',p_error)
  ON CONFLICT (job_id,dataset,phase,window_start,window_end) DO UPDATE SET status = 'failed',error_code = EXCLUDED.error_code;
  IF p_phase = 'live' THEN
    UPDATE fitness_dataset_sync SET pull_status = CASE WHEN p_recent_push THEN 'push_only' ELSE 'failed' END,last_attempt_at = clock_timestamp(),pull_error = p_error,
      pull_failures = least(pull_failures + 1,8),next_pull_at = clock_timestamp() + make_interval(secs => greatest(p_retry_seconds,least(21600,900 * power(2,least(pull_failures,5)))::integer))
      WHERE user_id = job.user_id AND dataset = p_dataset;
  ELSIF p_phase = 'history' THEN
    UPDATE fitness_dataset_sync SET reconcile_status = CASE WHEN reconcile_failures >= 7 THEN 'needs_attention' ELSE 'failed' END,reconcile_error = p_error,
      reconcile_failures = least(reconcile_failures + 1,8),next_reconcile_at = clock_timestamp() + make_interval(secs => greatest(p_retry_seconds,least(21600,900 * power(2,least(reconcile_failures,5)))::integer))
      WHERE user_id = job.user_id AND dataset = p_dataset;
  ELSE RAISE EXCEPTION 'Invalid sync phase'; END IF;
END;
$$;
CREATE FUNCTION public.finish_fitness_sync(p_job_id UUID,p_owner UUID,p_usable BOOLEAN,p_had_errors BOOLEAN,p_fatal BOOLEAN DEFAULT false)
RETURNS public.fitness_sync_jobs LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE job fitness_sync_jobs;
BEGIN
  job := assert_fitness_sync_owner(p_job_id,p_owner);
  UPDATE fitness_sync_jobs SET status = CASE WHEN p_fatal OR NOT p_usable THEN 'failed' WHEN p_had_errors THEN 'partial' ELSE 'complete' END,
    usable = p_usable AND NOT p_fatal,completed_at = clock_timestamp() WHERE id = p_job_id RETURNING * INTO job;
  RETURN job;
END;
$$;
CREATE FUNCTION public.fitness_user_sync_status(p_user_id UUID) RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('job',(SELECT jsonb_build_object('id',id,'status',status,'mode',mode,'started_at',started_at,'completed_at',completed_at)
    FROM fitness_sync_jobs WHERE user_id = p_user_id ORDER BY started_at DESC LIMIT 1),
    'datasets',(SELECT coalesce(jsonb_agg(jsonb_build_object('dataset',s.dataset,'pull_status',s.pull_status,'last_attempt_at',s.last_attempt_at,'last_success_at',s.last_success_at,'upload_checked_through',s.live_cursor,'pull_error',s.pull_error,
      'reconcile_cursor',s.reconcile_cursor,'reconcile_status',s.reconcile_status,'last_reconciled_at',s.last_reconciled_at,'reconcile_error',s.reconcile_error,'next_pull_at',s.next_pull_at,'next_reconcile_at',s.next_reconcile_at) ORDER BY s.dataset),'[]'::jsonb)
      FROM fitness_dataset_sync s JOIN platform_connections c ON c.id = s.connection_id AND c.user_id = s.user_id AND c.status = 'active' AND c.garmin_user_id = s.garmin_user_id AND c.sync_generation = s.connection_generation WHERE s.user_id = p_user_id));
$$;
CREATE FUNCTION public.fitness_reconciliation_due(p_limit INTEGER DEFAULT 2) RETURNS TABLE(user_id UUID) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_limit < 1 OR p_limit > 5 THEN RAISE EXCEPTION 'Invalid reconciliation batch size'; END IF;
  DELETE FROM fitness_sync_jobs WHERE id IN (SELECT id FROM fitness_sync_jobs WHERE started_at < now() - interval '30 days' AND status <> 'running' LIMIT 1000);
  RETURN QUERY SELECT c.user_id FROM platform_connections c
    LEFT JOIN LATERAL (SELECT max(j.started_at) AS latest FROM fitness_sync_jobs j WHERE j.user_id = c.user_id) last_run ON true
    WHERE c.platform = 'garmin' AND c.status = 'active' AND coalesce(c.garmin_user_id,'') <> ''
      AND EXISTS (SELECT 1 FROM garmin_webhook_deliveries d WHERE d.garmin_user_id = c.garmin_user_id AND d.created_at > now() - interval '48 hours'
        AND d.webhook_type IN ('activity','daily_summary','sleep','stress','health_snapshot'))
      AND (last_run.latest IS NULL OR last_run.latest < now() - interval '15 minutes')
      AND (NOT EXISTS (SELECT 1 FROM fitness_dataset_sync s WHERE s.user_id = c.user_id) OR EXISTS (SELECT 1 FROM fitness_dataset_sync s WHERE s.user_id = c.user_id
        AND ((s.pull_failures < 8 AND s.next_pull_at <= now()) OR (s.reconcile_failures < 8 AND s.next_reconcile_at <= now()))))
    ORDER BY last_run.latest ASC NULLS FIRST,c.user_id LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_fitness_sync(UUID,UUID,TEXT),public.assert_fitness_sync_owner(UUID,UUID),public.commit_fitness_sync_window(UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,JSONB),public.fail_fitness_sync_window(UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,TEXT,BOOLEAN,INTEGER),public.finish_fitness_sync(UUID,UUID,BOOLEAN,BOOLEAN,BOOLEAN),public.fitness_user_sync_status(UUID),public.fitness_reconciliation_due(INTEGER) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_fitness_sync(UUID,UUID,TEXT),public.commit_fitness_sync_window(UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,JSONB),public.fail_fitness_sync_window(UUID,UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,TEXT,BOOLEAN,INTEGER),public.finish_fitness_sync(UUID,UUID,BOOLEAN,BOOLEAN,BOOLEAN),public.fitness_user_sync_status(UUID),public.fitness_reconciliation_due(INTEGER) TO service_role;
NOTIFY pgrst,'reload schema';
