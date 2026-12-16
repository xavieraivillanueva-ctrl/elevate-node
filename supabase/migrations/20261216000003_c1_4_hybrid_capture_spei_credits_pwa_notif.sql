-- ==============================================================================
-- ORDEN EJECUTIVA C1.4 — ELEVATE NODE
-- COBRO HÍBRIDO CONGELADO/INMEDIATO, NO-SHOW AUTOMÁTICO 20 MIN, PAGO 1 TOQUE,
-- SPEI DIRECTO, CRÉDITOS B2C, PERFIL B2C/B2B Y PWA PUSH/POP-UP REALTIME
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. REGLAS OPERATIVAS Y DATOS BANCARIOS SPEI EN public.businesses
-- ------------------------------------------------------------------------------
ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS min_advance_booking_hours INTEGER NOT NULL DEFAULT 2
    CHECK (min_advance_booking_hours >= 0);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS max_advance_booking_days INTEGER NOT NULL DEFAULT 45
    CHECK (max_advance_booking_days >= 1);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS noshow_grace_minutes INTEGER NOT NULL DEFAULT 20
    CHECK (noshow_grace_minutes >= 5);

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS spei_enabled BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS spei_bank_name TEXT;

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS spei_clabe TEXT;

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS spei_beneficiary TEXT;

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS platform_balance_due NUMERIC(10,2) NOT NULL DEFAULT 0.00
    CHECK (platform_balance_due >= 0);

UPDATE public.businesses
SET
    min_advance_booking_hours = 2,
    max_advance_booking_days = 45,
    noshow_grace_minutes = 20,
    spei_enabled = true,
    spei_beneficiary = COALESCE(NULLIF(trim(spei_beneficiary), ''), 'Nallely Cantú'),
    updated_at = NOW()
WHERE id = 'd1a2b3c4-5678-4abc-9def-100000000001' OR slug = 'dary-lashes';

-- ------------------------------------------------------------------------------
-- 2. TRAZABILIDAD DE CAPTURA HÍBRIDA, SPEI Y CRÉDITOS EN public.appointments
-- ------------------------------------------------------------------------------
ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'card'
    CHECK (payment_method IN ('card', 'spei_direct', 'credit'));

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS payment_capture_mode TEXT NOT NULL DEFAULT 'automatic'
    CHECK (payment_capture_mode IN ('manual', 'automatic', 'none'));

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_payment_status_check;
ALTER TABLE public.appointments
    ADD CONSTRAINT appointments_payment_status_check
    CHECK (payment_status IN (
        'pendiente', 'pagado', 'en_local', 'reembolsado',
        'authorized', 'captured', 'pending_spei', 'spei_confirmed',
        'refunded', 'credit_issued', 'cancelled_hold'
    ));

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS stripe_payment_intent_id TEXT;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS spei_receipt_url TEXT;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS spei_hold_expires_at TIMESTAMPTZ;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS credit_applied_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS spei_compensation_applied NUMERIC(10,2) NOT NULL DEFAULT 0.00;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS noshow_auto_captured_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_appointments_spei_holds
    ON public.appointments (business_id, appointment_date)
    WHERE payment_status = 'pending_spei';

CREATE INDEX IF NOT EXISTS idx_appointments_stripe_pi
    ON public.appointments (stripe_payment_intent_id)
    WHERE stripe_payment_intent_id IS NOT NULL;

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
      AND (
          a.payment_status <> 'pending_spei'
          OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
      )
      AND (p_specialist_id IS NULL OR a.specialist_id = p_specialist_id OR a.specialist_id IS NULL);
$$;

GRANT EXECUTE ON FUNCTION public.get_busy_slots(UUID, DATE, UUID) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. TOKENIZACIÓN STRIPE Y SALDO A FAVOR (client_profiles y client_credits)
-- ------------------------------------------------------------------------------
ALTER TABLE public.client_profiles
    ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;

CREATE TABLE IF NOT EXISTS public.client_credits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    client_user_id UUID,
    client_phone TEXT NOT NULL,
    amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
    remaining_amount NUMERIC(10,2) NOT NULL CHECK (remaining_amount >= 0),
    source_appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + interval '60 days'),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_credits_lookup
    ON public.client_credits (business_id, status, expires_at);

ALTER TABLE public.client_credits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "client_credits_select_own_or_business" ON public.client_credits;
CREATE POLICY "client_credits_select_own_or_business" ON public.client_credits
    FOR SELECT
    USING (
        (auth.uid() IS NOT NULL AND auth.uid() = client_user_id)
        OR public.is_business_member(business_id)
    );

