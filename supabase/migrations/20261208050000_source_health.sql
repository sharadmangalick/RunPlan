CREATE FUNCTION public.fitness_ingestion_health()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE sources JSONB; apple JSONB; orphaned BIGINT;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'user_id',c.user_id,'provider',c.platform,'connected_at',c.created_at,
    'last_delivery_at',CASE WHEN c.platform = 'garmin' THEN raw.delivered ELSE measurements.received END,
    'last_ingested_at',CASE WHEN c.platform = 'garmin' THEN raw.ingested ELSE measurements.received END,
    'last_activity_at',measurements.activity,'latest_daily_date',measurements.daily,
    'pending',COALESCE(raw.pending,0),'overdue',COALESCE(raw.overdue,0),'quarantined',COALESCE(raw.quarantined,0)
  )),'[]') INTO sources
  FROM platform_connections c
  LEFT JOIN LATERAL (
    SELECT max(received_at) AS received,
      max((data->>'start_time')::timestamptz) FILTER (WHERE kind = 'activity') AS activity,
      max(source_id::date) FILTER (WHERE kind = 'daily') AS daily
    FROM fitness_source_records WHERE user_id = c.user_id AND provider = c.platform
  ) measurements ON true
  LEFT JOIN LATERAL (
    SELECT max(created_at) AS delivered,max(processed_at) FILTER (WHERE processing_status = 'processed') AS ingested,
      count(*) FILTER (WHERE NOT processed AND processing_status IN ('pending','failed')) AS pending,
      count(*) FILTER (WHERE NOT processed AND processing_status IN ('pending','failed') AND created_at < now() - interval '30 minutes') AS overdue,
      count(*) FILTER (WHERE processing_status = 'quarantined' AND created_at > now() - interval '43 days') AS quarantined
    FROM garmin_webhook_deliveries WHERE c.platform = 'garmin' AND garmin_user_id = c.garmin_user_id
      AND webhook_type IN ('activity','daily_summary','sleep','stress','health_snapshot','user_metrics')
  ) raw ON true
  WHERE c.status = 'active' AND c.platform IN ('garmin','strava','apple_health');
  SELECT jsonb_build_object('overdue',sum(overdue),'quarantined',sum(quarantined)) INTO apple FROM (
    SELECT count(*) FILTER (WHERE canonical_attempts < 8 AND synced_at < now() - interval '30 minutes') AS overdue,
      count(*) FILTER (WHERE canonical_attempts >= 8) AS quarantined FROM apple_health_workouts WHERE NOT canonical_processed
    UNION ALL
    SELECT count(*) FILTER (WHERE canonical_attempts < 8 AND synced_at < now() - interval '30 minutes'),
      count(*) FILTER (WHERE canonical_attempts >= 8) FROM apple_health_daily_metrics WHERE NOT canonical_processed
  ) queues;
  SELECT count(*) INTO orphaned FROM garmin_webhook_deliveries WHERE processing_status = 'quarantined' AND quarantine_reason = 'unmatched_identity';
  RETURN jsonb_build_object('sources',sources,'apple',apple,'unmatched_quarantined',orphaned);
END;
$$;
REVOKE ALL ON FUNCTION public.fitness_ingestion_health() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.fitness_ingestion_health() TO service_role;
NOTIFY pgrst, 'reload schema';
