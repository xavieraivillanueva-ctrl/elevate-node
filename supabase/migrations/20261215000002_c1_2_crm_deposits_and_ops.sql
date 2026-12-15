-- ==============================================================================
-- ORDEN EJECUTIVA C1.2 — ELEVATE NODE
-- CONSOLIDACIÓN OPERATIVA CERO-MOCKS, CRM TÉCNICO, ANTI NO-SHOW Y ANTICIPOS
-- ==============================================================================

-- 1. POLÍTICAS DE ANTICIPO Y CANCELACIÓN EN BUSINESSES
ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS deposit_type TEXT NOT NULL DEFAULT 'none'
    CHECK (deposit_type IN ('none', 'fixed', 'percent'));

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS deposit_value NUMERIC(10,2) NOT NULL DEFAULT 0
    CHECK (deposit_value >= 0);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS cancellation_window_hours INTEGER NOT NULL DEFAULT 12
    CHECK (cancellation_window_hours >= 0);

-- 2. COSTO UNITARIO EN INVENTORY_STOCK
ALTER TABLE public.inventory_stock
    ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(10,2) NOT NULL DEFAULT 0
    CHECK (unit_cost >= 0);

-- 3. TRAZABILIDAD DE ANTICIPOS, RECORDATORIOS Y AUTOGESTIÓN EN APPOINTMENTS
ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS deposit_paid_amount NUMERIC(10,2) NOT NULL DEFAULT 0;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS remaining_balance NUMERIC(10,2) NOT NULL DEFAULT 0;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS manage_token UUID NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS appointments_manage_token_unique
    ON public.appointments (manage_token);

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS reminder_24h_sent BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS reminder_2h_sent BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

-- 4. TABLA CRM MULTI-TENANT: CLIENT_PROFILES
CREATE TABLE IF NOT EXISTS public.client_profiles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    client_phone TEXT NOT NULL,
    client_name TEXT NOT NULL,
    client_email TEXT,
    technical_notes TEXT DEFAULT '',
    retouch_cycle_days INTEGER NOT NULL DEFAULT 21 CHECK (retouch_cycle_days >= 1),
    last_visit_at TIMESTAMPTZ,
    total_visits INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (business_id, client_phone)
);

CREATE INDEX IF NOT EXISTS idx_client_profiles_business
    ON public.client_profiles (business_id, last_visit_at DESC);

ALTER TABLE public.client_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "client_profiles_owner_manage" ON public.client_profiles;
CREATE POLICY "client_profiles_owner_manage" ON public.client_profiles
    FOR ALL
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

-- Habilitar Realtime en client_profiles e inventory_stock (idempotente)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'client_profiles'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.client_profiles;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'inventory_stock'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_stock;
    END IF;
END $$;

-- 5. TRIGGER AUTO-SYNC DESDE APPOINTMENTS HACIA CLIENT_PROFILES
CREATE OR REPLACE FUNCTION public.sync_client_profile_from_appointment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_phone TEXT;
    v_name TEXT;
BEGIN
    v_phone := trim(COALESCE(NEW.client_phone, ''));
    v_name  := trim(COALESCE(NEW.client_name, 'Clienta'));

    IF length(v_phone) = 0 OR NEW.business_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.client_profiles (
            business_id, client_phone, client_name, client_email,
            last_visit_at, total_visits
        )
        VALUES (
            NEW.business_id,
            v_phone,
            v_name,
            NULLIF(trim(COALESCE(NEW.client_email, '')), ''),
            CASE WHEN NEW.status = 'completada' THEN NOW() ELSE NULL END,
            CASE WHEN NEW.status = 'completada' THEN 1 ELSE 0 END
        )
        ON CONFLICT (business_id, client_phone) DO UPDATE SET
            client_name = CASE WHEN length(trim(EXCLUDED.client_name)) > 0 THEN EXCLUDED.client_name ELSE public.client_profiles.client_name END,
            client_email = COALESCE(EXCLUDED.client_email, public.client_profiles.client_email),
            total_visits = CASE WHEN NEW.status = 'completada' THEN public.client_profiles.total_visits + 1 ELSE public.client_profiles.total_visits END,
            last_visit_at = CASE WHEN NEW.status = 'completada' THEN NOW() ELSE public.client_profiles.last_visit_at END,
            updated_at = NOW();
    ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'completada' AND NEW.status = 'completada' THEN
        INSERT INTO public.client_profiles (
            business_id, client_phone, client_name, client_email,
            last_visit_at, total_visits
        )
        VALUES (
            NEW.business_id,
            v_phone,
            v_name,
            NULLIF(trim(COALESCE(NEW.client_email, '')), ''),
            NOW(),
            1
        )
        ON CONFLICT (business_id, client_phone) DO UPDATE SET
            client_name = CASE WHEN length(trim(EXCLUDED.client_name)) > 0 THEN EXCLUDED.client_name ELSE public.client_profiles.client_name END,
            client_email = COALESCE(EXCLUDED.client_email, public.client_profiles.client_email),
            total_visits = public.client_profiles.total_visits + 1,
            last_visit_at = NOW(),
            updated_at = NOW();
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_appointment_sync_client_profile ON public.appointments;
CREATE TRIGGER on_appointment_sync_client_profile
    AFTER INSERT OR UPDATE OF status ON public.appointments
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_client_profile_from_appointment();

