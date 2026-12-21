-- C3.8: Revoke anon EXECUTE on accept_business_legal_terms (only authenticated owners/admins may sign).
REVOKE EXECUTE ON FUNCTION public.accept_business_legal_terms(UUID, TEXT) FROM anon;
