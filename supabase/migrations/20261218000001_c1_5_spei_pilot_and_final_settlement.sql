-- ==============================================================================
-- ORDEN EJECUTIVA C1.5 — ELEVATE NODE
-- MODO PILOTO SOLO SPEI INTELIGENTE (ANTICIPO / LIQUIDACIÓN TOTAL + COBRO FINAL EN SESIÓN)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. CONFIGURACIÓN POR NEGOCIO: SWITCH DE TARJETA Y MARGEN SPEI
-- ------------------------------------------------------------------------------
ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS card_enabled BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS spei_hold_minutes INTEGER NOT NULL DEFAULT 60
    CHECK (spei_hold_minutes >= 15 AND spei_hold_minutes <= 240);

UPDATE public.businesses
SET
    card_enabled = false,
    spei_enabled = true,
    spei_hold_minutes = 60,
    allow_pay_at_venue = false,
    deposit_type = 'fixed',
    deposit_value = 200.00,
    clabe_payout = COALESCE(NULLIF(trim(clabe_payout), ''), spei_clabe),
    updated_at = NOW()
WHERE id = 'd1a2b3c4-5678-4abc-9def-100000000001' OR slug = 'dary-lashes';

-- ------------------------------------------------------------------------------
-- 2. TRAZABILIDAD DE MODALIDAD SPEI (ANTICIPO/TOTAL) Y COBRO FINAL EN SESIÓN
-- ------------------------------------------------------------------------------
ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS spei_payment_option TEXT NOT NULL DEFAULT 'deposit'
    CHECK (spei_payment_option IN ('deposit', 'full'));

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS final_payment_status TEXT NOT NULL DEFAULT 'none'
    CHECK (final_payment_status IN ('none', 'requested', 'cash_selected', 'spei_submitted', 'paid'));

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS final_payment_method TEXT
    CHECK (final_payment_method IN ('cash', 'spei_direct'));

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS final_spei_receipt_url TEXT;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS final_payment_requested_at TIMESTAMPTZ;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS final_payment_confirmed_at TIMESTAMPTZ;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS final_amount_paid NUMERIC(10,2) NOT NULL DEFAULT 0.00;

-- ------------------------------------------------------------------------------
-- 3. EXTENDER TIPOS DE NOTIFICACIÓN PARA LIQUIDACIÓN FINAL
-- ------------------------------------------------------------------------------
DO $$
DECLARE
    v_conname TEXT;
BEGIN
    SELECT conname
    INTO v_conname
    FROM pg_constraint
    WHERE conrelid = 'public.notifications'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%spei_confirmed%';

    IF v_conname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', v_conname);
    END IF;
END $$;

ALTER TABLE public.notifications
    DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_type_check
    CHECK (type IN (
        'new_booking', 'reminder_24h', 'reminder_2h', 'checkin_alert_20m',
        'noshow_auto', 'cancellation', 'reschedule', 'spei_receipt_uploaded',
        'spei_confirmed', 'credit_issued',
        'final_payment_requested', 'final_payment_submitted', 'final_payment_confirmed'
    ));

-- ------------------------------------------------------------------------------
-- 4. TRIGGER DE NOTIFICACIONES AL CREAR CITA O SUBIR COMPROBANTE SPEI
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_on_appointment_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_svc_name TEXT := 'Servicio';
    v_kind_label TEXT;
    v_amt NUMERIC(10,2);
