-- =====================================================================
-- Elevate Node — Corrección de correo autorizado para Oscar Rodriguez
-- Migration: 20261224000005_fix_oscar_invitation_email.sql
-- Reemplaza oacarlotu@gmail.com -> oacarloyu@gmail.com en The Men Gallery
-- =====================================================================

-- 1) Revocar correo anterior con errata
DELETE FROM public.business_owner_invitations
WHERE lower(email) = 'oacarlotu@gmail.com'
  AND business_id = 'b2a3c4d5-6789-4abc-9def-200000000001';

-- 2) Registrar correo correcto (oacarloyu@gmail.com)
INSERT INTO public.business_owner_invitations (email, business_id, role, full_name)
VALUES (
  'oacarloyu@gmail.com',
  'b2a3c4d5-6789-4abc-9def-200000000001',
  'owner',
  'Oscar Rodriguez'
)
ON CONFLICT (lower(email), business_id) DO UPDATE SET
  role = EXCLUDED.role,
  full_name = EXCLUDED.full_name;

-- 3) Backfill idempotente si ya inició sesión previamente con Google
DO $$
DECLARE
  v_uid UUID;
  v_biz_id UUID := 'b2a3c4d5-6789-4abc-9def-200000000001';
BEGIN
  SELECT id INTO v_uid
  FROM auth.users
  WHERE lower(email) = 'oacarloyu@gmail.com'
  LIMIT 1;

  IF v_uid IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.business_owners
      WHERE user_id = v_uid AND business_id = v_biz_id
    ) THEN
      INSERT INTO public.business_owners (user_id, business_id, role)
      VALUES (v_uid, v_biz_id, 'owner');
    END IF;

    UPDATE public.business_owner_invitations
    SET accepted_at = COALESCE(accepted_at, now()),
        accepted_user_id = v_uid
    WHERE lower(email) = 'oacarloyu@gmail.com'
      AND business_id = v_biz_id;
  END IF;
END $$;
