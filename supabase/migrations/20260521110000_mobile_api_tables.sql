-- Mobile API: Apple Health workouts table
-- Stores normalized workout data pushed from iOS app via HealthKit
CREATE TABLE IF NOT EXISTS public.apple_health_workouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'apple_health',
  source_activity_id TEXT NOT NULL,
  sport_type TEXT NOT NULL DEFAULT 'running',
  start_time TIMESTAMPTZ NOT NULL,
  duration_seconds INTEGER NOT NULL,
  distance_meters DOUBLE PRECISION,
  elevation_gain_meters DOUBLE PRECISION,
  avg_hr INTEGER,
  max_hr INTEGER,
  avg_pace_seconds_per_km DOUBLE PRECISION,
  active_energy_kcal DOUBLE PRECISION,
  workout_title TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Deduplicate by user + source activity ID
  UNIQUE(user_id, source_activity_id)
);

-- Index for querying recent workouts by user
CREATE INDEX idx_apple_health_workouts_user_time
  ON public.apple_health_workouts(user_id, start_time DESC);

-- RLS
ALTER TABLE public.apple_health_workouts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own workouts"
  ON public.apple_health_workouts FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own workouts"
  ON public.apple_health_workouts FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Service role full access to apple_health_workouts"
  ON public.apple_health_workouts FOR ALL
  USING (auth.role() = 'service_role');

-- GRANTs (required for Supabase Data API since Oct 2026)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.apple_health_workouts TO authenticated, service_role;

-- Mobile API: Workout feedback table
-- Stores post-workout RPE and subjective feedback from mobile app
CREATE TABLE IF NOT EXISTS public.workout_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workout_id TEXT NOT NULL, -- date string or activity ID
  rpe INTEGER CHECK (rpe >= 1 AND rpe <= 10),
  felt TEXT CHECK (felt IN ('easy', 'moderate', 'hard', 'terrible')),
  notes TEXT,
  completed BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- One feedback per user per workout
  UNIQUE(user_id, workout_id)
);

CREATE INDEX idx_workout_feedback_user
  ON public.workout_feedback(user_id, created_at DESC);

-- RLS
ALTER TABLE public.workout_feedback ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own feedback"
  ON public.workout_feedback FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own feedback"
  ON public.workout_feedback FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own feedback"
  ON public.workout_feedback FOR UPDATE
  USING (auth.uid() = user_id);

CREATE POLICY "Service role full access to workout_feedback"
  ON public.workout_feedback FOR ALL
  USING (auth.role() = 'service_role');

-- GRANTs
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workout_feedback TO authenticated, service_role;
