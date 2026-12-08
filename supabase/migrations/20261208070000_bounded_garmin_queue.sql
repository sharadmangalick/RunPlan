CREATE FUNCTION public.get_pending_garmin_batch(p_limit INTEGER DEFAULT 100)
RETURNS SETOF public.garmin_webhook_deliveries LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_limit < 1 OR p_limit > 200 THEN RAISE EXCEPTION 'Invalid upload processing batch size'; END IF;
  -- Filter metadata before ordering, rather than scanning the mostly-settled receipt history for a small LIMIT.
  RETURN QUERY WITH eligible AS MATERIALIZED (
    SELECT d.id,d.created_at FROM garmin_webhook_deliveries d
    WHERE NOT d.processed AND d.processing_status IN ('pending','failed') AND d.next_attempt_at <= now()
      AND d.webhook_type IN ('activity','sleep','daily_summary','stress','health_snapshot','user_metrics','deregistration','user_permission')
      AND EXISTS (SELECT 1 FROM platform_connections c WHERE c.platform = 'garmin' AND c.status = 'active' AND c.garmin_user_id = d.garmin_user_id)
  ), candidates AS (
    (SELECT id FROM eligible ORDER BY created_at DESC,id DESC LIMIT ceil(p_limit * 0.75)::integer)
    UNION
    (SELECT id FROM eligible ORDER BY created_at,id LIMIT greatest(1,floor(p_limit * 0.25)::integer))
  ) SELECT d.* FROM garmin_webhook_deliveries d JOIN candidates selected ON selected.id = d.id ORDER BY d.created_at,d.id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_pending_garmin_batch(INTEGER) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_pending_garmin_batch(INTEGER) TO service_role;
NOTIFY pgrst, 'reload schema';
