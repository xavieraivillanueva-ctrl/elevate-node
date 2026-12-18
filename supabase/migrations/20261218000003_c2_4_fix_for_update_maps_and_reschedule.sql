-- ==============================================================================
-- C2.4 — Fix FOR UPDATE OF a (outer join error 0A000), Reschedule SPEI guard,
--        B2B -> B2C reschedule notification, and clear inaccurate hardcoded coords
-- ==============================================================================

-- 1. Fix public.request_final_payment
CREATE OR REPLACE FUNCTION public.request_final_payment(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    SELECT a.*, COALESCE(s.name, 'tu servicio') AS svc_name
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.id = p_appointment_id
    FOR UPDATE OF a;

    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF NOT (public.is_business_member(v_appt.business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    IF v_appt.status <> 'en_curso' THEN RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_in_progress'); END IF;
    IF COALESCE(v_appt.remaining_balance, 0) <= 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'no_remaining_balance'); END IF;

    UPDATE public.appointments
    SET final_payment_status = 'requested', final_payment_requested_at = NOW()
    WHERE id = v_appt.id;

    INSERT INTO public.notifications (
        recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
    ) VALUES (
        v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'final_payment_requested',
        'Liquida el saldo restante de tu sesión',
        format('Tu sesión de %s está por concluir. Ya abonaste $%s MXN y te resta por pagar $%s MXN. Toca aquí para elegir Transferencia SPEI o revisar el pago en efectivo.', v_appt.svc_name, to_char(COALESCE(v_appt.deposit_paid_amount, 0), 'FM999990'), to_char(v_appt.remaining_balance, 'FM999990')),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object('ok', true, 'remaining_balance', v_appt.remaining_balance, 'manage_token', v_appt.manage_token);
END;
$$;

REVOKE ALL ON FUNCTION public.request_final_payment(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_final_payment(UUID) TO authenticated, service_role;

-- 2. Fix public.submit_final_payment_by_token
CREATE OR REPLACE FUNCTION public.submit_final_payment_by_token(
    p_token UUID,
    p_method TEXT,
    p_receipt_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
    FOR UPDATE OF a;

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
            recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business', v_appt.specialist_id, v_appt.business_id, v_appt.id, 'final_payment_submitted',
            'Pago restante en efectivo',
            format('%s liquidará el saldo restante de $%s MXN (%s) en efectivo. Confirma cuando recibas el pago para finalizar.', v_appt.client_name, to_char(v_appt.remaining_balance, 'FM999990'), v_appt.svc_name),
            '/?section=agenda'
        );

        RETURN jsonb_build_object('ok', true, 'final_payment_status', 'cash_selected', 'final_payment_method', 'cash');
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
            recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business', v_appt.specialist_id, v_appt.business_id, v_appt.id, 'final_payment_submitted',
            'Comprobante de saldo restante recibido',
            format('%s envió transferencia SPEI por el saldo restante de $%s MXN (%s). Revisa tu banco y toca Listo para finalizar.', v_appt.client_name, to_char(v_appt.remaining_balance, 'FM999990'), v_appt.svc_name),
            '/?section=agenda'
        );

        RETURN jsonb_build_object('ok', true, 'final_payment_status', 'spei_submitted', 'final_payment_method', 'spei_direct');
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_final_payment_by_token(UUID, TEXT, TEXT) TO anon, authenticated, service_role;

-- 3. Fix public.confirm_final_payment_and_complete
CREATE OR REPLACE FUNCTION public.confirm_final_payment_and_complete(
    p_appointment_id UUID,
    p_method TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_appt RECORD;
    v_method TEXT;
    v_paid_rest NUMERIC(10,2);
BEGIN
    SELECT a.*, COALESCE(b.name, 'el negocio') AS biz_name
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.businesses b ON b.id = a.business_id
    WHERE a.id = p_appointment_id
    FOR UPDATE OF a;

    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF NOT (public.is_business_member(v_appt.business_id) OR auth.role() = 'service_role') THEN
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
        final_amount_paid = CASE WHEN COALESCE(final_amount_paid, 0) > 0 THEN final_amount_paid ELSE v_paid_rest END,
        final_payment_confirmed_at = NOW(),
        remaining_balance = 0.00,
        status = 'completada',
        completed_at = COALESCE(completed_at, NOW())
    WHERE id = v_appt.id;

    INSERT INTO public.notifications (
        recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
    ) VALUES (
        v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'final_payment_confirmed',
        '¡Liquidación recibida · Sesión completada!',
        format('%s confirmó tu pago restante de $%s MXN (%s). ¡Gracias por tu visita! Tu servicio quedó 100%% liquidado.', v_appt.biz_name, to_char(v_paid_rest, 'FM999990'), CASE WHEN v_method = 'spei_direct' THEN 'Transferencia SPEI' ELSE 'Efectivo' END),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object('ok', true, 'status', 'completada', 'final_payment_status', 'paid', 'final_amount_paid', v_paid_rest);
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_final_payment_and_complete(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_final_payment_and_complete(UUID, TEXT) TO authenticated, service_role;

-- 4. Fix public.reject_final_spei_receipt
CREATE OR REPLACE FUNCTION public.reject_final_spei_receipt(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    SELECT a.*, COALESCE(b.name, 'el negocio') AS biz_name
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.businesses b ON b.id = a.business_id
    WHERE a.id = p_appointment_id
    FOR UPDATE OF a;

    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF NOT (public.is_business_member(v_appt.business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;

    UPDATE public.appointments
    SET final_payment_status = 'requested', final_spei_receipt_url = NULL
    WHERE id = v_appt.id;

    INSERT INTO public.notifications (
        recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
    ) VALUES (
        v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'final_payment_requested',
        'Reenvía tu comprobante de liquidación',
        format('%s no pudo validar la captura de tu transferencia restante ($%s MXN). Sube una nueva imagen o liquida en efectivo en el estudio.', v_appt.biz_name, to_char(COALESCE(v_appt.remaining_balance, 0), 'FM999990')),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.reject_final_spei_receipt(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_final_spei_receipt(UUID) TO authenticated, service_role;

-- 5. Fix public.manage_appointment_by_token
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
SET search_path = public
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
    SELECT a.*, b.cancellation_window_hours,
           COALESCE(s.duration_minutes, 45) AS svc_duration,
           COALESCE(s.buffer_minutes, 15) AS svc_buffer
    INTO v_appt
    FROM public.appointments a
    JOIN public.businesses b ON b.id = a.business_id
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.manage_token = p_token
    FOR UPDATE OF a;

    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF v_appt.status <> 'confirmada' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_status', 'status', v_appt.status);
    END IF;

    v_window_hours := COALESCE(v_appt.cancellation_window_hours, 24);
    v_appt_ts := ((v_appt.appointment_date::text || ' ' || v_appt.time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
    v_is_late := (v_appt_ts - NOW()) < make_interval(hours => v_window_hours);

    IF p_action = 'cancel_to_credit' THEN
        IF v_appt_ts <= NOW() THEN RETURN jsonb_build_object('ok', false, 'error', 'appointment_already_started'); END IF;
        IF v_is_late THEN RETURN jsonb_build_object('ok', false, 'error', 'window_expired', 'cancellation_window_hours', v_window_hours); END IF;
        IF v_appt.payment_status NOT IN ('captured', 'pagado', 'spei_confirmed') OR COALESCE(v_appt.deposit_paid_amount, 0) <= 0 THEN
            RETURN jsonb_build_object('ok', false, 'error', 'deposit_not_confirmed');
        END IF;

        v_credit_amount := v_appt.deposit_paid_amount;

        UPDATE public.appointments
        SET status = 'cancelada', payment_status = 'credit_issued',
            cancellation_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Cancelada a Saldo a Favor (>24h)')
        WHERE id = v_appt.id;

        INSERT INTO public.client_credits (
            business_id, client_user_id, client_phone, amount, remaining_amount, source_appointment_id, expires_at, status
        ) VALUES (
            v_appt.business_id, v_appt.user_id, v_appt.client_phone, v_credit_amount, v_credit_amount,
            v_appt.id, NOW() + interval '60 days', 'active'
        )
        RETURNING id INTO v_credit_id;

        INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'credit_issued',
            format('Saldo a favor de $%s MXN emitido', to_char(v_credit_amount, 'FM999990')),
            'Tu anticipo quedó guardado por 60 días para tu próxima cita sin comisiones.', '/?tab=citas'
        );

        INSERT INTO public.notifications (
            recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business', v_appt.specialist_id, v_appt.business_id, v_appt.id, 'cancellation',
            'Cita cancelada a Saldo a Favor',
            format('%s canceló con >%sh y guardó $%s como saldo a favor. El horario quedó libre.', v_appt.client_name, v_window_hours, to_char(v_credit_amount, 'FM999990')),
            '/?section=agenda'
        );

        RETURN jsonb_build_object('ok', true, 'action', 'cancel_to_credit', 'status', 'cancelada', 'payment_status', 'credit_issued', 'credit_id', v_credit_id, 'credit_amount', v_credit_amount);

    ELSIF p_action = 'cancel_to_refund' THEN
        IF v_appt_ts <= NOW() THEN RETURN jsonb_build_object('ok', false, 'error', 'appointment_already_started'); END IF;
        IF v_is_late THEN RETURN jsonb_build_object('ok', false, 'error', 'window_expired', 'cancellation_window_hours', v_window_hours); END IF;
        RETURN jsonb_build_object('ok', true, 'action', 'cancel_to_refund', 'requires_stripe_action', true, 'appointment_id', v_appt.id, 'previous_payment_status', v_appt.payment_status, 'stripe_payment_intent_id', COALESCE(v_appt.stripe_payment_intent_id, v_appt.stripe_session_id), 'deposit_paid_amount', v_appt.deposit_paid_amount);

    ELSIF p_action = 'cancel' THEN
        IF v_appt_ts <= NOW() THEN RETURN jsonb_build_object('ok', false, 'error', 'appointment_already_started'); END IF;
        UPDATE public.appointments
        SET status = 'cancelada',
            cancellation_reason = COALESCE(NULLIF(trim(p_reason), ''), CASE WHEN v_is_late THEN 'late_cancel_client' ELSE 'Cancelada por clienta' END)
        WHERE id = v_appt.id;

        INSERT INTO public.notifications (
            recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business', v_appt.specialist_id, v_appt.business_id, v_appt.id, 'cancellation',
            CASE WHEN v_is_late THEN format('Cancelación tardía (<%sh)', v_window_hours) ELSE 'Cita cancelada por clienta' END,
            format('%s canceló su cita del %s a las %s hrs. El espacio quedó libre.', v_appt.client_name, v_appt.appointment_date, v_appt.time_slot),
            '/?section=agenda'
        );

        RETURN jsonb_build_object('ok', true, 'action', 'cancel', 'status', 'cancelada', 'late_cancel', v_is_late, 'deposit_forfeited', v_is_late);

    ELSIF p_action = 'reschedule' THEN
        IF v_is_late THEN RETURN jsonb_build_object('ok', false, 'error', 'reschedule_window_expired', 'cancellation_window_hours', v_window_hours); END IF;
        IF p_new_date IS NULL OR p_new_time IS NULL OR p_new_time !~ '^\d{2}:\d{2}$' THEN
            RETURN jsonb_build_object('ok', false, 'error', 'missing_new_slot');
        END IF;

        v_duration := v_appt.svc_duration;
        v_buffer := v_appt.svc_buffer;
        v_new_start_min := split_part(p_new_time, ':', 1)::int * 60 + split_part(p_new_time, ':', 2)::int;
        v_new_end_min := v_new_start_min + v_duration + v_buffer;
        v_new_start_ts := ((p_new_date::text || ' ' || p_new_time)::timestamp AT TIME ZONE 'America/Mexico_City');
        IF v_new_start_ts <= NOW() THEN RETURN jsonb_build_object('ok', false, 'error', 'slot_in_past'); END IF;
        v_new_end_ts := v_new_start_ts + make_interval(mins => v_duration + v_buffer);

        SELECT EXISTS (
            SELECT 1 FROM public.appointments o
            LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = v_appt.business_id AND o.id <> v_appt.id
              AND o.appointment_date = p_new_date AND o.status NOT IN ('cancelada', 'no_show')
              AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
              AND (v_appt.specialist_id IS NULL OR o.specialist_id IS NULL OR o.specialist_id = v_appt.specialist_id)
              AND o.time_slot ~ '^\d{2}:\d{2}$'
              AND (
                  v_new_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 15))
                  AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_new_end_min
              )
        ) INTO v_conflict;
        IF v_conflict THEN RETURN jsonb_build_object('ok', false, 'error', 'slot_unavailable'); END IF;

        SELECT EXISTS (
            SELECT 1 FROM public.blocked_slots bs
            WHERE bs.business_id = v_appt.business_id
              AND (bs.specialist_id IS NULL OR v_appt.specialist_id IS NULL OR bs.specialist_id = v_appt.specialist_id)
              AND bs.start_at < v_new_end_ts AND bs.end_at > v_new_start_ts
        ) INTO v_conflict;
        IF v_conflict THEN RETURN jsonb_build_object('ok', false, 'error', 'slot_unavailable'); END IF;

        UPDATE public.appointments
        SET appointment_date = p_new_date, time_slot = p_new_time,
            reminder_24h_sent = false, reminder_2h_sent = false
        WHERE id = v_appt.id;

        INSERT INTO public.notifications (
            recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            'business', v_appt.specialist_id, v_appt.business_id, v_appt.id, 'reschedule',
            'Cita reprogramada por clienta',
            format('%s movió su cita al %s a las %s hrs.', v_appt.client_name, p_new_date, p_new_time),
            '/?section=agenda'
        );

        RETURN jsonb_build_object('ok', true, 'action', 'reschedule', 'appointment_date', p_new_date, 'time_slot', p_new_time);
    ELSE
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.manage_appointment_by_token(UUID, TEXT, DATE, TEXT, TEXT) TO anon, authenticated, service_role;

-- 6. Upgrade public.b2b_reschedule_appointment (FOR UPDATE OF a + block pending_spei + notify client)
CREATE OR REPLACE FUNCTION public.b2b_reschedule_appointment(p_appointment_id uuid, p_new_date date, p_new_time text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
    SELECT a.*, COALESCE(b.name, 'El estudio') AS biz_name,
           COALESCE(s.duration_minutes, 45) AS svc_duration,
           COALESCE(s.buffer_minutes, 15) AS svc_buffer
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.businesses b ON b.id = a.business_id
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.id = p_appointment_id
    FOR UPDATE OF a;

    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF NOT (public.is_business_member(v_appt.business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    IF v_appt.payment_status = 'pending_spei' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'spei_not_confirmed');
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
        SELECT 1 FROM public.appointments o
        LEFT JOIN public.services os ON os.id = o.service_id
        WHERE o.business_id = v_appt.business_id AND o.id <> v_appt.id
          AND o.appointment_date = p_new_date
          AND o.status NOT IN ('cancelada', 'no_show')
          AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
          AND (v_appt.specialist_id IS NULL OR o.specialist_id IS NULL OR o.specialist_id = v_appt.specialist_id)
          AND o.time_slot ~ '^\d{2}:\d{2}$'
          AND (
              v_new_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 15))
              AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_new_end_min
          )
    ) INTO v_conflict;
    IF v_conflict THEN RETURN jsonb_build_object('ok', false, 'error', 'slot_unavailable'); END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.blocked_slots bs
        WHERE bs.business_id = v_appt.business_id
          AND (bs.specialist_id IS NULL OR v_appt.specialist_id IS NULL OR bs.specialist_id = v_appt.specialist_id)
          AND bs.start_at < v_new_end_ts AND bs.end_at > v_new_start_ts
    ) INTO v_conflict;
    IF v_conflict THEN RETURN jsonb_build_object('ok', false, 'error', 'slot_unavailable'); END IF;

    UPDATE public.appointments
    SET appointment_date = p_new_date, time_slot = p_new_time,
        status = CASE WHEN status = 'cancelada' THEN 'confirmada' ELSE status END,
        reminder_24h_sent = false, reminder_2h_sent = false
    WHERE id = v_appt.id;

    INSERT INTO public.notifications (
        recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
    ) VALUES (
        v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'reschedule',
        'Tu cita fue reprogramada',
        format('%s actualizó tu cita al %s a las %s hrs.', v_appt.biz_name, p_new_date, p_new_time),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object('ok', true, 'appointment_date', p_new_date, 'time_slot', p_new_time);
END;
$$;

REVOKE ALL ON FUNCTION public.b2b_reschedule_appointment(UUID, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.b2b_reschedule_appointment(UUID, DATE, TEXT) TO authenticated, service_role;

-- 7. Clear inaccurate hardcoded coords on Dary Lashes so navigation uses the exact street address
UPDATE public.businesses
SET latitude = NULL, longitude = NULL, maps_url = NULL, updated_at = NOW()
WHERE slug = 'dary-lashes';
