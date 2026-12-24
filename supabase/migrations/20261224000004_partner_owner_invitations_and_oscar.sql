-- =====================================================================
-- Elevate Node — Invitaciones de propietarios por correo (Google OAuth)
-- Migration: 20261224000004_partner_owner_invitations_and_oscar.sql
-- Autoriza a oacarlotu@gmail.com (Oscar Rodriguez) como owner de
-- The Men Gallery al iniciar sesión con Google (sin crear negocio extra).
-- =====================================================================

-- 1) Tabla de invitaciones pendientes de propietarios B2B
CREATE TABLE IF NOT EXISTS public.business_owner_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'owner',
  full_name TEXT,
  accepted_at TIMESTAMPTZ,
  accepted_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_owner_invitations_email_biz
  ON public.business_owner_invitations (lower(email), business_id);

-- Seguridad estricta (RLS + C3.6)
ALTER TABLE public.business_owner_invitations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.business_owner_invitations FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.business_owner_invitations TO authenticated, service_role;

DROP POLICY IF EXISTS invitations_owner_or_ceo_manage ON public.business_owner_invitations;
CREATE POLICY invitations_owner_or_ceo_manage
  ON public.business_owner_invitations
  FOR ALL
  TO authenticated
  USING (public.is_business_member(business_id) OR public.is_platform_ceo())
  WITH CHECK (public.is_business_member(business_id) OR public.is_platform_ceo());

-- 2) Trigger handle_new_b2b_user: vincula invitaciones antes de auto-crear negocio
CREATE OR REPLACE FUNCTION public.handle_new_b2b_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $function$
DECLARE
    v_inv RECORD;
    v_linked BOOLEAN := false;
    biz_name TEXT;
    biz_type TEXT;
    biz_slug TEXT;
    new_biz_id UUID;
    user_role TEXT;
BEGIN
    -- Primero revisar si el correo tiene invitaciones B2B pre-autorizadas
    IF NEW.email IS NOT NULL THEN
        FOR v_inv IN
            SELECT id, business_id, role
            FROM public.business_owner_invitations
            WHERE lower(email) = lower(NEW.email)
        LOOP
            IF NOT EXISTS (
                SELECT 1
                FROM public.business_owners
                WHERE user_id = NEW.id
                  AND business_id = v_inv.business_id
            ) THEN
                INSERT INTO public.business_owners (user_id, business_id, role)
                VALUES (NEW.id, v_inv.business_id, v_inv.role);
            END IF;

            UPDATE public.business_owner_invitations
            SET accepted_at = now(),
                accepted_user_id = NEW.id
            WHERE id = v_inv.id;

            v_linked := true;
        END LOOP;

        IF v_linked THEN
            RETURN NEW;
        END IF;
    END IF;

    -- Lógica existente para auto-registro de socios B2B sin invitación previa
    user_role := COALESCE(NEW.raw_user_meta_data->>'role', 'client');

    IF user_role = 'partner' OR NEW.raw_user_meta_data->>'business_name' IS NOT NULL THEN
        biz_name := COALESCE(NEW.raw_user_meta_data->>'business_name', 'Nuevo Negocio');
        biz_type := COALESCE(NEW.raw_user_meta_data->>'business_type', 'barberia');
        biz_slug := lower(regexp_replace(biz_name, '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(NEW.id::text, 1, 6);

        INSERT INTO public.businesses (
            id, name, slug, type, subtitle, address, schedule, is_open
        )
        VALUES (
            gen_random_uuid(),
            biz_name,
            biz_slug,
            biz_type,
            'Configura el subtítulo y servicios de tu negocio',
            'Ingresa tu dirección en Ajustes',
            'Lun a Sab: 10:00 – 20:00',
            false
        )
        RETURNING id INTO new_biz_id;

        INSERT INTO public.business_owners (user_id, business_id, role)
        VALUES (NEW.id, new_biz_id, 'owner');
    END IF;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Error en trigger de onboarding: %', SQLERRM;
    RETURN NEW;
END;
$function$;

-- 3) Autorizar a Oscar Rodriguez (oacarlotu@gmail.com) en The Men Gallery
INSERT INTO public.business_owner_invitations (email, business_id, role, full_name)
VALUES (
  'oacarlotu@gmail.com',
  'b2a3c4d5-6789-4abc-9def-200000000001',
  'owner',
  'Oscar Rodriguez'
)
ON CONFLICT (lower(email), business_id) DO UPDATE SET
  role = EXCLUDED.role,
  full_name = EXCLUDED.full_name;

-- 4) Backfill idempotente en caso de que el usuario ya exista en auth.users
DO $$
DECLARE
  v_uid UUID;
  v_biz_id UUID := 'b2a3c4d5-6789-4abc-9def-200000000001';
BEGIN
  SELECT id INTO v_uid
  FROM auth.users
  WHERE lower(email) = 'oacarlotu@gmail.com'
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
    WHERE lower(email) = 'oacarlotu@gmail.com'
      AND business_id = v_biz_id;
  END IF;
END $$;
