ALTER TABLE public.platform_connections
  DROP CONSTRAINT IF EXISTS platform_connections_status_check;

ALTER TABLE public.platform_connections
  ADD CONSTRAINT platform_connections_status_check
  CHECK (status IN ('active', 'expired', 'error', 'deregistered'));