BEGIN
    IF NEW.service_id IS NOT NULL THEN
        SELECT name INTO v_svc_name FROM public.services WHERE id = NEW.service_id;
        v_svc_name := COALESCE(v_svc_name, 'Servicio');
    END IF;

    v_kind_label := CASE
        WHEN COALESCE(NEW.remaining_balance, 0) > 0 THEN 'Anticipo'
        ELSE 'Pago completo'
    END;
    v_amt := COALESCE(NULLIF(NEW.deposit_paid_amount, 0), NEW.total_price, 0);

    IF TG_OP = 'INSERT' THEN
        IF NEW.payment_status = 'pending_spei' AND NEW.spei_receipt_url IS NOT NULL THEN
            INSERT INTO public.notifications (
                recipient_role, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.business_id, NEW.id, 'spei_receipt_uploaded',
                'Depósito SPEI recibido · Confirma llegada',
                format(
                    '%s envió comprobante SPEI de $%s MXN (%s) para %s el %s a las %s hrs. Revisa tu banco y toca Listo.',
                    NEW.client_name,
                    to_char(v_amt, 'FM999990'),
                    v_kind_label,
                    v_svc_name,
                    NEW.appointment_date,
                    NEW.time_slot
                ),
                '/?section=agenda'
            );
        ELSIF NEW.payment_status = 'pending_spei' THEN
            INSERT INTO public.notifications (
                recipient_role, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.business_id, NEW.id, 'new_booking',
                'Nuevo apartado SPEI (sin comprobante aún)',
                format(
                    '%s apartó %s el %s a las %s hrs por $%s MXN (%s). Pendiente de subir captura.',
                    NEW.client_name,
                    v_svc_name,
                    NEW.appointment_date,
                    NEW.time_slot,
                    to_char(v_amt, 'FM999990'),
                    v_kind_label
                ),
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
                'Comprobante SPEI recibido · Confirma llegada',
                format(
                    '%s adjuntó comprobante SPEI de $%s MXN (%s) para %s (%s %s hrs). Revisa tu banco y toca Listo.',
                    NEW.client_name,
                    to_char(v_amt, 'FM999990'),
                    v_kind_label,
                    v_svc_name,
                    NEW.appointment_date,
                    NEW.time_slot
                ),
                '/?section=agenda'
            );
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. ADJUNTAR COMPROBANTE SPEI POR TOKEN (EXTIENDE PROTECCIÓN 24H)
-- ------------------------------------------------------------------------------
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
        spei_hold_expires_at = GREATEST(COALESCE(spei_hold_expires_at, NOW()), NOW() + interval '24 hours')
    WHERE id = v_appt.id;

    RETURN jsonb_build_object('ok', true, 'appointment_id', v_appt.id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.attach_spei_receipt_by_token(UUID, TEXT) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. CONFIRMACIÓN / RECHAZO SPEI B2B (RESPETA ANTICIPO VS LIQUIDACIÓN TOTAL)
-- ------------------------------------------------------------------------------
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
    v_paid_amt NUMERIC(10,2) := 0;
    v_remaining NUMERIC(10,2) := 0;
    v_notif_body TEXT;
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
            id, deposit_type, deposit_value,
            maintenance_plan, maintenance_fee_per_booking,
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

        IF COALESCE(v_appt.spei_payment_option, 'deposit') = 'full'
           OR COALESCE(v_appt.deposit_paid_amount, 0) >= COALESCE(v_appt.total_price, 0) THEN
            v_paid_amt := COALESCE(v_appt.total_price, 0);
        ELSIF COALESCE(v_appt.deposit_paid_amount, 0) > 0 THEN
            v_paid_amt := LEAST(COALESCE(v_appt.total_price, 0), v_appt.deposit_paid_amount);
        ELSIF COALESCE(v_biz.deposit_type, 'none') = 'fixed' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
            v_paid_amt := LEAST(COALESCE(v_appt.total_price, 0), v_biz.deposit_value);
        ELSIF COALESCE(v_biz.deposit_type, 'none') = 'percent' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
            v_paid_amt := ROUND((COALESCE(v_appt.total_price, 0) * LEAST(100, GREATEST(0, v_biz.deposit_value))) / 100.0, 2);
        ELSE
            v_paid_amt := COALESCE(v_appt.total_price, 0);
        END IF;

        v_remaining := GREATEST(0.00, COALESCE(v_appt.total_price, 0) - v_paid_amt);

        UPDATE public.appointments
        SET
            payment_method = 'spei_direct',
            payment_capture_mode = 'none',
            payment_status = 'spei_confirmed',
            status = 'confirmada',
            deposit_paid_amount = v_paid_amt,
            remaining_balance = v_remaining,
            service_fee_amount = 0.00,
            business_maintenance_fee = v_maint_fee,
            business_setup_installment = v_setup_inst,
            business_net_deposit = GREATEST(0.00, v_paid_amt - v_due_delta)
        WHERE id = v_appt.id;

        UPDATE public.businesses
        SET
            platform_balance_due = COALESCE(platform_balance_due, 0.00) + v_due_delta,
            updated_at = NOW()
        WHERE id = v_appt.business_id;

        PERFORM public.apply_setup_installment(v_appt.id);

        IF v_remaining > 0 THEN
            v_notif_body := format(
                'Confirmamos tu anticipo SPEI de $%s MXN para el %s a las %s hrs. Tu cita está asegurada; saldo restante al terminar tu sesión: $%s MXN.',
                to_char(v_paid_amt, 'FM999990'),
                v_appt.appointment_date,
                v_appt.time_slot,
                to_char(v_remaining, 'FM999990')
            );
        ELSE
            v_notif_body := format(
                'Confirmamos tu pago completo SPEI de $%s MXN para el %s a las %s hrs. ¡Tu cita está 100%% liquidada y asegurada!',
                to_char(v_paid_amt, 'FM999990'),
                v_appt.appointment_date,
                v_appt.time_slot
            );
        END IF;

        INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'spei_confirmed',
            '¡Pago recibido! Tu cita está confirmada',
            v_notif_body,
            '/?manage=' || v_appt.manage_token::text
        );

        RETURN jsonb_build_object(
            'ok', true,
            'approved', true,
            'payment_status', 'spei_confirmed',
            'deposit_paid_amount', v_paid_amt,
            'remaining_balance', v_remaining,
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

-- ------------------------------------------------------------------------------
-- 7. RPCS DE LIQUIDACIÓN FINAL EN SESIÓN (EN_CURSO -> COMPLETADA)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.request_final_payment(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    SELECT a.*, COALESCE(s.name, 'tu servicio') AS svc_name
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.id = p_appointment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF NOT (public.is_business_member(v_appt.business_id) OR current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;

    IF v_appt.status <> 'en_curso' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_in_progress');
    END IF;

    IF COALESCE(v_appt.remaining_balance, 0) <= 0 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'no_remaining_balance');
    END IF;

    UPDATE public.appointments
    SET
        final_payment_status = 'requested',
        final_payment_requested_at = NOW()
    WHERE id = v_appt.id;

    INSERT INTO public.notifications (
        recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
    ) VALUES (
        v_appt.user_id,
        v_appt.client_phone,
        'client',
        v_appt.business_id,
        v_appt.id,
        'final_payment_requested',
        'Liquida el saldo restante de tu sesión',
        format(
            'Tu sesión de %s está por concluir. Ya abonaste $%s MXN y te resta por pagar $%s MXN. Toca aquí para elegir Efectivo o Transferencia SPEI.',
            v_appt.svc_name,
            to_char(COALESCE(v_appt.deposit_paid_amount, 0), 'FM999990'),
            to_char(v_appt.remaining_balance, 'FM999990')
        ),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object(
        'ok', true,
        'remaining_balance', v_appt.remaining_balance,
        'manage_token', v_appt.manage_token
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.request_final_payment(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_final_payment_by_token(
    p_token UUID,
    p_method TEXT,
    p_receipt_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    IF p_token IS NULL OR p_method NOT IN ('cash', 'spei_direct') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_payload');
    END IF;

    SELECT a.*, COALESCE(s.name, 'Servicio') AS svc_name
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.manage_token = p_token
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF v_appt.status <> 'en_curso' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_in_progress');
    END IF;

    IF COALESCE(v_appt.remaining_balance, 0) <= 0 OR v_appt.final_payment_status = 'paid' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'already_settled');
    END IF;

    IF p_method = 'cash' THEN
        UPDATE public.appointments
        SET
            final_payment_method = 'cash',
            final_payment_status = 'cash_selected'
        WHERE id = v_appt.id;

        INSERT INTO public.notifications (
            recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business',
            v_appt.business_id,
            v_appt.id,
            'final_payment_submitted',
            'Pago restante en efectivo',
            format(
                '%s eligió liquidar el saldo restante de $%s MXN (%s) en efectivo. Confirma cuando recibas el pago para finalizar.',
                v_appt.client_name,
                to_char(v_appt.remaining_balance, 'FM999990'),
                v_appt.svc_name
            ),
            '/?section=agenda'
        );

        RETURN jsonb_build_object(
            'ok', true,
            'final_payment_status', 'cash_selected',
            'final_payment_method', 'cash'
        );
    ELSE
        IF length(trim(COALESCE(p_receipt_url, ''))) < 10 THEN
            RETURN jsonb_build_object('ok', false, 'error', 'receipt_required');
        END IF;

        UPDATE public.appointments
        SET
            final_payment_method = 'spei_direct',
            final_payment_status = 'spei_submitted',
            final_spei_receipt_url = trim(p_receipt_url)
        WHERE id = v_appt.id;

        INSERT INTO public.notifications (
            recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business',
            v_appt.business_id,
            v_appt.id,
            'final_payment_submitted',
            'Comprobante de saldo restante recibido',
            format(
                '%s envió transferencia SPEI por el saldo restante de $%s MXN (%s). Revisa tu banco y toca Listo para finalizar.',
                v_appt.client_name,
                to_char(v_appt.remaining_balance, 'FM999990'),
                v_appt.svc_name
            ),
            '/?section=agenda'
        );

        RETURN jsonb_build_object(
            'ok', true,
            'final_payment_status', 'spei_submitted',
            'final_payment_method', 'spei_direct'
        );
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_final_payment_by_token(UUID, TEXT, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.confirm_final_payment_and_complete(
    p_appointment_id UUID,
    p_method TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
    v_method TEXT;
    v_paid_rest NUMERIC(10,2);
BEGIN
    SELECT a.*, COALESCE(b.name, 'el estudio') AS biz_name
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.businesses b ON b.id = a.business_id
    WHERE a.id = p_appointment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF NOT (public.is_business_member(v_appt.business_id) OR current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;

    v_method := CASE
        WHEN p_method IN ('cash', 'spei_direct') THEN p_method
        WHEN v_appt.final_payment_method IN ('cash', 'spei_direct') THEN v_appt.final_payment_method
        ELSE 'cash'
    END;

    v_paid_rest := GREATEST(0.00, COALESCE(v_appt.remaining_balance, 0.00));

    UPDATE public.appointments
    SET
        final_payment_method = v_method,
        final_payment_status = 'paid',
        final_amount_paid = CASE
            WHEN COALESCE(final_amount_paid, 0) > 0 THEN final_amount_paid
            ELSE v_paid_rest
        END,
        final_payment_confirmed_at = NOW(),
        remaining_balance = 0.00,
        status = 'completada',
        completed_at = COALESCE(completed_at, NOW())
    WHERE id = v_appt.id;

    INSERT INTO public.notifications (
        recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
    ) VALUES (
        v_appt.user_id,
        v_appt.client_phone,
        'client',
        v_appt.business_id,
        v_appt.id,
        'final_payment_confirmed',
        '¡Liquidación recibida · Sesión completada!',
        format(
            '%s confirmó tu pago restante de $%s MXN (%s). ¡Gracias por tu visita! Tu servicio quedó 100%% liquidado.',
            v_appt.biz_name,
            to_char(v_paid_rest, 'FM999990'),
            CASE WHEN v_method = 'spei_direct' THEN 'Transferencia SPEI' ELSE 'Efectivo' END
        ),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object(
        'ok', true,
        'status', 'completada',
        'final_payment_status', 'paid',
        'final_amount_paid', v_paid_rest
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.confirm_final_payment_and_complete(UUID, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reject_final_spei_receipt(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    SELECT a.*, COALESCE(b.name, 'el estudio') AS biz_name
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.businesses b ON b.id = a.business_id
    WHERE a.id = p_appointment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF NOT (public.is_business_member(v_appt.business_id) OR current_user IN ('postgres', 'supabase_admin', 'service_role')) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;

    UPDATE public.appointments
    SET
        final_payment_status = 'requested',
        final_spei_receipt_url = NULL
    WHERE id = v_appt.id;

    INSERT INTO public.notifications (
        recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
    ) VALUES (
        v_appt.user_id,
        v_appt.client_phone,
        'client',
        v_appt.business_id,
        v_appt.id,
        'final_payment_requested',
        'Reenvía tu comprobante de liquidación',
        format(
            '%s no pudo validar la captura de tu transferencia restante ($%s MXN). Sube una nueva imagen o elige pagar en efectivo.',
            v_appt.biz_name,
            to_char(COALESCE(v_appt.remaining_balance, 0), 'FM999990')
        ),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.reject_final_spei_receipt(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 8. ACTUALIZAR get_appointment_by_token (INCLUYE CLABE Y LIQUIDACIÓN FINAL)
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
    v_has_card_refund_eligible BOOLEAN := false;
    v_has_credit_eligible BOOLEAN := false;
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
        a.spei_payment_option,
        a.stripe_payment_intent_id,
        a.spei_receipt_url,
        a.spei_hold_expires_at,
        a.credit_applied_amount,
        a.final_payment_status,
        a.final_payment_method,
        a.final_spei_receipt_url,
        a.final_payment_requested_at,
        a.final_payment_confirmed_at,
        a.final_amount_paid,
        a.status,
        a.manage_token,
        a.cancellation_reason,
        b.name AS business_name,
        b.slug AS business_slug,
        b.address AS business_address,
        b.working_hours,
        b.cancellation_window_hours,
        b.spei_bank_name,
        b.spei_beneficiary,
        COALESCE(b.spei_clabe, b.clabe_payout) AS spei_clabe,
        COALESCE(b.spei_hold_minutes, 60) AS spei_hold_minutes,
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
    v_has_card_refund_eligible := (
        COALESCE(v_row.payment_method, 'card') = 'card'
        AND v_row.payment_status IN ('authorized', 'captured', 'pagado')
        AND COALESCE(v_row.deposit_paid_amount, 0) > 0
    );
    v_has_credit_eligible := (
        v_row.payment_status IN ('authorized', 'captured', 'pagado', 'spei_confirmed')
        AND COALESCE(v_row.deposit_paid_amount, 0) > 0
    );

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
        'spei_payment_option', COALESCE(v_row.spei_payment_option, 'deposit'),
        'stripe_payment_intent_id', v_row.stripe_payment_intent_id,
        'spei_receipt_url', v_row.spei_receipt_url,
        'spei_hold_expires_at', v_row.spei_hold_expires_at,
        'credit_applied_amount', COALESCE(v_row.credit_applied_amount, 0),
        'final_payment_status', COALESCE(v_row.final_payment_status, 'none'),
        'final_payment_method', v_row.final_payment_method,
        'final_spei_receipt_url', v_row.final_spei_receipt_url,
        'final_payment_requested_at', v_row.final_payment_requested_at,
        'final_payment_confirmed_at', v_row.final_payment_confirmed_at,
        'final_amount_paid', COALESCE(v_row.final_amount_paid, 0),
        'status', v_row.status,
        'manage_token', v_row.manage_token,
        'cancellation_reason', v_row.cancellation_reason,
        'business_name', v_row.business_name,
        'business_slug', v_row.business_slug,
        'business_address', v_row.business_address,
        'working_hours', v_row.working_hours,
        'cancellation_window_hours', v_window_hours,
        'spei_bank_name', v_row.spei_bank_name,
        'spei_beneficiary', v_row.spei_beneficiary,
        'spei_clabe', v_row.spei_clabe,
        'spei_hold_minutes', v_row.spei_hold_minutes,
        'business_whatsapp', v_row.business_whatsapp,
        'service_name', v_row.service_name,
        'duration_minutes', v_row.duration_minutes,
        'buffer_minutes', v_row.buffer_minutes,
        'specialist_name', v_row.specialist_name,
        'can_reschedule', v_can_reschedule,
        'can_cancel', v_can_cancel,
        'can_cancel_with_credit', (v_can_reschedule AND v_has_credit_eligible),
        'can_cancel_with_refund', (v_can_reschedule AND v_has_card_refund_eligible),
        'deposit_forfeited_on_late_cancel', v_deposit_forfeited,
        'can_self_manage', (v_can_reschedule OR v_can_cancel)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_appointment_by_token(UUID) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 9. ACTUALIZAR get_business_analytics (SUMA COBROS FINALES Y PENDIENTES EN SESIÓN)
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
    v_authorized_pending NUMERIC(12,2) := 0;
    v_remaining_receivable NUMERIC(12,2) := 0;
    v_total_service_fees NUMERIC(12,2) := 0;
    v_total_maintenance_fees NUMERIC(12,2) := 0;
    v_total_setup_installments NUMERIC(12,2) := 0;
    v_net_business_deposits NUMERIC(12,2) := 0;
    v_final_payments_collected NUMERIC(12,2) := 0;
    v_total_appts INT := 0;
    v_today_appts INT := 0;
    v_confirmed INT := 0;
    v_in_progress INT := 0;
    v_completed INT := 0;
    v_cancelled INT := 0;
    v_no_show INT := 0;
    v_pending_spei INT := 0;
    v_pending_final_spei INT := 0;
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
        COALESCE(SUM(CASE WHEN a.final_payment_status = 'paid' THEN a.final_amount_paid ELSE 0 END), 0),
        COUNT(*)::int,
        COUNT(*) FILTER (WHERE a.appointment_date = v_today AND a.status NOT IN ('cancelada', 'no_show'))::int,
        COUNT(*) FILTER (WHERE a.status = 'confirmada')::int,
        COUNT(*) FILTER (WHERE a.status = 'en_curso')::int,
        COUNT(*) FILTER (WHERE a.status = 'completada')::int,
        COUNT(*) FILTER (WHERE a.status = 'cancelada')::int,
        COUNT(*) FILTER (WHERE a.status = 'no_show')::int,
        COUNT(*) FILTER (WHERE a.status = 'confirmada' AND a.payment_status = 'pending_spei')::int,
        COUNT(*) FILTER (WHERE a.status = 'en_curso' AND a.final_payment_status IN ('cash_selected', 'spei_submitted'))::int,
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
        v_final_payments_collected,
        v_total_appts,
        v_today_appts,
        v_confirmed,
        v_in_progress,
        v_completed,
        v_cancelled,
        v_no_show,
        v_pending_spei,
        v_pending_final_spei,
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
        'final_payments_collected', ROUND(v_final_payments_collected, 2),
        'platform_balance_due', ROUND(v_platform_balance_due, 2),
        'pending_spei_count', v_pending_spei,
        'pending_final_spei_count', v_pending_final_spei,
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
