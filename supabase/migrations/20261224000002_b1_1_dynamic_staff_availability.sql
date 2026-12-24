-- ==============================================================================
-- ORDEN EJECUTIVA B1.1 — ELEVATE NODE
-- Blindaje del Motor de Disponibilidad Multi-Staff:
-- Turnos, Descansos, Asignación Determinista y Cero Sobreventa en get_busy_slots
-- Base: Preserva 100% la firma de get_busy_slots y el comportamiento de Dary Lashes
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. FUNCIÓN AUXILIAR PURA: Evaluación de disponibilidad según schedule_config
--    Contrato JSONB canónico: claves "0".."6" (EXTRACT(DOW FROM p_date)::int)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_specialist_available_at(
    p_schedule_config JSONB,
    p_dow INT,
    p_slot TIME
)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_day_key TEXT := p_dow::TEXT;
    v_day_cfg JSONB;
    v_start TIME;
    v_end TIME;
    v_break RECORD;
BEGIN
    -- Fail-safe 1: Configuración ausente o vacía implica disponibilidad total de la silla
    IF p_schedule_config IS NULL OR p_schedule_config = '{}'::jsonb THEN
        RETURN TRUE;
    END IF;

    -- Fail-safe 2: Llave de día ausente en configuración parcial
    IF NOT (p_schedule_config ? v_day_key) THEN
        RETURN TRUE;
    END IF;

    v_day_cfg := p_schedule_config -> v_day_key;

    -- Validación de día operativo habilitado
    IF COALESCE((v_day_cfg->>'enabled')::BOOLEAN, FALSE) IS NOT TRUE THEN
        RETURN FALSE;
    END IF;

    -- Validación de ventana horaria general
    v_start := NULLIF(v_day_cfg->>'start', '')::TIME;
    v_end := NULLIF(v_day_cfg->>'end', '')::TIME;

    IF (v_start IS NOT NULL AND p_slot < v_start) OR (v_end IS NOT NULL AND p_slot >= v_end) THEN
        RETURN FALSE;
    END IF;

    -- Validación de intervalos de descanso (breaks)
    IF v_day_cfg ? 'breaks' AND jsonb_typeof(v_day_cfg->'breaks') = 'array' THEN
        FOR v_break IN
            SELECT
                NULLIF(b->>'start', '')::TIME AS break_start,
                NULLIF(b->>'end', '')::TIME AS break_end
            FROM jsonb_array_elements(v_day_cfg->'breaks') AS b
        LOOP
            IF v_break.break_start IS NOT NULL AND v_break.break_end IS NOT NULL
               AND p_slot >= v_break.break_start AND p_slot < v_break.break_end THEN
                RETURN FALSE;
            END IF;
        END LOOP;
    END IF;

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_specialist_available_at(JSONB, INT, TIME) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_specialist_available_at(JSONB, INT, TIME) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. RPC CANÓNICA get_busy_slots: Cálculo dinámico de capacidad efectiva
--    Preserva exactamente la firma TABLE(time_slot text, specialist_id uuid,
--    duration_minutes integer, buffer_minutes integer) usada por B2C, B2B y Edge.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_busy_slots(
    p_business_id uuid,
    p_date date,
    p_specialist_id uuid DEFAULT NULL::uuid
)
RETURNS TABLE(
    time_slot text,
    specialist_id uuid,
    duration_minutes integer,
    buffer_minutes integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_multi_staff BOOLEAN := FALSE;
    v_dow INT;
BEGIN
    SELECT COALESCE((b.modules_enabled->>'multi_staff')::boolean, FALSE)
    INTO v_multi_staff
    FROM public.businesses b
    WHERE b.id = p_business_id;

    v_dow := EXTRACT(DOW FROM p_date)::INT;

    -- CASO A: Consulta con especialista asignado específicamente
    IF p_specialist_id IS NOT NULL THEN
        RETURN QUERY
        SELECT
            a.time_slot,
            a.specialist_id,
            COALESCE(s.duration_minutes, 45) AS duration_minutes,
            COALESCE(s.buffer_minutes, 15) AS buffer_minutes
        FROM public.appointments a
        LEFT JOIN public.services s ON s.id = a.service_id
        WHERE a.business_id = p_business_id
          AND a.appointment_date = p_date
          AND a.status NOT IN ('cancelada', 'no_show')
          AND (
              a.payment_status <> 'pending_spei'
              OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
          )
          AND a.specialist_id = p_specialist_id
        UNION
        SELECT
            to_char(make_time(sl.slot_min / 60, sl.slot_min % 60, 0), 'HH24:MI') AS time_slot,
            p_specialist_id AS specialist_id,
            30 AS duration_minutes,
            0 AS buffer_minutes
        FROM generate_series(0, 1410, 30) AS sl(slot_min)
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.staff_specialists ss
            WHERE ss.id = p_specialist_id
              AND ss.business_id = p_business_id
              AND COALESCE(ss.is_active, TRUE) = TRUE
              AND public.is_specialist_available_at(
                  ss.schedule_config,
                  v_dow,
                  make_time(sl.slot_min / 60, sl.slot_min % 60, 0)
              ) = TRUE
        )
        ORDER BY 1;
        RETURN;
    END IF;

    -- CASO B: Consulta "Cualquier barbero disponible" con multi_staff = TRUE
    IF v_multi_staff IS TRUE THEN
        RETURN QUERY
        WITH operating_slots AS (
            SELECT
                gs.slot_min,
                make_time(gs.slot_min / 60, gs.slot_min % 60, 0) AS slot_time
            FROM generate_series(0, 1410, 30) AS gs(slot_min)
        ),
        active_staff AS (
            SELECT ss.id, ss.schedule_config
            FROM public.staff_specialists ss
            WHERE ss.business_id = p_business_id
              AND COALESCE(ss.is_active, TRUE) = TRUE
        ),
        active_appts AS (
            SELECT
                a.id,
                a.specialist_id,
                ((split_part(a.time_slot, ':', 1)::int) * 60 + (split_part(a.time_slot, ':', 2)::int)) AS start_m,
                ((split_part(a.time_slot, ':', 1)::int) * 60 + (split_part(a.time_slot, ':', 2)::int))
                    + COALESCE(s.duration_minutes, 45)
                    + COALESCE(s.buffer_minutes, 15) AS end_m
            FROM public.appointments a
            LEFT JOIN public.services s ON s.id = a.service_id
            WHERE a.business_id = p_business_id
              AND a.appointment_date = p_date
              AND a.status NOT IN ('cancelada', 'no_show')
              AND (
                  a.payment_status <> 'pending_spei'
                  OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
              )
              AND a.time_slot ~ '^\d{2}:\d{2}$'
        ),
        slot_metrics AS (
            SELECT
                os.slot_min,
                os.slot_time,
                (
                    SELECT COUNT(*)::INT
                    FROM active_staff s
                    WHERE public.is_specialist_available_at(s.schedule_config, v_dow, os.slot_time) = TRUE
                ) AS available_chairs,
                (
                    SELECT COUNT(DISTINCT COALESCE(aa.specialist_id, aa.id))::INT
                    FROM active_appts aa
                    WHERE os.slot_min >= aa.start_m
                      AND os.slot_min < aa.end_m
                      AND (
                          aa.specialist_id IS NULL
                          OR EXISTS (
                              SELECT 1
                              FROM active_staff s
                              WHERE s.id = aa.specialist_id
                                AND public.is_specialist_available_at(s.schedule_config, v_dow, os.slot_time) = TRUE
                          )
                      )
                ) AS booked_chairs
            FROM operating_slots os
        )
        SELECT
            to_char(sm.slot_time, 'HH24:MI') AS time_slot,
            NULL::uuid AS specialist_id,
            30 AS duration_minutes,
            0 AS buffer_minutes
        FROM slot_metrics sm
        WHERE sm.available_chairs = 0
           OR sm.booked_chairs >= sm.available_chairs
        ORDER BY sm.slot_min;
        RETURN;
    END IF;

    -- CASO C: Negocio tradicional / un solo especialista (Dary Lashes y multi_staff = FALSE)
    RETURN QUERY
    SELECT
        a.time_slot,
        a.specialist_id,
        COALESCE(s.duration_minutes, 45) AS duration_minutes,
        COALESCE(s.buffer_minutes, 15) AS buffer_minutes
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.business_id = p_business_id
      AND a.appointment_date = p_date
      AND a.status NOT IN ('cancelada', 'no_show')
      AND (
          a.payment_status <> 'pending_spei'
          OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
      )
    ORDER BY a.time_slot;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_busy_slots(UUID, DATE, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_busy_slots(UUID, DATE, UUID) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. RESOLUTOR ATÓMICO Y DETERMINISTA: assign_available_specialist
--    Asigna al especialista activo disponible con menor carga del día.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_available_specialist(
    p_business_id UUID,
    p_date DATE,
    p_slot TIME
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_dow INT;
    v_slot_min INT;
    v_slot_start_ts TIMESTAMPTZ;
    v_slot_end_ts TIMESTAMPTZ;
    v_chosen_id UUID;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || p_date::text));

    v_dow := EXTRACT(DOW FROM p_date)::INT;
    v_slot_min := EXTRACT(HOUR FROM p_slot)::INT * 60 + EXTRACT(MINUTE FROM p_slot)::INT;
    v_slot_start_ts := ((p_date::text || ' ' || to_char(p_slot, 'HH24:MI'))::timestamp AT TIME ZONE 'America/Mexico_City');
    v_slot_end_ts := v_slot_start_ts + interval '30 minutes';

    SELECT s.id
    INTO v_chosen_id
    FROM public.staff_specialists s
    LEFT JOIN (
        SELECT a.specialist_id, COUNT(*)::INT AS current_load
        FROM public.appointments a
        WHERE a.business_id = p_business_id
          AND a.appointment_date = p_date
          AND a.status NOT IN ('cancelada', 'no_show')
          AND (
              a.payment_status <> 'pending_spei'
              OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
          )
        GROUP BY a.specialist_id
    ) workload ON workload.specialist_id = s.id
    WHERE s.business_id = p_business_id
      AND COALESCE(s.is_active, TRUE) = TRUE
      AND public.is_specialist_available_at(s.schedule_config, v_dow, p_slot) = TRUE
      AND NOT EXISTS (
          SELECT 1
          FROM public.appointments existing
          LEFT JOIN public.services svc ON svc.id = existing.service_id
          WHERE existing.business_id = p_business_id
            AND existing.appointment_date = p_date
            AND existing.specialist_id = s.id
            AND existing.status NOT IN ('cancelada', 'no_show')
            AND (
                existing.payment_status <> 'pending_spei'
                OR (existing.spei_hold_expires_at IS NOT NULL AND existing.spei_hold_expires_at > NOW())
            )
            AND existing.time_slot ~ '^\d{2}:\d{2}$'
            AND v_slot_min >= (split_part(existing.time_slot, ':', 1)::int * 60 + split_part(existing.time_slot, ':', 2)::int)
            AND v_slot_min < (
                split_part(existing.time_slot, ':', 1)::int * 60
                + split_part(existing.time_slot, ':', 2)::int
                + COALESCE(svc.duration_minutes, 45)
                + COALESCE(svc.buffer_minutes, 15)
            )
      )
      AND NOT EXISTS (
          SELECT 1
          FROM public.blocked_slots bs
          WHERE bs.business_id = p_business_id
            AND (bs.specialist_id IS NULL OR bs.specialist_id = s.id)
            AND bs.start_at < v_slot_end_ts
            AND bs.end_at > v_slot_start_ts
      )
    ORDER BY COALESCE(workload.current_load, 0) ASC, s.created_at ASC, s.id ASC
    LIMIT 1;

    IF v_chosen_id IS NULL THEN
        RAISE EXCEPTION 'NO_STAFF_AVAILABLE_FOR_SLOT'
            USING HINT = 'Todas las sillas configuradas se encuentran ocupadas o fuera de servicio para este horario.';
    END IF;

    RETURN v_chosen_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_available_specialist(UUID, DATE, TIME) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.assign_available_specialist(UUID, DATE, TIME) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. INTEGRACIÓN EN create_booking_spei_or_venue
