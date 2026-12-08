ALTER TABLE public.user_profiles ADD COLUMN strava_retired_at TIMESTAMPTZ;
UPDATE public.user_profiles SET strava_retired_at = clock_timestamp(),preferred_platform = 'garmin'
WHERE EXISTS (SELECT 1 FROM public.platform_connections WHERE user_id = user_profiles.id AND platform = 'strava');
UPDATE public.platform_connections SET status = 'deregistered' WHERE platform = 'strava';
-- Preserve credentials only until the authenticated retirement operation revokes and removes them.
ALTER TABLE public.platform_connections ADD CONSTRAINT no_new_strava_connections CHECK (platform <> 'strava') NOT VALID;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.email_deliveries WHERE platform = 'strava' AND status = 'pending')
    THEN RAISE EXCEPTION 'Reconcile pending Strava deliveries before retiring the integration'; END IF;
END $$;
ALTER TABLE public.email_deliveries ADD CONSTRAINT no_new_strava_deliveries CHECK (platform <> 'strava' OR status = 'sent');
REVOKE ALL ON FUNCTION public.begin_strava_sync(UUID,BOOLEAN),public.complete_strava_sync(UUID,UUID,JSONB,DATE[]),
  public.fail_strava_sync(UUID,UUID,TEXT,INTEGER) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst, 'reload schema';
