-- Canonical Data Tables
-- Unified, deduplicated fitness data from all providers (Garmin, Strava, Apple Health, etc.)
-- The training planner reads from these tables instead of querying providers directly.

-- ============================================================================
-- canonical_activities: One row per real-world activity, merged across providers
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.canonical_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Activity identity
  activity_type TEXT NOT NULL DEFAULT 'run',  -- run, bike, swim, walk, hike, strength, other
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ,

  -- Core metrics (stored in standard units)
  duration_seconds INTEGER NOT NULL,
  distance_meters DOUBLE PRECISION,
  elevation_gain_meters DOUBLE PRECISION,

  -- Heart rate
  avg_hr INTEGER,
  max_hr INTEGER,

  -- Pace (derived, stored for query convenience)
  avg_pace_seconds_per_km DOUBLE PRECISION,

  -- Calories
  active_calories DOUBLE PRECISION,
  total_calories DOUBLE PRECISION,

  -- Running-specific
  avg_cadence INTEGER,

  -- Perceived effort / training load
  perceived_exertion INTEGER,            -- User RPE 1-10
  aerobic_training_effect DOUBLE PRECISION,   -- Garmin 1.0-5.0
  anaerobic_training_effect DOUBLE PRECISION, -- Garmin 1.0-5.0

  -- Provenance: which providers contributed to this record
  -- JSON array of { provider, source_activity_id, synced_at }
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- The "primary" provider (richest data source for this activity)
  primary_provider TEXT NOT NULL,  -- garmin, strava, apple_health

  -- Device info
  device_name TEXT,

  -- Name / title
  name TEXT,

  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for querying recent activities by user
CREATE INDEX idx_canonical_activities_user_time
  ON public.canonical_activities(user_id, start_time DESC);

-- Index for deduplication lookups (user + time window)
CREATE INDEX idx_canonical_activities_dedup
  ON public.canonical_activities(user_id, activity_type, start_time);

-- ============================================================================
-- canonical_daily_metrics: One row per user per day, merged across providers
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.canonical_daily_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date DATE NOT NULL,

  -- Steps & movement
  steps INTEGER,
  total_distance_meters DOUBLE PRECISION,
  active_minutes INTEGER,
  vigorous_minutes INTEGER,
  sedentary_minutes INTEGER,

  -- Calories
  active_calories DOUBLE PRECISION,
  total_calories DOUBLE PRECISION,

  -- Heart rate
  resting_hr INTEGER,
  avg_hr INTEGER,
  max_hr INTEGER,

  -- HRV (Apple Health / Garmin)
  hrv DOUBLE PRECISION,

  -- Sleep
  total_sleep_seconds INTEGER,
  deep_sleep_seconds INTEGER,
  light_sleep_seconds INTEGER,
  rem_sleep_seconds INTEGER,
  awake_seconds INTEGER,
  sleep_score INTEGER,

  -- Garmin-specific wellness (nullable for non-Garmin users)
  stress_level INTEGER,
  body_battery_high INTEGER,
  body_battery_low INTEGER,
  body_battery_charged INTEGER,
  body_battery_drained INTEGER,

  -- VO2 Max
  vo2max DOUBLE PRECISION,
  fitness_level TEXT,

  -- Provenance
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- One canonical record per user per day
  UNIQUE(user_id, date)
);

CREATE INDEX idx_canonical_daily_metrics_user_date
  ON public.canonical_daily_metrics(user_id, date DESC);

-- ============================================================================
-- RLS Policies
-- ============================================================================
ALTER TABLE public.canonical_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.canonical_daily_metrics ENABLE ROW LEVEL SECURITY;

-- canonical_activities
CREATE POLICY "Users can read own canonical activities"
  ON public.canonical_activities FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Service role full access to canonical_activities"
  ON public.canonical_activities FOR ALL
  USING (auth.role() = 'service_role');

-- canonical_daily_metrics
CREATE POLICY "Users can read own canonical daily metrics"
  ON public.canonical_daily_metrics FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Service role full access to canonical_daily_metrics"
  ON public.canonical_daily_metrics FOR ALL
  USING (auth.role() = 'service_role');

-- ============================================================================
-- GRANTs (required for Supabase Data API since Oct 2026)
-- ============================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON public.canonical_activities TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.canonical_daily_metrics TO authenticated, service_role;
