-- 20261228000001_verified_business_locations.sql
-- Adds mandatory map-pin verification fields, column privileges, consistency trigger,
-- and extends create_partner_branch() to accept verified location details.

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS location_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS location_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS location_verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- Column-level privileges (required due to column revocation in c3_6_revoke_public_pin_columns)
GRANT SELECT (location_verified, location_verified_at) ON public.businesses TO anon, authenticated;
GRANT UPDATE (location_verified, location_verified_at, location_verified_by) ON public.businesses TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_verified_location_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
BEGIN
  -- On UPDATE, if address or city changed without updating coords or sending a new verification timestamp,
  -- invalidate prior verification so the partner must confirm the pin again.
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.address IS DISTINCT FROM OLD.address OR NEW.city IS DISTINCT FROM OLD.city)
       AND (NEW.latitude IS NOT DISTINCT FROM OLD.latitude AND NEW.longitude IS NOT DISTINCT FROM OLD.longitude)
       AND (NEW.location_verified_at IS NOT DISTINCT FROM OLD.location_verified_at) THEN
      NEW.location_verified := false;
      NEW.location_verified_at := NULL;
      NEW.location_verified_by := NULL;
    END IF;
  END IF;

  IF NEW.location_verified = true THEN
    IF NEW.latitude IS NULL OR NEW.longitude IS NULL
       OR NEW.latitude < -90 OR NEW.latitude > 90
       OR NEW.longitude < -180 OR NEW.longitude > 180
       OR (NEW.latitude = 0 AND NEW.longitude = 0) THEN
      RAISE EXCEPTION 'Para verificar la ubicación debes confirmar coordenadas válidas en el mapa.';
    END IF;

    IF NEW.location_verified_at IS NULL THEN
      NEW.location_verified_at := NOW();
    END IF;
    IF NEW.location_verified_by IS NULL THEN
      NEW.location_verified_by := auth.uid();
    END IF;
  ELSE
    NEW.location_verified_at := NULL;
    NEW.location_verified_by := NULL;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.enforce_verified_location_consistency() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_verified_location ON public.businesses;
CREATE TRIGGER trg_enforce_verified_location
  BEFORE INSERT OR UPDATE ON public.businesses
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_verified_location_consistency();

-- Drop previous overload before creating extended signature with defaults
DROP FUNCTION IF EXISTS public.create_partner_branch(text, text, text, text, jsonb);

CREATE OR REPLACE FUNCTION public.create_partner_branch(
  p_name text,
  p_vertical_key text,
  p_address text DEFAULT 'Dirección por configurar'::text,
  p_city text DEFAULT NULL::text,
  p_enabled_modules jsonb DEFAULT '{}'::jsonb,
  p_latitude numeric DEFAULT NULL::numeric,
  p_longitude numeric DEFAULT NULL::numeric,
  p_maps_url text DEFAULT NULL::text,
  p_location_verified boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_name TEXT := trim(COALESCE(p_name, ''));
  v_vkey TEXT := lower(trim(COALESCE(p_vertical_key, 'general')));
  v_db_type TEXT;
  v_slug TEXT;
  v_new_biz public.businesses%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sesión requerida.');
  END IF;
  IF NOT (public.is_platform_ceo() OR EXISTS (SELECT 1 FROM public.business_owners bo WHERE bo.user_id = v_uid)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autorizado para crear sucursales.');
  END IF;
  IF length(v_clean_name) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un nombre válido para la sucursal.');
  END IF;

  v_db_type := CASE WHEN v_vkey IN ('barberia', 'lashes', 'nails', 'estetica', 'spa', 'salon') THEN v_vkey ELSE 'general' END;
  v_slug := regexp_replace(lower(v_clean_name), '[^a-z0-9]+', '-', 'g');
  v_slug := trim(both '-' from v_slug);
  IF v_slug = '' THEN v_slug := 'sucursal'; END IF;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  INSERT INTO public.businesses (
    name, slug, type, subtitle, address, city,
    latitude, longitude, maps_url,
    location_verified, location_verified_at, location_verified_by,
    schedule, is_open, theme_config,
    enabled_modules, owner_pin, card_enabled, spei_enabled, spei_hold_minutes
  ) VALUES (
    v_clean_name,
    v_slug,
    v_db_type,
    'Sucursal registrada en Elevate Node',
    COALESCE(NULLIF(trim(p_address), ''), 'Dirección por configurar'),
    NULLIF(trim(COALESCE(p_city, '')), ''),
    p_latitude,
    p_longitude,
    NULLIF(trim(COALESCE(p_maps_url, '')), ''),
    COALESCE(p_location_verified, false),
    CASE WHEN COALESCE(p_location_verified, false) THEN NOW() ELSE NULL END,
    CASE WHEN COALESCE(p_location_verified, false) THEN v_uid ELSE NULL END,
    'Lun a Sáb: 10:00 – 20:00',
    true,
    jsonb_build_object('vertical_key', v_vkey, 'city', COALESCE(NULLIF(trim(p_city), ''), '')),
    COALESCE(p_enabled_modules, '{}'::jsonb),
    '1234',
    false,
    false,
    60
  )
  RETURNING * INTO v_new_biz;

  INSERT INTO public.business_owners (user_id, business_id, role)
  VALUES (v_uid, v_new_biz.id, 'owner');

  INSERT INTO public.business_folio_counters (business_id, next_client_number, next_appointment_number, updated_at)
  VALUES (v_new_biz.id, 1000, 1000, NOW())
  ON CONFLICT (business_id) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'business', to_jsonb(v_new_biz) - 'owner_pin');
END;
$function$;

REVOKE ALL ON FUNCTION public.create_partner_branch(text, text, text, text, jsonb, numeric, numeric, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_partner_branch(text, text, text, text, jsonb, numeric, numeric, text, boolean) TO authenticated;
