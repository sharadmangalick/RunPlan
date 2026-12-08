DO $$
DECLARE reading RECORD;
BEGIN
  FOR reading IN
    SELECT DISTINCT ON (d.user_id,d.payload->>'calendarDate')
      d.user_id,d.payload->>'calendarDate' AS day,d.created_at,
      (d.payload->>'restingHeartRateInBeatsPerMinute')::numeric AS resting_hr
    FROM public.garmin_webhook_deliveries d
    WHERE d.webhook_type = 'daily_summary' AND d.processed AND d.processing_status = 'processed'
      AND d.created_at >= now()-interval '43 days'
      AND d.payload->>'calendarDate' ~ '^\d{4}-\d{2}-\d{2}$'
      AND d.payload->>'calendarDate' BETWEEN (current_date-43)::text AND (current_date+1)::text
      AND CASE WHEN jsonb_typeof(d.payload->'restingHeartRateInBeatsPerMinute') = 'number'
        THEN (d.payload->>'restingHeartRateInBeatsPerMinute')::numeric BETWEEN 1 AND 300 ELSE false END
      AND EXISTS (SELECT 1 FROM public.platform_connections c
        WHERE c.user_id = d.user_id AND c.platform = 'garmin' AND c.status = 'active'
          AND c.garmin_user_id = d.garmin_user_id AND c.garmin_user_id IS NOT NULL)
    ORDER BY d.user_id,d.payload->>'calendarDate',d.created_at DESC,d.id DESC
  LOOP
    PERFORM public.upsert_fitness_source(reading.user_id,'garmin','daily',reading.day,
      jsonb_build_object('date',reading.day,'resting_hr',round(reading.resting_hr),'resting_hr_estimated',false),reading.created_at);
  END LOOP;
END;
$$;
