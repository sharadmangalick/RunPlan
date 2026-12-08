ALTER TABLE public.email_deliveries ADD COLUMN message_type TEXT NOT NULL DEFAULT 'weekly'
  CHECK (message_type IN ('weekly','first_week','welcome','signup_notification','nudge_connect_platform','nudge_set_goals','garmin_migration'));
ALTER TABLE public.email_history ADD COLUMN message_type TEXT
  CHECK (message_type IN ('weekly','first_week','welcome','signup_notification','nudge_connect_platform','nudge_set_goals','garmin_migration'));
-- Only classify legacy receipts whose purpose was explicitly recorded.
UPDATE public.email_history SET message_type = CASE error_message
  WHEN 'nudge_connect_platform' THEN 'nudge_connect_platform'
  WHEN 'nudge_set_goals' THEN 'nudge_set_goals'
  WHEN 'migration_notification' THEN 'garmin_migration' END
WHERE error_message IN ('nudge_connect_platform','nudge_set_goals','migration_notification');
DROP INDEX public.one_pending_email_per_user;
CREATE UNIQUE INDEX one_pending_email_per_scope ON public.email_deliveries
  (user_id,(CASE WHEN message_type IN ('weekly','first_week') THEN 'plan' ELSE message_type END)) WHERE status = 'pending';
CREATE INDEX email_history_message_lookup ON public.email_history(user_id,message_type,sent_at DESC) WHERE status = 'sent';

CREATE OR REPLACE FUNCTION public.complete_fitness_email(p_delivery_id UUID,p_owner UUID,p_provider_id TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE delivery public.email_deliveries; lease_key TEXT;
BEGIN
  SELECT * INTO STRICT delivery FROM email_deliveries WHERE id = p_delivery_id FOR UPDATE;
  lease_key := CASE WHEN delivery.message_type IN ('weekly','first_week') THEN 'email:' || delivery.user_id
    ELSE 'email:' || delivery.message_type || ':' || delivery.user_id END;
  PERFORM 1 FROM fitness_operation_leases
  WHERE key = lease_key AND owner = p_owner AND expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Email delivery lease expired or replaced'; END IF;
  IF delivery.status = 'sent' THEN RETURN; END IF;
  IF p_provider_id IS NULL OR p_provider_id = '' THEN RAISE EXCEPTION 'Missing provider receipt'; END IF;
  INSERT INTO email_history(user_id,platform,status,error_message,sent_at,message_type)
  VALUES (delivery.user_id,delivery.platform,'sent',delivery.history_note,clock_timestamp(),delivery.message_type);
  UPDATE email_deliveries SET status = 'sent',provider_id = p_provider_id,sent_at = clock_timestamp(),
    payload = NULL,last_error = NULL WHERE id = delivery.id;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_fitness_email(UUID,UUID,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_fitness_email(UUID,UUID,TEXT) TO service_role;
NOTIFY pgrst, 'reload schema';
