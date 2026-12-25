-- Migration #39: Bidirectional iCal (.ics) Calendar Sync (Option A)
-- Adds private external iCal import (Google Calendar, Outlook/Tec, Apple Calendar)
-- and private outbound .ics feed token per staff specialist.

-- 1. Columns on public.staff_specialists
ALTER TABLE public.staff_specialists
  ADD COLUMN IF NOT EXISTS external_ical_url TEXT,
  ADD COLUMN IF NOT EXISTS ical_sync_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ical_feed_token UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS ical_last_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ical_last_sync_status TEXT,
  ADD COLUMN IF NOT EXISTS ical_last_sync_error TEXT,
  ADD COLUMN IF NOT EXISTS ical_synced_events_count INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_specialists_ical_feed_token
  ON public.staff_specialists (ical_feed_token);

-- Strict column-level grants (C3.6 isolation: URL & feed token never readable by anon/authenticated directly)
REVOKE ALL (
  external_ical_url,
  ical_feed_token,
  ical_sync_enabled,
  ical_last_synced_at,
  ical_last_sync_status,
  ical_last_sync_error,
  ical_synced_events_count
) ON public.staff_specialists FROM PUBLIC, anon;

REVOKE ALL (
  external_ical_url,
  ical_feed_token
) ON public.staff_specialists FROM authenticated;

GRANT SELECT (
  ical_sync_enabled,
  ical_last_synced_at,
  ical_last_sync_status,
  ical_last_sync_error,
  ical_synced_events_count
) ON public.staff_specialists TO authenticated;