-- 6. RPC SEGURO: LECTURA DE CITA POR MANAGE_TOKEN (SIN EXPONER OTRAS CITAS)
CREATE OR REPLACE FUNCTION public.get_appointment_by_token(p_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
    v_row RECORD;
    v_appt_ts TIMESTAMPTZ;
    v_can_manage BOOLEAN;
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

    v_appt_ts := ((v_row.appointment_date::text || ' ' || v_row.time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
    v_can_manage := (v_row.status = 'confirmada')
        AND ((v_appt_ts - NOW()) >= make_interval(hours => COALESCE(v_row.cancellation_window_hours, 12)));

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
        'remaining_balance', v_row.remaining_balance,
        'payment_status', v_row.payment_status,
        'status', v_row.status,
        'manage_token', v_row.manage_token,
        'cancellation_reason', v_row.cancellation_reason,
        'business_name', v_row.business_name,
        'business_slug', v_row.business_slug,
        'business_address', v_row.business_address,
        'working_hours', v_row.working_hours,
        'cancellation_window_hours', v_row.cancellation_window_hours,
        'business_whatsapp', v_row.business_whatsapp,
        'service_name', v_row.service_name,
        'duration_minutes', v_row.duration_minutes,
        'buffer_minutes', v_row.buffer_minutes,
        'specialist_name', v_row.specialist_name,
        'can_self_manage', v_can_manage
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_appointment_by_token(UUID) TO anon, authenticated;

-- 7. RPC SEGURO: CANCELAR O REPROGRAMAR CITA POR MANAGE_TOKEN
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

    v_window_hours := COALESCE(v_appt.cancellation_window_hours, 12);
    v_appt_ts := ((v_appt.appointment_date::text || ' ' || v_appt.time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');

    IF (v_appt_ts - NOW()) < make_interval(hours => v_window_hours) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', 'window_expired',
            'cancellation_window_hours', v_window_hours
        );
    END IF;

    IF p_action = 'cancel' THEN
        UPDATE public.appointments
        SET
            status = 'cancelada',
            cancellation_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Cancelada por clienta')
        WHERE id = v_appt.id;

        RETURN jsonb_build_object('ok', true, 'action', 'cancel', 'status', 'cancelada');
    ELSIF p_action = 'reschedule' THEN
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

        -- Verificar colisión con otras citas activas
        SELECT EXISTS (
            SELECT 1
            FROM public.appointments o
            LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = v_appt.business_id
              AND o.id <> v_appt.id
              AND o.appointment_date = p_new_date
              AND o.status <> 'cancelada'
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

        -- Verificar colisión con blocked_slots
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

-- 8. RPC SEGURO: ANALÍTICA REAL DEL NEGOCIO (CERO MOCKS B2B)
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
    v_total_revenue NUMERIC(12,2) := 0;
    v_today_revenue NUMERIC(12,2) := 0;
    v_stripe_revenue NUMERIC(12,2) := 0;
    v_venue_revenue NUMERIC(12,2) := 0;
    v_deposits_received NUMERIC(12,2) := 0;
    v_remaining_receivable NUMERIC(12,2) := 0;
    v_total_appts INT := 0;
    v_today_appts INT := 0;
    v_confirmed INT := 0;
    v_in_progress INT := 0;
    v_completed INT := 0;
    v_cancelled INT := 0;
    v_avg_ticket NUMERIC(12,2) := 0;
    v_staff_count INT := 1;
    v_today_booked_mins INT := 0;
    v_occupancy_rate NUMERIC(5,2) := 0;
    v_total_clients INT := 0;
    v_repeat_clients INT := 0;
    v_retention_rate NUMERIC(5,2) := 0;
    v_low_stock_count INT := 0;
BEGIN
    IF NOT (public.is_business_member(p_business_id) OR current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.appointment_date = v_today AND a.status <> 'cancelada' THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' AND a.payment_status = 'pagado' THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' AND a.payment_status IN ('en_local', 'pendiente') THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' THEN a.deposit_paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status IN ('confirmada', 'en_curso') THEN a.remaining_balance ELSE 0 END), 0),
        COUNT(*)::int,
        COUNT(*) FILTER (WHERE a.appointment_date = v_today AND a.status <> 'cancelada')::int,
        COUNT(*) FILTER (WHERE a.status = 'confirmada')::int,
        COUNT(*) FILTER (WHERE a.status = 'en_curso')::int,
        COUNT(*) FILTER (WHERE a.status = 'completada')::int,
        COUNT(*) FILTER (WHERE a.status = 'cancelada')::int,
        COALESCE(AVG(CASE WHEN a.status <> 'cancelada' THEN a.total_price END), 0)
    INTO
        v_total_revenue,
        v_today_revenue,
        v_stripe_revenue,
        v_venue_revenue,
        v_deposits_received,
        v_remaining_receivable,
        v_total_appts,
        v_today_appts,
        v_confirmed,
        v_in_progress,
        v_completed,
        v_cancelled,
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
      AND a.status <> 'cancelada';

    -- Base operativa: 480 min (8h) por especialista activo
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
        'remaining_receivable', ROUND(v_remaining_receivable, 2),
        'total_appointments', v_total_appts,
        'today_appointments', v_today_appts,
        'confirmed_count', v_confirmed,
        'in_progress_count', v_in_progress,
        'completed_count', v_completed,
        'cancelled_count', v_cancelled,
        'avg_ticket', ROUND(v_avg_ticket, 2),
        'occupancy_rate', v_occupancy_rate,
        'retention_rate', v_retention_rate,
        'low_stock_count', v_low_stock_count
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_business_analytics(UUID, INTEGER) TO authenticated;
