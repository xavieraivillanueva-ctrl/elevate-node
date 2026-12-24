-- Migration #33: Per-business independent sequential folios (>= 1000)
--   1. client_profiles.client_number -> CLI-1000, CLI-1001, ... (per business_id)
--   2. appointments.folio_number     -> RES-1000, RES-1001, ... (per business_id)

CREATE TABLE IF NOT EXISTS public.business_folio_counters (
  business_id UUID PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  next_client_number INTEGER NOT NULL DEFAULT 1000 CHECK (next_client_number >= 1000),
  next_appointment_number INTEGER NOT NULL DEFAULT 1000 CHECK (next_appointment_number >= 1000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.business_folio_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_folio_counters FROM PUBLIC, anon, authenticated;

ALTER TABLE public.client_profiles ADD COLUMN IF NOT EXISTS client_number INTEGER;
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS folio_number INTEGER;

DO $$
BEGIN
  WITH existing_max AS (
    SELECT business_id, GREATEST(1000, COALESCE(MAX(client_number) + 1, 1000)) AS start_num
    FROM public.client_profiles
    GROUP BY business_id
  ),
  numbered AS (
    SELECT
      cp.id,
      COALESCE(em.start_num, 1000) + (
        ROW_NUMBER() OVER (PARTITION BY cp.business_id ORDER BY cp.created_at ASC NULLS LAST, cp.id ASC) - 1
      )::int AS assigned_num
    FROM public.client_profiles cp
    LEFT JOIN existing_max em ON em.business_id = cp.business_id
    WHERE cp.client_number IS NULL
  )
  UPDATE public.client_profiles cp
  SET client_number = n.assigned_num
  FROM numbered n
  WHERE cp.id = n.id;

  WITH existing_max AS (
    SELECT business_id, GREATEST(1000, COALESCE(MAX(folio_number) + 1, 1000)) AS start_num
    FROM public.appointments
    GROUP BY business_id
  ),
  numbered AS (
    SELECT
      a.id,
      COALESCE(em.start_num, 1000) + (
        ROW_NUMBER() OVER (PARTITION BY a.business_id ORDER BY a.created_at ASC NULLS LAST, a.id ASC) - 1
      )::int AS assigned_num
    FROM public.appointments a
    LEFT JOIN existing_max em ON em.business_id = a.business_id
    WHERE a.folio_number IS NULL
  )
  UPDATE public.appointments a
  SET folio_number = n.assigned_num
  FROM numbered n
  WHERE a.id = n.id;

  INSERT INTO public.business_folio_counters (business_id, next_client_number, next_appointment_number, updated_at)
  SELECT
    b.id,
    GREATEST(1000, COALESCE((SELECT MAX(cp.client_number) + 1 FROM public.client_profiles cp WHERE cp.business_id = b.id), 1000)),
    GREATEST(1000, COALESCE((SELECT MAX(a.folio_number) + 1 FROM public.appointments a WHERE a.business_id = b.id), 1000)),
    NOW()
  FROM public.businesses b
  ON CONFLICT (business_id) DO UPDATE SET
    next_client_number = GREATEST(public.business_folio_counters.next_client_number, EXCLUDED.next_client_number),
    next_appointment_number = GREATEST(public.business_folio_counters.next_appointment_number, EXCLUDED.next_appointment_number),
    updated_at = NOW();
END $$;

ALTER TABLE public.client_profiles ALTER COLUMN client_number SET NOT NULL;
ALTER TABLE public.appointments ALTER COLUMN folio_number SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_profiles_business_client_number_key' AND conrelid = 'public.client_profiles'::regclass) THEN
    ALTER TABLE public.client_profiles ADD CONSTRAINT client_profiles_business_client_number_key UNIQUE (business_id, client_number);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_profiles_client_number_min_check' AND conrelid = 'public.client_profiles'::regclass) THEN
    ALTER TABLE public.client_profiles ADD CONSTRAINT client_profiles_client_number_min_check CHECK (client_number >= 1000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_business_folio_number_key' AND conrelid = 'public.appointments'::regclass) THEN
    ALTER TABLE public.appointments ADD CONSTRAINT appointments_business_folio_number_key UNIQUE (business_id, folio_number);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_folio_number_min_check' AND conrelid = 'public.appointments'::regclass) THEN
    ALTER TABLE public.appointments ADD CONSTRAINT appointments_folio_number_min_check CHECK (folio_number >= 1000);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.assign_client_profile_number()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_existing_num INTEGER;
  v_next INTEGER;
BEGIN
  IF NEW.business_id IS NULL THEN RETURN NEW; END IF;
  -- Prevent counter gaps on INSERT ... ON CONFLICT (business_id, client_phone) DO UPDATE
  SELECT cp.client_number INTO v_existing_num
  FROM public.client_profiles cp
  WHERE cp.business_id = NEW.business_id AND cp.client_phone = NEW.client_phone
  LIMIT 1;
  IF v_existing_num IS NOT NULL THEN
    NEW.client_number := v_existing_num;
    RETURN NEW;
  END IF;
  INSERT INTO public.business_folio_counters (business_id, next_client_number, next_appointment_number, updated_at)
  VALUES (NEW.business_id, 1001, 1000, NOW())
  ON CONFLICT (business_id) DO UPDATE
    SET next_client_number = public.business_folio_counters.next_client_number + 1, updated_at = NOW()
  RETURNING next_client_number - 1 INTO v_next;
  NEW.client_number := v_next;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.protect_client_profile_number()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() = 'service_role' THEN RETURN NEW; END IF;
  NEW.client_number := OLD.client_number;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.assign_appointment_folio()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_next INTEGER;
BEGIN
  IF NEW.business_id IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.business_folio_counters (business_id, next_client_number, next_appointment_number, updated_at)
  VALUES (NEW.business_id, 1000, 1001, NOW())
  ON CONFLICT (business_id) DO UPDATE
    SET next_appointment_number = public.business_folio_counters.next_appointment_number + 1, updated_at = NOW()
  RETURNING next_appointment_number - 1 INTO v_next;
  NEW.folio_number := v_next;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.protect_appointment_folio()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() = 'service_role' THEN RETURN NEW; END IF;
  NEW.folio_number := OLD.folio_number;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_assign_client_profile_number ON public.client_profiles;
CREATE TRIGGER trg_assign_client_profile_number BEFORE INSERT ON public.client_profiles FOR EACH ROW EXECUTE FUNCTION public.assign_client_profile_number();
DROP TRIGGER IF EXISTS trg_protect_client_profile_number ON public.client_profiles;
CREATE TRIGGER trg_protect_client_profile_number BEFORE UPDATE ON public.client_profiles FOR EACH ROW EXECUTE FUNCTION public.protect_client_profile_number();
DROP TRIGGER IF EXISTS trg_assign_appointment_folio ON public.appointments;
CREATE TRIGGER trg_assign_appointment_folio BEFORE INSERT ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.assign_appointment_folio();
DROP TRIGGER IF EXISTS trg_protect_appointment_folio ON public.appointments;
CREATE TRIGGER trg_protect_appointment_folio BEFORE UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.protect_appointment_folio();