-- 2. Columns on public.blocked_slots
ALTER TABLE public.blocked_slots
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS external_uid TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.blocked_slots'::regclass
      AND conname = 'blocked_slots_source_check'
  ) THEN
    ALTER TABLE public.blocked_slots
      ADD CONSTRAINT blocked_slots_source_check
      CHECK (source IN ('manual', 'ical_sync'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_blocked_slots_ical_sync
  ON public.blocked_slots (specialist_id, source)
  WHERE source = 'ical_sync';

-- 3. Update public.get_busy_slots so Caso B (multi_staff = true, p_specialist_id IS NULL)
--    excludes specialists blocked in public.blocked_slots (manual OR ical_sync)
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
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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
                make_time(gs.slot_min / 60, gs.slot_min % 60, 0) AS slot_time,
                ((p_date::text || ' ' || to_char(make_time(gs.slot_min / 60, gs.slot_min % 60, 0), 'HH24:MI'))::timestamp AT TIME ZONE 'America/Mexico_City') AS slot_start_ts,
                (((p_date::text || ' ' || to_char(make_time(gs.slot_min / 60, gs.slot_min % 60, 0), 'HH24:MI'))::timestamp AT TIME ZONE 'America/Mexico_City') + interval '30 minutes') AS slot_end_ts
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
                      AND NOT EXISTS (
                          SELECT 1
                          FROM public.blocked_slots bs
                          WHERE bs.business_id = p_business_id
                            AND (bs.specialist_id IS NULL OR bs.specialist_id = s.id)
                            AND bs.start_at < os.slot_end_ts
                            AND bs.end_at > os.slot_start_ts
                      )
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
                                AND NOT EXISTS (
                                    SELECT 1
                                    FROM public.blocked_slots bs
                                    WHERE bs.business_id = p_business_id
                                      AND (bs.specialist_id IS NULL OR bs.specialist_id = s.id)
                                      AND bs.start_at < os.slot_end_ts
                                      AND bs.end_at > os.slot_start_ts
                                )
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

-- 4. RPC: get_staff_calendar_sync_settings (members / service_role only)
CREATE OR REPLACE FUNCTION public.get_staff_calendar_sync_settings(p_business_id uuid)
RETURNS TABLE(
  id uuid,
  external_ical_url text,
  ical_sync_enabled boolean,
  ical_feed_token uuid,
  ical_last_synced_at timestamptz,
  ical_last_sync_status text,
  ical_last_sync_error text,
  ical_synced_events_count integer
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF p_business_id IS NULL THEN
    RETURN;
  END IF;
  IF NOT (public.is_business_member(p_business_id) OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT
    s.id,
    s.external_ical_url,
    COALESCE(s.ical_sync_enabled, false) AS ical_sync_enabled,
    s.ical_feed_token,
    s.ical_last_synced_at,
    s.ical_last_sync_status,
    s.ical_last_sync_error,
    COALESCE(s.ical_synced_events_count, 0) AS ical_synced_events_count
  FROM public.staff_specialists s
  WHERE s.business_id = p_business_id;
END;
$function$;

-- 5. RPC: save_staff_calendar_sync (with SSRF validation & webcal normalization)
CREATE OR REPLACE FUNCTION public.save_staff_calendar_sync(
  p_staff_id uuid,
  p_external_ical_url text,
  p_enabled boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_business_id UUID;
  v_url TEXT;
  v_host TEXT;
BEGIN
  IF p_staff_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Especialista no válido.');
  END IF;

  SELECT business_id INTO v_business_id
  FROM public.staff_specialists
  WHERE id = p_staff_id;

  IF v_business_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Especialista no encontrado.');
  END IF;

  IF NOT (public.is_business_member(v_business_id) OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  v_url := NULLIF(trim(COALESCE(p_external_ical_url, '')), '');

  -- Empty URL disconnects and clears synced blocks
  IF v_url IS NULL THEN
    DELETE FROM public.blocked_slots
    WHERE specialist_id = p_staff_id
      AND source = 'ical_sync';

    UPDATE public.staff_specialists
    SET external_ical_url = NULL,
        ical_sync_enabled = false,
        ical_last_sync_status = NULL,
        ical_last_sync_error = NULL,
        ical_synced_events_count = 0
    WHERE id = p_staff_id;

    RETURN jsonb_build_object(
      'ok', true,
      'external_ical_url', NULL,
      'ical_sync_enabled', false
    );
  END IF;

  -- Normalize webcal:// or webcals:// to https://
  IF v_url ~* '^webcals?://' THEN
    v_url := regexp_replace(v_url, '^webcals?://', 'https://', 'i');
  END IF;

  -- Reject whitespace or control characters
  IF v_url ~ '[\s[:cntrl:]]' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La URL del calendario no debe contener espacios ni saltos de línea.');
  END IF;

  -- Require HTTPS
  IF v_url !~* '^https://' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo se permiten URLs seguras que inicien con https:// o webcal://.');
  END IF;

  -- Extract hostname and guard against SSRF / private addresses
  v_host := lower(split_part(split_part(regexp_replace(v_url, '^https://', '', 'i'), '/', 1), '?', 1));
  v_host := regexp_replace(v_host, ':\d+$', '');
  -- Strip optional userinfo (user@host)
  IF position('@' IN v_host) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La URL no debe contener credenciales embebidas.');
  END IF;
  -- Strip IPv6 brackets
  v_host := trim(both '[]' FROM v_host);

  IF v_host = ''
     OR v_host IN ('localhost', '0.0.0.0', '::1', 'metadata.google.internal')
     OR v_host ~ '\.(local|internal|localhost)$'
     OR v_host ~ '^127\.'
     OR v_host ~ '^10\.'
     OR v_host ~ '^192\.168\.'
     OR v_host ~ '^169\.254\.'
     OR v_host ~ '^172\.(1[6-9]|2[0-9]|3[0-1])\.'
     OR v_host ~ '^0\.'
     OR position(':' IN v_host) > 0
  THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El dominio o dirección IP de la URL no está permitido por seguridad.');
  END IF;

  -- If disabling sync, clear existing imported blocks so freed times return immediately
  IF NOT COALESCE(p_enabled, false) THEN
    DELETE FROM public.blocked_slots
    WHERE specialist_id = p_staff_id
      AND source = 'ical_sync';
  END IF;

  UPDATE public.staff_specialists
  SET external_ical_url = v_url,
      ical_sync_enabled = COALESCE(p_enabled, false),
      ical_synced_events_count = CASE WHEN COALESCE(p_enabled, false) THEN ical_synced_events_count ELSE 0 END,
      ical_last_sync_status = CASE WHEN COALESCE(p_enabled, false) THEN ical_last_sync_status ELSE NULL END,
      ical_last_sync_error = CASE WHEN COALESCE(p_enabled, false) THEN ical_last_sync_error ELSE NULL END
  WHERE id = p_staff_id;

  RETURN jsonb_build_object(
    'ok', true,
    'external_ical_url', v_url,
    'ical_sync_enabled', COALESCE(p_enabled, false)
  );
END;
$function$;

-- 6. RPC: rotate_staff_ical_feed_token
CREATE OR REPLACE FUNCTION public.rotate_staff_ical_feed_token(p_staff_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_business_id UUID;
  v_new_token UUID := gen_random_uuid();
BEGIN
  IF p_staff_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Especialista no válido.');
  END IF;

  SELECT business_id INTO v_business_id
  FROM public.staff_specialists
  WHERE id = p_staff_id;

  IF v_business_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Especialista no encontrado.');
  END IF;

  IF NOT (public.is_business_member(v_business_id) OR auth.role() = 'service_role') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  UPDATE public.staff_specialists
  SET ical_feed_token = v_new_token
  WHERE id = p_staff_id;

  RETURN jsonb_build_object('ok', true, 'ical_feed_token', v_new_token);
END;
$function$;

-- 7. Strict function grants
REVOKE EXECUTE ON FUNCTION public.get_staff_calendar_sync_settings(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_calendar_sync_settings(uuid) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.save_staff_calendar_sync(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_staff_calendar_sync(uuid, text, boolean) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.rotate_staff_ical_feed_token(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rotate_staff_ical_feed_token(uuid) TO authenticated, service_role;
