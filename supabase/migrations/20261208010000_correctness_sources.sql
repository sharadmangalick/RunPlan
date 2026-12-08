CREATE TABLE public.fitness_source_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('garmin', 'strava', 'apple_health', 'legacy')),
  kind TEXT NOT NULL CHECK (kind IN ('activity', 'daily')),
  source_id TEXT NOT NULL CHECK (length(source_id) > 0),
  canonical_activity_id UUID REFERENCES public.canonical_activities(id) ON DELETE CASCADE,
  data JSONB NOT NULL,
  field_observed_at JSONB NOT NULL DEFAULT '{}',
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider, kind, source_id)
);
CREATE INDEX fitness_source_activity_idx ON public.fitness_source_records(canonical_activity_id);
ALTER TABLE public.fitness_source_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own fitness sources" ON public.fitness_source_records FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Service manages fitness sources" ON public.fitness_source_records FOR ALL TO service_role USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fitness_source_records TO authenticated, service_role;

ALTER TABLE public.canonical_activities ADD COLUMN field_provenance JSONB NOT NULL DEFAULT '{}';
ALTER TABLE public.canonical_daily_metrics ADD COLUMN field_provenance JSONB NOT NULL DEFAULT '{}';

-- Preserve unattributed historical values without pretending to know their provider.
INSERT INTO public.fitness_source_records(user_id, provider, kind, source_id, canonical_activity_id, data, observed_at)
SELECT user_id, 'legacy', 'activity', id::text, id, to_jsonb(a), updated_at FROM public.canonical_activities a;
INSERT INTO public.fitness_source_records(user_id, provider, kind, source_id, data, observed_at)
SELECT user_id, 'legacy', 'daily', date::text, to_jsonb(d), updated_at FROM public.canonical_daily_metrics d;
UPDATE public.canonical_activities a SET field_provenance = COALESCE((SELECT jsonb_object_agg(key,jsonb_build_object('provider','legacy','observed_at',a.updated_at))
  FROM jsonb_each(to_jsonb(a)) WHERE value <> 'null'::jsonb AND key NOT IN ('id','user_id','sources','primary_provider','created_at','updated_at','field_provenance')),'{}');
UPDATE public.canonical_daily_metrics d SET field_provenance = COALESCE((SELECT jsonb_object_agg(key,jsonb_build_object('provider','legacy','observed_at',d.updated_at,'estimated',key = 'resting_hr'))
  FROM jsonb_each(to_jsonb(d)) WHERE value <> 'null'::jsonb AND key NOT IN ('id','user_id','sources','created_at','updated_at','field_provenance')),'{}');

CREATE TABLE public.fitness_data_state (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  revision BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.fitness_data_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own fitness revision" ON public.fitness_data_state FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Service manages fitness revision" ON public.fitness_data_state FOR ALL TO service_role USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fitness_data_state TO authenticated, service_role;

CREATE TABLE public.fitness_sync_coverage (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('garmin','strava','apple_health')),
  date DATE NOT NULL,
  PRIMARY KEY (user_id,provider,date)
);
ALTER TABLE public.fitness_sync_coverage ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own fitness coverage" ON public.fitness_sync_coverage FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Service manages fitness coverage" ON public.fitness_sync_coverage FOR ALL TO service_role USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fitness_sync_coverage TO authenticated, service_role;

ALTER TABLE public.generated_plans ADD COLUMN input_version TEXT;
ALTER TABLE public.generated_plans ADD COLUMN week_start_date DATE;
ALTER TABLE public.generated_plans ADD COLUMN insights_json JSONB;
ALTER TABLE public.plan_history ADD COLUMN input_version TEXT;
ALTER TABLE public.plan_history ADD COLUMN analysis_json JSONB;
ALTER TABLE public.plan_history ADD COLUMN insights_json JSONB;

CREATE FUNCTION public.invalidate_fitness_plan() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid UUID;
BEGIN
  IF TG_OP = 'DELETE' THEN uid := OLD.user_id; ELSE uid := NEW.user_id; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = uid) THEN RETURN NULL; END IF;
  INSERT INTO public.fitness_data_state(user_id, revision) VALUES (uid, 1)
  ON CONFLICT (user_id) DO UPDATE SET revision = fitness_data_state.revision + 1, updated_at = now();
  DELETE FROM public.generated_plans WHERE user_id = uid;
  RETURN NULL;
