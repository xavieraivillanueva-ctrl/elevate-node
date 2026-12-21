-- C3.7: Legal acceptance tracking on public.businesses (LFPDPPP / Contrato SaaS B2B & DPA).
-- Respects C3.6 column-level SELECT grants: only `authenticated` can read legal tracking columns,
-- never `anon`. Sensitive PIN/token columns remain revoked.

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS legal_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS legal_accepted_version TEXT,
  ADD COLUMN IF NOT EXISTS legal_accepted_by UUID;

GRANT SELECT (
  legal_accepted_at,
  legal_accepted_version,
  legal_accepted_by
) ON public.businesses TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_business_legal_terms(
  p_business_id UUID,
  p_version TEXT DEFAULT 'v1.0-2026-12'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_version TEXT := COALESCE(NULLIF(trim(p_version), ''), 'v1.0-2026-12');
  v_now TIMESTAMPTZ := now();
  v_allowed BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT (
    EXISTS (
      SELECT 1
      FROM public.business_owners bo
      WHERE bo.business_id = p_business_id
        AND bo.user_id = v_uid
    )
    OR EXISTS (
      SELECT 1
      FROM public.platform_admins pa
      WHERE pa.user_id = v_uid
    )
  ) INTO v_allowed;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  UPDATE public.businesses
  SET
    legal_accepted_at = v_now,
    legal_accepted_version = v_version,
    legal_accepted_by = v_uid,
    updated_at = v_now
  WHERE id = p_business_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'business_not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'accepted_at', v_now,
    'version', v_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.accept_business_legal_terms(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_business_legal_terms(UUID, TEXT) TO authenticated;