--    Valida turno del especialista y asigna automáticamente silla en multi_staff
--    Preserva intacto el flujo de Dary Lashes (multi_staff = false).
-- ------------------------------------------------------------------------------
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
  v_biz RECORD;
  v_svc RECORD;
  v_full_price NUMERIC(10,2);
  v_deposit_amt NUMERIC(10,2);
  v_remaining NUMERIC(10,2);
  v_clean_phone TEXT;
  v_hold_mins INT;
  v_hold_expires TIMESTAMPTZ := NULL;
  v_token UUID := COALESCE(p_manage_token, gen_random_uuid());
  v_duration INT;
  v_buffer INT;
  v_new_start_min INT;
  v_new_end_min INT;
  v_new_start_ts TIMESTAMPTZ;
  v_new_end_ts TIMESTAMPTZ;
  v_conflict BOOLEAN := false;
  v_pay_status TEXT;
  v_pay_method TEXT;
  v_spei_opt TEXT := CASE WHEN p_spei_option = 'full' THEN 'full' ELSE 'deposit' END;
  v_receipt TEXT := NULLIF(trim(COALESCE(p_spei_receipt_url, '')), '');
  v_appt_id UUID;
  v_resolved_specialist_id UUID := p_specialist_id;
  v_spec_schedule JSONB;
