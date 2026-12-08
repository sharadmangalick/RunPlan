CREATE TABLE public.fitness_operation_leases (
  key TEXT PRIMARY KEY,
  owner UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE public.fitness_operation_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fitness_operation_leases FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fitness_operation_leases TO service_role;

CREATE FUNCTION public.acquire_fitness_lease(p_key TEXT, p_owner UUID, p_seconds INTEGER DEFAULT 90)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_seconds < 1 OR p_seconds > 300 THEN RAISE EXCEPTION 'Invalid lease duration'; END IF;
  INSERT INTO fitness_operation_leases AS leases(key, owner, expires_at)
  VALUES (p_key, p_owner, clock_timestamp() + make_interval(secs => p_seconds))
  ON CONFLICT (key) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
  WHERE leases.expires_at <= clock_timestamp();
  RETURN FOUND;
END;
$$;

CREATE FUNCTION public.release_fitness_lease(p_key TEXT, p_owner UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM fitness_operation_leases WHERE key = p_key AND owner = p_owner;
$$;

CREATE FUNCTION public.save_refreshed_fitness_tokens(
  p_connection_id UUID, p_user_id UUID, p_owner UUID, p_previous TEXT,
  p_tokens_encrypted TEXT, p_iv TEXT, p_expires_at TIMESTAMPTZ
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM fitness_operation_leases
  WHERE key = 'oauth:' || p_connection_id AND owner = p_owner AND expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'OAuth refresh lease expired or replaced'; END IF;
  UPDATE platform_connections SET tokens_encrypted = p_tokens_encrypted, iv = p_iv,
    expires_at = p_expires_at, updated_at = clock_timestamp()
  WHERE id = p_connection_id AND user_id = p_user_id AND status = 'active' AND tokens_encrypted = p_previous;
  IF NOT FOUND THEN RAISE EXCEPTION 'OAuth connection changed during refresh'; END IF;
END;
$$;

CREATE TABLE public.email_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  delivery_key TEXT NOT NULL UNIQUE,
  payload JSONB,
  platform TEXT NOT NULL,
  history_note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent')),
  first_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  provider_id TEXT,
  last_error TEXT
);
CREATE UNIQUE INDEX one_pending_email_per_user ON public.email_deliveries(user_id) WHERE status = 'pending';
ALTER TABLE public.email_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_deliveries FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_deliveries TO service_role;

CREATE FUNCTION public.complete_fitness_email(p_delivery_id UUID, p_owner UUID, p_provider_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE delivery public.email_deliveries;
BEGIN
  SELECT * INTO STRICT delivery FROM email_deliveries WHERE id = p_delivery_id FOR UPDATE;
  PERFORM 1 FROM fitness_operation_leases
  WHERE key = 'email:' || delivery.user_id AND owner = p_owner AND expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Email delivery lease expired or replaced'; END IF;
  IF delivery.status = 'sent' THEN RETURN; END IF;
  IF p_provider_id IS NULL OR p_provider_id = '' THEN RAISE EXCEPTION 'Missing provider receipt'; END IF;
  INSERT INTO email_history(user_id, platform, status, error_message, sent_at)
  VALUES (delivery.user_id, delivery.platform, 'sent', delivery.history_note, clock_timestamp());
  UPDATE email_deliveries SET status = 'sent', provider_id = p_provider_id, sent_at = clock_timestamp(),
    payload = NULL, last_error = NULL WHERE id = delivery.id;
END;
$$;

REVOKE ALL ON FUNCTION public.acquire_fitness_lease(TEXT, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_fitness_lease(TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_refreshed_fitness_tokens(UUID, UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_fitness_email(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_fitness_lease(TEXT, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_fitness_lease(TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_refreshed_fitness_tokens(UUID, UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_fitness_email(UUID, UUID, TEXT) TO service_role;