END;
$$;
CREATE TRIGGER canonical_activity_revision AFTER INSERT OR UPDATE OR DELETE ON public.canonical_activities FOR EACH ROW EXECUTE FUNCTION public.invalidate_fitness_plan();
CREATE TRIGGER canonical_daily_revision AFTER INSERT OR UPDATE OR DELETE ON public.canonical_daily_metrics FOR EACH ROW EXECUTE FUNCTION public.invalidate_fitness_plan();
CREATE TRIGGER training_config_revision AFTER INSERT OR UPDATE OR DELETE ON public.training_configs FOR EACH ROW EXECUTE FUNCTION public.invalidate_fitness_plan();
CREATE TRIGGER fitness_connection_revision AFTER INSERT OR UPDATE OR DELETE ON public.platform_connections FOR EACH ROW EXECUTE FUNCTION public.invalidate_fitness_plan();
DROP POLICY "Service role can manage plan history" ON public.plan_history;
CREATE POLICY "Service role can manage plan history" ON public.plan_history FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE FUNCTION public.fitness_provider_rank(field TEXT, provider TEXT) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN provider = 'legacy' THEN 99
    WHEN field = 'elevation_gain_meters' THEN array_position(ARRAY['strava','garmin','apple_health'], provider)
    WHEN field = 'hrv' THEN array_position(ARRAY['apple_health','garmin','strava'], provider)
    WHEN field IN ('distance_meters','avg_pace_seconds_per_km','avg_cadence','aerobic_training_effect','anaerobic_training_effect','perceived_exertion','duration_seconds','start_time','activity_type','name') THEN array_position(ARRAY['garmin','strava','apple_health'], provider)
    ELSE array_position(ARRAY['garmin','apple_health','strava'], provider)
  END;
$$;

