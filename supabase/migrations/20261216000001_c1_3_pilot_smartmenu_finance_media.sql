-- ==============================================================================
-- ORDEN EJECUTIVA C1.3 — ELEVATE NODE
-- MENÚ INTELIGENTE, MOTOR FINANCIERO ($215/$160), CHECK-IN B2B, REGLA 24H B2C,
-- MULTIMEDIA (20MB WEBP/VIDEO) Y MÓDULO DE PROMOCIONES
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. MOTOR FINANCIERO (PLAN FLEXIBLE / FIJO + PAGO A PLAZOS $2,500 MXN)
-- ------------------------------------------------------------------------------
ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS booking_fee_amount NUMERIC(10,2) NOT NULL DEFAULT 15.00
    CHECK (booking_fee_amount >= 0);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS booking_fee_payer TEXT NOT NULL DEFAULT 'client'
    CHECK (booking_fee_payer IN ('client', 'business'));

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS maintenance_plan TEXT NOT NULL DEFAULT 'flexible'
    CHECK (maintenance_plan IN ('flexible', 'fixed'));

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS maintenance_fee_per_booking NUMERIC(10,2) NOT NULL DEFAULT 15.00
    CHECK (maintenance_fee_per_booking >= 0);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS monthly_fixed_fee NUMERIC(10,2) NOT NULL DEFAULT 0.00
    CHECK (monthly_fixed_fee >= 0);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS setup_total_amount NUMERIC(10,2) NOT NULL DEFAULT 2500.00
    CHECK (setup_total_amount >= 0);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS setup_paid_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00
    CHECK (setup_paid_amount >= 0);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS setup_installment_per_booking NUMERIC(10,2) NOT NULL DEFAULT 25.00
    CHECK (setup_installment_per_booking >= 0);

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS service_fee_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS business_maintenance_fee NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS business_setup_installment NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS business_net_deposit NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS setup_installment_applied BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_status_check;
ALTER TABLE public.appointments
    ADD CONSTRAINT appointments_status_check
    CHECK (status IN ('confirmada', 'en_curso', 'completada', 'cancelada', 'no_show'));

