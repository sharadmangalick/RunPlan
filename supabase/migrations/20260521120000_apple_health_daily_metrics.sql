-- Apple Health daily metrics table
-- Stores daily health summaries (resting HR, HRV, sleep, steps) from Apple Health
-- Used for recovery analysis and plan adaptation

CREATE TABLE IF NOT EXISTS public.apple_health_daily_metrics (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  source TEXT NOT NULL DEFAULT 'apple_health',
  resting_hr INTEGER,
  hrv REAL,
  sleep_duration_seconds INTEGER,
  steps INTEGER,
  active_energy_kcal REAL,
  synced_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, date)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_apple_health_daily_metrics_user_date
  ON public.apple_health_daily_metrics(user_id, date DESC);

-- RLS
ALTER TABLE public.apple_health_daily_metrics ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage their own daily metrics"
  ON public.apple_health_daily_metrics
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Required GRANTs for Supabase Data API access (post Oct 2026)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.apple_health_daily_metrics TO authenticated, service_role;
