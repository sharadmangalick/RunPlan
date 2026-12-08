CREATE OR REPLACE FUNCTION public.note_fitness_sync_error(p_job_id UUID,p_owner UUID,p_code TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_fitness_sync_owner(p_job_id,p_owner);
  IF p_code IS NULL OR (p_code NOT IN ('credential_refresh_rejected','credential_unreadable','credential_persistence_failed','credential_unavailable','identity_mismatch','source_read_failed','checkpoint_failed','canonical_write_failed','sync_failed','provider_unauthorized','provider_forbidden','provider_rate_limited','provider_unavailable')
    AND p_code !~ '^provider_http_[45][0-9]{2}(_(invalid_pull_token|invalid_request|permission_denied|expired_window))?$') THEN RAISE EXCEPTION 'Invalid safe sync error code'; END IF;
  UPDATE fitness_sync_jobs SET error_code = p_code WHERE id = p_job_id;
END;
$$;
NOTIFY pgrst,'reload schema';