-- ------------------------------------------------------------------------------
-- 2. ESQUEMA DEL MENÚ INTELIGENTE (BASE -> RETOQUES -> RENOVACIÓN 90 DÍAS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS service_kind TEXT NOT NULL DEFAULT 'base'
    CHECK (service_kind IN ('base', 'retouch_2w', 'retouch_3w', 'renewal'));

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS parent_service_id UUID REFERENCES public.services(id) ON DELETE CASCADE;

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS renewal_cycle_days INTEGER NOT NULL DEFAULT 90
    CHECK (renewal_cycle_days >= 1);

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS media_url TEXT;

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'image'
    CHECK (media_type IN ('image', 'video'));

CREATE INDEX IF NOT EXISTS idx_services_parent
    ON public.services (business_id, parent_service_id);

ALTER TABLE public.client_profiles
    ADD COLUMN IF NOT EXISTS last_full_set_at TIMESTAMPTZ;

ALTER TABLE public.client_profiles
    ADD COLUMN IF NOT EXISTS last_base_service_id UUID REFERENCES public.services(id) ON DELETE SET NULL;

ALTER TABLE public.client_profiles
    ADD COLUMN IF NOT EXISTS is_existing_client BOOLEAN NOT NULL DEFAULT false;

-- Actualizar trigger de sincronización hacia client_profiles para registrar aplicaciones base/renovación
CREATE OR REPLACE FUNCTION public.sync_client_profile_from_appointment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_phone TEXT;
    v_name TEXT;
    v_service_kind TEXT := 'base';
    v_parent_service_id UUID := NULL;
    v_effective_base_id UUID := NULL;
    v_is_full_set BOOLEAN := false;
BEGIN
    v_phone := trim(COALESCE(NEW.client_phone, ''));
    v_name  := trim(COALESCE(NEW.client_name, 'Clienta'));

    IF length(v_phone) = 0 OR NEW.business_id IS NULL THEN
        RETURN NEW;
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
            business_id, client_phone, client_name, client_email,
            last_visit_at, total_visits,
            last_full_set_at, last_base_service_id, is_existing_client
        )
        VALUES (
            NEW.business_id,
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
            business_id, client_phone, client_name, client_email,
            last_visit_at, total_visits,
            last_full_set_at, last_base_service_id, is_existing_client
        )
        VALUES (
            NEW.business_id,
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
$$;

-- RPC SECURITY DEFINER: Elegibilidad inteligente (new_client | eligible_retouch | renewal_required) sin exponer PII
CREATE OR REPLACE FUNCTION public.get_client_service_eligibility(
    p_business_id UUID,
    p_client_phone TEXT,
    p_base_service_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
    v_digits TEXT;
    v_norm_phone TEXT;
    v_profile RECORD;
    v_renewal_days INT := 90;
    v_days_since INT := NULL;
    v_status TEXT := 'new_client';
BEGIN
    v_digits := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
    IF length(v_digits) < 7 OR p_business_id IS NULL THEN
        RETURN jsonb_build_object(
            'status', 'new_client',
            'days_since_full_set', NULL,
            'last_full_set_at', NULL,
            'renewal_cycle_days', 90,
            'is_existing_client', false
        );
    END IF;

    v_norm_phone := right(v_digits, 10);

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
      AND right(regexp_replace(COALESCE(cp.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone
    ORDER BY cp.updated_at DESC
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
$$;

GRANT EXECUTE ON FUNCTION public.get_client_service_eligibility(UUID, TEXT, UUID) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. STORAGE MULTIMEDIA (20 MB + WEBP/VIDEO) Y MÓDULO DE PROMOCIONES
-- ------------------------------------------------------------------------------
UPDATE storage.buckets
SET
    file_size_limit = 20971520,
    allowed_mime_types = ARRAY[
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/gif',
        'image/svg+xml',
        'video/mp4',
        'video/webm'
    ]
WHERE id = 'elevate-media';

CREATE TABLE IF NOT EXISTS public.promotions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    promo_price NUMERIC(10,2),
    discount_label TEXT,
    media_url TEXT,
    media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
    valid_until DATE,
    is_active BOOLEAN NOT NULL DEFAULT true,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_promotions_business_active
    ON public.promotions (business_id, is_active, sort_order, created_at DESC);

ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "promotions_public_select" ON public.promotions;
CREATE POLICY "promotions_public_select" ON public.promotions
    FOR SELECT
    USING (is_active = true);

DROP POLICY IF EXISTS "promotions_owner_manage" ON public.promotions;
CREATE POLICY "promotions_owner_manage" ON public.promotions
    FOR ALL
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

GRANT SELECT ON public.promotions TO anon, authenticated;
GRANT ALL ON public.promotions TO authenticated, service_role;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'promotions'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.promotions;
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 4. RPC ATÓMICO DE PAGO A PLAZOS ($25/CITA HASTA $2,500 MXN)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_setup_installment(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
    v_biz RECORD;
    v_new_paid NUMERIC(10,2);
BEGIN
    SELECT id, business_id, business_setup_installment, setup_installment_applied, payment_status
    INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found');
    END IF;

    IF v_appt.setup_installment_applied THEN
        RETURN jsonb_build_object('ok', true, 'already_applied', true);
    END IF;

    IF COALESCE(v_appt.business_setup_installment, 0) <= 0 THEN
        UPDATE public.appointments
        SET setup_installment_applied = true
        WHERE id = v_appt.id;
        RETURN jsonb_build_object('ok', true, 'applied_amount', 0);
    END IF;

    SELECT id, setup_total_amount, setup_paid_amount
    INTO v_biz
    FROM public.businesses
    WHERE id = v_appt.business_id
    FOR UPDATE;

    v_new_paid := LEAST(
        COALESCE(v_biz.setup_total_amount, 2500.00),
        COALESCE(v_biz.setup_paid_amount, 0.00) + COALESCE(v_appt.business_setup_installment, 0.00)
    );

    UPDATE public.businesses
    SET setup_paid_amount = v_new_paid,
        updated_at = NOW()
    WHERE id = v_biz.id;

    UPDATE public.appointments
    SET setup_installment_applied = true
    WHERE id = v_appt.id;

    RETURN jsonb_build_object(
        'ok', true,
        'applied_amount', v_appt.business_setup_installment,
        'setup_paid_amount', v_new_paid,
        'setup_total_amount', v_biz.setup_total_amount
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_setup_installment(UUID) TO service_role;

-- ------------------------------------------------------------------------------
-- 5. MOTOR DE DISPONIBILIDAD Y AUTOGESTIÓN INTELIGENTE 24H B2C
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_busy_slots(
    p_business_id UUID,
    p_date DATE,
    p_specialist_id UUID DEFAULT NULL
)
RETURNS TABLE (
    time_slot TEXT,
    specialist_id UUID,
    duration_minutes INT,
    buffer_minutes INT
)
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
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
      AND (p_specialist_id IS NULL OR a.specialist_id = p_specialist_id OR a.specialist_id IS NULL);
$$;

GRANT EXECUTE ON FUNCTION public.get_busy_slots(UUID, DATE, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_appointment_by_token(p_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
    v_row RECORD;
    v_appt_ts TIMESTAMPTZ;
    v_window_hours INT;
    v_can_reschedule BOOLEAN := false;
    v_can_cancel BOOLEAN := false;
    v_deposit_forfeited BOOLEAN := false;
BEGIN
    SELECT
        a.id,
        a.business_id,
        a.service_id,
        a.specialist_id,
        a.client_name,
        a.client_phone,
        a.appointment_date,
        a.time_slot,
        a.total_price,
        a.deposit_paid_amount,
        a.service_fee_amount,
        a.remaining_balance,
        a.payment_status,
        a.status,
        a.manage_token,
        a.cancellation_reason,
        b.name AS business_name,
        b.slug AS business_slug,
        b.address AS business_address,
        b.working_hours,
        b.cancellation_window_hours,
        b.theme_config->>'whatsapp_phone' AS business_whatsapp,
        COALESCE(s.name, 'Servicio') AS service_name,
        COALESCE(s.duration_minutes, 45) AS duration_minutes,
        COALESCE(s.buffer_minutes, 15) AS buffer_minutes,
        COALESCE(st.name, 'Especialista') AS specialist_name
    INTO v_row
    FROM public.appointments a
    JOIN public.businesses b ON b.id = a.business_id
    LEFT JOIN public.services s ON s.id = a.service_id
    LEFT JOIN public.staff_specialists st ON st.id = a.specialist_id
    WHERE a.manage_token = p_token
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    v_window_hours := COALESCE(v_row.cancellation_window_hours, 24);
    v_appt_ts := ((v_row.appointment_date::text || ' ' || v_row.time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');

    IF v_row.status = 'confirmada' AND v_appt_ts > NOW() THEN
        v_can_cancel := true;
        v_can_reschedule := ((v_appt_ts - NOW()) >= make_interval(hours => v_window_hours));
        v_deposit_forfeited := NOT v_can_reschedule;
    END IF;

    RETURN jsonb_build_object(
        'id', v_row.id,
        'business_id', v_row.business_id,
        'service_id', v_row.service_id,
        'specialist_id', v_row.specialist_id,
        'client_name', v_row.client_name,
        'client_phone', v_row.client_phone,
        'appointment_date', v_row.appointment_date,
        'time_slot', v_row.time_slot,
        'total_price', v_row.total_price,
        'deposit_paid_amount', v_row.deposit_paid_amount,
        'service_fee_amount', COALESCE(v_row.service_fee_amount, 0),
        'remaining_balance', v_row.remaining_balance,
        'payment_status', v_row.payment_status,
        'status', v_row.status,
        'manage_token', v_row.manage_token,
        'cancellation_reason', v_row.cancellation_reason,
        'business_name', v_row.business_name,
        'business_slug', v_row.business_slug,
        'business_address', v_row.business_address,
        'working_hours', v_row.working_hours,
        'cancellation_window_hours', v_window_hours,
        'business_whatsapp', v_row.business_whatsapp,
        'service_name', v_row.service_name,
        'duration_minutes', v_row.duration_minutes,
        'buffer_minutes', v_row.buffer_minutes,
        'specialist_name', v_row.specialist_name,
        'can_reschedule', v_can_reschedule,
        'can_cancel', v_can_cancel,
        'deposit_forfeited_on_late_cancel', v_deposit_forfeited,
        'can_self_manage', (v_can_reschedule OR v_can_cancel)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_appointment_by_token(UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.manage_appointment_by_token(
    p_token UUID,
    p_action TEXT,
    p_new_date DATE DEFAULT NULL,
    p_new_time TEXT DEFAULT NULL,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
    v_window_hours INT;
    v_appt_ts TIMESTAMPTZ;
    v_duration INT;
    v_buffer INT;
    v_new_start_min INT;
    v_new_end_min INT;
    v_new_start_ts TIMESTAMPTZ;
    v_new_end_ts TIMESTAMPTZ;
    v_conflict BOOLEAN;
    v_is_late BOOLEAN;
BEGIN
    SELECT
        a.*,
        b.cancellation_window_hours,
        COALESCE(s.duration_minutes, 45) AS svc_duration,
        COALESCE(s.buffer_minutes, 15) AS svc_buffer
    INTO v_appt
    FROM public.appointments a
    JOIN public.businesses b ON b.id = a.business_id
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.manage_token = p_token
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF v_appt.status <> 'confirmada' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_status', 'status', v_appt.status);
    END IF;

    v_window_hours := COALESCE(v_appt.cancellation_window_hours, 24);
    v_appt_ts := ((v_appt.appointment_date::text || ' ' || v_appt.time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
    v_is_late := (v_appt_ts - NOW()) < make_interval(hours => v_window_hours);

    IF p_action = 'cancel' THEN
        IF v_appt_ts <= NOW() THEN
            RETURN jsonb_build_object('ok', false, 'error', 'appointment_already_started');
        END IF;

        UPDATE public.appointments
        SET
            status = 'cancelada',
            cancellation_reason = COALESCE(
                NULLIF(trim(p_reason), ''),
                CASE WHEN v_is_late THEN 'late_cancel_client' ELSE 'Cancelada por clienta' END
            )
        WHERE id = v_appt.id;

        RETURN jsonb_build_object(
            'ok', true,
            'action', 'cancel',
            'status', 'cancelada',
            'late_cancel', v_is_late,
            'deposit_forfeited', v_is_late
        );
    ELSIF p_action = 'reschedule' THEN
        IF v_is_late THEN
            RETURN jsonb_build_object(
                'ok', false,
                'error', 'reschedule_window_expired',
                'cancellation_window_hours', v_window_hours
            );
        END IF;

        IF p_new_date IS NULL OR p_new_time IS NULL OR p_new_time !~ '^\d{2}:\d{2}$' THEN
            RETURN jsonb_build_object('ok', false, 'error', 'missing_new_slot');
        END IF;

        v_duration := v_appt.svc_duration;
        v_buffer := v_appt.svc_buffer;
        v_new_start_min := split_part(p_new_time, ':', 1)::int * 60 + split_part(p_new_time, ':', 2)::int;
        v_new_end_min := v_new_start_min + v_duration + v_buffer;

        v_new_start_ts := ((p_new_date::text || ' ' || p_new_time)::timestamp AT TIME ZONE 'America/Mexico_City');
        IF v_new_start_ts <= NOW() THEN
            RETURN jsonb_build_object('ok', false, 'error', 'slot_in_past');
        END IF;
        v_new_end_ts := v_new_start_ts + make_interval(mins => v_duration + v_buffer);

        SELECT EXISTS (
            SELECT 1
            FROM public.appointments o
            LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = v_appt.business_id
              AND o.id <> v_appt.id
              AND o.appointment_date = p_new_date
              AND o.status NOT IN ('cancelada', 'no_show')
              AND (v_appt.specialist_id IS NULL OR o.specialist_id IS NULL OR o.specialist_id = v_appt.specialist_id)
              AND o.time_slot ~ '^\d{2}:\d{2}$'
              AND (
                  v_new_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 15))
                  AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_new_end_min
              )
        ) INTO v_conflict;

        IF v_conflict THEN
            RETURN jsonb_build_object('ok', false, 'error', 'slot_unavailable');
        END IF;

        SELECT EXISTS (
            SELECT 1
            FROM public.blocked_slots bs
            WHERE bs.business_id = v_appt.business_id
              AND (bs.specialist_id IS NULL OR v_appt.specialist_id IS NULL OR bs.specialist_id = v_appt.specialist_id)
              AND bs.start_at < v_new_end_ts
              AND bs.end_at > v_new_start_ts
        ) INTO v_conflict;

        IF v_conflict THEN
            RETURN jsonb_build_object('ok', false, 'error', 'slot_unavailable');
        END IF;

        UPDATE public.appointments
        SET
            appointment_date = p_new_date,
            time_slot = p_new_time,
            reminder_24h_sent = false,
            reminder_2h_sent = false
        WHERE id = v_appt.id;

        RETURN jsonb_build_object(
            'ok', true,
            'action', 'reschedule',
            'appointment_date', p_new_date,
            'time_slot', p_new_time
        );
    ELSE
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.manage_appointment_by_token(UUID, TEXT, DATE, TEXT, TEXT) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 6. RPC OPERACIONES B2B: REAGENDADO POR EL SOCIO SIN RESTRICCIÓN DE 24H
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.b2b_reschedule_appointment(
    p_appointment_id UUID,
    p_new_date DATE,
    p_new_time TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
    v_duration INT;
    v_buffer INT;
    v_new_start_min INT;
    v_new_end_min INT;
    v_new_start_ts TIMESTAMPTZ;
    v_new_end_ts TIMESTAMPTZ;
    v_conflict BOOLEAN;
BEGIN
    SELECT
        a.*,
        COALESCE(s.duration_minutes, 45) AS svc_duration,
        COALESCE(s.buffer_minutes, 15) AS svc_buffer
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.id = p_appointment_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF NOT (public.is_business_member(v_appt.business_id) OR current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;

    IF p_new_date IS NULL OR p_new_time IS NULL OR p_new_time !~ '^\d{2}:\d{2}$' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_slot');
    END IF;

    v_duration := v_appt.svc_duration;
    v_buffer := v_appt.svc_buffer;
    v_new_start_min := split_part(p_new_time, ':', 1)::int * 60 + split_part(p_new_time, ':', 2)::int;
    v_new_end_min := v_new_start_min + v_duration + v_buffer;
    v_new_start_ts := ((p_new_date::text || ' ' || p_new_time)::timestamp AT TIME ZONE 'America/Mexico_City');
    v_new_end_ts := v_new_start_ts + make_interval(mins => v_duration + v_buffer);

    SELECT EXISTS (
        SELECT 1
        FROM public.appointments o
        LEFT JOIN public.services os ON os.id = o.service_id
        WHERE o.business_id = v_appt.business_id
          AND o.id <> v_appt.id
          AND o.appointment_date = p_new_date
          AND o.status NOT IN ('cancelada', 'no_show')
          AND (v_appt.specialist_id IS NULL OR o.specialist_id IS NULL OR o.specialist_id = v_appt.specialist_id)
          AND o.time_slot ~ '^\d{2}:\d{2}$'
          AND (
              v_new_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 15))
              AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_new_end_min
          )
    ) INTO v_conflict;

    IF v_conflict THEN
        RETURN jsonb_build_object('ok', false, 'error', 'slot_unavailable');
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM public.blocked_slots bs
        WHERE bs.business_id = v_appt.business_id
          AND (bs.specialist_id IS NULL OR v_appt.specialist_id IS NULL OR bs.specialist_id = v_appt.specialist_id)
          AND bs.start_at < v_new_end_ts
          AND bs.end_at > v_new_start_ts
    ) INTO v_conflict;

    IF v_conflict THEN
        RETURN jsonb_build_object('ok', false, 'error', 'slot_unavailable');
    END IF;

    UPDATE public.appointments
    SET
        appointment_date = p_new_date,
        time_slot = p_new_time,
        status = CASE WHEN status = 'cancelada' THEN 'confirmada' ELSE status END,
        reminder_24h_sent = false,
        reminder_2h_sent = false
    WHERE id = v_appt.id;

    RETURN jsonb_build_object('ok', true, 'appointment_date', p_new_date, 'time_slot', p_new_time);
END;
$$;

GRANT EXECUTE ON FUNCTION public.b2b_reschedule_appointment(UUID, DATE, TEXT) TO authenticated;

-- ------------------------------------------------------------------------------
-- 7. ANALÍTICA REAL DEL NEGOCIO ACTUALIZADA (MOTOR $215 / $160 / $185 + NO-SHOW)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_business_analytics(
    p_business_id UUID,
    p_days INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
    v_days INT := GREATEST(1, COALESCE(p_days, 30));
    v_start_date DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date - v_days;
    v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
    v_biz RECORD;
    v_total_revenue NUMERIC(12,2) := 0;
    v_today_revenue NUMERIC(12,2) := 0;
    v_stripe_revenue NUMERIC(12,2) := 0;
    v_venue_revenue NUMERIC(12,2) := 0;
    v_deposits_received NUMERIC(12,2) := 0;
    v_remaining_receivable NUMERIC(12,2) := 0;
    v_total_service_fees NUMERIC(12,2) := 0;
    v_total_maintenance_fees NUMERIC(12,2) := 0;
    v_total_setup_installments NUMERIC(12,2) := 0;
    v_net_business_deposits NUMERIC(12,2) := 0;
    v_total_appts INT := 0;
    v_today_appts INT := 0;
    v_confirmed INT := 0;
    v_in_progress INT := 0;
    v_completed INT := 0;
    v_cancelled INT := 0;
    v_no_show INT := 0;
    v_avg_ticket NUMERIC(12,2) := 0;
    v_staff_count INT := 1;
    v_today_booked_mins INT := 0;
    v_occupancy_rate NUMERIC(5,2) := 0;
    v_total_clients INT := 0;
    v_repeat_clients INT := 0;
    v_retention_rate NUMERIC(5,2) := 0;
    v_low_stock_count INT := 0;
    v_setup_total NUMERIC(10,2) := 2500;
    v_setup_paid NUMERIC(10,2) := 0;
    v_setup_pct NUMERIC(5,2) := 0;
    v_maint_fee NUMERIC(10,2) := 15;
    v_setup_inst NUMERIC(10,2) := 25;
    v_current_net_per_deposit NUMERIC(10,2) := 160;
BEGIN
    IF NOT (public.is_business_member(p_business_id) OR current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT
        deposit_type, deposit_value,
        maintenance_plan, maintenance_fee_per_booking,
        setup_total_amount, setup_paid_amount, setup_installment_per_booking
    INTO v_biz
    FROM public.businesses
    WHERE id = p_business_id;

    v_setup_total := COALESCE(v_biz.setup_total_amount, 2500.00);
    v_setup_paid := COALESCE(v_biz.setup_paid_amount, 0.00);
    IF v_setup_total > 0 THEN
        v_setup_pct := LEAST(100, ROUND((v_setup_paid / v_setup_total) * 100.0, 1));
    ELSE
        v_setup_pct := 100;
    END IF;

    v_maint_fee := CASE WHEN COALESCE(v_biz.maintenance_plan, 'flexible') = 'flexible'
                        THEN COALESCE(v_biz.maintenance_fee_per_booking, 15.00)
                        ELSE 0 END;
    v_setup_inst := CASE WHEN GREATEST(v_setup_total - v_setup_paid, 0) > 0
                         THEN LEAST(COALESCE(v_biz.setup_installment_per_booking, 25.00), GREATEST(v_setup_total - v_setup_paid, 0))
                         ELSE 0 END;

    IF COALESCE(v_biz.deposit_type, 'none') = 'fixed' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
        v_current_net_per_deposit := GREATEST(v_biz.deposit_value - v_maint_fee - v_setup_inst, 0);
    ELSE
        v_current_net_per_deposit := 0;
    END IF;

    SELECT
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.appointment_date = v_today AND a.status NOT IN ('cancelada', 'no_show') THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' AND a.payment_status = 'pagado' THEN a.deposit_paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status NOT IN ('cancelada', 'no_show') AND a.payment_status IN ('en_local', 'pendiente') THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status = 'pagado' THEN a.deposit_paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status IN ('confirmada', 'en_curso') THEN a.remaining_balance ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status = 'pagado' THEN a.service_fee_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status = 'pagado' THEN a.business_maintenance_fee ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status = 'pagado' THEN a.business_setup_installment ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status = 'pagado' THEN a.business_net_deposit ELSE 0 END), 0),
        COUNT(*)::int,
        COUNT(*) FILTER (WHERE a.appointment_date = v_today AND a.status NOT IN ('cancelada', 'no_show'))::int,
        COUNT(*) FILTER (WHERE a.status = 'confirmada')::int,
        COUNT(*) FILTER (WHERE a.status = 'en_curso')::int,
        COUNT(*) FILTER (WHERE a.status = 'completada')::int,
        COUNT(*) FILTER (WHERE a.status = 'cancelada')::int,
        COUNT(*) FILTER (WHERE a.status = 'no_show')::int,
        COALESCE(AVG(CASE WHEN a.status NOT IN ('cancelada', 'no_show') THEN a.total_price END), 0)
    INTO
        v_total_revenue,
        v_today_revenue,
        v_stripe_revenue,
        v_venue_revenue,
        v_deposits_received,
        v_remaining_receivable,
        v_total_service_fees,
        v_total_maintenance_fees,
        v_total_setup_installments,
        v_net_business_deposits,
        v_total_appts,
        v_today_appts,
        v_confirmed,
        v_in_progress,
        v_completed,
        v_cancelled,
        v_no_show,
        v_avg_ticket
    FROM public.appointments a
    WHERE a.business_id = p_business_id
      AND a.appointment_date >= v_start_date;

    SELECT GREATEST(1, COUNT(*)::int)
    INTO v_staff_count
    FROM public.staff_specialists st
    WHERE st.business_id = p_business_id;

    SELECT COALESCE(SUM(COALESCE(s.duration_minutes, 45)), 0)::int
    INTO v_today_booked_mins
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.business_id = p_business_id
      AND a.appointment_date = v_today
      AND a.status NOT IN ('cancelada', 'no_show');

    v_occupancy_rate := LEAST(100, ROUND((v_today_booked_mins::numeric / (v_staff_count * 480.0)) * 100.0, 1));

    SELECT
        COUNT(*)::int,
        COUNT(*) FILTER (WHERE cp.total_visits >= 2)::int
    INTO v_total_clients, v_repeat_clients
    FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id;

    IF v_total_clients > 0 THEN
        v_retention_rate := ROUND((v_repeat_clients::numeric / v_total_clients::numeric) * 100.0, 1);
    END IF;

    SELECT COUNT(*)::int
    INTO v_low_stock_count
    FROM public.inventory_stock i
    WHERE i.business_id = p_business_id
      AND i.current_stock <= i.min_stock;

    RETURN jsonb_build_object(
        'period_days', v_days,
        'total_revenue', ROUND(v_total_revenue, 2),
        'today_revenue', ROUND(v_today_revenue, 2),
        'stripe_revenue', ROUND(v_stripe_revenue, 2),
        'venue_revenue', ROUND(v_venue_revenue, 2),
        'deposits_received', ROUND(v_deposits_received, 2),
        'gross_deposits', ROUND(v_deposits_received, 2),
        'remaining_receivable', ROUND(v_remaining_receivable, 2),
        'total_service_fees', ROUND(v_total_service_fees, 2),
        'total_maintenance_fees', ROUND(v_total_maintenance_fees, 2),
        'total_setup_installments', ROUND(v_total_setup_installments, 2),
        'net_business_deposits', ROUND(v_net_business_deposits, 2),
        'total_appointments', v_total_appts,
        'today_appointments', v_today_appts,
        'confirmed_count', v_confirmed,
        'in_progress_count', v_in_progress,
        'completed_count', v_completed,
        'cancelled_count', v_cancelled,
        'no_show_count', v_no_show,
        'avg_ticket', ROUND(v_avg_ticket, 2),
        'occupancy_rate', v_occupancy_rate,
        'retention_rate', v_retention_rate,
        'low_stock_count', v_low_stock_count,
        'setup_total_amount', ROUND(v_setup_total, 2),
        'setup_paid_amount', ROUND(v_setup_paid, 2),
        'setup_progress_pct', v_setup_pct,
        'maintenance_plan', COALESCE(v_biz.maintenance_plan, 'flexible'),
        'maintenance_fee_per_booking', ROUND(v_maint_fee, 2),
        'setup_installment_per_booking', ROUND(v_setup_inst, 2),
        'current_net_per_deposit', ROUND(v_current_net_per_deposit, 2)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_business_analytics(UUID, INTEGER) TO authenticated;
