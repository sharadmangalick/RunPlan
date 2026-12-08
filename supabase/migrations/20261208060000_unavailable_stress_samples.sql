CREATE FUNCTION public.ignore_unavailable_garmin_stress(p_limit INTEGER, p_ids UUID[] DEFAULT NULL)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed INTEGER;
BEGIN
  IF p_limit < 1 OR p_limit > 10000 THEN RAISE EXCEPTION 'Invalid classification batch size'; END IF;
  WITH candidates AS (
    SELECT id FROM garmin_webhook_deliveries d WHERE NOT processed AND webhook_type = 'stress'
      AND (p_ids IS NULL OR id = ANY(p_ids))
      AND (processing_status IN ('pending','failed') OR
        (processing_status = 'quarantined' AND quarantine_reason IN ('invalid_payload','unmatched_identity')))
      AND jsonb_typeof(payload->'timeOffsetStressLevelValues') = 'object'
      AND NOT (payload ?| ARRAY['timeOffsetBodyBatteryValues','bodyBatteryActivityEvents'])
      AND NOT EXISTS (SELECT 1 FROM jsonb_each(payload->'timeOffsetStressLevelValues') samples
        WHERE CASE WHEN jsonb_typeof(samples.value) = 'number' THEN samples.value::text::numeric >= 0 ELSE true END)
    LIMIT p_limit FOR UPDATE SKIP LOCKED
  ) UPDATE garmin_webhook_deliveries d SET processed = true,processed_at = clock_timestamp(),processing_status = 'ignored',
      quarantine_reason = NULL,error_message = 'Stress samples contain no sensor readings; negative availability markers are not measurements'
    FROM candidates WHERE d.id = candidates.id;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;

ALTER FUNCTION public.classify_garmin_backlog(INTEGER) RENAME TO classify_garmin_backlog_records;
CREATE FUNCTION public.classify_garmin_backlog(p_limit INTEGER DEFAULT 1000)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ignored INTEGER; result JSONB;
BEGIN
  ignored := ignore_unavailable_garmin_stress(p_limit);
  result := classify_garmin_backlog_records(p_limit);
  RETURN jsonb_set(result,'{ignored}',to_jsonb((result->>'ignored')::integer + ignored));
END;
$$;

ALTER FUNCTION public.ingest_garmin_batch(JSONB) RENAME TO ingest_garmin_batch_records;
CREATE FUNCTION public.ingest_garmin_batch(p_items JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ignored INTEGER; ids UUID[]; result JSONB;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'Invalid ingestion batch';
  END IF;
  SELECT array_agg((value->>'id')::uuid) INTO ids FROM jsonb_array_elements(p_items);
  IF ids IS NULL THEN RETURN ingest_garmin_batch_records(p_items); END IF;
  ignored := ignore_unavailable_garmin_stress(200,ids);
  result := ingest_garmin_batch_records(p_items);
  RETURN jsonb_set(result,'{ignored}',to_jsonb((result->>'ignored')::integer + ignored));
END;
$$;
REVOKE ALL ON FUNCTION public.ignore_unavailable_garmin_stress(INTEGER,UUID[]) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.classify_garmin_backlog(INTEGER) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.ingest_garmin_batch(JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.classify_garmin_backlog(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.ingest_garmin_batch(JSONB) TO service_role;
ANALYZE public.garmin_webhook_deliveries;
NOTIFY pgrst, 'reload schema';
