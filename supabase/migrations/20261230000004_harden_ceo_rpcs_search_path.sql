-- Harden SECURITY DEFINER CEO RPCs with explicit pg_temp in search_path
ALTER FUNCTION public.ceo_check_access() SET search_path = public, pg_temp;
ALTER FUNCTION public.ceo_record_saas_payment(uuid, numeric, text, text, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.ceo_send_saas_payment_reminder(uuid, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.ceo_toggle_business_open(uuid, boolean, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.ceo_update_business_billing(uuid, text, numeric, numeric, numeric, numeric, numeric, text) SET search_path = public, pg_temp;
