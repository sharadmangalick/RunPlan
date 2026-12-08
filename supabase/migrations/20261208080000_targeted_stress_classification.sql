CREATE INDEX garmin_invalid_payload_idx ON public.garmin_webhook_deliveries(webhook_type,id)
  WHERE processing_status = 'quarantined' AND quarantine_reason = 'invalid_payload';

CREATE OR REPLACE FUNCTION public.ignore_unavailable_garmin_stress(p_limit INTEGER, p_ids UUID[] DEFAULT NULL)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE changed INTEGER;
BEGIN
  IF p_limit < 1 OR p_limit > 10000 THEN RAISE EXCEPTION 'Invalid classification batch size'; END IF;
  IF p_ids IS NULL THEN
    SELECT array_agg(id) INTO p_ids FROM (
      SELECT id FROM garmin_webhook_deliveries WHERE processing_status = 'quarantined'
        AND quarantine_reason = 'invalid_payload' AND webhook_type = 'stress' LIMIT p_limit
    ) repairs;
    IF p_ids IS NULL THEN RETURN 0; END IF;
  END IF;
  WITH candidates AS (
    SELECT id FROM garmin_webhook_deliveries d WHERE id = ANY(p_ids) AND NOT processed AND webhook_type = 'stress'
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
NOTIFY pgrst, 'reload schema';
