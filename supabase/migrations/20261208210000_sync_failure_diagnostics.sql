ALTER TABLE public.fitness_sync_jobs ADD COLUMN error_code TEXT;
CREATE FUNCTION public.note_fitness_sync_error(p_job_id UUID,p_owner UUID,p_code TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_fitness_sync_owner(p_job_id,p_owner);
  IF p_code IS NULL OR p_code NOT IN ('credential_refresh_rejected','credential_unreadable','credential_persistence_failed','credential_unavailable','identity_mismatch','source_read_failed','checkpoint_failed','canonical_write_failed','sync_failed','provider_unauthorized','provider_forbidden','provider_rate_limited','provider_unavailable') THEN RAISE EXCEPTION 'Invalid safe sync error code'; END IF;
  UPDATE fitness_sync_jobs SET error_code = p_code WHERE id = p_job_id;
END;
$$;
REVOKE ALL ON FUNCTION public.note_fitness_sync_error(UUID,UUID,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.note_fitness_sync_error(UUID,UUID,TEXT) TO service_role;
CREATE OR REPLACE FUNCTION public.fitness_reconciliation_due(p_limit INTEGER DEFAULT 2) RETURNS TABLE(user_id UUID) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_limit < 1 OR p_limit > 5 THEN RAISE EXCEPTION 'Invalid reconciliation batch size'; END IF;
  DELETE FROM fitness_sync_jobs WHERE id IN (SELECT id FROM fitness_sync_jobs WHERE started_at < now() - interval '30 days' AND status <> 'running' LIMIT 1000);
  RETURN QUERY SELECT c.user_id FROM platform_connections c
    LEFT JOIN LATERAL (SELECT max(j.started_at) AS latest FROM fitness_sync_jobs j WHERE j.user_id = c.user_id) last_run ON true
    WHERE c.platform = 'garmin' AND c.status = 'active' AND coalesce(c.garmin_user_id,'') <> ''
      AND (c.expires_at >= now() - interval '35 days' OR c.updated_at >= now() - interval '35 days')
      AND EXISTS (SELECT 1 FROM garmin_webhook_deliveries d WHERE d.garmin_user_id = c.garmin_user_id AND d.created_at > now() - interval '48 hours'
        AND d.webhook_type IN ('activity','daily_summary','sleep','stress','health_snapshot'))
      AND (last_run.latest IS NULL OR last_run.latest < now() - interval '15 minutes')
      AND (NOT EXISTS (SELECT 1 FROM fitness_dataset_sync s WHERE s.user_id = c.user_id) OR EXISTS (SELECT 1 FROM fitness_dataset_sync s WHERE s.user_id = c.user_id
        AND ((s.pull_failures < 8 AND s.next_pull_at <= now()) OR (s.reconcile_failures < 8 AND s.next_reconcile_at <= now()))))
    ORDER BY last_run.latest ASC NULLS FIRST,c.user_id LIMIT p_limit;
END;
$$;
NOTIFY pgrst,'reload schema';
