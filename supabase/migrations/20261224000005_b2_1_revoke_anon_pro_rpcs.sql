-- ==============================================================================
-- B2.1 SECURITY HARDENING: Revoke anon EXECUTE on owner-only Pro RPCs
-- Supabase default privileges on schema public auto-grant EXECUTE to anon;
-- explicitly revoke it so only authenticated owners/service_role can invoke them.
-- ==============================================================================

REVOKE EXECUTE ON FUNCTION public.upgrade_business_to_pro(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upgrade_business_to_pro(uuid, text) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.trigger_contingency_alert(uuid, date, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trigger_contingency_alert(uuid, date, text, boolean) TO authenticated, service_role;