DROP POLICY IF EXISTS "client_credits_business_manage" ON public.client_credits;
CREATE POLICY "client_credits_business_manage" ON public.client_credits
    FOR ALL
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

GRANT SELECT ON public.client_credits TO authenticated;
GRANT ALL ON public.client_credits TO service_role;

CREATE OR REPLACE FUNCTION public.get_client_available_credit(
    p_business_id UUID,
    p_client_phone TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_digits TEXT;
    v_norm_phone TEXT;
    v_total NUMERIC(10,2) := 0;
    v_list JSONB := '[]'::jsonb;
BEGIN
    IF p_business_id IS NULL THEN
        RETURN jsonb_build_object('available_amount', 0, 'credits', '[]'::jsonb);
    END IF;

    v_digits := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
    IF length(v_digits) < 7 THEN
        RETURN jsonb_build_object('available_amount', 0, 'credits', '[]'::jsonb);
    END IF;
    v_norm_phone := right(v_digits, 10);

    UPDATE public.client_credits
    SET status = 'expired'
    WHERE business_id = p_business_id
      AND status = 'active'
      AND expires_at <= NOW();

    SELECT
        COALESCE(SUM(c.remaining_amount), 0)::numeric(10,2),
        COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'id', c.id,
                    'business_id', c.business_id,
                    'amount', c.amount,
                    'remaining_amount', c.remaining_amount,
                    'expires_at', c.expires_at,
                    'status', c.status,
                    'created_at', c.created_at
                )
                ORDER BY c.expires_at ASC, c.created_at ASC
            ),
            '[]'::jsonb
        )
    INTO v_total, v_list
    FROM public.client_credits c
    WHERE c.business_id = p_business_id
      AND c.status = 'active'
      AND c.remaining_amount > 0
      AND c.expires_at > NOW()
      AND right(regexp_replace(COALESCE(c.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone;

    RETURN jsonb_build_object(
        'available_amount', v_total,
        'credits', v_list
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_client_available_credit(UUID, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.redeem_client_credit_for_booking(
    p_business_id UUID,
    p_client_phone TEXT,
    p_appointment_id UUID,
    p_amount NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_norm_phone TEXT;
    v_needed NUMERIC(10,2) := GREATEST(0, ROUND(COALESCE(p_amount, 0)::numeric, 2));
    v_available NUMERIC(10,2) := 0;
    v_remaining_to_consume NUMERIC(10,2);
    v_row RECORD;
    v_take NUMERIC(10,2);
    v_appt RECORD;
BEGIN
    IF v_needed <= 0 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
    END IF;

    v_norm_phone := right(regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g'), 10);
    IF length(v_norm_phone) < 7 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_phone');
    END IF;

    SELECT id, total_price
    INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id
      AND business_id = p_business_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found');
    END IF;

    SELECT COALESCE(SUM(c.remaining_amount), 0)
    INTO v_available
    FROM public.client_credits c
    WHERE c.business_id = p_business_id
      AND c.status = 'active'
      AND c.remaining_amount > 0
      AND c.expires_at > NOW()
      AND right(regexp_replace(COALESCE(c.client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone;

    IF v_available < v_needed THEN
        RETURN jsonb_build_object('ok', false, 'error', 'insufficient_credit', 'available_amount', v_available);
    END IF;

    v_remaining_to_consume := v_needed;

    FOR v_row IN
        SELECT id, remaining_amount
        FROM public.client_credits
        WHERE business_id = p_business_id
          AND status = 'active'
          AND remaining_amount > 0
          AND expires_at > NOW()
          AND right(regexp_replace(COALESCE(client_phone, ''), '\D', '', 'g'), 10) = v_norm_phone
        ORDER BY expires_at ASC, created_at ASC
        FOR UPDATE
    LOOP
        EXIT WHEN v_remaining_to_consume <= 0;
        v_take := LEAST(v_row.remaining_amount, v_remaining_to_consume);

        UPDATE public.client_credits
        SET
            remaining_amount = remaining_amount - v_take,
            status = CASE WHEN (remaining_amount - v_take) <= 0 THEN 'used' ELSE 'active' END
        WHERE id = v_row.id;

        v_remaining_to_consume := v_remaining_to_consume - v_take;
    END LOOP;

    UPDATE public.appointments
    SET
        payment_method = 'credit',
        payment_capture_mode = 'none',
        payment_status = 'captured',
        status = 'confirmada',
        credit_applied_amount = v_needed,
        deposit_paid_amount = v_needed,
        service_fee_amount = 0,
        remaining_balance = GREATEST(0, COALESCE(v_appt.total_price, 0) - v_needed)
    WHERE id = p_appointment_id;

    RETURN jsonb_build_object(
        'ok', true,
        'redeemed_amount', v_needed,
        'remaining_balance', GREATEST(0, COALESCE(v_appt.total_price, 0) - v_needed)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.redeem_client_credit_for_booking(UUID, TEXT, UUID, NUMERIC) TO service_role;

-- ------------------------------------------------------------------------------
-- 4. SISTEMA DE NOTIFICACIONES IN-APP (REALTIME POP-UP) Y WEB PUSH (PWA)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_user_id UUID,
    recipient_phone TEXT,
    recipient_role TEXT NOT NULL CHECK (recipient_role IN ('client', 'business')),
    business_id UUID REFERENCES public.businesses(id) ON DELETE CASCADE,
    appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    type TEXT NOT NULL CHECK (type IN (
        'new_booking', 'reminder_24h', 'reminder_2h', 'checkin_alert_20m',
        'noshow_auto', 'cancellation', 'reschedule', 'spei_receipt_uploaded',
        'spei_confirmed', 'credit_issued'
    )),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    action_url TEXT,
    is_read BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_business_unread
    ON public.notifications (business_id, recipient_role, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_client_user
    ON public.notifications (recipient_user_id, created_at DESC)
    WHERE recipient_user_id IS NOT NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_business_select" ON public.notifications;
CREATE POLICY "notifications_business_select" ON public.notifications
    FOR SELECT
    USING (
        recipient_role = 'business'
        AND business_id IS NOT NULL
        AND public.is_business_member(business_id)
    );

DROP POLICY IF EXISTS "notifications_business_update" ON public.notifications;
CREATE POLICY "notifications_business_update" ON public.notifications
    FOR UPDATE
    USING (
        recipient_role = 'business'
        AND business_id IS NOT NULL
        AND public.is_business_member(business_id)
    )
    WITH CHECK (
        recipient_role = 'business'
        AND business_id IS NOT NULL
        AND public.is_business_member(business_id)
    );

DROP POLICY IF EXISTS "notifications_client_select" ON public.notifications;
CREATE POLICY "notifications_client_select" ON public.notifications
    FOR SELECT
    USING (
        recipient_role = 'client'
        AND auth.uid() IS NOT NULL
        AND auth.uid() = recipient_user_id
    );

DROP POLICY IF EXISTS "notifications_client_update" ON public.notifications;
CREATE POLICY "notifications_client_update" ON public.notifications
    FOR UPDATE
    USING (
        recipient_role = 'client'
        AND auth.uid() IS NOT NULL
        AND auth.uid() = recipient_user_id
    )
    WITH CHECK (
        recipient_role = 'client'
        AND auth.uid() IS NOT NULL
        AND auth.uid() = recipient_user_id
    );

GRANT SELECT, UPDATE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    business_id UUID REFERENCES public.businesses(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('client', 'business')),
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "push_subscriptions_own_manage" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_own_manage" ON public.push_subscriptions
    FOR ALL
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

GRANT ALL ON public.push_subscriptions TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_client_notifications(
    p_client_phone TEXT DEFAULT NULL,
    p_limit INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_digits TEXT := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
    v_norm_phone TEXT := CASE WHEN length(v_digits) >= 7 THEN right(v_digits, 10) ELSE NULL END;
    v_rows JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL AND v_norm_phone IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'id', sub.id,
                'recipient_role', sub.recipient_role,
                'business_id', sub.business_id,
                'appointment_id', sub.appointment_id,
                'type', sub.type,
                'title', sub.title,
                'body', sub.body,
                'action_url', sub.action_url,
                'is_read', sub.is_read,
                'created_at', sub.created_at
            )
            ORDER BY sub.created_at DESC
        ),
        '[]'::jsonb
    )
    INTO v_rows
    FROM (
        SELECT n.*
        FROM public.notifications n
        WHERE n.recipient_role = 'client'
          AND (
              (v_uid IS NOT NULL AND n.recipient_user_id = v_uid)
              OR (v_norm_phone IS NOT NULL AND right(regexp_replace(COALESCE(n.recipient_phone, ''), '\D', '', 'g'), 10) = v_norm_phone)
          )
        ORDER BY n.created_at DESC
        LIMIT LEAST(100, GREATEST(1, COALESCE(p_limit, 30)))
    ) sub;

    RETURN v_rows;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_client_notifications(TEXT, INTEGER) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.mark_client_notifications_read(
    p_client_phone TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_digits TEXT := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
    v_norm_phone TEXT := CASE WHEN length(v_digits) >= 7 THEN right(v_digits, 10) ELSE NULL END;
    v_count INT := 0;
BEGIN
    IF v_uid IS NULL AND v_norm_phone IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'updated', 0);
    END IF;

    UPDATE public.notifications n
    SET is_read = true
    WHERE n.recipient_role = 'client'
      AND n.is_read = false
      AND (
          (v_uid IS NOT NULL AND n.recipient_user_id = v_uid)
          OR (v_norm_phone IS NOT NULL AND right(regexp_replace(COALESCE(n.recipient_phone, ''), '\D', '', 'g'), 10) = v_norm_phone)
      );

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN jsonb_build_object('ok', true, 'updated', v_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.mark_client_notifications_read(TEXT) TO anon, authenticated;

-- Trigger automático de notificaciones al crear reserva o subir comprobante SPEI
CREATE OR REPLACE FUNCTION public.notify_on_appointment_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_svc_name TEXT := 'Servicio';
BEGIN
    IF NEW.service_id IS NOT NULL THEN
        SELECT name INTO v_svc_name FROM public.services WHERE id = NEW.service_id;
        v_svc_name := COALESCE(v_svc_name, 'Servicio');
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.payment_status = 'pending_spei' AND NEW.spei_receipt_url IS NOT NULL THEN
            INSERT INTO public.notifications (
                recipient_role, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.business_id, NEW.id, 'spei_receipt_uploaded',
                'Comprobante SPEI recibido',
                format('%s subió comprobante para %s el %s a las %s hrs.', NEW.client_name, v_svc_name, NEW.appointment_date, NEW.time_slot),
                '/?section=agenda'
            );
        ELSE
            INSERT INTO public.notifications (
                recipient_role, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.business_id, NEW.id, 'new_booking',
                'Nueva cita agendada',
                format('%s reservó %s para el %s a las %s hrs (%s).', NEW.client_name, v_svc_name, NEW.appointment_date, NEW.time_slot, NEW.payment_status),
                '/?section=agenda'
            );
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.spei_receipt_url IS NULL AND NEW.spei_receipt_url IS NOT NULL THEN
            INSERT INTO public.notifications (
                recipient_role, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.business_id, NEW.id, 'spei_receipt_uploaded',
                'Comprobante SPEI por validar',
                format('%s adjuntó su comprobante SPEI para %s (%s %s hrs).', NEW.client_name, v_svc_name, NEW.appointment_date, NEW.time_slot),
                '/?section=agenda'
            );
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_on_appointment_events ON public.appointments;
CREATE TRIGGER trg_notify_on_appointment_events
    AFTER INSERT OR UPDATE ON public.appointments
    FOR EACH ROW
    EXECUTE FUNCTION public.notify_on_appointment_events();

-- ------------------------------------------------------------------------------
-- 5. STORAGE SPEI PARA INVITADAS + RPC ATTACH BY TOKEN
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "elevate_media_anon_spei_insert" ON storage.objects;
CREATE POLICY "elevate_media_anon_spei_insert" ON storage.objects
    FOR INSERT
    TO anon
    WITH CHECK (
        bucket_id = 'elevate-media'
        AND (storage.foldername(name))[1] = 'spei-receipts'
    );

CREATE OR REPLACE FUNCTION public.attach_spei_receipt_by_token(
    p_token UUID,
    p_receipt_url TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    IF p_token IS NULL OR length(trim(COALESCE(p_receipt_url, ''))) < 10 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_payload');
    END IF;

    SELECT id, business_id, user_id, client_phone, payment_status, status
    INTO v_appt
    FROM public.appointments
    WHERE manage_token = p_token
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF v_appt.status <> 'confirmada' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_active');
    END IF;

    UPDATE public.appointments
    SET
        spei_receipt_url = trim(p_receipt_url),
        spei_hold_expires_at = GREATEST(COALESCE(spei_hold_expires_at, NOW()), NOW() + interval '12 hours')
    WHERE id = v_appt.id;

    RETURN jsonb_build_object('ok', true, 'appointment_id', v_appt.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.attach_spei_receipt_by_token(UUID, TEXT) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 6. ACTUALIZACIÓN DE get_appointment_by_token, manage_appointment_by_token,
--    confirm_spei_appointment, apply_spei_compensation y get_business_analytics
-- ------------------------------------------------------------------------------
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
    v_has_paid_deposit BOOLEAN := false;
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
        a.payment_method,
        a.payment_capture_mode,
        a.stripe_payment_intent_id,
        a.spei_receipt_url,
        a.spei_hold_expires_at,
        a.credit_applied_amount,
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
    v_has_paid_deposit := v_row.payment_status IN ('authorized', 'captured', 'pagado') AND COALESCE(v_row.deposit_paid_amount, 0) > 0;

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
        'payment_method', v_row.payment_method,
        'payment_capture_mode', v_row.payment_capture_mode,
        'stripe_payment_intent_id', v_row.stripe_payment_intent_id,
        'spei_receipt_url', v_row.spei_receipt_url,
        'spei_hold_expires_at', v_row.spei_hold_expires_at,
        'credit_applied_amount', COALESCE(v_row.credit_applied_amount, 0),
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
        'can_cancel_with_credit', (v_can_reschedule AND COALESCE(v_row.deposit_paid_amount, 0) > 0),
        'can_cancel_with_refund', (v_can_reschedule AND v_has_paid_deposit),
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
    v_credit_amount NUMERIC(10,2);
    v_credit_id UUID;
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

    IF p_action = 'cancel_to_credit' THEN
        IF v_appt_ts <= NOW() THEN
            RETURN jsonb_build_object('ok', false, 'error', 'appointment_already_started');
        END IF;
        IF v_is_late THEN
            RETURN jsonb_build_object('ok', false, 'error', 'window_expired', 'cancellation_window_hours', v_window_hours);
        END IF;

        v_credit_amount := GREATEST(COALESCE(v_appt.deposit_paid_amount, 200.00), 200.00);
        IF COALESCE(v_appt.deposit_paid_amount, 0) > 0 THEN
            v_credit_amount := v_appt.deposit_paid_amount;
        END IF;

        UPDATE public.appointments
        SET
            status = 'cancelada',
            payment_status = 'credit_issued',
            cancellation_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Cancelada a Saldo a Favor (>24h)')
        WHERE id = v_appt.id;

        INSERT INTO public.client_credits (
            business_id, client_user_id, client_phone, amount, remaining_amount, source_appointment_id, expires_at, status
        ) VALUES (
            v_appt.business_id,
            v_appt.user_id,
            v_appt.client_phone,
            v_credit_amount,
            v_credit_amount,
            v_appt.id,
            NOW() + interval '60 days',
            'active'
        )
        RETURNING id INTO v_credit_id;

        INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'credit_issued',
            format('Saldo a favor de $%s MXN emitido', to_char(v_credit_amount, 'FM999990')),
            'Tu anticipo quedó guardado por 60 días para tu próxima cita sin comisiones.',
            '/?tab=perfil'
        );

        INSERT INTO public.notifications (
            recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business', v_appt.business_id, v_appt.id, 'cancellation',
            'Cita cancelada a Saldo a Favor',
            format('%s canceló con >%sh y guardó $%s como saldo a favor. El horario quedó libre.', v_appt.client_name, v_window_hours, to_char(v_credit_amount, 'FM999990')),
            '/?section=agenda'
        );

        RETURN jsonb_build_object(
            'ok', true,
            'action', 'cancel_to_credit',
            'status', 'cancelada',
            'payment_status', 'credit_issued',
            'credit_id', v_credit_id,
            'credit_amount', v_credit_amount
        );

    ELSIF p_action = 'cancel_to_refund' THEN
        IF v_appt_ts <= NOW() THEN
            RETURN jsonb_build_object('ok', false, 'error', 'appointment_already_started');
        END IF;
        IF v_is_late THEN
            RETURN jsonb_build_object('ok', false, 'error', 'window_expired', 'cancellation_window_hours', v_window_hours);
        END IF;

        RETURN jsonb_build_object(
            'ok', true,
            'action', 'cancel_to_refund',
            'requires_stripe_action', true,
            'appointment_id', v_appt.id,
            'previous_payment_status', v_appt.payment_status,
            'stripe_payment_intent_id', COALESCE(v_appt.stripe_payment_intent_id, v_appt.stripe_session_id),
            'deposit_paid_amount', v_appt.deposit_paid_amount
        );

    ELSIF p_action = 'cancel' THEN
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

        INSERT INTO public.notifications (
            recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business', v_appt.business_id, v_appt.id, 'cancellation',
            CASE WHEN v_is_late THEN 'Cancelación tardía (<24h)' ELSE 'Cita cancelada por clienta' END,
            format('%s canceló su cita del %s a las %s hrs. El espacio quedó libre.', v_appt.client_name, v_appt.appointment_date, v_appt.time_slot),
            '/?section=agenda'
        );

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
              AND (
                  o.payment_status <> 'pending_spei'
                  OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW())
              )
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

        INSERT INTO public.notifications (
            recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business', v_appt.business_id, v_appt.id, 'reschedule',
            'Cita reprogramada por clienta',
            format('%s movió su cita al %s a las %s hrs.', v_appt.client_name, p_new_date, p_new_time),
            '/?section=agenda'
        );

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

-- Confirmación / Rechazo SPEI B2B
CREATE OR REPLACE FUNCTION public.confirm_spei_appointment(
    p_appointment_id UUID,
    p_approve BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
    v_biz RECORD;
    v_maint_fee NUMERIC(10,2) := 0;
    v_setup_inst NUMERIC(10,2) := 0;
    v_due_delta NUMERIC(10,2) := 0;
BEGIN
    SELECT *
    INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF NOT (public.is_business_member(v_appt.business_id) OR current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;

    IF p_approve THEN
        IF v_appt.payment_status = 'spei_confirmed' THEN
            RETURN jsonb_build_object('ok', true, 'already_confirmed', true);
        END IF;

        SELECT
            id, maintenance_plan, maintenance_fee_per_booking,
            setup_total_amount, setup_paid_amount, setup_installment_per_booking,
            platform_balance_due
        INTO v_biz
        FROM public.businesses
        WHERE id = v_appt.business_id
        FOR UPDATE;

        v_maint_fee := CASE WHEN COALESCE(v_biz.maintenance_plan, 'flexible') = 'flexible'
                            THEN COALESCE(v_biz.maintenance_fee_per_booking, 15.00)
                            ELSE 0.00 END;
        v_setup_inst := CASE WHEN GREATEST(COALESCE(v_biz.setup_total_amount, 2500.00) - COALESCE(v_biz.setup_paid_amount, 0.00), 0) > 0
                             THEN LEAST(
                                 COALESCE(v_biz.setup_installment_per_booking, 25.00),
                                 GREATEST(COALESCE(v_biz.setup_total_amount, 2500.00) - COALESCE(v_biz.setup_paid_amount, 0.00), 0)
                             )
                             ELSE 0.00 END;
        v_due_delta := v_maint_fee + v_setup_inst;

        UPDATE public.appointments
        SET
            payment_method = 'spei_direct',
            payment_capture_mode = 'none',
            payment_status = 'spei_confirmed',
            status = 'confirmada',
            deposit_paid_amount = COALESCE(total_price, 0),
            remaining_balance = 0.00,
            service_fee_amount = 0.00,
            business_maintenance_fee = v_maint_fee,
            business_setup_installment = v_setup_inst,
            business_net_deposit = GREATEST(0, COALESCE(total_price, 0) - v_due_delta)
        WHERE id = v_appt.id;

        UPDATE public.businesses
        SET
            platform_balance_due = COALESCE(platform_balance_due, 0.00) + v_due_delta,
            updated_at = NOW()
        WHERE id = v_appt.business_id;

        PERFORM public.apply_setup_installment(v_appt.id);

        INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'spei_confirmed',
            'Pago SPEI confirmado',
            format('Tu transferencia para el %s a las %s hrs fue validada. ¡Tu cita está 100%% asegurada!', v_appt.appointment_date, v_appt.time_slot),
            '/?manage=' || v_appt.manage_token::text
        );

        RETURN jsonb_build_object(
            'ok', true,
            'approved', true,
            'payment_status', 'spei_confirmed',
            'platform_balance_added', v_due_delta
        );
    ELSE
        UPDATE public.appointments
        SET
            status = 'cancelada',
            payment_status = 'cancelled_hold',
            cancellation_reason = 'Comprobante SPEI rechazado por el estudio'
        WHERE id = v_appt.id;

        INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'cancellation',
            'Comprobante SPEI no validado',
            'El estudio no pudo validar el comprobante SPEI subido y el espacio fue liberado.',
            '/?tab=citas'
        );

        RETURN jsonb_build_object('ok', true, 'approved', false, 'payment_status', 'cancelled_hold');
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.confirm_spei_appointment(UUID, BOOLEAN) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.apply_spei_compensation(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    SELECT id, business_id, spei_compensation_applied
    INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id;

    IF NOT FOUND OR COALESCE(v_appt.spei_compensation_applied, 0) <= 0 THEN
        RETURN jsonb_build_object('ok', true, 'compensated', 0);
    END IF;

    UPDATE public.businesses
    SET
        platform_balance_due = GREATEST(0.00, COALESCE(platform_balance_due, 0.00) - v_appt.spei_compensation_applied),
        updated_at = NOW()
    WHERE id = v_appt.business_id;

    RETURN jsonb_build_object('ok', true, 'compensated', v_appt.spei_compensation_applied);
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_spei_compensation(UUID) TO service_role;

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
    v_authorized_pending NUMERIC(12,2) := 0;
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
    v_pending_spei INT := 0;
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
    v_platform_balance_due NUMERIC(10,2) := 0;
BEGIN
    IF NOT (public.is_business_member(p_business_id) OR current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT
        deposit_type, deposit_value,
        maintenance_plan, maintenance_fee_per_booking,
        setup_total_amount, setup_paid_amount, setup_installment_per_booking,
        platform_balance_due
    INTO v_biz
    FROM public.businesses
    WHERE id = p_business_id;

    v_setup_total := COALESCE(v_biz.setup_total_amount, 2500.00);
    v_setup_paid := COALESCE(v_biz.setup_paid_amount, 0.00);
    v_platform_balance_due := COALESCE(v_biz.platform_balance_due, 0.00);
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
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' AND a.payment_status IN ('pagado', 'captured', 'spei_confirmed') THEN a.deposit_paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status NOT IN ('cancelada', 'no_show') AND a.payment_status IN ('en_local', 'pendiente') THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status IN ('pagado', 'captured', 'spei_confirmed') THEN a.deposit_paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status IN ('confirmada', 'en_curso') AND a.payment_status = 'authorized' THEN a.deposit_paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status IN ('confirmada', 'en_curso') THEN a.remaining_balance ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status IN ('pagado', 'captured', 'spei_confirmed') THEN a.service_fee_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status IN ('pagado', 'captured', 'spei_confirmed') THEN a.business_maintenance_fee ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status IN ('pagado', 'captured', 'spei_confirmed') THEN a.business_setup_installment ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.payment_status IN ('pagado', 'captured', 'spei_confirmed') THEN a.business_net_deposit ELSE 0 END), 0),
        COUNT(*)::int,
        COUNT(*) FILTER (WHERE a.appointment_date = v_today AND a.status NOT IN ('cancelada', 'no_show'))::int,
        COUNT(*) FILTER (WHERE a.status = 'confirmada')::int,
        COUNT(*) FILTER (WHERE a.status = 'en_curso')::int,
        COUNT(*) FILTER (WHERE a.status = 'completada')::int,
        COUNT(*) FILTER (WHERE a.status = 'cancelada')::int,
        COUNT(*) FILTER (WHERE a.status = 'no_show')::int,
        COUNT(*) FILTER (WHERE a.status = 'confirmada' AND a.payment_status = 'pending_spei')::int,
        COALESCE(AVG(CASE WHEN a.status NOT IN ('cancelada', 'no_show') THEN a.total_price END), 0)
    INTO
        v_total_revenue,
        v_today_revenue,
        v_stripe_revenue,
        v_venue_revenue,
        v_deposits_received,
        v_authorized_pending,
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
        v_pending_spei,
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
        'authorized_deposits_pending', ROUND(v_authorized_pending, 2),
        'remaining_receivable', ROUND(v_remaining_receivable, 2),
        'total_service_fees', ROUND(v_total_service_fees, 2),
        'total_maintenance_fees', ROUND(v_total_maintenance_fees, 2),
        'total_setup_installments', ROUND(v_total_setup_installments, 2),
        'net_business_deposits', ROUND(v_net_business_deposits, 2),
        'platform_balance_due', ROUND(v_platform_balance_due, 2),
        'pending_spei_count', v_pending_spei,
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