BEGIN
  IF length(trim(COALESCE(p_client_name, ''))) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ingresa tu nombre completo.');
  END IF;
  v_clean_phone := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) < 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un número de teléfono válido (mínimo 10 dígitos).');
  END IF;
  IF p_time_slot IS NULL OR p_time_slot !~ '^\d{2}:\d{2}$' OR p_appointment_date IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Fecha u horario inválido.');
  END IF;
  IF v_receipt IS NOT NULL AND (v_receipt NOT LIKE 'https://%/storage/v1/object/public/elevate-media/spei-receipts/%' OR v_receipt ~* '(\.\.|[\s<>])') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'URL de comprobante inválida.');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || p_appointment_date::text));

  SELECT * INTO v_biz
  FROM public.businesses
  WHERE id = p_business_id
    AND is_open = true
    AND archived_at IS NULL
    AND COALESCE(platform_suspended, false) = false;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El negocio no está aceptando reservas en este momento.');
  END IF;

  SELECT * INTO v_svc
  FROM public.services
  WHERE id = p_service_id AND business_id = p_business_id AND is_active = true;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El servicio seleccionado ya no está disponible.');
  END IF;

  IF p_specialist_id IS NOT NULL THEN
    SELECT ss.schedule_config
    INTO v_spec_schedule
    FROM public.staff_specialists ss
    WHERE ss.id = p_specialist_id
      AND ss.business_id = p_business_id
      AND COALESCE(ss.is_active, true) = true;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'La especialista seleccionada no pertenece a este negocio.');
    END IF;
    IF public.is_specialist_available_at(v_spec_schedule, EXTRACT(DOW FROM p_appointment_date)::INT, p_time_slot::TIME) IS NOT TRUE THEN
      RETURN jsonb_build_object('ok', false, 'error', 'El especialista seleccionado no labora o está en descanso en este horario.');
    END IF;
  ELSIF COALESCE((v_biz.modules_enabled->>'multi_staff')::boolean, false) = true THEN
    BEGIN
      v_resolved_specialist_id := public.assign_available_specialist(
        p_business_id,
        p_appointment_date,
        p_time_slot::time
      );
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM = 'NO_STAFF_AVAILABLE_FOR_SLOT' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Todas las sillas configuradas se encuentran ocupadas o fuera de servicio para este horario.');
      ELSE
        RAISE;
      END IF;
    END;
  END IF;

  v_duration := COALESCE(v_svc.duration_minutes, 45);
  v_buffer := COALESCE(v_svc.buffer_minutes, 10);
  v_new_start_min := split_part(p_time_slot, ':', 1)::int * 60 + split_part(p_time_slot, ':', 2)::int;
  v_new_end_min := v_new_start_min + v_duration + v_buffer;
  v_new_start_ts := ((p_appointment_date::text || ' ' || p_time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
  v_new_end_ts := v_new_start_ts + make_interval(mins => v_duration + v_buffer);
  IF v_new_start_ts <= NOW() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El horario seleccionado ya pasó.');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
    WHERE o.business_id = p_business_id
      AND o.appointment_date = p_appointment_date
      AND o.status NOT IN ('cancelada', 'no_show')
      AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
      AND (v_resolved_specialist_id IS NULL OR o.specialist_id IS NULL OR o.specialist_id = v_resolved_specialist_id)
      AND o.time_slot ~ '^\d{2}:\d{2}$'
      AND (
        v_new_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
        AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_new_end_min
      )
  ) INTO v_conflict;
  IF v_conflict THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este horario acaba de ser apartado. Elige otro disponible.');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.blocked_slots bs
    WHERE bs.business_id = p_business_id
      AND (bs.specialist_id IS NULL OR v_resolved_specialist_id IS NULL OR bs.specialist_id = v_resolved_specialist_id)
      AND bs.start_at < v_new_end_ts
      AND bs.end_at > v_new_start_ts
  ) INTO v_conflict;
  IF v_conflict THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este horario está bloqueado por el negocio.');
  END IF;

  v_full_price := GREATEST(0, COALESCE(v_svc.price, 0));
  IF p_payment_mode = 'venue' THEN
    IF NOT COALESCE(v_biz.allow_pay_at_venue, false) OR (COALESCE(v_biz.deposit_type, 'none') <> 'none' AND COALESCE(v_biz.deposit_value, 0) > 0) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Este negocio requiere anticipo para reservar.');
    END IF;
    v_pay_status := 'en_local';
    v_pay_method := 'card';
    v_deposit_amt := 0;
    v_remaining := v_full_price;
  ELSIF p_payment_mode = 'spei_direct' THEN
    IF NOT COALESCE(v_biz.spei_enabled, true) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Transferencia SPEI no habilitada para este negocio.');
    END IF;
    IF v_spei_opt = 'full' THEN
      v_deposit_amt := v_full_price;
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'fixed' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
      v_deposit_amt := LEAST(v_full_price, ROUND(v_biz.deposit_value, 2));
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'percent' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
      v_deposit_amt := ROUND((v_full_price * LEAST(100, GREATEST(0, v_biz.deposit_value))) / 100.0, 2);
    ELSE
      v_deposit_amt := v_full_price;
    END IF;
    IF v_deposit_amt <= 0 THEN
      v_deposit_amt := v_full_price;
    END IF;
    v_remaining := GREATEST(0, v_full_price - v_deposit_amt);
    v_hold_mins := GREATEST(15, LEAST(240, COALESCE(v_biz.spei_hold_minutes, 60)));
    v_hold_expires := CASE WHEN v_receipt IS NOT NULL THEN NOW() + interval '24 hours' ELSE NOW() + make_interval(mins => v_hold_mins) END;
    v_pay_status := 'pending_spei';
    v_pay_method := 'spei_direct';
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Modalidad de pago no válida.');
  END IF;

  INSERT INTO public.appointments (
    business_id, service_id, specialist_id, user_id, client_name, client_phone, client_email,
    appointment_date, time_slot, total_price, deposit_paid_amount, service_fee_amount, remaining_balance,
    payment_method, payment_capture_mode, spei_payment_option, payment_status,
    spei_receipt_url, spei_hold_expires_at, status, manage_token
  ) VALUES (
    p_business_id, p_service_id, v_resolved_specialist_id, auth.uid(), trim(p_client_name), trim(p_client_phone),
    NULLIF(trim(COALESCE(p_client_email, '')), ''), p_appointment_date, p_time_slot, v_full_price,
    v_deposit_amt, 0, v_remaining, v_pay_method, 'none', v_spei_opt, v_pay_status,
    v_receipt, v_hold_expires, 'confirmada', v_token
  ) RETURNING id INTO v_appt_id;

  RETURN jsonb_build_object(
    'ok', true,
    'appointment_id', v_appt_id,
    'manage_token', v_token,
    'total_price', v_full_price,
    'deposit_paid_amount', v_deposit_amt,
    'remaining_balance', v_remaining,
    'payment_status', v_pay_status
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_booking_spei_or_venue(uuid, uuid, uuid, text, text, text, date, text, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_booking_spei_or_venue(uuid, uuid, uuid, text, text, text, date, text, text, text, text, uuid) TO anon, authenticated, service_role;