CREATE FUNCTION public.upsert_fitness_source(
  p_user_id UUID, p_provider TEXT, p_kind TEXT, p_source_id TEXT, p_data JSONB,
  p_observed_at TIMESTAMPTZ DEFAULT now()
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  previous public.fitness_source_records;
  cid UUID;
  merged JSONB := '{}';
  provenance JSONB := '{}';
  field TEXT;
  incoming_value JSONB;
  incoming_fields JSONB := '{}';
  field_times JSONB := '{}';
  winner RECORD;
  v_sources JSONB;
  activity public.canonical_activities;
  daily public.canonical_daily_metrics;
  action TEXT := 'merged';
BEGIN
  IF p_provider NOT IN ('garmin','strava','apple_health') OR p_kind NOT IN ('activity','daily') OR length(p_source_id) = 0 THEN
    RAISE EXCEPTION 'Invalid fitness source identity';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  SELECT * INTO previous FROM public.fitness_source_records
    WHERE user_id = p_user_id AND provider = p_provider AND kind = p_kind AND source_id = p_source_id;
  IF FOUND AND p_kind = 'activity' AND previous.observed_at > p_observed_at THEN
    RETURN jsonb_build_object('action','skipped','canonical_id',previous.canonical_activity_id);
  END IF;
  field_times := COALESCE(previous.field_observed_at,'{}');

  IF p_kind = 'activity' THEN
    activity := jsonb_populate_record(NULL::public.canonical_activities, p_data);
    IF activity.start_time IS NULL OR activity.start_time > now() + interval '5 minutes'
       OR activity.duration_seconds IS NULL OR activity.duration_seconds < 0 OR activity.distance_meters < 0
       OR activity.activity_type NOT IN ('run','bike','swim','walk','hike','strength','other') THEN
      RAISE EXCEPTION 'Invalid activity measurements';
    END IF;
    cid := previous.canonical_activity_id;
    IF cid IS NULL THEN
      SELECT id INTO cid FROM public.canonical_activities
      WHERE user_id = p_user_id AND sources @> jsonb_build_array(jsonb_build_object('provider',p_provider,'source_activity_id',p_source_id)) LIMIT 1;
    END IF;
    IF cid IS NULL THEN
      SELECT a.id INTO cid FROM public.canonical_activities a
      WHERE a.user_id = p_user_id AND a.activity_type = activity.activity_type
        AND abs(extract(epoch FROM a.start_time - activity.start_time)) <= 300
        AND abs(a.duration_seconds - activity.duration_seconds) <= 0.20 * ((a.duration_seconds + activity.duration_seconds) / 2.0)
        AND (a.distance_meters IS NULL OR activity.distance_meters IS NULL OR a.distance_meters + activity.distance_meters = 0
          OR abs(a.distance_meters - activity.distance_meters) <= 0.15 * ((a.distance_meters + activity.distance_meters) / 2.0))
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(a.sources) s WHERE s->>'provider' = p_provider AND s->>'source_activity_id' <> p_source_id)
      ORDER BY abs(extract(epoch FROM a.start_time - activity.start_time)), a.id LIMIT 1;
    END IF;
    IF cid IS NULL THEN
      INSERT INTO public.canonical_activities(user_id,activity_type,start_time,duration_seconds,primary_provider)
      VALUES (p_user_id,activity.activity_type,activity.start_time,activity.duration_seconds,p_provider) RETURNING id INTO cid;
      action := 'inserted';
    END IF;
  ELSE
    IF p_source_id !~ '^\d{4}-\d{2}-\d{2}$' OR p_source_id::date > current_date + 1 OR p_data->>'date' IS DISTINCT FROM p_source_id THEN
      RAISE EXCEPTION 'Invalid daily metric date';
    END IF;
    incoming_fields := COALESCE(previous.data,'{}');
    FOR field, incoming_value IN SELECT key,value FROM jsonb_each(p_data) WHERE value <> 'null'::jsonb LOOP
      IF field IN ('resting_hr','resting_hr_estimated') AND p_data->>'resting_hr_estimated' = 'true'
         AND previous.data->>'resting_hr_estimated' = 'false' AND previous.data->>'resting_hr' IS NOT NULL THEN CONTINUE; END IF;
      IF NOT (incoming_fields ? field) OR p_observed_at >= COALESCE((field_times->>field)::timestamptz,previous.observed_at)
         OR (field IN ('resting_hr','resting_hr_estimated') AND p_data->>'resting_hr_estimated' = 'false' AND previous.data->>'resting_hr_estimated' = 'true') THEN
        incoming_fields := incoming_fields || jsonb_build_object(field,incoming_value);
        field_times := field_times || jsonb_build_object(field,p_observed_at);
      END IF;
    END LOOP;
    p_data := incoming_fields;
    IF NOT EXISTS (SELECT 1 FROM public.canonical_daily_metrics WHERE user_id = p_user_id AND date = p_source_id::date) THEN action := 'inserted'; END IF;
  END IF;

  IF p_kind = 'activity' THEN
    SELECT jsonb_object_agg(key,to_jsonb(p_observed_at)) INTO field_times FROM jsonb_each(p_data);
  END IF;
  IF previous.data = p_data THEN
    UPDATE public.fitness_source_records SET observed_at = greatest(observed_at,p_observed_at), received_at = now(), field_observed_at = field_times WHERE id = previous.id;
    RETURN jsonb_build_object('action','skipped','canonical_id',previous.canonical_activity_id);
  END IF;

  INSERT INTO public.fitness_source_records(user_id,provider,kind,source_id,canonical_activity_id,data,observed_at,field_observed_at)
  VALUES (p_user_id,p_provider,p_kind,p_source_id,cid,p_data,p_observed_at,field_times)
  ON CONFLICT (user_id,provider,kind,source_id) DO UPDATE
  SET data = EXCLUDED.data, observed_at = greatest(fitness_source_records.observed_at,EXCLUDED.observed_at), field_observed_at = EXCLUDED.field_observed_at, received_at = now();

  FOR field IN SELECT DISTINCT k FROM public.fitness_source_records r CROSS JOIN LATERAL jsonb_object_keys(r.data) k
    WHERE r.user_id = p_user_id AND r.kind = p_kind
      AND ((p_kind = 'activity' AND r.canonical_activity_id = cid) OR (p_kind = 'daily' AND r.source_id = p_source_id))
      AND k NOT IN ('id','user_id','provider','source_activity_id','sources','primary_provider','created_at','updated_at','field_provenance')
  LOOP
    SELECT r.data->field AS value, r.provider, r.source_id, COALESCE((r.field_observed_at->>field)::timestamptz,r.observed_at) AS observed_at, r.data->'resting_hr_estimated' AS hr_estimated INTO winner
    FROM public.fitness_source_records r
    WHERE r.user_id = p_user_id AND r.kind = p_kind AND r.data->field IS NOT NULL AND r.data->field <> 'null'::jsonb
      AND ((p_kind = 'activity' AND r.canonical_activity_id = cid) OR (p_kind = 'daily' AND r.source_id = p_source_id))
    ORDER BY CASE WHEN field = 'resting_hr' AND (r.data->>'resting_hr_estimated' = 'true' OR r.provider = 'legacy') THEN 1 ELSE 0 END,
      public.fitness_provider_rank(field,r.provider), COALESCE((r.field_observed_at->>field)::timestamptz,r.observed_at) DESC, r.source_id LIMIT 1;
    IF FOUND THEN
      merged := merged || jsonb_build_object(field,winner.value);
      provenance := provenance || jsonb_build_object(field,jsonb_build_object('provider',winner.provider,'source_id',winner.source_id,'observed_at',winner.observed_at,'estimated',CASE WHEN field = 'resting_hr' THEN COALESCE(winner.hr_estimated,'false'::jsonb) ELSE 'false'::jsonb END));
    END IF;
  END LOOP;

  IF p_kind = 'activity' THEN
    activity := jsonb_populate_record(NULL::public.canonical_activities, merged);
    SELECT jsonb_agg(DISTINCT value) INTO v_sources FROM (
      SELECT value FROM public.canonical_activities a CROSS JOIN LATERAL jsonb_array_elements(a.sources) WHERE a.id = cid
      UNION ALL SELECT jsonb_build_object('provider',provider,'source_activity_id',source_id) FROM public.fitness_source_records WHERE canonical_activity_id = cid AND provider <> 'legacy'
    ) s;
    UPDATE public.canonical_activities SET
      activity_type = activity.activity_type, start_time = activity.start_time,
      end_time = activity.start_time + make_interval(secs => activity.duration_seconds),
      duration_seconds = activity.duration_seconds, distance_meters = activity.distance_meters,
      elevation_gain_meters = activity.elevation_gain_meters, avg_hr = activity.avg_hr, max_hr = activity.max_hr,
      avg_pace_seconds_per_km = CASE WHEN activity.distance_meters > 0 THEN activity.duration_seconds * 1000.0 / activity.distance_meters END,
      active_calories = activity.active_calories, total_calories = activity.total_calories, avg_cadence = activity.avg_cadence,
      perceived_exertion = activity.perceived_exertion, aerobic_training_effect = activity.aerobic_training_effect,
      anaerobic_training_effect = activity.anaerobic_training_effect, device_name = activity.device_name, name = activity.name,
      primary_provider = (SELECT provider FROM public.fitness_source_records WHERE canonical_activity_id = cid AND provider <> 'legacy' ORDER BY array_position(ARRAY['garmin','strava','apple_health'],provider) LIMIT 1),
      sources = COALESCE(v_sources,'[]'), field_provenance = provenance, updated_at = now()
    WHERE id = cid;
  ELSE
    daily := jsonb_populate_record(NULL::public.canonical_daily_metrics, merged);
    SELECT jsonb_agg(jsonb_build_object('provider',provider,'synced_at',observed_at)) INTO v_sources
    FROM public.fitness_source_records WHERE user_id = p_user_id AND kind = 'daily' AND source_id = p_source_id AND provider <> 'legacy';
    INSERT INTO public.canonical_daily_metrics(user_id,date,steps,total_distance_meters,active_minutes,vigorous_minutes,sedentary_minutes,
      active_calories,total_calories,resting_hr,avg_hr,max_hr,hrv,total_sleep_seconds,deep_sleep_seconds,light_sleep_seconds,
      rem_sleep_seconds,awake_seconds,sleep_score,stress_level,body_battery_high,body_battery_low,body_battery_charged,body_battery_drained,vo2max,fitness_level,sources,field_provenance)
    VALUES (p_user_id,p_source_id::date,daily.steps,daily.total_distance_meters,daily.active_minutes,daily.vigorous_minutes,daily.sedentary_minutes,
      daily.active_calories,daily.total_calories,daily.resting_hr,daily.avg_hr,daily.max_hr,daily.hrv,daily.total_sleep_seconds,daily.deep_sleep_seconds,daily.light_sleep_seconds,
      daily.rem_sleep_seconds,daily.awake_seconds,daily.sleep_score,daily.stress_level,daily.body_battery_high,daily.body_battery_low,daily.body_battery_charged,daily.body_battery_drained,daily.vo2max,daily.fitness_level,v_sources,provenance)
    ON CONFLICT(user_id,date) DO UPDATE SET
      steps=EXCLUDED.steps,total_distance_meters=EXCLUDED.total_distance_meters,active_minutes=EXCLUDED.active_minutes,vigorous_minutes=EXCLUDED.vigorous_minutes,sedentary_minutes=EXCLUDED.sedentary_minutes,
      active_calories=EXCLUDED.active_calories,total_calories=EXCLUDED.total_calories,resting_hr=EXCLUDED.resting_hr,avg_hr=EXCLUDED.avg_hr,max_hr=EXCLUDED.max_hr,hrv=EXCLUDED.hrv,
      total_sleep_seconds=EXCLUDED.total_sleep_seconds,deep_sleep_seconds=EXCLUDED.deep_sleep_seconds,light_sleep_seconds=EXCLUDED.light_sleep_seconds,rem_sleep_seconds=EXCLUDED.rem_sleep_seconds,
      awake_seconds=EXCLUDED.awake_seconds,sleep_score=EXCLUDED.sleep_score,stress_level=EXCLUDED.stress_level,body_battery_high=EXCLUDED.body_battery_high,body_battery_low=EXCLUDED.body_battery_low,
      body_battery_charged=EXCLUDED.body_battery_charged,body_battery_drained=EXCLUDED.body_battery_drained,vo2max=EXCLUDED.vo2max,fitness_level=EXCLUDED.fitness_level,sources=EXCLUDED.sources,field_provenance=EXCLUDED.field_provenance,updated_at=now();
  END IF;
  RETURN jsonb_build_object('action',action,'canonical_id',cid);
