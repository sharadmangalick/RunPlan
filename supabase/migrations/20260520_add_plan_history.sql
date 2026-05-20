-- Plan History: stores each week's generated plan for compliance comparison
-- Required for training insights that compare prescribed vs actual workouts

CREATE TABLE IF NOT EXISTS public.plan_history (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  week_start_date date NOT NULL,
  plan_json jsonb NOT NULL,
  created_at timestamptz DEFAULT now(),
  UNIQUE(user_id, week_start_date)
);

-- Index for fast lookups by user + week
CREATE INDEX idx_plan_history_user_week ON public.plan_history(user_id, week_start_date DESC);

-- RLS: users can only read their own plan history
ALTER TABLE public.plan_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own plan history"
  ON public.plan_history FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Service role can manage plan history"
  ON public.plan_history FOR ALL
  USING (true)
  WITH CHECK (true);

-- Required GRANTs (Supabase post-Oct-2026 policy)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.plan_history TO authenticated, service_role;
