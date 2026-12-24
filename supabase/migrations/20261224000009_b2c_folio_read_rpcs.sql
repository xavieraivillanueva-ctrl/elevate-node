-- Migration #35: Read RPCs for B2C appointment & client folios
CREATE OR REPLACE FUNCTION public.get_appointment_by_token(p_token uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row RECORD; v_appt_ts TIMESTAMPTZ; v_window_hours INT;
  v_can_reschedule BOOLEAN := false; v_can_cancel BOOLEAN := false; v_deposit_forfeited BOOLEAN := false;
  v_has_card_refund_eligible BOOLEAN := false; v_has_credit_eligible BOOLEAN := false; v_existing_review JSONB := NULL;
BEGIN
  SELECT
    a.id, a.folio_number, a.business_id, a.service_id, a.specialist_id, a.client_name, a.client_phone,
    a.appointment_date, a.time_slot, a.total_price, a.deposit_paid_amount, a.service_fee_amount,
    a.remaining_balance, a.payment_status, a.payment_method, a.payment_capture_mode,
    a.spei_payment_option, a.stripe_payment_intent_id, a.spei_receipt_url, a.spei_hold_expires_at,
    a.credit_applied_amount, a.final_payment_status, a.final_payment_method, a.final_spei_receipt_url,
    a.final_payment_requested_at, a.final_payment_confirmed_at, a.final_amount_paid, a.status,
    a.manage_token, a.cancellation_reason, cp.client_number,
    b.name AS business_name, b.slug AS business_slug, b.address AS business_address,
    b.theme_config->>'logo_url' AS biz_logo_url, COALESCE(b.city, b.theme_config->>'city') AS business_city,
    b.latitude AS business_latitude, b.longitude AS business_longitude, b.maps_url AS business_maps_url,
    b.working_hours, b.cancellation_window_hours, b.spei_bank_name, b.spei_beneficiary,
    COALESCE(b.spei_clabe, b.clabe_payout) AS spei_clabe, COALESCE(b.spei_hold_minutes, 60) AS spei_hold_minutes,
    COALESCE((b.modules_enabled->>'reputation_shield')::boolean, false) AS reputation_shield_enabled,
    NULLIF(trim(COALESCE(b.google_reviews_url, '')), '') AS google_reviews_url,
    COALESCE(s.name, 'Servicio') AS service_name, COALESCE(s.duration_minutes, 45) AS duration_minutes,
    COALESCE(s.buffer_minutes, 15) AS buffer_minutes, COALESCE(st.name, 'Especialista') AS specialist_name
  INTO v_row
  FROM public.appointments a
  JOIN public.businesses b ON b.id = a.business_id
  LEFT JOIN public.client_profiles cp ON cp.business_id = a.business_id AND cp.client_phone = a.client_phone
  LEFT JOIN public.services s ON s.id = a.service_id
  LEFT JOIN public.staff_specialists st ON st.id = a.specialist_id
  WHERE a.manage_token = p_token LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_window_hours := COALESCE(v_row.cancellation_window_hours, 24);
  v_appt_ts := ((v_row.appointment_date::text || ' ' || v_row.time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
  v_has_card_refund_eligible := (COALESCE(v_row.payment_method, 'card') = 'card' AND v_row.payment_status IN ('authorized', 'captured', 'pagado') AND COALESCE(v_row.deposit_paid_amount, 0) > 0);
  v_has_credit_eligible := (v_row.payment_status IN ('captured', 'pagado', 'spei_confirmed') AND COALESCE(v_row.deposit_paid_amount, 0) > 0);
  IF v_row.status = 'confirmada' AND v_appt_ts > NOW() THEN
    v_can_cancel := true;
    v_can_reschedule := ((v_appt_ts - NOW()) >= make_interval(hours => v_window_hours));
    v_deposit_forfeited := NOT v_can_reschedule;
  END IF;
  SELECT jsonb_build_object('rating', r.rating, 'comment', r.comment, 'routed_to_google', r.routed_to_google, 'created_at', r.created_at)
  INTO v_existing_review FROM public.appointment_reviews r WHERE r.appointment_id = v_row.id LIMIT 1;
  RETURN jsonb_build_object(
    'id', v_row.id, 'folio_number', v_row.folio_number,
    'appointment_folio', CASE WHEN v_row.folio_number IS NOT NULL THEN ('RES-' || v_row.folio_number::text) ELSE NULL END,
    'client_number', v_row.client_number,
    'client_folio', CASE WHEN v_row.client_number IS NOT NULL THEN ('CLI-' || v_row.client_number::text) ELSE NULL END,
    'business_id', v_row.business_id, 'service_id', v_row.service_id, 'specialist_id', v_row.specialist_id,
    'client_name', v_row.client_name, 'client_phone', v_row.client_phone, 'appointment_date', v_row.appointment_date, 'time_slot', v_row.time_slot,
    'total_price', v_row.total_price, 'deposit_paid_amount', v_row.deposit_paid_amount, 'service_fee_amount', COALESCE(v_row.service_fee_amount, 0),
    'remaining_balance', v_row.remaining_balance, 'payment_status', v_row.payment_status, 'payment_method', v_row.payment_method,
    'payment_capture_mode', v_row.payment_capture_mode, 'spei_payment_option', COALESCE(v_row.spei_payment_option, 'deposit'),
    'spei_receipt_url', v_row.spei_receipt_url, 'spei_hold_expires_at', v_row.spei_hold_expires_at,
    'credit_applied_amount', COALESCE(v_row.credit_applied_amount, 0), 'final_payment_status', COALESCE(v_row.final_payment_status, 'none'),
    'final_payment_method', v_row.final_payment_method, 'final_spei_receipt_url', v_row.final_spei_receipt_url,
    'final_amount_paid', COALESCE(v_row.final_amount_paid, 0), 'status', v_row.status, 'manage_token', v_row.manage_token,
    'cancellation_reason', v_row.cancellation_reason, 'business_name', v_row.business_name, 'business_slug', v_row.business_slug,
    'business_address', v_row.business_address, 'business_logo_url', NULLIF(trim(COALESCE(v_row.biz_logo_url, '')), ''),
    'business_city', v_row.business_city, 'business_latitude', v_row.business_latitude, 'business_longitude', v_row.business_longitude,
    'business_maps_url', v_row.business_maps_url, 'working_hours', v_row.working_hours, 'cancellation_window_hours', v_window_hours,
    'spei_bank_name', v_row.spei_bank_name, 'spei_beneficiary', v_row.spei_beneficiary, 'spei_clabe', v_row.spei_clabe,
    'spei_hold_minutes', v_row.spei_hold_minutes, 'service_name', v_row.service_name, 'duration_minutes', v_row.duration_minutes,
    'buffer_minutes', v_row.buffer_minutes, 'specialist_name', v_row.specialist_name, 'can_reschedule', v_can_reschedule,
    'can_cancel', v_can_cancel, 'can_cancel_with_credit', (v_can_reschedule AND v_has_credit_eligible),
    'can_cancel_with_refund', (v_can_reschedule AND v_has_card_refund_eligible),
    'deposit_forfeited_on_late_cancel', v_deposit_forfeited, 'can_self_manage', (v_can_reschedule OR v_can_cancel),
    'reputation_shield_enabled', v_row.reputation_shield_enabled,
    'google_reviews_url', CASE WHEN v_row.reputation_shield_enabled THEN v_row.google_reviews_url ELSE NULL END,
    'existing_review', v_existing_review
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_appointment_by_token(uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_my_b2c_client_folios()
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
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
      EXISTS (SELECT 1 FROM public.appointments a WHERE a.business_id = cp.business_id AND a.user_id = v_uid AND a.client_phone = cp.client_phone)
      OR (v_phone IS NOT NULL AND regexp_replace(cp.client_phone, '\D', '', 'g') = v_phone)
      OR (v_email IS NOT NULL AND lower(NULLIF(trim(COALESCE(cp.client_email, '')), '')) = v_email)
    );
  RETURN v_rows;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_my_b2c_client_folios() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_b2c_client_folios() TO authenticated;