END;
$$;
REVOKE ALL ON FUNCTION public.upsert_fitness_source(UUID,TEXT,TEXT,TEXT,JSONB,TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_fitness_source(UUID,TEXT,TEXT,TEXT,JSONB,TIMESTAMPTZ) TO service_role;

ALTER TABLE public.garmin_webhook_deliveries ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.garmin_webhook_deliveries ADD COLUMN next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.garmin_webhook_deliveries ADD COLUMN processing_status TEXT NOT NULL DEFAULT 'pending' CHECK (processing_status IN ('pending','processed','failed','ignored'));
UPDATE public.garmin_webhook_deliveries SET processing_status = 'processed' WHERE processed = true;
CREATE INDEX garmin_pending_retry_idx ON public.garmin_webhook_deliveries(next_attempt_at) WHERE processed = false;
ALTER TABLE public.apple_health_workouts ADD COLUMN canonical_processed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.apple_health_workouts ADD COLUMN canonical_error TEXT;
ALTER TABLE public.apple_health_workouts ADD COLUMN canonical_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.apple_health_workouts ADD COLUMN canonical_next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.apple_health_daily_metrics ADD COLUMN canonical_processed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.apple_health_daily_metrics ADD COLUMN canonical_error TEXT;
ALTER TABLE public.apple_health_daily_metrics ADD COLUMN canonical_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.apple_health_daily_metrics ADD COLUMN canonical_next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX apple_workout_pending_idx ON public.apple_health_workouts(canonical_next_attempt_at) WHERE canonical_processed = false;
CREATE INDEX apple_daily_pending_idx ON public.apple_health_daily_metrics(canonical_next_attempt_at) WHERE canonical_processed = false;
CREATE FUNCTION public.queue_apple_canonical_upload() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR (to_jsonb(NEW) - ARRAY['canonical_processed','canonical_error','canonical_attempts','canonical_next_attempt_at','synced_at'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['canonical_processed','canonical_error','canonical_attempts','canonical_next_attempt_at','synced_at']) THEN
    NEW.canonical_processed := false;
    NEW.canonical_error := NULL;
    NEW.canonical_attempts := 0;
    NEW.canonical_next_attempt_at := now();
    IF TG_OP = 'UPDATE' AND NEW.synced_at IS NOT DISTINCT FROM OLD.synced_at THEN NEW.synced_at := now(); END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER apple_workout_queue BEFORE INSERT OR UPDATE ON public.apple_health_workouts FOR EACH ROW EXECUTE FUNCTION public.queue_apple_canonical_upload();
CREATE TRIGGER apple_daily_queue BEFORE INSERT OR UPDATE ON public.apple_health_daily_metrics FOR EACH ROW EXECUTE FUNCTION public.queue_apple_canonical_upload();
NOTIFY pgrst, 'reload schema';
