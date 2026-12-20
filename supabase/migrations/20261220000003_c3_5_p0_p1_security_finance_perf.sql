-- C3.5: P0 Security Hardening, Zero-Trust Finance Guards, Function search_path & FK Indexes
-- Note: Column-level REVOKE SELECT on owner_pin/pin/qr_pairing_token/device_token is deferred
-- to C3.6 so it executes AFTER B2C and B2B builds stop selecting those columns.

-- 1. Platform suspension flag (distinct from business's voluntary is_open toggle)
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS platform_suspended BOOLEAN NOT NULL DEFAULT false;

-- 2. RPC for authenticated business members to read staff PIN & QR pairing token
CREATE OR REPLACE FUNCTION public.get_business_staff_credentials(p_business_id uuid)
RETURNS TABLE(
  id uuid,
  pin text,
  qr_pairing_token uuid,
  qr_claimed boolean,
  device_token_set boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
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
    s.pin,
    s.qr_pairing_token,
    COALESCE(s.qr_claimed, false) AS qr_claimed,
    (s.device_token IS NOT NULL AND length(s.device_token) > 0) AS device_token_set
  FROM public.staff_specialists s
  WHERE s.business_id = p_business_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_business_staff_credentials(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_business_staff_credentials(uuid) TO authenticated, service_role;

-- 3. Lock booking_fee_payer and platform_suspended inside protect_business_billing_columns()
CREATE OR REPLACE FUNCTION public.protect_business_billing_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.role() = 'service_role' OR COALESCE(current_setting('app.bypass_billing_guard', true), '') = 'on' THEN
    RETURN NEW;
  END IF;
  NEW.platform_balance_due := OLD.platform_balance_due;
  NEW.setup_total_amount := OLD.setup_total_amount;
  NEW.setup_paid_amount := OLD.setup_paid_amount;
  NEW.setup_installment_per_booking := OLD.setup_installment_per_booking;
  NEW.maintenance_fee_per_booking := OLD.maintenance_fee_per_booking;
  NEW.maintenance_plan := OLD.maintenance_plan;
  NEW.monthly_fixed_fee := OLD.monthly_fixed_fee;
  NEW.booking_fee_amount := OLD.booking_fee_amount;
  NEW.booking_fee_payer := OLD.booking_fee_payer;
  NEW.platform_suspended := OLD.platform_suspended;
  NEW.owner_pin := OLD.owner_pin;
  NEW.owner_pin_configured := OLD.owner_pin_configured;
  RETURN NEW;
END;
$function$;

-- 4. Update public SELECT policy on businesses to exclude suspended businesses
ALTER POLICY businesses_public_select ON public.businesses
  USING (
    is_open = true
    AND archived_at IS NULL
    AND COALESCE(platform_suspended, false) = false
  );

-- 5. CEO toggle updates both is_open and platform_suspended using billing guard bypass
CREATE OR REPLACE FUNCTION public.ceo_toggle_business_open(
  p_business_id uuid,
  p_is_open boolean,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_name TEXT;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  UPDATE public.businesses
  SET
    is_open = p_is_open,
    platform_suspended = NOT p_is_open,
    updated_at = NOW()
  WHERE id = p_business_id
  RETURNING name INTO v_name;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  INSERT INTO public.notifications (recipient_role, business_id, type, title, body, action_url)
  VALUES (
    'business', p_business_id, 'staff_alert',
    CASE WHEN p_is_open THEN 'Negocio reactivado en Elevate Node' ELSE 'Negocio pausado temporalmente' END,
    CASE WHEN p_is_open THEN format('%s ya está visible y abierto para recibir nuevas reservas.', v_name)
         ELSE COALESCE(NULLIF(trim(p_reason), ''), format('%s fue pausado por administración. Contacta a soporte de Elevate Node para reactivarlo.', v_name))
    END,
    '/?section=ajustes'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'business_id', p_business_id,
    'is_open', p_is_open,
    'platform_suspended', NOT p_is_open
  );
END;
$function$;

-- 6. Fix ceo_update_business_billing CHECK constraint mapping ('monthly'->'fixed', 'hybrid'->'flexible')
CREATE OR REPLACE FUNCTION public.ceo_update_business_billing(
  p_business_id uuid,
  p_maintenance_plan text,
  p_maintenance_fee_per_booking numeric,
  p_monthly_fixed_fee numeric,
  p_setup_total_amount numeric,
  p_setup_installment_per_booking numeric,
  p_booking_fee_amount numeric,
  p_booking_fee_payer text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_plan TEXT;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_maintenance_plan NOT IN ('flexible', 'monthly', 'fixed', 'hybrid') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_plan');
  END IF;
  IF p_booking_fee_payer NOT IN ('client', 'business') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_fee_payer');
  END IF;

  v_plan := CASE
    WHEN p_maintenance_plan = 'monthly' THEN 'fixed'
    WHEN p_maintenance_plan = 'hybrid' THEN 'flexible'
    ELSE p_maintenance_plan
  END;

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  UPDATE public.businesses SET
    maintenance_plan = v_plan,
    maintenance_fee_per_booking = GREATEST(0, COALESCE(p_maintenance_fee_per_booking, 0)),
    monthly_fixed_fee = GREATEST(0, COALESCE(p_monthly_fixed_fee, 0)),
    setup_total_amount = GREATEST(0, COALESCE(p_setup_total_amount, 0)),
    setup_installment_per_booking = GREATEST(0, COALESCE(p_setup_installment_per_booking, 0)),
    booking_fee_amount = GREATEST(0, COALESCE(p_booking_fee_amount, 0)),
    booking_fee_payer = p_booking_fee_payer,
    updated_at = NOW()
  WHERE id = p_business_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  RETURN jsonb_build_object('ok', true, 'business_id', p_business_id, 'maintenance_plan', v_plan);
END;
$function$;

-- 7. Atomic reversal of setup_paid_amount & platform_balance_due on Stripe refunds (service_role only)
CREATE OR REPLACE FUNCTION public.reverse_appointment_platform_finances(p_appointment_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_appt RECORD;
  v_reversed_setup NUMERIC(10,2) := 0.00;
  v_reversed_comp NUMERIC(10,2) := 0.00;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  SELECT
    id, business_id,
    business_setup_installment, setup_installment_applied,
    spei_compensation_applied, spei_compensation_settled
  INTO v_appt
  FROM public.appointments
  WHERE id = p_appointment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found');
  END IF;

  IF COALESCE(v_appt.setup_installment_applied, false) AND COALESCE(v_appt.business_setup_installment, 0) > 0 THEN
    v_reversed_setup := v_appt.business_setup_installment;
    UPDATE public.businesses
    SET setup_paid_amount = GREATEST(0.00, COALESCE(setup_paid_amount, 0.00) - v_reversed_setup),
        updated_at = NOW()
    WHERE id = v_appt.business_id;

    UPDATE public.appointments
    SET setup_installment_applied = false
    WHERE id = v_appt.id;
  END IF;

  IF COALESCE(v_appt.spei_compensation_settled, false) AND COALESCE(v_appt.spei_compensation_applied, 0) > 0 THEN
    v_reversed_comp := v_appt.spei_compensation_applied;
    UPDATE public.businesses
    SET platform_balance_due = COALESCE(platform_balance_due, 0.00) + v_reversed_comp,
        updated_at = NOW()
    WHERE id = v_appt.business_id;

    UPDATE public.appointments
    SET spei_compensation_settled = false
    WHERE id = v_appt.id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'reversed_setup', v_reversed_setup,
    'reversed_spei_compensation', v_reversed_comp
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.reverse_appointment_platform_finances(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_appointment_platform_finances(uuid) TO service_role;

-- 8. Fix get_client_notifications (prevent manage_token IDOR leak)
CREATE OR REPLACE FUNCTION public.get_client_notifications(
  p_client_phone text DEFAULT NULL::text,
  p_limit integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_digits TEXT := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
  v_norm_phone TEXT := CASE WHEN length(v_digits) >= 7 THEN right(v_digits, 10) ELSE NULL END;
  v_rows JSONB := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL AND v_norm_phone IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', sub.id,
    'recipient_role', sub.recipient_role,
    'business_id', sub.business_id,
    'appointment_id', sub.appointment_id,
    'type', sub.type,
    'title', sub.title,
    'body', sub.body,
    'action_url', CASE
      WHEN v_uid IS NOT NULL THEN sub.action_url
      WHEN sub.action_url LIKE '/?manage=%' THEN '/?tab=citas'
      ELSE sub.action_url
    END,
    'is_read', sub.is_read,
    'created_at', sub.created_at
  ) ORDER BY sub.created_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT n.*
    FROM public.notifications n
    WHERE n.recipient_role = 'client'
      AND (
        (v_uid IS NOT NULL AND n.recipient_user_id = v_uid)
        OR (
          v_uid IS NULL
          AND v_norm_phone IS NOT NULL
          AND n.recipient_user_id IS NULL
          AND right(regexp_replace(COALESCE(n.recipient_phone, ''), '\D', '', 'g'), 10) = v_norm_phone
        )
      )
    ORDER BY n.created_at DESC
    LIMIT LEAST(100, GREATEST(1, COALESCE(p_limit, 30)))
  ) sub;

  RETURN v_rows;
END;
$function$;

-- 9. Harden mark_client_notifications_read (same strict ownership scope + search_path)
CREATE OR REPLACE FUNCTION public.mark_client_notifications_read(p_client_phone text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
      OR (
        v_uid IS NULL
        AND v_norm_phone IS NOT NULL
        AND n.recipient_user_id IS NULL
        AND right(regexp_replace(COALESCE(n.recipient_phone, ''), '\D', '', 'g'), 10) = v_norm_phone
      )
    );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'updated', v_count);
END;
$function$;

-- 10. Harden confirm_spei_appointment (require pending_spei + confirmada; preserve booked total_price)
CREATE OR REPLACE FUNCTION public.confirm_spei_appointment(p_appointment_id uuid, p_approve boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_appt RECORD;
  v_biz RECORD;
  v_svc_price NUMERIC(10,2);
  v_maint_fee NUMERIC(10,2) := 0;
  v_setup_inst NUMERIC(10,2) := 0;
  v_due_delta NUMERIC(10,2) := 0;
  v_paid_amt NUMERIC(10,2) := 0;
  v_remaining NUMERIC(10,2) := 0;
  v_notif_body TEXT;
BEGIN
  SELECT * INTO v_appt FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT (public.is_business_member(v_appt.business_id) OR auth.role() = 'service_role') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_approve THEN
    IF v_appt.payment_status = 'spei_confirmed' THEN
      RETURN jsonb_build_object('ok', true, 'already_confirmed', true);
    END IF;
    IF v_appt.status <> 'confirmada' OR v_appt.payment_status <> 'pending_spei' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_state');
    END IF;

    PERFORM set_config('app.bypass_billing_guard', 'on', true);

    IF COALESCE(v_appt.total_price, 0) > 0 THEN
      v_svc_price := v_appt.total_price;
    ELSIF v_appt.service_id IS NOT NULL THEN
      SELECT price INTO v_svc_price FROM public.services WHERE id = v_appt.service_id;
      v_svc_price := COALESCE(v_svc_price, 0);
    ELSE
      v_svc_price := 0;
    END IF;

    SELECT id, deposit_type, deposit_value, maintenance_plan, maintenance_fee_per_booking,
           setup_total_amount, setup_paid_amount, setup_installment_per_booking, platform_balance_due
    INTO v_biz
    FROM public.businesses
    WHERE id = v_appt.business_id
    FOR UPDATE;

    v_maint_fee := CASE WHEN COALESCE(v_biz.maintenance_plan, 'flexible') = 'flexible' THEN COALESCE(v_biz.maintenance_fee_per_booking, 15.00) ELSE 0.00 END;
    v_setup_inst := CASE
      WHEN GREATEST(COALESCE(v_biz.setup_total_amount, 2500.00) - COALESCE(v_biz.setup_paid_amount, 0.00), 0) > 0
      THEN LEAST(COALESCE(v_biz.setup_installment_per_booking, 25.00), GREATEST(COALESCE(v_biz.setup_total_amount, 2500.00) - COALESCE(v_biz.setup_paid_amount, 0.00), 0))
      ELSE 0.00
    END;
    v_due_delta := v_maint_fee + v_setup_inst;

    IF COALESCE(v_appt.spei_payment_option, 'deposit') = 'full' OR COALESCE(v_appt.deposit_paid_amount, 0) >= v_svc_price THEN
      v_paid_amt := v_svc_price;
    ELSIF COALESCE(v_appt.deposit_paid_amount, 0) > 0 THEN
      v_paid_amt := LEAST(v_svc_price, v_appt.deposit_paid_amount);
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'fixed' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
      v_paid_amt := LEAST(v_svc_price, v_biz.deposit_value);
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'percent' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
      v_paid_amt := ROUND((v_svc_price * LEAST(100, GREATEST(0, v_biz.deposit_value))) / 100.0, 2);
    ELSE
      v_paid_amt := v_svc_price;
    END IF;
    v_remaining := GREATEST(0.00, v_svc_price - v_paid_amt);

    UPDATE public.appointments SET
      payment_method = 'spei_direct',
      payment_capture_mode = 'none',
      payment_status = 'spei_confirmed',
      status = 'confirmada',
      total_price = v_svc_price,
      deposit_paid_amount = v_paid_amt,
      remaining_balance = v_remaining,
      service_fee_amount = 0.00,
      business_maintenance_fee = v_maint_fee,
      business_setup_installment = v_setup_inst,
      business_net_deposit = GREATEST(0.00, v_paid_amt - v_due_delta)
    WHERE id = v_appt.id;

    UPDATE public.businesses
    SET platform_balance_due = COALESCE(platform_balance_due, 0.00) + v_due_delta,
        updated_at = NOW()
    WHERE id = v_appt.business_id;

    PERFORM public.apply_setup_installment(v_appt.id);

    IF v_remaining > 0 THEN
      v_notif_body := format('Confirmamos tu anticipo SPEI de $%s MXN para el %s a las %s hrs. Tu cita está asegurada; saldo restante al terminar tu sesión: $%s MXN.', to_char(v_paid_amt, 'FM999990'), v_appt.appointment_date, v_appt.time_slot, to_char(v_remaining, 'FM999990'));
    ELSE
      v_notif_body := format('Confirmamos tu pago completo SPEI de $%s MXN para el %s a las %s hrs. ¡Tu cita está 100%% liquidada y asegurada!', to_char(v_paid_amt, 'FM999990'), v_appt.appointment_date, v_appt.time_slot);
    END IF;

    INSERT INTO public.notifications (recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url)
    VALUES (v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'spei_confirmed', '¡Pago recibido! Tu cita está confirmada', v_notif_body, '/?manage=' || v_appt.manage_token::text);

    RETURN jsonb_build_object('ok', true, 'approved', true, 'payment_status', 'spei_confirmed', 'deposit_paid_amount', v_paid_amt, 'remaining_balance', v_remaining, 'platform_balance_added', v_due_delta);
  ELSE
    IF v_appt.status <> 'confirmada' OR v_appt.payment_status <> 'pending_spei' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_state');
    END IF;

    UPDATE public.appointments
    SET status = 'cancelada',
        payment_status = 'cancelled_hold',
        cancellation_reason = 'Comprobante SPEI rechazado por el estudio'
    WHERE id = v_appt.id;

    INSERT INTO public.notifications (recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url)
    VALUES (v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'cancellation', 'Comprobante SPEI no validado', 'El estudio no pudo validar el comprobante SPEI subido y el espacio fue liberado.', '/?tab=citas');

    RETURN jsonb_build_object('ok', true, 'approved', false, 'payment_status', 'cancelled_hold');
  END IF;
END;
$function$;

-- 11. Harden confirm_final_payment_and_complete (require en_curso, idempotent if completada)
CREATE OR REPLACE FUNCTION public.confirm_final_payment_and_complete(
  p_appointment_id uuid,
  p_method text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT (public.is_business_member(v_appt.business_id) OR auth.role() = 'service_role') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF v_appt.status = 'completada' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_completed', true,
      'status', 'completada',
      'final_payment_status', v_appt.final_payment_status,
      'final_amount_paid', COALESCE(v_appt.final_amount_paid, 0)
    );
  END IF;

  IF v_appt.status <> 'en_curso' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_state');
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

  INSERT INTO public.notifications (recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url)
  VALUES (
    v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'final_payment_confirmed',
    '¡Liquidación recibida · Sesión completada!',
    format('%s confirmó tu pago restante de $%s MXN (%s). ¡Gracias por tu visita! Tu servicio quedó 100%% liquidado.',
      v_appt.biz_name, to_char(v_paid_rest, 'FM999990'),
      CASE WHEN v_method = 'spei_direct' THEN 'Transferencia SPEI' ELSE 'Efectivo' END),
    '/?manage=' || v_appt.manage_token::text
  );

  RETURN jsonb_build_object('ok', true, 'status', 'completada', 'final_payment_status', 'paid', 'final_amount_paid', v_paid_rest);
END;
$function$;

-- 12. Harden staff_portal_action state transitions and protect SPEI/Stripe states
CREATE OR REPLACE FUNCTION public.staff_portal_action(
  p_staff_id uuid,
  p_business_id uuid,
  p_device_token text,
  p_action text,
  p_appointment_id uuid DEFAULT NULL::uuid,
  p_status text DEFAULT NULL::text,
  p_avatar_url text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_st RECORD;
  v_appt RECORD;
  v_clean_avatar TEXT := NULLIF(trim(COALESCE(p_avatar_url, '')), '');
BEGIN
  SELECT * INTO v_st
  FROM public.staff_specialists
  WHERE id = p_staff_id AND business_id = p_business_id AND COALESCE(is_active, true) = true;
  IF NOT FOUND OR v_st.device_token IS NULL OR COALESCE(p_device_token, '') <> v_st.device_token THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SESSION_REVOKED');
  END IF;

  IF p_action = 'toggle_status' THEN
    IF p_status NOT IN ('disponible', 'ocupado', 'descanso') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'invalid_status');
    END IF;
    UPDATE public.staff_specialists SET status = p_status, last_seen_at = NOW() WHERE id = v_st.id;
    RETURN jsonb_build_object('ok', true, 'status', p_status);
  ELSIF p_action = 'update_avatar' THEN
    IF v_clean_avatar IS NOT NULL AND v_clean_avatar NOT LIKE 'https://%/storage/v1/object/public/elevate-media/staff-avatars/%' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Ruta de foto no permitida.');
    END IF;
    UPDATE public.staff_specialists SET avatar_url = v_clean_avatar, last_seen_at = NOW() WHERE id = v_st.id;
    RETURN jsonb_build_object('ok', true, 'avatar_url', v_clean_avatar);
  ELSIF p_action = 'mark_notifications_read' THEN
    UPDATE public.notifications SET is_read = true WHERE business_id = p_business_id AND recipient_staff_id = v_st.id AND is_read = false;
    RETURN jsonb_build_object('ok', true);
  ELSIF p_action IN ('checkin', 'request_final_payment', 'complete_cash', 'complete_paid') THEN
    SELECT * INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id AND business_id = p_business_id AND specialist_id = v_st.id
    FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found');
    END IF;

    IF p_action = 'checkin' THEN
      IF v_appt.status <> 'confirmada' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo se puede hacer check-in en citas confirmadas.');
      END IF;
      IF v_appt.payment_status IN ('authorized', 'pending_spei') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El anticipo está pendiente de confirmación o captura en el panel principal.');
      END IF;
      UPDATE public.appointments SET status = 'en_curso', checked_in_at = COALESCE(checked_in_at, NOW()) WHERE id = v_appt.id;
    ELSIF p_action = 'request_final_payment' THEN
      IF v_appt.status <> 'en_curso' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo se puede solicitar liquidación en sesiones en curso.');
      END IF;
      UPDATE public.appointments SET final_payment_status = 'requested', final_payment_requested_at = NOW() WHERE id = v_appt.id;
      INSERT INTO public.notifications (recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url)
      VALUES (v_appt.user_id, v_appt.client_phone, 'client', p_business_id, v_appt.id, 'final_payment_requested', 'Liquida el saldo restante de tu sesión', format('Te resta por pagar $%s MXN. Elige Efectivo o Transferencia SPEI.', to_char(COALESCE(v_appt.remaining_balance, 0), 'FM999990')), '/?manage=' || v_appt.manage_token::text);
    ELSIF p_action = 'complete_cash' THEN
      IF v_appt.status = 'completada' THEN
        RETURN jsonb_build_object('ok', true, 'already_completed', true, 'action', p_action);
      END IF;
      IF v_appt.status <> 'en_curso' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo se puede cerrar una sesión en curso.');
      END IF;
      IF v_appt.final_payment_status = 'spei_submitted' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'La clienta ya envió un comprobante SPEI. Espera validación en caja.');
      END IF;
      UPDATE public.appointments
      SET
        status = 'completada',
        completed_at = COALESCE(completed_at, NOW()),
        final_payment_method = 'cash',
        final_payment_status = 'paid',
        final_amount_paid = CASE WHEN COALESCE(final_amount_paid, 0) > 0 THEN final_amount_paid ELSE GREATEST(0, COALESCE(remaining_balance, 0)) END,
        remaining_balance = 0,
        final_payment_confirmed_at = COALESCE(final_payment_confirmed_at, NOW())
      WHERE id = v_appt.id;
    ELSIF p_action = 'complete_paid' THEN
      IF v_appt.status = 'completada' THEN
        RETURN jsonb_build_object('ok', true, 'already_completed', true, 'action', p_action);
      END IF;
      IF v_appt.status <> 'en_curso' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo se puede completar una sesión en curso.');
      END IF;
      UPDATE public.appointments SET status = 'completada', completed_at = COALESCE(completed_at, NOW()) WHERE id = v_appt.id;
    END IF;
    RETURN jsonb_build_object('ok', true, 'action', p_action);
  END IF;

  RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
END;
$function$;

-- 13. Harden create_booking_spei_or_venue (advisory lock, suspended check, specialist ownership, receipt URL prefix)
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
SET search_path TO 'public'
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
  v_spec_ok BOOLEAN := true;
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
    SELECT EXISTS (
      SELECT 1 FROM public.staff_specialists
      WHERE id = p_specialist_id AND business_id = p_business_id AND COALESCE(is_active, true) = true
    ) INTO v_spec_ok;
    IF NOT v_spec_ok THEN
      RETURN jsonb_build_object('ok', false, 'error', 'La especialista seleccionada no pertenece a este negocio.');
    END IF;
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
      AND (p_specialist_id IS NULL OR o.specialist_id IS NULL OR o.specialist_id = p_specialist_id)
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
      AND (bs.specialist_id IS NULL OR p_specialist_id IS NULL OR bs.specialist_id = p_specialist_id)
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
    p_business_id, p_service_id, p_specialist_id, auth.uid(), trim(p_client_name), trim(p_client_phone),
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

-- 14. Harden attach_spei_receipt_by_token (search_path, require pending_spei, validate receipt prefix)
CREATE OR REPLACE FUNCTION public.attach_spei_receipt_by_token(p_token uuid, p_receipt_url text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_appt RECORD;
  v_url TEXT := trim(COALESCE(p_receipt_url, ''));
BEGIN
  IF p_token IS NULL OR length(v_url) < 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_payload');
  END IF;
  IF v_url NOT LIKE 'https://%/storage/v1/object/public/elevate-media/spei-receipts/%' OR v_url ~* '(\.\.|[\s<>])' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_receipt_url');
  END IF;

  SELECT id, business_id, user_id, client_phone, payment_status, status
  INTO v_appt
  FROM public.appointments
  WHERE manage_token = p_token
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF v_appt.status <> 'confirmada' OR v_appt.payment_status <> 'pending_spei' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_pending_spei');
  END IF;

  UPDATE public.appointments
  SET
    spei_receipt_url = v_url,
    spei_hold_expires_at = GREATEST(COALESCE(spei_hold_expires_at, NOW()), NOW() + interval '24 hours')
  WHERE id = v_appt.id;

  RETURN jsonb_build_object('ok', true, 'appointment_id', v_appt.id);
END;
$function$;

-- 15. Fix create_partner_branch (require existing business_owners membership or platform CEO)
CREATE OR REPLACE FUNCTION public.create_partner_branch(
  p_name text,
  p_vertical_key text,
  p_address text DEFAULT 'Dirección por configurar'::text,
  p_city text DEFAULT NULL::text,
  p_enabled_modules jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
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
  IF NOT (
    public.is_platform_ceo()
    OR EXISTS (SELECT 1 FROM public.business_owners bo WHERE bo.user_id = v_uid)
  ) THEN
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
    name, slug, type, subtitle, address, city, schedule, is_open, theme_config,
    enabled_modules, owner_pin, card_enabled, spei_enabled, spei_hold_minutes
  ) VALUES (
    v_clean_name, v_slug, v_db_type, 'Sucursal registrada en Elevate Node',
    COALESCE(NULLIF(trim(p_address), ''), 'Dirección por configurar'),
    NULLIF(trim(COALESCE(p_city, '')), ''), 'Lun a Sáb: 10:00 – 20:00',
    true, jsonb_build_object('vertical_key', v_vkey, 'city', COALESCE(NULLIF(trim(p_city), ''), '')),
    COALESCE(p_enabled_modules, '{}'::jsonb), '1234', false, true, 60
  )
  RETURNING * INTO v_new_biz;

  INSERT INTO public.business_owners (user_id, business_id, role)
  VALUES (v_uid, v_new_biz.id, 'owner');

  RETURN jsonb_build_object(
    'ok', true,
    'business', to_jsonb(v_new_biz) - 'owner_pin'
  );
END;
$function$;

-- 16. Fix ceo_get_apps_telemetry timezone (America/Mexico_City)
CREATE OR REPLACE FUNCTION public.ceo_get_apps_telemetry()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_b2c JSONB;
  v_b2b JSONB;
  v_db  JSONB;
  v_status_map JSONB;
  v_method_map JSONB;
  v_by_day JSONB;
  v_recent_appts JSONB;
  v_partners_ops JSONB;
  v_recent_notifs JSONB;
  v_tables JSONB;
  v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COALESCE(jsonb_object_agg(s.status, s.cnt), '{}'::jsonb)
  INTO v_status_map
  FROM (
    SELECT a.status, count(*)::int AS cnt
    FROM public.appointments a
    JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL
      AND a.created_at >= NOW() - interval '30 days'
    GROUP BY a.status
  ) s;

  SELECT COALESCE(jsonb_object_agg(m.payment_method, m.cnt), '{}'::jsonb)
  INTO v_method_map
  FROM (
    SELECT COALESCE(a.payment_method, 'spei_direct') AS payment_method, count(*)::int AS cnt
    FROM public.appointments a
    JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL
      AND a.created_at >= NOW() - interval '30 days'
    GROUP BY COALESCE(a.payment_method, 'spei_direct')
  ) m;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'day', to_char(d.dt, 'YYYY-MM-DD'),
    'label', to_char(d.dt, 'DD/MM'),
    'count', COALESCE(x.cnt, 0),
    'gmv', COALESCE(x.gmv, 0)
  ) ORDER BY d.dt ASC), '[]'::jsonb)
  INTO v_by_day
  FROM generate_series(v_today - 6, v_today, interval '1 day') AS d(dt)
  LEFT JOIN (
    SELECT
      (a.created_at AT TIME ZONE 'America/Mexico_City')::date AS day_key,
      count(*)::int AS cnt,
      COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv
    FROM public.appointments a
    JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL
      AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 6
    GROUP BY (a.created_at AT TIME ZONE 'America/Mexico_City')::date
  ) x ON x.day_key = d.dt::date;

  SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_recent_appts
  FROM (
    SELECT
      a.id,
      bx.name AS business_name,
      a.client_name,
      COALESCE(sv.name, 'Servicio') AS service_name,
      a.appointment_date,
      a.time_slot,
      COALESCE(a.total_price, 0) AS total_price,
      COALESCE(a.payment_method, 'spei_direct') AS payment_method,
      COALESCE(a.payment_status, 'pendiente') AS payment_status,
      a.status,
      a.created_at
    FROM public.appointments a
    JOIN public.businesses bx ON bx.id = a.business_id
    LEFT JOIN public.services sv ON sv.id = a.service_id
    WHERE bx.archived_at IS NULL
    ORDER BY a.created_at DESC
    LIMIT 15
  ) r;

  SELECT jsonb_build_object(
    'total_clients', COALESCE((
      SELECT count(*)::int FROM public.client_profiles cp
      JOIN public.businesses bx ON bx.id = cp.business_id
      WHERE bx.archived_at IS NULL
    ), 0),
    'new_clients_7d', COALESCE((
      SELECT count(*)::int FROM public.client_profiles cp
      JOIN public.businesses bx ON bx.id = cp.business_id
      WHERE bx.archived_at IS NULL AND cp.created_at >= NOW() - interval '7 days'
    ), 0),
    'appointments_total', COALESCE((
      SELECT count(*)::int FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL
    ), 0),
    'appointments_30d', COALESCE((
      SELECT count(*)::int FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days'
    ), 0),
    'completed_30d', COALESCE((
      SELECT count(*)::int FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days' AND a.status = 'completada'
    ), 0),
    'cancelled_30d', COALESCE((
      SELECT count(*)::int FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days' AND a.status = 'cancelada'
    ), 0),
    'no_show_30d', COALESCE((
      SELECT count(*)::int FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days' AND a.status = 'no_show'
    ), 0),
    'pending_spei', COALESCE((
      SELECT count(*)::int FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.payment_status = 'pending_spei'
    ), 0),
    'avg_ticket', COALESCE((
      SELECT round(avg(a.total_price)::numeric, 2) FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL
        AND a.created_at >= NOW() - interval '30 days'
        AND a.status IN ('confirmada', 'en_curso', 'completada')
    ), 0),
    'push_subscribers', COALESCE((SELECT count(*)::int FROM public.push_subscriptions), 0),
    'bookings_by_status', v_status_map,
    'bookings_by_method', v_method_map,
    'bookings_by_day', v_by_day,
    'recent_appointments', v_recent_appts
  ) INTO v_b2c;

  SELECT COALESCE(jsonb_agg(row_to_json(p) ORDER BY p.created_at DESC), '[]'::jsonb)
  INTO v_partners_ops
  FROM (
    SELECT
      b.id,
      b.name,
      b.slug,
      b.type,
      b.city,
      b.is_open,
      COALESCE(b.owner_pin_configured, false) AS owner_pin_configured,
      COALESCE(b.spei_enabled, true) AS spei_enabled,
      COALESCE(b.card_enabled, false) AS card_enabled,
      b.created_at,
      (SELECT count(*)::int FROM public.staff_specialists s WHERE s.business_id = b.id AND s.is_active = true) AS staff_count,
      (SELECT count(*)::int FROM public.services sv WHERE sv.business_id = b.id AND sv.is_active = true) AS services_count,
      (SELECT count(*)::int FROM public.client_profiles cp WHERE cp.business_id = b.id) AS clients_count,
      (SELECT count(*)::int FROM public.inventory_stock inv WHERE inv.business_id = b.id) AS inventory_count,
      (SELECT count(*)::int FROM public.inventory_stock inv WHERE inv.business_id = b.id AND inv.current_stock <= inv.min_stock) AS low_stock_count,
      (SELECT count(*)::int FROM public.promotions pr WHERE pr.business_id = b.id AND pr.is_active = true) AS promotions_count,
      (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= NOW() - interval '30 days') AS appointments_30d,
      COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.status IN ('confirmada', 'en_curso', 'completada') AND a.created_at >= NOW() - interval '30 days'), 0) AS gmv_30d
    FROM public.businesses b
    WHERE b.archived_at IS NULL
  ) p;

  SELECT COALESCE(jsonb_agg(row_to_json(n) ORDER BY n.created_at DESC), '[]'::jsonb)
  INTO v_recent_notifs
  FROM (
    SELECT
      nt.id,
      COALESCE(bx.name, 'Sistema') AS business_name,
      nt.type,
      nt.title,
      nt.body,
      nt.recipient_role,
      nt.is_read,
      nt.created_at
    FROM public.notifications nt
    LEFT JOIN public.businesses bx ON bx.id = nt.business_id
    ORDER BY nt.created_at DESC
    LIMIT 12
  ) n;

  SELECT jsonb_build_object(
    'total_staff', COALESCE((
      SELECT count(*)::int FROM public.staff_specialists s
      JOIN public.businesses bx ON bx.id = s.business_id
      WHERE bx.archived_at IS NULL AND s.is_active = true
    ), 0),
    'total_services', COALESCE((
      SELECT count(*)::int FROM public.services sv
      JOIN public.businesses bx ON bx.id = sv.business_id
      WHERE bx.archived_at IS NULL AND sv.is_active = true
    ), 0),
    'total_inventory_items', COALESCE((
      SELECT count(*)::int FROM public.inventory_stock inv
      JOIN public.businesses bx ON bx.id = inv.business_id
      WHERE bx.archived_at IS NULL
    ), 0),
    'low_stock_alerts', COALESCE((
      SELECT count(*)::int FROM public.inventory_stock inv
      JOIN public.businesses bx ON bx.id = inv.business_id
      WHERE bx.archived_at IS NULL AND inv.current_stock <= inv.min_stock
    ), 0),
    'active_promotions', COALESCE((
      SELECT count(*)::int FROM public.promotions pr
      JOIN public.businesses bx ON bx.id = pr.business_id
      WHERE bx.archived_at IS NULL AND pr.is_active = true
    ), 0),
    'notifications_7d', COALESCE((
      SELECT count(*)::int FROM public.notifications nt
      WHERE nt.created_at >= NOW() - interval '7 days'
    ), 0),
    'partners_ops', v_partners_ops,
    'recent_notifications', v_recent_notifs
  ) INTO v_b2b;

  SELECT jsonb_build_array(
    jsonb_build_object('name', 'businesses',             'label', 'Negocios / Sucursales', 'domain', 'Core', 'count', (SELECT count(*)::int FROM public.businesses WHERE archived_at IS NULL)),
    jsonb_build_object('name', 'appointments',           'label', 'Reservas y Citas',      'domain', 'B2C',  'count', (SELECT count(*)::int FROM public.appointments)),
    jsonb_build_object('name', 'services',               'label', 'Servicios Publicados',  'domain', 'B2B',  'count', (SELECT count(*)::int FROM public.services WHERE is_active = true)),
    jsonb_build_object('name', 'staff_specialists',      'label', 'Especialistas Activos', 'domain', 'B2B',  'count', (SELECT count(*)::int FROM public.staff_specialists WHERE is_active = true)),
    jsonb_build_object('name', 'client_profiles',        'label', 'Directorio Clientas',   'domain', 'B2C',  'count', (SELECT count(*)::int FROM public.client_profiles)),
    jsonb_build_object('name', 'inventory_stock',        'label', 'Insumos Inventario',    'domain', 'B2B',  'count', (SELECT count(*)::int FROM public.inventory_stock)),
    jsonb_build_object('name', 'promotions',             'label', 'Promociones',           'domain', 'B2C',  'count', (SELECT count(*)::int FROM public.promotions)),
    jsonb_build_object('name', 'notifications',          'label', 'Notificaciones In-App', 'domain', 'Core', 'count', (SELECT count(*)::int FROM public.notifications)),
    jsonb_build_object('name', 'push_subscriptions',     'label', 'Suscripciones Push',    'domain', 'B2C',  'count', (SELECT count(*)::int FROM public.push_subscriptions)),
    jsonb_build_object('name', 'platform_saas_payments', 'label', 'Pagos SaaS (CEO)',      'domain', 'CEO',  'count', (SELECT count(*)::int FROM public.platform_saas_payments))
  ) INTO v_tables;

  v_db := jsonb_build_object('tables', v_tables);

  RETURN jsonb_build_object(
    'ok', true,
    'generated_at', NOW(),
    'b2c', v_b2c,
    'b2b', v_b2b,
    'database', v_db
  );
END;
$function$;

-- 17. Restrict storage.objects UPDATE/DELETE to owner or platform CEO (stop cross-tenant deletion)
ALTER POLICY elevate_media_auth_update ON storage.objects
  USING (
    bucket_id = 'elevate-media'::text
    AND (owner = auth.uid() OR public.is_platform_ceo())
  );

ALTER POLICY elevate_media_auth_delete ON storage.objects
  USING (
    bucket_id = 'elevate-media'::text
    AND (owner = auth.uid() OR public.is_platform_ceo())
  );

-- 18. Set immutable search_path on all flagged SECURITY DEFINER functions
ALTER FUNCTION public.is_business_member(uuid) SET search_path = public;
ALTER FUNCTION public.handle_new_b2b_user() SET search_path = public;
ALTER FUNCTION public.sync_client_profile_from_appointment() SET search_path = public;
ALTER FUNCTION public.get_client_service_eligibility(uuid, text, uuid) SET search_path = public;
ALTER FUNCTION public.get_busy_slots(uuid, date, uuid) SET search_path = public;
ALTER FUNCTION public.get_client_available_credit(uuid, text) SET search_path = public;
ALTER FUNCTION public.redeem_client_credit_for_booking(uuid, text, uuid, numeric) SET search_path = public;

-- 19. Revoke direct execution on trigger functions & service-only credit redemption RPC
REVOKE EXECUTE ON FUNCTION public.dispatch_notification_push_trigger() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.deduct_inventory_on_appointment_complete() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_on_appointment_events() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.protect_business_billing_columns() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_client_profile_from_appointment() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_b2b_user() FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.redeem_client_credit_for_booking(uuid, text, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_client_credit_for_booking(uuid, text, uuid, numeric) TO service_role;

-- 20. Add missing btree indexes for all 20 unindexed foreign keys
CREATE INDEX IF NOT EXISTS idx_staff_specialists_business_id ON public.staff_specialists (business_id);
CREATE INDEX IF NOT EXISTS idx_services_parent_service_id ON public.services (parent_service_id);
CREATE INDEX IF NOT EXISTS idx_appointments_service_id ON public.appointments (service_id);
CREATE INDEX IF NOT EXISTS idx_appointments_specialist_id ON public.appointments (specialist_id);
CREATE INDEX IF NOT EXISTS idx_inventory_stock_business_id ON public.inventory_stock (business_id);
CREATE INDEX IF NOT EXISTS idx_daily_metrics_business_id ON public.daily_metrics (business_id);
CREATE INDEX IF NOT EXISTS idx_business_owners_business_id ON public.business_owners (business_id);
CREATE INDEX IF NOT EXISTS idx_blocked_slots_specialist_id ON public.blocked_slots (specialist_id);
CREATE INDEX IF NOT EXISTS idx_waitlist_service_id ON public.waitlist (service_id);
CREATE INDEX IF NOT EXISTS idx_client_profiles_last_base_service_id ON public.client_profiles (last_base_service_id);
CREATE INDEX IF NOT EXISTS idx_client_credits_source_appointment_id ON public.client_credits (source_appointment_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_business_id ON public.push_subscriptions (business_id);
CREATE INDEX IF NOT EXISTS idx_notifications_appointment_id ON public.notifications (appointment_id);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_staff_id ON public.notifications (recipient_staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_shift_reports_business_id ON public.staff_shift_reports (business_id);
CREATE INDEX IF NOT EXISTS idx_staff_shift_reports_staff_id ON public.staff_shift_reports (staff_id);
CREATE INDEX IF NOT EXISTS idx_service_inventory_items_business_id ON public.service_inventory_items (business_id);
CREATE INDEX IF NOT EXISTS idx_service_inventory_items_inventory_item_id ON public.service_inventory_items (inventory_item_id);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_appointment_id ON public.inventory_movements (appointment_id);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_inventory_item_id ON public.inventory_movements (inventory_item_id);
