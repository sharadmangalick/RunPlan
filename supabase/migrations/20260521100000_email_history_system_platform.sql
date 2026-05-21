-- Allow 'system' as a platform value in email_history for onboarding nudges and other system emails
ALTER TABLE email_history DROP CONSTRAINT IF EXISTS email_history_platform_check;
ALTER TABLE email_history ADD CONSTRAINT email_history_platform_check
  CHECK (platform IN ('garmin', 'strava', 'system'));
