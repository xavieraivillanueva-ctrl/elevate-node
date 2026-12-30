-- Migration: client_auto_register_and_identity_link
-- Enables automatic client registration in client_profiles as soon as an authenticated
-- client opens a studio link, plus unified identity matching by user_id OR normalized
-- 10-digit phone (merging placeholder 'cuenta:...' rows seamlessly without duplicates).

ALTER TABLE public.client_profiles
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_client_profiles_biz_user
  ON public.client_profiles (business_id, user_id)
  WHERE user_id IS NOT NULL;

-- 1. RPC: Auto-register / link authenticated client to a business on visit
CREATE OR REPLACE FUNCTION public.register_client_for_business(
  p_business_id uuid,
  p_client_name text DEFAULT NULL::text,
  p_client_phone text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT;
  v_meta_name TEXT;
  v_meta_phone TEXT;
  v_name TEXT;
  v_raw_digits TEXT;
  v_norm_phone TEXT := NULL;
  v_placeholder TEXT;
  v_phone_row public.client_profiles%ROWTYPE;
  v_user_row public.client_profiles%ROWTYPE;
  v_out public.client_profiles%ROWTYPE;
  v_has_phone_row BOOLEAN := FALSE;
  v_has_user_row BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  IF p_business_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_business');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id = p_business_id
      AND b.archived_at IS NULL
      AND COALESCE(b.platform_suspended, false) = false
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'business_not_found');
  END IF;

  SELECT
    NULLIF(trim(COALESCE(u.email, '')), ''),
    NULLIF(trim(COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''),
    NULLIF(trim(COALESCE(u.raw_user_meta_data->>'phone', '')), '')
  INTO v_email, v_meta_name, v_meta_phone
  FROM auth.users u
  WHERE u.id = v_uid;

  v_name := COALESCE(
    NULLIF(trim(COALESCE(p_client_name, '')), ''),
    v_meta_name,
    NULLIF(split_part(COALESCE(v_email, ''), '@', 1), ''),
    'Clienta'
  );

  v_raw_digits := regexp_replace(
    COALESCE(NULLIF(trim(COALESCE(p_client_phone, '')), ''), COALESCE(v_meta_phone, '')),
    '\D', '', 'g'
  );
  IF length(v_raw_digits) >= 10 THEN
    v_norm_phone := right(v_raw_digits, 10);
  END IF;

  IF v_norm_phone IS NOT NULL THEN
    SELECT * INTO v_phone_row
    FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id
      AND cp.client_phone NOT LIKE 'cuenta:%'
      AND right(regexp_replace(COALESCE(cp.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone
    ORDER BY COALESCE(cp.is_existing_client, false) DESC, cp.updated_at DESC
    LIMIT 1;
    v_has_phone_row := FOUND;

    SELECT * INTO v_user_row
    FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id
      AND cp.user_id = v_uid
    ORDER BY (CASE WHEN cp.client_phone LIKE 'cuenta:%' THEN 1 ELSE 0 END) ASC, cp.updated_at DESC
    LIMIT 1;
    v_has_user_row := FOUND;

    IF v_has_phone_row AND v_has_user_row AND v_phone_row.id <> v_user_row.id THEN
      UPDATE public.client_profiles
      SET user_id = v_uid,
          client_phone = v_norm_phone,
          client_name = CASE WHEN length(trim(COALESCE(v_phone_row.client_name, ''))) > 0 THEN v_phone_row.client_name ELSE v_name END,
          client_email = COALESCE(v_email, v_phone_row.client_email),
          is_existing_client = (COALESCE(v_phone_row.is_existing_client, false) OR COALESCE(v_user_row.is_existing_client, false)),
          total_visits = GREATEST(COALESCE(v_phone_row.total_visits, 0), COALESCE(v_user_row.total_visits, 0)),
          last_visit_at = COALESCE(GREATEST(v_phone_row.last_visit_at, v_user_row.last_visit_at), v_phone_row.last_visit_at, v_user_row.last_visit_at),
          last_full_set_at = COALESCE(GREATEST(v_phone_row.last_full_set_at, v_user_row.last_full_set_at), v_phone_row.last_full_set_at, v_user_row.last_full_set_at),
          last_base_service_id = COALESCE(v_phone_row.last_base_service_id, v_user_row.last_base_service_id),
          technical_notes = CASE WHEN length(trim(COALESCE(v_phone_row.technical_notes, ''))) > 0 THEN v_phone_row.technical_notes ELSE COALESCE(v_user_row.technical_notes, '') END,
          updated_at = NOW()
      WHERE id = v_phone_row.id
      RETURNING * INTO v_out;

      IF v_user_row.client_phone LIKE 'cuenta:%' THEN
        DELETE FROM public.client_profiles WHERE id = v_user_row.id;
      END IF;
    ELSIF v_has_phone_row THEN
      UPDATE public.client_profiles
      SET user_id = COALESCE(v_phone_row.user_id, v_uid),
          client_phone = v_norm_phone,
          client_email = COALESCE(v_email, v_phone_row.client_email),
          updated_at = NOW()
      WHERE id = v_phone_row.id
      RETURNING * INTO v_out;
    ELSIF v_has_user_row THEN
      UPDATE public.client_profiles
      SET client_phone = v_norm_phone,
          client_name = CASE WHEN length(trim(COALESCE(v_name, ''))) > 0 THEN v_name ELSE v_user_row.client_name END,
          client_email = COALESCE(v_email, v_user_row.client_email),
          updated_at = NOW()
      WHERE id = v_user_row.id
      RETURNING * INTO v_out;
    ELSE
      INSERT INTO public.client_profiles (
        business_id, user_id, client_phone, client_name, client_email, is_existing_client
      ) VALUES (
        p_business_id, v_uid, v_norm_phone, v_name, v_email, false
      )
      ON CONFLICT (business_id, client_phone) DO UPDATE SET
        user_id = COALESCE(public.client_profiles.user_id, EXCLUDED.user_id),
        client_email = COALESCE(EXCLUDED.client_email, public.client_profiles.client_email),
        updated_at = NOW()
      RETURNING * INTO v_out;
    END IF;
  ELSE
    SELECT * INTO v_user_row
    FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id
      AND (
        cp.user_id = v_uid
        OR (v_email IS NOT NULL AND lower(trim(COALESCE(cp.client_email, ''))) = lower(v_email))
      )
    ORDER BY
      (CASE WHEN cp.user_id = v_uid THEN 0 ELSE 1 END) ASC,
      (CASE WHEN cp.client_phone NOT LIKE 'cuenta:%' THEN 0 ELSE 1 END) ASC,
      cp.updated_at DESC
    LIMIT 1;

    IF FOUND THEN
      UPDATE public.client_profiles
      SET user_id = COALESCE(v_user_row.user_id, v_uid),
          client_email = COALESCE(v_email, v_user_row.client_email),
          updated_at = NOW()
      WHERE id = v_user_row.id
      RETURNING * INTO v_out;
    ELSE
      v_placeholder := 'cuenta:' || left(replace(v_uid::text, '-', ''), 10);
      INSERT INTO public.client_profiles (
        business_id, user_id, client_phone, client_name, client_email, is_existing_client
      ) VALUES (
        p_business_id, v_uid, v_placeholder, v_name, v_email, false
      )
      ON CONFLICT (business_id, client_phone) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        client_name = CASE WHEN length(trim(COALESCE(EXCLUDED.client_name, ''))) > 0 THEN EXCLUDED.client_name ELSE public.client_profiles.client_name END,
        client_email = COALESCE(EXCLUDED.client_email, public.client_profiles.client_email),
        updated_at = NOW()
      RETURNING * INTO v_out;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_out.id,
    'client_number', v_out.client_number,
    'client_folio', 'CLI-' || v_out.client_number::text,
    'is_existing_client', COALESCE(v_out.is_existing_client, false),
    'client_phone', v_out.client_phone
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.register_client_for_business(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_client_for_business(uuid, text, text) TO authenticated, service_role;

-- 2. Trigger: Normalize phone to 10 digits, store user_id, and merge 'cuenta:...' placeholder rows
CREATE OR REPLACE FUNCTION public.sync_client_profile_from_appointment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_phone TEXT;
    v_digits TEXT;
    v_name TEXT;
    v_service_kind TEXT := 'base';
    v_parent_service_id UUID := NULL;
    v_effective_base_id UUID := NULL;
    v_is_full_set BOOLEAN := false;
    v_placeholder_row public.client_profiles%ROWTYPE;
    v_existing_phone_row public.client_profiles%ROWTYPE;
    v_has_placeholder BOOLEAN := false;
    v_has_phone_row BOOLEAN := false;
BEGIN
    v_phone := trim(COALESCE(NEW.client_phone, ''));
    v_digits := regexp_replace(v_phone, '\D', '', 'g');
    IF length(v_digits) >= 10 THEN
        v_phone := right(v_digits, 10);
    END IF;
    v_name  := trim(COALESCE(NEW.client_name, 'Clienta'));

    IF length(v_phone) = 0 OR NEW.business_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.user_id IS NOT NULL THEN
        SELECT * INTO v_placeholder_row
        FROM public.client_profiles cp
        WHERE cp.business_id = NEW.business_id
          AND cp.user_id = NEW.user_id
          AND cp.client_phone LIKE 'cuenta:%'
        LIMIT 1;
        v_has_placeholder := FOUND;

        IF v_has_placeholder THEN
            SELECT * INTO v_existing_phone_row
            FROM public.client_profiles cp
            WHERE cp.business_id = NEW.business_id
              AND cp.client_phone = v_phone
            LIMIT 1;
            v_has_phone_row := FOUND;

            IF v_has_phone_row THEN
                UPDATE public.client_profiles
                SET user_id = COALESCE(user_id, NEW.user_id),
                    is_existing_client = (COALESCE(is_existing_client, false) OR COALESCE(v_placeholder_row.is_existing_client, false)),
                    technical_notes = CASE WHEN length(trim(COALESCE(technical_notes, ''))) > 0 THEN technical_notes ELSE COALESCE(v_placeholder_row.technical_notes, '') END,
                    updated_at = NOW()
                WHERE id = v_existing_phone_row.id;

                DELETE FROM public.client_profiles WHERE id = v_placeholder_row.id;
            ELSE
                UPDATE public.client_profiles
                SET client_phone = v_phone,
                    client_name = CASE WHEN length(v_name) > 0 THEN v_name ELSE client_name END,
                    client_email = COALESCE(NULLIF(trim(COALESCE(NEW.client_email, '')), ''), client_email),
                    updated_at = NOW()
                WHERE id = v_placeholder_row.id;
            END IF;
        END IF;
    END IF;

    IF NEW.service_id IS NOT NULL THEN
        SELECT s.service_kind, s.parent_service_id
        INTO v_service_kind, v_parent_service_id
        FROM public.services s
        WHERE s.id = NEW.service_id;

        v_service_kind := COALESCE(v_service_kind, 'base');
        v_is_full_set := v_service_kind IN ('base', 'renewal');
        v_effective_base_id := CASE WHEN v_is_full_set THEN NEW.service_id ELSE v_parent_service_id END;
    END IF;

    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.client_profiles (
            business_id, user_id, client_phone, client_name, client_email,
            last_visit_at, total_visits,
            last_full_set_at, last_base_service_id, is_existing_client
        )
        VALUES (
            NEW.business_id,
            NEW.user_id,
            v_phone,
            v_name,
            NULLIF(trim(COALESCE(NEW.client_email, '')), ''),
            CASE WHEN NEW.status = 'completada' THEN NOW() ELSE NULL END,
            CASE WHEN NEW.status = 'completada' THEN 1 ELSE 0 END,
            CASE WHEN NEW.status = 'completada' AND v_is_full_set THEN NOW() ELSE NULL END,
            CASE WHEN NEW.status = 'completada' AND v_is_full_set THEN v_effective_base_id ELSE NULL END,
            CASE WHEN NEW.status = 'completada' THEN true ELSE false END
        )
        ON CONFLICT (business_id, client_phone) DO UPDATE SET
            user_id = COALESCE(NEW.user_id, public.client_profiles.user_id),
            client_name = CASE WHEN length(trim(EXCLUDED.client_name)) > 0 THEN EXCLUDED.client_name ELSE public.client_profiles.client_name END,
            client_email = COALESCE(EXCLUDED.client_email, public.client_profiles.client_email),
            total_visits = CASE WHEN NEW.status = 'completada' THEN public.client_profiles.total_visits + 1 ELSE public.client_profiles.total_visits END,
            last_visit_at = CASE WHEN NEW.status = 'completada' THEN NOW() ELSE public.client_profiles.last_visit_at END,
            last_full_set_at = CASE WHEN NEW.status = 'completada' AND v_is_full_set THEN NOW() ELSE public.client_profiles.last_full_set_at END,
            last_base_service_id = CASE WHEN NEW.status = 'completada' AND v_is_full_set THEN COALESCE(v_effective_base_id, public.client_profiles.last_base_service_id) ELSE public.client_profiles.last_base_service_id END,
            is_existing_client = CASE WHEN NEW.status = 'completada' THEN true ELSE public.client_profiles.is_existing_client END,
            updated_at = NOW();
    ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'completada' AND NEW.status = 'completada' THEN
        INSERT INTO public.client_profiles (
            business_id, user_id, client_phone, client_name, client_email,
            last_visit_at, total_visits,
            last_full_set_at, last_base_service_id, is_existing_client
        )
        VALUES (
            NEW.business_id,
            NEW.user_id,
            v_phone,
            v_name,
            NULLIF(trim(COALESCE(NEW.client_email, '')), ''),
            NOW(),
            1,
            CASE WHEN v_is_full_set THEN NOW() ELSE NULL END,
            CASE WHEN v_is_full_set THEN v_effective_base_id ELSE NULL END,
            true
        )
        ON CONFLICT (business_id, client_phone) DO UPDATE SET
            user_id = COALESCE(NEW.user_id, public.client_profiles.user_id),
            client_name = CASE WHEN length(trim(EXCLUDED.client_name)) > 0 THEN EXCLUDED.client_name ELSE public.client_profiles.client_name END,
            client_email = COALESCE(EXCLUDED.client_email, public.client_profiles.client_email),
            total_visits = public.client_profiles.total_visits + 1,
            last_visit_at = NOW(),
            last_full_set_at = CASE WHEN v_is_full_set THEN NOW() ELSE public.client_profiles.last_full_set_at END,
            last_base_service_id = CASE WHEN v_is_full_set THEN COALESCE(v_effective_base_id, public.client_profiles.last_base_service_id) ELSE public.client_profiles.last_base_service_id END,
            is_existing_client = true,
            updated_at = NOW();
    END IF;

    RETURN NEW;
END;
$function$;

-- 3. Eligibility check by normalized phone OR auth.uid()
CREATE OR REPLACE FUNCTION public.get_client_service_eligibility(
  p_business_id uuid,
  p_client_phone text DEFAULT NULL::text,
  p_base_service_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_digits TEXT;
    v_norm_phone TEXT := NULL;
    v_uid UUID := auth.uid();
    v_profile RECORD;
    v_renewal_days INT := 90;
    v_days_since INT := NULL;
    v_status TEXT := 'new_client';
BEGIN
    v_digits := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
    IF length(v_digits) >= 7 THEN
        v_norm_phone := right(v_digits, 10);
    END IF;

    IF p_business_id IS NULL OR (v_norm_phone IS NULL AND v_uid IS NULL) THEN
        RETURN jsonb_build_object(
            'status', 'new_client',
            'days_since_full_set', NULL,
            'last_full_set_at', NULL,
            'renewal_cycle_days', 90,
            'is_existing_client', false
        );
    END IF;

    IF p_base_service_id IS NOT NULL THEN
        SELECT COALESCE(s.renewal_cycle_days, 90)
        INTO v_renewal_days
        FROM public.services s
        WHERE s.id = p_base_service_id
          AND s.business_id = p_business_id;
        v_renewal_days := COALESCE(v_renewal_days, 90);
    END IF;

    SELECT
        cp.id,
        cp.last_full_set_at,
        cp.is_existing_client,
        cp.total_visits
    INTO v_profile
    FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id
      AND (
        (v_norm_phone IS NOT NULL AND cp.client_phone NOT LIKE 'cuenta:%' AND right(regexp_replace(COALESCE(cp.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone)
        OR (v_uid IS NOT NULL AND cp.user_id = v_uid)
      )
    ORDER BY
        COALESCE(cp.is_existing_client, false) DESC,
        (cp.last_full_set_at IS NOT NULL) DESC,
        cp.updated_at DESC
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'status', 'new_client',
            'days_since_full_set', NULL,
            'last_full_set_at', NULL,
            'renewal_cycle_days', v_renewal_days,
            'is_existing_client', false
        );
    END IF;

    IF v_profile.last_full_set_at IS NOT NULL THEN
        v_days_since := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_profile.last_full_set_at)) / 86400.0)::int);
        IF v_days_since >= v_renewal_days THEN
            v_status := 'renewal_required';
        ELSE
            v_status := 'eligible_retouch';
        END IF;
    ELSIF COALESCE(v_profile.is_existing_client, false) = true THEN
        v_status := 'eligible_retouch';
        v_days_since := NULL;
    ELSE
        v_status := 'new_client';
    END IF;

    RETURN jsonb_build_object(
        'status', v_status,
        'days_since_full_set', v_days_since,
        'last_full_set_at', v_profile.last_full_set_at,
        'renewal_cycle_days', v_renewal_days,
        'is_existing_client', COALESCE(v_profile.is_existing_client, false)
    );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_client_service_eligibility(uuid, text, uuid) TO anon, authenticated, service_role;

-- 4. Update booking RPCs to also recognize returning/frequent clients by user_id
CREATE OR REPLACE FUNCTION public.create_booking_spei_or_venue(
  p_business_id uuid,
  p_service_id uuid,
  p_specialist_id uuid,
  p_client_name text,
  p_client_phone text,
  p_client_email text,
  p_appointment_date date,
  p_time_slot text,
  p_payment_mode text,
  p_spei_option text DEFAULT 'deposit'::text,
  p_spei_receipt_url text DEFAULT NULL::text,
  p_manage_token uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_biz RECORD; v_svc RECORD; v_full_price NUMERIC(10,2); v_deposit_amt NUMERIC(10,2); v_remaining NUMERIC(10,2);
  v_clean_phone TEXT; v_norm_phone TEXT;
  v_hold_mins INT; v_hold_expires TIMESTAMPTZ := NULL; v_token UUID := COALESCE(p_manage_token, gen_random_uuid());
  v_duration INT; v_buffer INT; v_new_start_min INT; v_new_end_min INT; v_new_start_ts TIMESTAMPTZ; v_new_service_end_ts TIMESTAMPTZ;
  v_conflict BOOLEAN := false; v_pay_status TEXT; v_pay_method TEXT; v_spei_opt TEXT := CASE WHEN p_spei_option = 'full' THEN 'full' ELSE 'deposit' END;
  v_receipt TEXT := NULLIF(trim(COALESCE(p_spei_receipt_url, '')), ''); v_appt_id UUID; v_folio_number INTEGER; v_client_number INTEGER;
  v_resolved_specialist_id UUID := p_specialist_id; v_spec_schedule JSONB;
  v_is_retouch BOOLEAN := false; v_is_existing_client BOOLEAN := false;
  v_requires_deposit BOOLEAN := false; v_deposit_exempt BOOLEAN := false;
BEGIN
  IF length(trim(COALESCE(p_client_name, ''))) < 2 THEN RETURN jsonb_build_object('ok', false, 'error', 'Ingresa tu nombre completo.'); END IF;
  v_clean_phone := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) < 10 THEN RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un número de teléfono válido (mínimo 10 dígitos).'); END IF;
  v_norm_phone := right(v_clean_phone, 10);
  IF p_time_slot IS NULL OR p_time_slot !~ '^\d{2}:\d{2}$' OR p_appointment_date IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Fecha u horario inválido.'); END IF;
  IF v_receipt IS NOT NULL AND (v_receipt NOT LIKE 'https://%/storage/v1/object/public/elevate-media/spei-receipts/%' OR v_receipt ~* '(\.\.|[\s<>])') THEN RETURN jsonb_build_object('ok', false, 'error', 'URL de comprobante inválida.'); END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || p_appointment_date::text));

  SELECT * INTO v_biz FROM public.businesses
  WHERE id = p_business_id AND is_open = true AND archived_at IS NULL AND COALESCE(platform_suspended, false) = false;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'El negocio no está aceptando reservas en este momento.'); END IF;

  SELECT * INTO v_svc FROM public.services
  WHERE id = p_service_id AND business_id = p_business_id AND is_active = true;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'El servicio seleccionado ya no está disponible.'); END IF;

  IF p_specialist_id IS NOT NULL THEN
    SELECT ss.schedule_config INTO v_spec_schedule FROM public.staff_specialists ss
    WHERE ss.id = p_specialist_id AND ss.business_id = p_business_id AND COALESCE(ss.is_active, true) = true;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'La especialista seleccionada no pertenece a este negocio.'); END IF;
    IF public.is_specialist_available_at(v_spec_schedule, EXTRACT(DOW FROM p_appointment_date)::INT, p_time_slot::TIME) IS NOT TRUE THEN
      RETURN jsonb_build_object('ok', false, 'error', 'El especialista seleccionado no labora o está en descanso en este horario.');
    END IF;
  ELSIF COALESCE((v_biz.modules_enabled->>'multi_staff')::boolean, false) = true THEN
    BEGIN
      v_resolved_specialist_id := public.assign_available_specialist(p_business_id, p_appointment_date, p_time_slot::time);
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM = 'NO_STAFF_AVAILABLE_FOR_SLOT' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Todas las sillas configuradas se encuentran ocupadas o fuera de servicio para este horario.');
      ELSE
        RAISE;
      END IF;
    END;
  END IF;

  v_duration := COALESCE(v_svc.duration_minutes, 45); v_buffer := COALESCE(v_svc.buffer_minutes, 10);
  v_new_start_min := split_part(p_time_slot, ':', 1)::int * 60 + split_part(p_time_slot, ':', 2)::int;
  v_new_end_min := v_new_start_min + v_duration + v_buffer;
  v_new_start_ts := ((p_appointment_date::text || ' ' || p_time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
  v_new_service_end_ts := v_new_start_ts + make_interval(mins => v_duration);
  IF v_new_start_ts <= NOW() THEN RETURN jsonb_build_object('ok', false, 'error', 'El horario seleccionado ya pasó.'); END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
    WHERE o.business_id = p_business_id AND o.appointment_date = p_appointment_date AND o.status NOT IN ('cancelada', 'no_show')
      AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
      AND (v_resolved_specialist_id IS NULL OR o.specialist_id IS NULL OR o.specialist_id = v_resolved_specialist_id)
      AND o.time_slot ~ '^\d{2}:\d{2}$'
      AND (v_new_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
        AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_new_end_min)
  ) INTO v_conflict;
  IF v_conflict THEN RETURN jsonb_build_object('ok', false, 'error', 'Este horario acaba de ser apartado. Elige otro disponible.'); END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.blocked_slots bs
    WHERE bs.business_id = p_business_id AND (bs.specialist_id IS NULL OR v_resolved_specialist_id IS NULL OR bs.specialist_id = v_resolved_specialist_id)
      AND bs.start_at < v_new_service_end_ts AND bs.end_at > v_new_start_ts
  ) INTO v_conflict;
  IF v_conflict THEN RETURN jsonb_build_object('ok', false, 'error', 'Este horario está bloqueado por el negocio.'); END IF;

  v_is_retouch := COALESCE(v_svc.service_kind, 'base') IN ('retouch_2w', 'retouch_3w');
  SELECT EXISTS (
    SELECT 1 FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id
      AND (
        (cp.client_phone NOT LIKE 'cuenta:%' AND right(regexp_replace(COALESCE(cp.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone)
        OR (auth.uid() IS NOT NULL AND cp.user_id = auth.uid())
      )
      AND (COALESCE(cp.is_existing_client, false) = true OR COALESCE(cp.total_visits, 0) > 0 OR cp.last_full_set_at IS NOT NULL)
  ) INTO v_is_existing_client;
  v_requires_deposit := (COALESCE(v_biz.deposit_type, 'none') <> 'none' AND COALESCE(v_biz.deposit_value, 0) > 0);
  v_deposit_exempt := COALESCE(v_biz.deposit_new_clients_only, false) AND (v_is_retouch OR v_is_existing_client);

  v_full_price := GREATEST(0, COALESCE(v_svc.price, 0));
  IF p_payment_mode = 'venue' THEN
    IF NOT v_deposit_exempt AND (NOT COALESCE(v_biz.allow_pay_at_venue, false) OR v_requires_deposit) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', CASE
          WHEN COALESCE(v_biz.deposit_new_clients_only, false)
            THEN 'Las clientas nuevas requieren anticipo para apartar su primera cita.'
          ELSE 'Este negocio requiere anticipo para reservar.'
        END
      );
    END IF;
    v_pay_status := 'en_local'; v_pay_method := 'venue'; v_deposit_amt := 0; v_remaining := v_full_price;
  ELSIF p_payment_mode = 'spei_direct' THEN
    IF NOT COALESCE(v_biz.spei_enabled, false) OR length(regexp_replace(COALESCE(v_biz.spei_clabe, v_biz.clabe_payout, ''), '\D', '', 'g')) <> 18 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Transferencia SPEI no disponible hasta que el negocio configure su CLABE.');
    END IF;
    IF v_spei_opt = 'full' THEN v_deposit_amt := v_full_price;
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'fixed' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN v_deposit_amt := LEAST(v_full_price, ROUND(v_biz.deposit_value, 2));
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'percent' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN v_deposit_amt := ROUND((v_full_price * LEAST(100, GREATEST(0, v_biz.deposit_value))) / 100.0, 2);
    ELSE v_deposit_amt := v_full_price; END IF;
    IF v_deposit_amt <= 0 THEN v_deposit_amt := v_full_price; END IF;
    v_remaining := GREATEST(0, v_full_price - v_deposit_amt);
    v_hold_mins := GREATEST(15, LEAST(240, COALESCE(v_biz.spei_hold_minutes, 60)));
    v_hold_expires := CASE WHEN v_receipt IS NOT NULL THEN NOW() + interval '24 hours' ELSE NOW() + make_interval(mins => v_hold_mins) END;
    v_pay_status := 'pending_spei'; v_pay_method := 'spei_direct';
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Modalidad de pago no válida.');
  END IF;

  INSERT INTO public.appointments (
    business_id, service_id, specialist_id, user_id, client_name, client_phone, client_email,
    appointment_date, time_slot, total_price, deposit_paid_amount, service_fee_amount, remaining_balance,
    payment_method, payment_capture_mode, spei_payment_option, payment_status,
    spei_receipt_url, spei_hold_expires_at, status, manage_token
  ) VALUES (
    p_business_id, p_service_id, v_resolved_specialist_id, auth.uid(), trim(p_client_name), v_norm_phone,
    NULLIF(trim(COALESCE(p_client_email, '')), ''), p_appointment_date, p_time_slot, v_full_price,
    v_deposit_amt, 0, v_remaining, v_pay_method, 'none', v_spei_opt, v_pay_status,
    v_receipt, v_hold_expires, 'confirmada', v_token
  ) RETURNING id, folio_number INTO v_appt_id, v_folio_number;

  SELECT cp.client_number INTO v_client_number FROM public.client_profiles cp
  WHERE cp.business_id = p_business_id
    AND (
      (cp.client_phone NOT LIKE 'cuenta:%' AND right(regexp_replace(COALESCE(cp.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone)
      OR (auth.uid() IS NOT NULL AND cp.user_id = auth.uid())
    )
  ORDER BY cp.updated_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true, 'appointment_id', v_appt_id, 'manage_token', v_token,
    'folio_number', v_folio_number,
    'appointment_folio', CASE WHEN v_folio_number IS NOT NULL THEN ('RES-' || v_folio_number::text) ELSE NULL END,
    'client_number', v_client_number,
    'client_folio', CASE WHEN v_client_number IS NOT NULL THEN ('CLI-' || v_client_number::text) ELSE NULL END,
    'total_price', v_full_price, 'deposit_paid_amount', v_deposit_amt, 'remaining_balance', v_remaining, 'payment_status', v_pay_status,
    'deposit_exempt', v_deposit_exempt
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_group_booking_spei_or_venue(
  p_business_id uuid,
  p_organizer_name text,
  p_organizer_phone text,
  p_organizer_email text,
  p_appointment_date date,
  p_time_slot text,
  p_payment_mode text,
  p_guests jsonb,
  p_spei_option text DEFAULT 'deposit'::text,
  p_spei_receipt_url text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_biz RECORD; v_multi_staff BOOLEAN := FALSE; v_clean_phone TEXT; v_norm_phone TEXT; v_dow INT;
  v_base_start_min INT; v_base_start_ts TIMESTAMPTZ; v_guest_count INT; v_group_id UUID := gen_random_uuid();
  v_receipt TEXT := NULLIF(trim(COALESCE(p_spei_receipt_url, '')), '');
  v_spei_opt TEXT := CASE WHEN p_spei_option = 'full' THEN 'full' ELSE 'deposit' END;
  v_hold_mins INT; v_hold_expires TIMESTAMPTZ := NULL; v_pay_status TEXT; v_pay_method TEXT;
  v_total_price NUMERIC(10,2) := 0; v_group_deposit NUMERIC(10,2) := 0; v_deposit_left NUMERIC(10,2) := 0;
  v_cursor_min INT; v_client_number INT; v_item RECORD; v_svc RECORD;
  v_spec_id UUID; v_spec_name TEXT; v_spec_schedule JSONB;
  v_start_min INT; v_end_min INT; v_start_ts TIMESTAMPTZ; v_slot_text TEXT;
  v_duration INT; v_buffer INT; v_row_price NUMERIC(10,2); v_row_deposit NUMERIC(10,2); v_row_remaining NUMERIC(10,2);
  v_conflict BOOLEAN; v_appt_id UUID; v_token UUID; v_folio_number INT; v_results JSONB := '[]'::jsonb; v_guest_label TEXT;
  v_is_existing_client BOOLEAN := FALSE; v_requires_deposit BOOLEAN := FALSE; v_deposit_exempt BOOLEAN := FALSE;
BEGIN
  IF length(trim(COALESCE(p_organizer_name, ''))) < 2 THEN RETURN jsonb_build_object('ok', false, 'error', 'Ingresa tu nombre completo.'); END IF;
  v_clean_phone := regexp_replace(COALESCE(p_organizer_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) < 10 THEN RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un número de teléfono válido (mínimo 10 dígitos).'); END IF;
  v_norm_phone := right(v_clean_phone, 10);
  IF p_time_slot IS NULL OR p_time_slot !~ '^\d{2}:\d{2}$' OR p_appointment_date IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Fecha u horario inválido.'); END IF;
  IF v_receipt IS NOT NULL AND (v_receipt NOT LIKE 'https://%/storage/v1/object/public/elevate-media/spei-receipts/%' OR v_receipt ~* '(\.\.|[\s<>])') THEN RETURN jsonb_build_object('ok', false, 'error', 'URL de comprobante inválida.'); END IF;
  IF p_guests IS NULL OR jsonb_typeof(p_guests) <> 'array' THEN RETURN jsonb_build_object('ok', false, 'error', 'Debes indicar los invitados y servicios del grupo.'); END IF;
  v_guest_count := jsonb_array_length(p_guests);
  IF v_guest_count < 2 OR v_guest_count > 8 THEN RETURN jsonb_build_object('ok', false, 'error', 'Una cita de grupo debe incluir entre 2 y 8 personas.'); END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || p_appointment_date::text));
  SELECT * INTO v_biz FROM public.businesses WHERE id = p_business_id AND is_open = true AND archived_at IS NULL AND COALESCE(platform_suspended, false) = false;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'El negocio no está aceptando reservas en este momento.'); END IF;

  v_multi_staff := COALESCE((v_biz.modules_enabled->>'multi_staff')::boolean, false);
  v_dow := EXTRACT(DOW FROM p_appointment_date)::INT;
  v_base_start_min := split_part(p_time_slot, ':', 1)::int * 60 + split_part(p_time_slot, ':', 2)::int;
  v_base_start_ts := ((p_appointment_date::text || ' ' || p_time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
  IF v_base_start_ts <= NOW() THEN RETURN jsonb_build_object('ok', false, 'error', 'El horario seleccionado ya pasó.'); END IF;

  FOR v_item IN SELECT ord::INT AS idx, NULLIF(trim(COALESCE(elem->>'service_id', '')), '') AS service_id_txt FROM jsonb_array_elements(p_guests) WITH ORDINALITY AS t(elem, ord)
  LOOP
    IF v_item.service_id_txt IS NULL OR v_item.service_id_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', format('Selecciona un servicio válido para la persona %s.', v_item.idx));
    END IF;
    SELECT * INTO v_svc FROM public.services WHERE id = v_item.service_id_txt::uuid AND business_id = p_business_id AND is_active = true;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', format('El servicio de la persona %s ya no está disponible.', v_item.idx)); END IF;
    v_total_price := v_total_price + GREATEST(0, COALESCE(v_svc.price, 0));
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id
      AND (
        (cp.client_phone NOT LIKE 'cuenta:%' AND right(regexp_replace(COALESCE(cp.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone)
        OR (auth.uid() IS NOT NULL AND cp.user_id = auth.uid())
      )
      AND (COALESCE(cp.is_existing_client, false) = true OR COALESCE(cp.total_visits, 0) > 0 OR cp.last_full_set_at IS NOT NULL)
  ) INTO v_is_existing_client;
  v_requires_deposit := (COALESCE(v_biz.deposit_type, 'none') <> 'none' AND COALESCE(v_biz.deposit_value, 0) > 0);
  v_deposit_exempt := COALESCE(v_biz.deposit_new_clients_only, false) AND v_is_existing_client;

  IF p_payment_mode = 'venue' THEN
    IF NOT v_deposit_exempt AND (NOT COALESCE(v_biz.allow_pay_at_venue, false) OR v_requires_deposit) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'error', CASE
          WHEN COALESCE(v_biz.deposit_new_clients_only, false)
            THEN 'Las clientas nuevas requieren anticipo para apartar su primera cita.'
          ELSE 'Este negocio requiere anticipo para reservar.'
        END
      );
    END IF;
    v_pay_status := 'en_local'; v_pay_method := 'venue'; v_group_deposit := 0;
  ELSIF p_payment_mode = 'spei_direct' THEN
    IF NOT COALESCE(v_biz.spei_enabled, false) OR length(regexp_replace(COALESCE(v_biz.spei_clabe, v_biz.clabe_payout, ''), '\D', '', 'g')) <> 18 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Transferencia SPEI no disponible hasta que el negocio configure su CLABE.');
    END IF;
    IF v_spei_opt = 'full' THEN v_group_deposit := v_total_price;
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'fixed' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN v_group_deposit := LEAST(v_total_price, ROUND(v_biz.deposit_value, 2));
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'percent' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN v_group_deposit := ROUND((v_total_price * LEAST(100, GREATEST(0, v_biz.deposit_value))) / 100.0, 2);
    ELSE v_group_deposit := v_total_price; END IF;
    IF v_group_deposit <= 0 THEN v_group_deposit := v_total_price; END IF;
    v_hold_mins := GREATEST(15, LEAST(240, COALESCE(v_biz.spei_hold_minutes, 60)));
    v_hold_expires := CASE WHEN v_receipt IS NOT NULL THEN NOW() + interval '24 hours' ELSE NOW() + make_interval(mins => v_hold_mins) END;
    v_pay_status := 'pending_spei'; v_pay_method := 'spei_direct';
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Modalidad de pago no válida.');
  END IF;

  v_deposit_left := v_group_deposit;
  v_cursor_min := v_base_start_min;

  BEGIN
    FOR v_item IN
      SELECT ord::INT AS idx, NULLIF(trim(COALESCE(elem->>'guest_name', '')), '') AS guest_name,
        (elem->>'service_id')::uuid AS service_id,
        CASE WHEN NULLIF(trim(COALESCE(elem->>'specialist_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN (trim(elem->>'specialist_id'))::uuid ELSE NULL END AS specialist_id
      FROM jsonb_array_elements(p_guests) WITH ORDINALITY AS t(elem, ord)
      ORDER BY CASE WHEN v_multi_staff AND NULLIF(trim(COALESCE(elem->>'specialist_id', '')), '') IS NOT NULL THEN 0 ELSE 1 END, ord ASC
    LOOP
      SELECT * INTO v_svc FROM public.services WHERE id = v_item.service_id AND business_id = p_business_id AND is_active = true;
      v_duration := COALESCE(v_svc.duration_minutes, 45);
      v_buffer := COALESCE(v_svc.buffer_minutes, 10);
      v_row_price := GREATEST(0, COALESCE(v_svc.price, 0));
      v_guest_label := COALESCE(v_item.guest_name, CASE WHEN v_item.idx = 1 THEN trim(p_organizer_name) ELSE format('Invitado %s', v_item.idx) END);
      v_spec_id := NULL; v_spec_name := NULL;

      IF v_multi_staff THEN
        IF v_item.specialist_id IS NOT NULL THEN
          SELECT ss.id, ss.name, ss.schedule_config INTO v_spec_id, v_spec_name, v_spec_schedule
          FROM public.staff_specialists ss WHERE ss.id = v_item.specialist_id AND ss.business_id = p_business_id AND COALESCE(ss.is_active, true) = true;
          IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('El especialista elegido para %s no está disponible.', v_guest_label); END IF;
          v_start_min := v_base_start_min; v_end_min := v_start_min + v_duration + v_buffer;
          v_slot_text := lpad((v_start_min / 60)::text, 2, '0') || ':' || lpad((v_start_min % 60)::text, 2, '0');
          v_start_ts := ((p_appointment_date::text || ' ' || v_slot_text)::timestamp AT TIME ZONE 'America/Mexico_City');

          SELECT EXISTS (
            SELECT 1 FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = p_business_id AND o.appointment_date = p_appointment_date AND o.status NOT IN ('cancelada', 'no_show')
              AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
              AND o.specialist_id = v_spec_id AND o.time_slot ~ '^\d{2}:\d{2}$'
              AND v_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
              AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_end_min
          ) INTO v_conflict;

          IF v_conflict THEN
            SELECT MAX(split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
            INTO v_start_min FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = p_business_id AND o.booking_group_id = v_group_id AND o.specialist_id = v_spec_id AND o.time_slot ~ '^\d{2}:\d{2}$';
            IF v_start_min IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('%s no está disponible en ese horario. Elige otro horario o especialista.', v_spec_name); END IF;
            v_end_min := v_start_min + v_duration + v_buffer;
            IF v_end_min > 1440 THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay suficiente tiempo disponible en el día para este grupo.'; END IF;
            v_slot_text := lpad((v_start_min / 60)::text, 2, '0') || ':' || lpad((v_start_min % 60)::text, 2, '0');
            v_start_ts := ((p_appointment_date::text || ' ' || v_slot_text)::timestamp AT TIME ZONE 'America/Mexico_City');
          END IF;

          IF public.is_specialist_available_at(v_spec_schedule, v_dow, v_slot_text::TIME) IS NOT TRUE THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('%s no labora o está en descanso a las %s.', v_spec_name, v_slot_text);
          END IF;

          SELECT EXISTS (
            SELECT 1 FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = p_business_id AND o.appointment_date = p_appointment_date AND o.status NOT IN ('cancelada', 'no_show')
              AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
              AND o.specialist_id = v_spec_id AND o.time_slot ~ '^\d{2}:\d{2}$'
              AND v_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
              AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_end_min
          ) INTO v_conflict;
          IF v_conflict THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('%s no tiene espacio libre suficiente para tu grupo en ese horario.', v_spec_name); END IF;

          SELECT EXISTS (SELECT 1 FROM public.blocked_slots bs WHERE bs.business_id = p_business_id AND (bs.specialist_id IS NULL OR bs.specialist_id = v_spec_id) AND bs.start_at < (v_start_ts + make_interval(mins => v_duration)) AND bs.end_at > v_start_ts) INTO v_conflict;
          IF v_conflict THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('El horario seleccionado está bloqueado para %s.', v_spec_name); END IF;
        ELSE
          v_start_min := v_base_start_min; v_end_min := v_start_min + v_duration + v_buffer;
          IF v_end_min > 1440 THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay suficiente tiempo disponible en el día para este grupo.'; END IF;
          v_slot_text := p_time_slot; v_start_ts := v_base_start_ts;

          SELECT s.id, s.name INTO v_spec_id, v_spec_name
          FROM public.staff_specialists s
          LEFT JOIN (
            SELECT a.specialist_id, COUNT(*)::INT AS current_load FROM public.appointments a
            WHERE a.business_id = p_business_id AND a.appointment_date = p_appointment_date AND a.status NOT IN ('cancelada', 'no_show')
              AND (a.payment_status <> 'pending_spei' OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW()))
            GROUP BY a.specialist_id
          ) workload ON workload.specialist_id = s.id
          WHERE s.business_id = p_business_id AND COALESCE(s.is_active, TRUE) = TRUE
            AND public.is_specialist_available_at(s.schedule_config, v_dow, v_slot_text::TIME) = TRUE
            AND NOT EXISTS (
              SELECT 1 FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
              WHERE o.business_id = p_business_id AND o.appointment_date = p_appointment_date AND o.status NOT IN ('cancelada', 'no_show')
                AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
                AND (o.specialist_id IS NULL OR o.specialist_id = s.id) AND o.time_slot ~ '^\d{2}:\d{2}$'
                AND v_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
                AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_end_min
            )
            AND NOT EXISTS (SELECT 1 FROM public.blocked_slots bs WHERE bs.business_id = p_business_id AND (bs.specialist_id IS NULL OR bs.specialist_id = s.id) AND bs.start_at < (v_start_ts + make_interval(mins => v_duration)) AND bs.end_at > v_start_ts)
          ORDER BY COALESCE(workload.current_load, 0) ASC, s.created_at ASC, s.id ASC LIMIT 1;

          IF v_spec_id IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('No hay suficientes lugares disponibles en este horario para las %s personas de tu grupo. Elige otro horario.', v_guest_count);
          END IF;
        END IF;
      ELSE
        v_start_min := v_cursor_min; v_end_min := v_start_min + v_duration + v_buffer;
        IF v_end_min > 1440 THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay suficiente tiempo consecutivo disponible en este horario para todo tu grupo.'; END IF;
        v_slot_text := lpad((v_start_min / 60)::text, 2, '0') || ':' || lpad((v_start_min % 60)::text, 2, '0');
        v_start_ts := ((p_appointment_date::text || ' ' || v_slot_text)::timestamp AT TIME ZONE 'America/Mexico_City');

        IF v_item.specialist_id IS NOT NULL THEN
          SELECT ss.id, ss.name, ss.schedule_config INTO v_spec_id, v_spec_name, v_spec_schedule
          FROM public.staff_specialists ss WHERE ss.id = v_item.specialist_id AND ss.business_id = p_business_id AND COALESCE(ss.is_active, true) = true;
        ELSE
          SELECT ss.id, ss.name, ss.schedule_config INTO v_spec_id, v_spec_name, v_spec_schedule
          FROM public.staff_specialists ss WHERE ss.business_id = p_business_id AND COALESCE(ss.is_active, true) = true ORDER BY ss.created_at ASC LIMIT 1;
        END IF;

        IF v_spec_id IS NOT NULL AND public.is_specialist_available_at(v_spec_schedule, v_dow, v_slot_text::TIME) IS NOT TRUE THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('No hay disponibilidad consecutiva para tu grupo a las %s.', v_slot_text);
        END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
          WHERE o.business_id = p_business_id AND o.appointment_date = p_appointment_date AND o.status NOT IN ('cancelada', 'no_show')
            AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
            AND o.time_slot ~ '^\d{2}:\d{2}$'
            AND v_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
            AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_end_min
        ) INTO v_conflict;
        IF v_conflict THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay suficientes espacios consecutivos libres en este horario para tu grupo.'; END IF;

        SELECT EXISTS (SELECT 1 FROM public.blocked_slots bs WHERE bs.business_id = p_business_id AND (bs.specialist_id IS NULL OR v_spec_id IS NULL OR bs.specialist_id = v_spec_id) AND bs.start_at < (v_start_ts + make_interval(mins => v_duration)) AND bs.end_at > v_start_ts) INTO v_conflict;
        IF v_conflict THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Uno de los horarios consecutivos para tu grupo está bloqueado por el negocio.'; END IF;
        v_cursor_min := v_end_min;
      END IF;

      IF p_payment_mode = 'venue' THEN v_row_deposit := 0;
      ELSIF v_spei_opt = 'full' THEN v_row_deposit := v_row_price;
      ELSE v_row_deposit := LEAST(v_row_price, GREATEST(0, v_deposit_left)); v_deposit_left := GREATEST(0, v_deposit_left - v_row_deposit); END IF;
      v_row_remaining := GREATEST(0, v_row_price - v_row_deposit);
      v_token := gen_random_uuid();

      INSERT INTO public.appointments (
        business_id, service_id, specialist_id, user_id, client_name, client_phone, client_email,
        appointment_date, time_slot, total_price, deposit_paid_amount, service_fee_amount, remaining_balance,
        payment_method, payment_capture_mode, spei_payment_option, payment_status,
        spei_receipt_url, spei_hold_expires_at, status, manage_token, booking_group_id, group_size, guest_name
      ) VALUES (
        p_business_id, v_svc.id, v_spec_id, auth.uid(), trim(p_organizer_name), v_norm_phone, NULLIF(trim(COALESCE(p_organizer_email, '')), ''),
        p_appointment_date, v_slot_text, v_row_price, v_row_deposit, 0, v_row_remaining,
        v_pay_method, 'none', v_spei_opt, v_pay_status,
        v_receipt, v_hold_expires, 'confirmada', v_token, v_group_id, v_guest_count, v_guest_label
      ) RETURNING id, folio_number INTO v_appt_id, v_folio_number;

      v_results := v_results || jsonb_build_object(
        'appointment_id', v_appt_id, 'manage_token', v_token, 'folio_number', v_folio_number,
        'appointment_folio', CASE WHEN v_folio_number IS NOT NULL THEN ('RES-' || v_folio_number::text) ELSE NULL END,
        'guest_name', v_guest_label, 'service_id', v_svc.id, 'service_name', v_svc.name,
        'specialist_id', v_spec_id, 'specialist_name', COALESCE(v_spec_name, 'Especialista'),
        'time_slot', v_slot_text, 'price', v_row_price, 'deposit_paid_amount', v_row_deposit, 'remaining_balance', v_row_remaining
      );
    END LOOP;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;

  SELECT cp.client_number INTO v_client_number FROM public.client_profiles cp
  WHERE cp.business_id = p_business_id
    AND (
      (cp.client_phone NOT LIKE 'cuenta:%' AND right(regexp_replace(COALESCE(cp.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone)
      OR (auth.uid() IS NOT NULL AND cp.user_id = auth.uid())
    )
  ORDER BY cp.updated_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true, 'booking_group_id', v_group_id, 'group_size', v_guest_count,
    'scheduling_mode', CASE WHEN v_multi_staff THEN 'simultaneous' ELSE 'consecutive' END,
    'total_price', v_total_price, 'deposit_paid_amount', v_group_deposit,
    'remaining_balance', GREATEST(0, v_total_price - v_group_deposit),
    'payment_status', v_pay_status, 'client_number', v_client_number,
    'client_folio', CASE WHEN v_client_number IS NOT NULL THEN ('CLI-' || v_client_number::text) ELSE NULL END,
    'appointments', v_results,
    'deposit_exempt', v_deposit_exempt
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.create_booking_spei_or_venue(uuid, uuid, uuid, text, text, text, date, text, text, text, text, uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_group_booking_spei_or_venue(uuid, text, text, text, date, text, text, jsonb, text, text) TO anon, authenticated, service_role;

-- 5. Update client folios lookup to also match user_id
CREATE OR REPLACE FUNCTION public.get_my_b2c_client_folios()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid(); v_email TEXT; v_phone TEXT; v_rows JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN RETURN '[]'::jsonb; END IF;
  SELECT lower(NULLIF(trim(COALESCE(u.email, '')), '')), NULLIF(regexp_replace(COALESCE(u.raw_user_meta_data->>'phone', ''), '\D', '', 'g'), '')
  INTO v_email, v_phone FROM auth.users u WHERE u.id = v_uid;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'business_id', b.id, 'business_name', b.name, 'business_slug', b.slug,
    'client_number', cp.client_number, 'client_folio', ('CLI-' || cp.client_number::text), 'total_visits', cp.total_visits
  ) ORDER BY b.name ASC), '[]'::jsonb)
  INTO v_rows
  FROM public.client_profiles cp
  JOIN public.businesses b ON b.id = cp.business_id
  WHERE b.archived_at IS NULL
    AND (
      cp.user_id = v_uid
      OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.business_id = cp.business_id AND a.user_id = v_uid AND a.client_phone = cp.client_phone)
      OR (v_phone IS NOT NULL AND cp.client_phone NOT LIKE 'cuenta:%' AND right(regexp_replace(cp.client_phone, '\D', '', 'g'), 10) = right(v_phone, 10))
      OR (v_email IS NOT NULL AND lower(NULLIF(trim(COALESCE(cp.client_email, '')), '')) = v_email)
    );
  RETURN v_rows;
END;
$function$;
