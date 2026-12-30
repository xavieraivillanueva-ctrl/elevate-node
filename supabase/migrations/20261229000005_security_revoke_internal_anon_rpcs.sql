-- Revoke unnecessary PUBLIC/anon EXECUTE on internal trigger functions and internal specialist helper.
-- NOTE: Keep get_client_notifications / mark_client_notifications_read accessible to guest B2C NotificationCenter.
REVOKE EXECUTE ON FUNCTION public.assign_appointment_folio() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.assign_client_profile_number() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.protect_appointment_folio() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.protect_client_profile_number() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.assign_available_specialist(uuid, date, time without time zone) FROM PUBLIC, anon;
