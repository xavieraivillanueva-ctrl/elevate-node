-- Migration #38: Enforce valid 18-digit CLABE before enabling SPEI payments
UPDATE public.businesses
SET spei_enabled = false
WHERE spei_enabled = true
  AND length(regexp_replace(COALESCE(spei_clabe, clabe_payout, ''), '\D', '', 'g')) <> 18;

-- Update create_partner_branch() so new branches start with spei_enabled = false until CLABE is configured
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
 SET search_path TO 'public', 'pg_temp'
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
    COALESCE(p_enabled_modules, '{}'::jsonb), '1234', false, false, 60
  )
  RETURNING * INTO v_new_biz;

  INSERT INTO public.business_owners (user_id, business_id, role)
  VALUES (v_uid, v_new_biz.id, 'owner');

  INSERT INTO public.business_folio_counters (business_id, next_client_number, next_appointment_number, updated_at)
  VALUES (v_new_biz.id, 1000, 1000, NOW())
  ON CONFLICT (business_id) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'business', to_jsonb(v_new_biz) - 'owner_pin'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_partner_branch(text, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_partner_branch(text, text, text, text, jsonb) TO authenticated;

-- Enforce CLABE gate in create_booking_spei_or_venue()
CREATE OR REPLACE FUNCTION public.create_booking_spei_or_venue(
  p_business_id uuid, p_service_id uuid, p_specialist_id uuid, p_client_name text, p_client_phone text,
  p_client_email text, p_appointment_date date, p_time_slot text, p_payment_mode text,
  p_spei_option text DEFAULT 'deposit'::text, p_spei_receipt_url text DEFAULT NULL::text, p_manage_token uuid DEFAULT NULL::uuid
)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_biz RECORD; v_svc RECORD; v_full_price NUMERIC(10,2); v_deposit_amt NUMERIC(10,2); v_remaining NUMERIC(10,2);
  v_clean_phone TEXT; v_hold_mins INT; v_hold_expires TIMESTAMPTZ := NULL; v_token UUID := COALESCE(p_manage_token, gen_random_uuid());
  v_duration INT; v_buffer INT; v_new_start_min INT; v_new_end_min INT; v_new_start_ts TIMESTAMPTZ; v_new_end_ts TIMESTAMPTZ;
  v_conflict BOOLEAN := false; v_pay_status TEXT; v_pay_method TEXT; v_spei_opt TEXT := CASE WHEN p_spei_option = 'full' THEN 'full' ELSE 'deposit' END;
  v_receipt TEXT := NULLIF(trim(COALESCE(p_spei_receipt_url, '')), ''); v_appt_id UUID; v_folio_number INTEGER; v_client_number INTEGER;
  v_resolved_specialist_id UUID := p_specialist_id; v_spec_schedule JSONB;
BEGIN
  IF length(trim(COALESCE(p_client_name, ''))) < 2 THEN RETURN jsonb_build_object('ok', false, 'error', 'Ingresa tu nombre completo.'); END IF;
  v_clean_phone := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) < 10 THEN RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un número de teléfono válido (mínimo 10 dígitos).'); END IF;
  IF p_time_slot IS NULL OR p_time_slot !~ '^\d{2}:\d{2}$' OR p_appointment_date IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Fecha u horario inválido.'); END IF;
  IF v_receipt IS NOT NULL AND (v_receipt NOT LIKE 'https://%/storage/v1/object/public/elevate-media/spei-receipts/%' OR v_receipt ~* '(\.\.|[\s<>])') THEN RETURN jsonb_build_object('ok', false, 'error', 'URL de comprobante inválida.'); END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || p_appointment_date::text));
  SELECT * INTO v_biz FROM public.businesses WHERE id = p_business_id AND is_open = true AND archived_at IS NULL AND COALESCE(platform_suspended, false) = false;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'El negocio no está aceptando reservas en este momento.'); END IF;
  SELECT * INTO v_svc FROM public.services WHERE id = p_service_id AND business_id = p_business_id AND is_active = true;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'El servicio seleccionado ya no está disponible.'); END IF;
  IF p_specialist_id IS NOT NULL THEN
    SELECT ss.schedule_config INTO v_spec_schedule FROM public.staff_specialists ss WHERE ss.id = p_specialist_id AND ss.business_id = p_business_id AND COALESCE(ss.is_active, true) = true;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'La especialista seleccionada no pertenece a este negocio.'); END IF;
    IF public.is_specialist_available_at(v_spec_schedule, EXTRACT(DOW FROM p_appointment_date)::INT, p_time_slot::TIME) IS NOT TRUE THEN RETURN jsonb_build_object('ok', false, 'error', 'El especialista seleccionado no labora o está en descanso en este horario.'); END IF;
  ELSIF COALESCE((v_biz.modules_enabled->>'multi_staff')::boolean, false) = true THEN
    BEGIN
      v_resolved_specialist_id := public.assign_available_specialist(p_business_id, p_appointment_date, p_time_slot::time);
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM = 'NO_STAFF_AVAILABLE_FOR_SLOT' THEN RETURN jsonb_build_object('ok', false, 'error', 'Todas las sillas configuradas se encuentran ocupadas o fuera de servicio para este horario.'); ELSE RAISE; END IF;
    END;
  END IF;
  v_duration := COALESCE(v_svc.duration_minutes, 45); v_buffer := COALESCE(v_svc.buffer_minutes, 10);
  v_new_start_min := split_part(p_time_slot, ':', 1)::int * 60 + split_part(p_time_slot, ':', 2)::int;
  v_new_end_min := v_new_start_min + v_duration + v_buffer;
  v_new_start_ts := ((p_appointment_date::text || ' ' || p_time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
  v_new_end_ts := v_new_start_ts + make_interval(mins => v_duration + v_buffer);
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
      AND bs.start_at < v_new_end_ts AND bs.end_at > v_new_start_ts
  ) INTO v_conflict;
  IF v_conflict THEN RETURN jsonb_build_object('ok', false, 'error', 'Este horario está bloqueado por el negocio.'); END IF;
  v_full_price := GREATEST(0, COALESCE(v_svc.price, 0));
  IF p_payment_mode = 'venue' THEN
    IF NOT COALESCE(v_biz.allow_pay_at_venue, false) OR (COALESCE(v_biz.deposit_type, 'none') <> 'none' AND COALESCE(v_biz.deposit_value, 0) > 0) THEN RETURN jsonb_build_object('ok', false, 'error', 'Este negocio requiere anticipo para reservar.'); END IF;
    v_pay_status := 'en_local'; v_pay_method := 'card'; v_deposit_amt := 0; v_remaining := v_full_price;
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
  ELSE RETURN jsonb_build_object('ok', false, 'error', 'Modalidad de pago no válida.'); END IF;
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
  ) RETURNING id, folio_number INTO v_appt_id, v_folio_number;
  SELECT cp.client_number INTO v_client_number FROM public.client_profiles cp WHERE cp.business_id = p_business_id AND cp.client_phone = trim(p_client_phone) LIMIT 1;
  RETURN jsonb_build_object(
    'ok', true, 'appointment_id', v_appt_id, 'manage_token', v_token,
    'folio_number', v_folio_number,
    'appointment_folio', CASE WHEN v_folio_number IS NOT NULL THEN ('RES-' || v_folio_number::text) ELSE NULL END,
    'client_number', v_client_number,
    'client_folio', CASE WHEN v_client_number IS NOT NULL THEN ('CLI-' || v_client_number::text) ELSE NULL END,
    'total_price', v_full_price, 'deposit_paid_amount', v_deposit_amt, 'remaining_balance', v_remaining, 'payment_status', v_pay_status
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.create_booking_spei_or_venue(uuid, uuid, uuid, text, text, text, date, text, text, text, text, uuid) TO anon, authenticated;
