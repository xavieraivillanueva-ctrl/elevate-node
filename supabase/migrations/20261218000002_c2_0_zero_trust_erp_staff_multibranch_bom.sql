-- ==============================================================================
-- ORDEN EJECUTIVA C2.0 – C2.3 — ELEVATE NODE VERTICAL ERP
-- 1. Eliminar negocio de ejemplo Urban Barbería (queda solo Dary Lashes)
-- 2. Blindaje Zero-Trust P0 (RLS, SECURITY DEFINER, Billing Guard, Storage, Credits)
-- 3. Notificaciones 100% In-App + por Especialista (sin Twilio/WhatsApp)
-- 4. Ubicación real (latitude, longitude, maps_url, city)
-- 5. Portal de Empleados (QR + PIN + device_token + turnos inmutables) + PIN Dueño
-- 6. Multi-Sucursal (crear / archivar / resumen consolidado)
-- 7. Inventario Inteligente BOM (stock decimal, recetas, auto-descuento, kardex)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. ELIMINAR NEGOCIO DE EJEMPLO "URBAN BARBERÍA"
-- ------------------------------------------------------------------------------
DELETE FROM public.businesses
WHERE slug = 'urban-barberia'
   OR id = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';

-- ------------------------------------------------------------------------------
-- 2. COLUMNAS NUEVAS EN public.businesses (MAPAS, PIN DUEÑO, ARCHIVADO, MÓDULOS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS maps_url TEXT,
    ADD COLUMN IF NOT EXISTS city TEXT,
    ADD COLUMN IF NOT EXISTS owner_pin TEXT NOT NULL DEFAULT '1234',
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS enabled_modules JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE public.businesses
SET
    city = COALESCE(NULLIF(trim(city), ''), 'Monterrey, N.L.'),
    latitude = COALESCE(latitude, 25.7368),
    longitude = COALESCE(longitude, -100.3712),
    maps_url = COALESCE(
        NULLIF(trim(maps_url), ''),
        'https://www.google.com/maps/search/?api=1&query=Oceano+Artico+204+Col+Loma+Linda+Monterrey+NL'
    ),
    enabled_modules = '{"retouchCycles":true,"inventoryBom":true,"promotions":true,"clinicalNotes":true,"staffPortal":true}'::jsonb,
    owner_pin = COALESCE(NULLIF(trim(owner_pin), ''), '1234'),
    updated_at = NOW()
WHERE id = 'd1a2b3c4-5678-4abc-9def-100000000001' OR slug = 'dary-lashes';

-- ------------------------------------------------------------------------------
-- 3. BLINDAJE ZERO-TRUST P0 (ROLES, BUSINESSES, APPOINTMENTS, STORAGE, PUSH)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_business_owner(p_business_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.business_owners bo
        WHERE bo.business_id = p_business_id
          AND bo.user_id = auth.uid()
          AND bo.role IN ('owner', 'admin')
    );
$$;

GRANT EXECUTE ON FUNCTION public.is_business_owner(UUID) TO authenticated, service_role;

-- Proteger businesses contra borrado físico y manipulación de facturación plataforma
DROP POLICY IF EXISTS "businesses_public_select" ON public.businesses;
CREATE POLICY "businesses_public_select" ON public.businesses
    FOR SELECT
    USING (is_open = true AND archived_at IS NULL);

DROP POLICY IF EXISTS "businesses_owner_manage" ON public.businesses;
DROP POLICY IF EXISTS "businesses_member_select" ON public.businesses;
DROP POLICY IF EXISTS "businesses_member_update" ON public.businesses;

CREATE POLICY "businesses_member_select" ON public.businesses
    FOR SELECT
    TO authenticated
    USING (public.is_business_member(id));

CREATE POLICY "businesses_member_update" ON public.businesses
    FOR UPDATE
    TO authenticated
    USING (public.is_business_member(id))
    WITH CHECK (public.is_business_member(id));

CREATE OR REPLACE FUNCTION public.protect_business_billing_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.role() = 'service_role'
       OR COALESCE(current_setting('app.bypass_billing_guard', true), '') = 'on' THEN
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
    NEW.owner_pin := OLD.owner_pin;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_business_billing_columns ON public.businesses;
CREATE TRIGGER trg_protect_business_billing_columns
    BEFORE UPDATE ON public.businesses
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_business_billing_columns();

-- Columnas de idempotencia en appointments
ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS spei_compensation_settled BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS inventory_deducted_at TIMESTAMPTZ;

-- Endurecer RPCs internos solo service_role (REVOKE FROM PUBLIC, anon, authenticated)
CREATE OR REPLACE FUNCTION public.apply_setup_installment(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_appt RECORD;
    v_biz RECORD;
    v_new_paid NUMERIC(10,2);
BEGIN
    PERFORM set_config('app.bypass_billing_guard', 'on', true);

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

REVOKE ALL ON FUNCTION public.apply_setup_installment(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_setup_installment(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.apply_spei_compensation(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    PERFORM set_config('app.bypass_billing_guard', 'on', true);

    SELECT id, business_id, spei_compensation_applied, spei_compensation_settled
    INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id
    FOR UPDATE;

    IF NOT FOUND OR COALESCE(v_appt.spei_compensation_applied, 0) <= 0 THEN
        RETURN jsonb_build_object('ok', true, 'compensated', 0);
    END IF;

    IF COALESCE(v_appt.spei_compensation_settled, false) THEN
        RETURN jsonb_build_object('ok', true, 'already_settled', true, 'compensated', 0);
    END IF;

    UPDATE public.businesses
    SET
        platform_balance_due = GREATEST(0.00, COALESCE(platform_balance_due, 0.00) - v_appt.spei_compensation_applied),
        updated_at = NOW()
    WHERE id = v_appt.business_id;

    UPDATE public.appointments
    SET spei_compensation_settled = true
    WHERE id = v_appt.id;

    RETURN jsonb_build_object('ok', true, 'compensated', v_appt.spei_compensation_applied);
END;
$$;

REVOKE ALL ON FUNCTION public.apply_spei_compensation(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_spei_compensation(UUID) TO service_role;

REVOKE ALL ON FUNCTION public.redeem_client_credit_for_booking(UUID, TEXT, UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_client_credit_for_booking(UUID, TEXT, UUID, NUMERIC) TO service_role;

-- Reemplazar INSERT directo de anon en appointments por RPC seguro create_booking_spei_or_venue
DROP POLICY IF EXISTS "appointments_b2c_insert" ON public.appointments;

CREATE OR REPLACE FUNCTION public.create_booking_spei_or_venue(
    p_business_id UUID,
    p_service_id UUID,
    p_specialist_id UUID,
    p_client_name TEXT,
    p_client_phone TEXT,
    p_client_email TEXT,
    p_appointment_date DATE,
    p_time_slot TEXT,
    p_payment_mode TEXT,
    p_spei_option TEXT DEFAULT 'deposit',
    p_spei_receipt_url TEXT DEFAULT NULL,
    p_manage_token UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
BEGIN
    IF length(trim(COALESCE(p_client_name, ''))) < 2 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ingresa tu nombre completo.');
    END IF;

    v_clean_phone := regexp_replace(COALESCE(p_client_phone, ''), '\D', '', 'g');
    IF length(v_clean_phone) < 7 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un número de teléfono válido (mínimo 10 dígitos).');
    END IF;

    IF p_time_slot IS NULL OR p_time_slot !~ '^\d{2}:\d{2}$' OR p_appointment_date IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Fecha u horario inválido.');
    END IF;

    SELECT * INTO v_biz
    FROM public.businesses
    WHERE id = p_business_id
      AND is_open = true
      AND archived_at IS NULL;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El negocio no está aceptando reservas en este momento.');
    END IF;

    SELECT * INTO v_svc
    FROM public.services
    WHERE id = p_service_id
      AND business_id = p_business_id
      AND is_active = true;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El servicio seleccionado ya no está disponible.');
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
        SELECT 1
        FROM public.appointments o
        LEFT JOIN public.services os ON os.id = o.service_id
        WHERE o.business_id = p_business_id
          AND o.appointment_date = p_appointment_date
          AND o.status NOT IN ('cancelada', 'no_show')
          AND (
              o.payment_status <> 'pending_spei'
              OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW())
          )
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
        SELECT 1
        FROM public.blocked_slots bs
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
        IF NOT COALESCE(v_biz.allow_pay_at_venue, false)
           OR (COALESCE(v_biz.deposit_type, 'none') <> 'none' AND COALESCE(v_biz.deposit_value, 0) > 0) THEN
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
        v_hold_expires := CASE
            WHEN v_receipt IS NOT NULL THEN NOW() + interval '24 hours'
            ELSE NOW() + make_interval(mins => v_hold_mins)
        END;
        v_pay_status := 'pending_spei';
        v_pay_method := 'spei_direct';
    ELSE
        RETURN jsonb_build_object('ok', false, 'error', 'Modalidad de pago no válida.');
    END IF;

    INSERT INTO public.appointments (
        business_id, service_id, specialist_id, user_id,
        client_name, client_phone, client_email,
        appointment_date, time_slot,
        total_price, deposit_paid_amount, service_fee_amount, remaining_balance,
        payment_method, payment_capture_mode, spei_payment_option, payment_status,
        spei_receipt_url, spei_hold_expires_at,
        status, manage_token
    ) VALUES (
        p_business_id, p_service_id, p_specialist_id, auth.uid(),
        trim(p_client_name), trim(p_client_phone), NULLIF(trim(COALESCE(p_client_email, '')), ''),
        p_appointment_date, p_time_slot,
        v_full_price, v_deposit_amt, 0, v_remaining,
        v_pay_method, 'none', v_spei_opt, v_pay_status,
        v_receipt, v_hold_expires,
        'confirmada', v_token
    )
    RETURNING id INTO v_appt_id;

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
$$;

GRANT EXECUTE ON FUNCTION public.create_booking_spei_or_venue(UUID, UUID, UUID, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, UUID) TO anon, authenticated, service_role;

-- Endurecer push_subscriptions RLS (evitar robo de Push B2B cross-tenant)
DROP POLICY IF EXISTS "push_subscriptions_own_manage" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_own_manage" ON public.push_subscriptions
    FOR ALL
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (
        auth.uid() = user_id
        AND (
            (role = 'client' AND business_id IS NULL)
            OR (role = 'business' AND business_id IS NOT NULL AND public.is_business_member(business_id))
        )
    );

-- Endurecer Storage elevate-media (sin SVG XSS, agregar PDF real, restringir UPDATE/DELETE)
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','application/pdf']
WHERE id = 'elevate-media';

DROP POLICY IF EXISTS "elevate_media_auth_insert" ON storage.objects;
DROP POLICY IF EXISTS "elevate_media_auth_update" ON storage.objects;
DROP POLICY IF EXISTS "elevate_media_auth_delete" ON storage.objects;
DROP POLICY IF EXISTS "elevate_media_anon_spei_insert" ON storage.objects;

CREATE POLICY "elevate_media_anon_spei_insert" ON storage.objects
    FOR INSERT
    TO anon
    WITH CHECK (
        bucket_id = 'elevate-media'
        AND (storage.foldername(name))[1] = 'spei-receipts'
    );

CREATE POLICY "elevate_media_auth_insert" ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'elevate-media'
        AND (
            (storage.foldername(name))[1] = 'spei-receipts'
            OR (
                (storage.foldername(name))[1] = 'avatars'
                AND name LIKE ('avatars/' || auth.uid()::text || '-%')
            )
            OR (
                EXISTS (SELECT 1 FROM public.business_owners bo WHERE bo.user_id = auth.uid())
                AND (storage.foldername(name))[1] IN ('banners', 'avatars', 'services', 'promotions')
            )
        )
    );

CREATE POLICY "elevate_media_auth_update" ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'elevate-media'
        AND (
            ((storage.foldername(name))[1] = 'avatars' AND name LIKE ('avatars/' || auth.uid()::text || '-%'))
            OR (
                EXISTS (SELECT 1 FROM public.business_owners bo WHERE bo.user_id = auth.uid())
                AND (storage.foldername(name))[1] IN ('banners', 'avatars', 'services', 'promotions')
            )
        )
    );

CREATE POLICY "elevate_media_auth_delete" ON storage.objects
    FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'elevate-media'
        AND (
            ((storage.foldername(name))[1] = 'avatars' AND name LIKE ('avatars/' || auth.uid()::text || '-%'))
            OR (
                EXISTS (SELECT 1 FROM public.business_owners bo WHERE bo.user_id = auth.uid())
                AND (storage.foldername(name))[1] IN ('banners', 'avatars', 'services', 'promotions')
            )
        )
    );

-- ------------------------------------------------------------------------------
-- 4. NOTIFICACIONES 100% IN-APP + POR ESPECIALISTA
-- ------------------------------------------------------------------------------
ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS recipient_staff_id UUID REFERENCES public.staff_specialists(id) ON DELETE CASCADE;

DO $$
DECLARE
    v_conname TEXT;
BEGIN
    SELECT conname INTO v_conname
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
        'final_payment_requested', 'final_payment_submitted', 'final_payment_confirmed',
        'waitlist_open', 'retouch_invite', 'staff_alert', 'inventory_low'
    ));

-- Enmascarar manage_token en get_client_notifications cuando se consulta sin sesión (anon)
CREATE OR REPLACE FUNCTION public.get_client_notifications(
    p_client_phone TEXT DEFAULT NULL,
    p_limit INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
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
                'action_url', CASE
                    WHEN v_uid IS NOT NULL THEN sub.action_url
                    WHEN sub.action_url LIKE '/?manage=%' THEN '/?tab=citas'
                    ELSE sub.action_url
                END,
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

GRANT EXECUTE ON FUNCTION public.get_client_notifications(TEXT, INTEGER) TO anon, authenticated, service_role;

-- Envío de notificaciones in-app desde B2B (recordatorio, lista de espera, retoque)
CREATE OR REPLACE FUNCTION public.send_business_notification_to_client(
    p_business_id UUID,
    p_type TEXT,
    p_title TEXT,
    p_body TEXT,
    p_client_phone TEXT,
    p_client_user_id UUID DEFAULT NULL,
    p_appointment_id UUID DEFAULT NULL,
    p_action_url TEXT DEFAULT '/?tab=citas'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_id UUID;
BEGIN
    IF NOT (public.is_business_member(p_business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;

    IF p_type NOT IN ('reminder_24h', 'reminder_2h', 'waitlist_open', 'retouch_invite', 'final_payment_requested', 'new_booking') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'invalid_type');
    END IF;

    INSERT INTO public.notifications (
        recipient_user_id, recipient_phone, recipient_role, business_id,
        appointment_id, type, title, body, action_url, is_read
    ) VALUES (
        p_client_user_id,
        trim(COALESCE(p_client_phone, '')),
        'client',
        p_business_id,
        p_appointment_id,
        p_type,
        trim(p_title),
        trim(p_body),
        COALESCE(NULLIF(trim(p_action_url), ''), '/?tab=citas'),
        false
    )
    RETURNING id INTO v_id;

    RETURN jsonb_build_object('ok', true, 'notification_id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.send_business_notification_to_client(UUID, TEXT, TEXT, TEXT, TEXT, UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_business_notification_to_client(UUID, TEXT, TEXT, TEXT, TEXT, UUID, UUID, TEXT) TO authenticated, service_role;

-- Actualizar trigger de citas para notificar también al especialista asignado
CREATE OR REPLACE FUNCTION public.notify_on_appointment_events()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
                recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.specialist_id, NEW.business_id, NEW.id, 'spei_receipt_uploaded',
                'Depósito SPEI recibido · Confirma llegada',
                format('%s envió comprobante SPEI de $%s MXN (%s) para %s el %s a las %s hrs. Revisa tu banco y toca Listo.', NEW.client_name, to_char(v_amt, 'FM999990'), v_kind_label, v_svc_name, NEW.appointment_date, NEW.time_slot),
                '/?section=agenda'
            );
        ELSIF NEW.payment_status = 'pending_spei' THEN
            INSERT INTO public.notifications (
                recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.specialist_id, NEW.business_id, NEW.id, 'new_booking',
                'Nuevo apartado SPEI (sin comprobante aún)',
                format('%s apartó %s el %s a las %s hrs por $%s MXN (%s). Pendiente de subir captura.', NEW.client_name, v_svc_name, NEW.appointment_date, NEW.time_slot, to_char(v_amt, 'FM999990'), v_kind_label),
                '/?section=agenda'
            );
        ELSE
            INSERT INTO public.notifications (
                recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.specialist_id, NEW.business_id, NEW.id, 'new_booking',
                'Nueva cita agendada',
                format('%s reservó %s para el %s a las %s hrs (%s).', NEW.client_name, v_svc_name, NEW.appointment_date, NEW.time_slot, NEW.payment_status),
                '/?section=agenda'
            );
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.spei_receipt_url IS NULL AND NEW.spei_receipt_url IS NOT NULL THEN
            INSERT INTO public.notifications (
                recipient_role, recipient_staff_id, business_id, appointment_id, type, title, body, action_url
            ) VALUES (
                'business', NEW.specialist_id, NEW.business_id, NEW.id, 'spei_receipt_uploaded',
                'Comprobante SPEI recibido · Confirma llegada',
                format('%s adjuntó comprobante SPEI de $%s MXN (%s) para %s (%s %s hrs). Revisa tu banco y toca Listo.', NEW.client_name, to_char(v_amt, 'FM999990'), v_kind_label, v_svc_name, NEW.appointment_date, NEW.time_slot),
                '/?section=agenda'
            );
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. RE-EMITIR RPCs B2B CON auth.role() = 'service_role', SET search_path Y REVOKE
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_spei_appointment(
    p_appointment_id UUID,
    p_approve BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    SELECT * INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id
    FOR UPDATE;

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

        PERFORM set_config('app.bypass_billing_guard', 'on', true);

        IF v_appt.service_id IS NOT NULL THEN
            SELECT price INTO v_svc_price FROM public.services WHERE id = v_appt.service_id;
        END IF;
        v_svc_price := COALESCE(v_svc_price, v_appt.total_price, 0);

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
           OR COALESCE(v_appt.deposit_paid_amount, 0) >= v_svc_price THEN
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

        UPDATE public.appointments
        SET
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
        SET
            platform_balance_due = COALESCE(platform_balance_due, 0.00) + v_due_delta,
            updated_at = NOW()
        WHERE id = v_appt.business_id;

        PERFORM public.apply_setup_installment(v_appt.id);

        IF v_remaining > 0 THEN
            v_notif_body := format(
                'Confirmamos tu anticipo SPEI de $%s MXN para el %s a las %s hrs. Tu cita está asegurada; saldo restante al terminar tu sesión: $%s MXN.',
                to_char(v_paid_amt, 'FM999990'), v_appt.appointment_date, v_appt.time_slot, to_char(v_remaining, 'FM999990')
            );
        ELSE
            v_notif_body := format(
                'Confirmamos tu pago completo SPEI de $%s MXN para el %s a las %s hrs. ¡Tu cita está 100%% liquidada y asegurada!',
                to_char(v_paid_amt, 'FM999990'), v_appt.appointment_date, v_appt.time_slot
            );
        END IF;

        INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'spei_confirmed',
            '¡Pago recibido! Tu cita está confirmada', v_notif_body, '/?manage=' || v_appt.manage_token::text
        );

        RETURN jsonb_build_object(
            'ok', true, 'approved', true, 'payment_status', 'spei_confirmed',
            'deposit_paid_amount', v_paid_amt, 'remaining_balance', v_remaining, 'platform_balance_added', v_due_delta
        );
    ELSE
        UPDATE public.appointments
        SET status = 'cancelada', payment_status = 'cancelled_hold',
            cancellation_reason = 'Comprobante SPEI rechazado por el estudio'
        WHERE id = v_appt.id;

        INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url
        ) VALUES (
            v_appt.user_id, v_appt.client_phone, 'client', v_appt.business_id, v_appt.id, 'cancellation',
            'Comprobante SPEI no validado',
            'El estudio no pudo validar el comprobante SPEI subido y el espacio fue liberado.', '/?tab=citas'
        );

        RETURN jsonb_build_object('ok', true, 'approved', false, 'payment_status', 'cancelled_hold');
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_spei_appointment(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_spei_appointment(UUID, BOOLEAN) TO authenticated, service_role;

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
    FOR UPDATE;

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
        format('Tu sesión de %s está por concluir. Ya abonaste $%s MXN y te resta por pagar $%s MXN. Toca aquí para elegir Efectivo o Transferencia SPEI.', v_appt.svc_name, to_char(COALESCE(v_appt.deposit_paid_amount, 0), 'FM999990'), to_char(v_appt.remaining_balance, 'FM999990')),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object('ok', true, 'remaining_balance', v_appt.remaining_balance, 'manage_token', v_appt.manage_token);
END;
$$;

REVOKE ALL ON FUNCTION public.request_final_payment(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_final_payment(UUID) TO authenticated, service_role;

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
    FOR UPDATE;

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
    FOR UPDATE;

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
        format('%s no pudo validar la captura de tu transferencia restante ($%s MXN). Sube una nueva imagen o elige pagar en efectivo.', v_appt.biz_name, to_char(COALESCE(v_appt.remaining_balance, 0), 'FM999990')),
        '/?manage=' || v_appt.manage_token::text
    );

    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.reject_final_spei_receipt(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_final_spei_receipt(UUID) TO authenticated, service_role;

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
    SELECT a.*, COALESCE(s.duration_minutes, 45) AS svc_duration, COALESCE(s.buffer_minutes, 15) AS svc_buffer
    INTO v_appt
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.id = p_appointment_id;

    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF NOT (public.is_business_member(v_appt.business_id) OR auth.role() = 'service_role') THEN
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
        SELECT 1 FROM public.appointments o
        LEFT JOIN public.services os ON os.id = o.service_id
        WHERE o.business_id = v_appt.business_id AND o.id <> v_appt.id
          AND o.appointment_date = p_new_date
          AND o.status NOT IN ('cancelada', 'no_show')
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

    RETURN jsonb_build_object('ok', true, 'appointment_date', p_new_date, 'time_slot', p_new_time);
END;
$$;

REVOKE ALL ON FUNCTION public.b2b_reschedule_appointment(UUID, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.b2b_reschedule_appointment(UUID, DATE, TEXT) TO authenticated, service_role;

-- Blindar manage_appointment_by_token (cancel_to_credit solo si fue pagado!)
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
    FOR UPDATE;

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
            'Tu anticipo quedó guardado por 60 días para tu próxima cita sin comisiones.', '/?tab=perfil'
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
            CASE WHEN v_is_late THEN 'Cancelación tardía (<24h)' ELSE 'Cita cancelada por clienta' END,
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

-- Actualizar get_appointment_by_token con ubicación real (lat/lng/maps_url/city)
CREATE OR REPLACE FUNCTION public.get_appointment_by_token(p_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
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
        a.id, a.business_id, a.service_id, a.specialist_id,
        a.client_name, a.client_phone, a.appointment_date, a.time_slot,
        a.total_price, a.deposit_paid_amount, a.service_fee_amount, a.remaining_balance,
        a.payment_status, a.payment_method, a.payment_capture_mode, a.spei_payment_option,
        a.stripe_payment_intent_id, a.spei_receipt_url, a.spei_hold_expires_at,
        a.credit_applied_amount, a.final_payment_status, a.final_payment_method,
        a.final_spei_receipt_url, a.final_payment_requested_at, a.final_payment_confirmed_at,
        a.final_amount_paid, a.status, a.manage_token, a.cancellation_reason,
        b.name AS business_name, b.slug AS business_slug, b.address AS business_address,
        COALESCE(b.city, b.theme_config->>'city') AS business_city,
        b.latitude AS business_latitude, b.longitude AS business_longitude, b.maps_url AS business_maps_url,
        b.working_hours, b.cancellation_window_hours,
        b.spei_bank_name, b.spei_beneficiary,
        COALESCE(b.spei_clabe, b.clabe_payout) AS spei_clabe,
        COALESCE(b.spei_hold_minutes, 60) AS spei_hold_minutes,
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

    IF NOT FOUND THEN RETURN NULL; END IF;

    v_window_hours := COALESCE(v_row.cancellation_window_hours, 24);
    v_appt_ts := ((v_row.appointment_date::text || ' ' || v_row.time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
    v_has_card_refund_eligible := (
        COALESCE(v_row.payment_method, 'card') = 'card'
        AND v_row.payment_status IN ('authorized', 'captured', 'pagado')
        AND COALESCE(v_row.deposit_paid_amount, 0) > 0
    );
    v_has_credit_eligible := (
        v_row.payment_status IN ('captured', 'pagado', 'spei_confirmed')
        AND COALESCE(v_row.deposit_paid_amount, 0) > 0
    );

    IF v_row.status = 'confirmada' AND v_appt_ts > NOW() THEN
        v_can_cancel := true;
        v_can_reschedule := ((v_appt_ts - NOW()) >= make_interval(hours => v_window_hours));
        v_deposit_forfeited := NOT v_can_reschedule;
    END IF;

    RETURN jsonb_build_object(
        'id', v_row.id, 'business_id', v_row.business_id,
        'service_id', v_row.service_id, 'specialist_id', v_row.specialist_id,
        'client_name', v_row.client_name, 'client_phone', v_row.client_phone,
        'appointment_date', v_row.appointment_date, 'time_slot', v_row.time_slot,
        'total_price', v_row.total_price, 'deposit_paid_amount', v_row.deposit_paid_amount,
        'service_fee_amount', COALESCE(v_row.service_fee_amount, 0),
        'remaining_balance', v_row.remaining_balance,
        'payment_status', v_row.payment_status, 'payment_method', v_row.payment_method,
        'payment_capture_mode', v_row.payment_capture_mode,
        'spei_payment_option', COALESCE(v_row.spei_payment_option, 'deposit'),
        'spei_receipt_url', v_row.spei_receipt_url,
        'spei_hold_expires_at', v_row.spei_hold_expires_at,
        'credit_applied_amount', COALESCE(v_row.credit_applied_amount, 0),
        'final_payment_status', COALESCE(v_row.final_payment_status, 'none'),
        'final_payment_method', v_row.final_payment_method,
        'final_spei_receipt_url', v_row.final_spei_receipt_url,
        'final_amount_paid', COALESCE(v_row.final_amount_paid, 0),
        'status', v_row.status, 'manage_token', v_row.manage_token,
        'cancellation_reason', v_row.cancellation_reason,
        'business_name', v_row.business_name, 'business_slug', v_row.business_slug,
        'business_address', v_row.business_address,
        'business_city', v_row.business_city,
        'business_latitude', v_row.business_latitude,
        'business_longitude', v_row.business_longitude,
        'business_maps_url', v_row.business_maps_url,
        'working_hours', v_row.working_hours,
        'cancellation_window_hours', v_window_hours,
        'spei_bank_name', v_row.spei_bank_name, 'spei_beneficiary', v_row.spei_beneficiary,
        'spei_clabe', v_row.spei_clabe, 'spei_hold_minutes', v_row.spei_hold_minutes,
        'service_name', v_row.service_name, 'duration_minutes', v_row.duration_minutes,
        'buffer_minutes', v_row.buffer_minutes, 'specialist_name', v_row.specialist_name,
        'can_reschedule', v_can_reschedule, 'can_cancel', v_can_cancel,
        'can_cancel_with_credit', (v_can_reschedule AND v_has_credit_eligible),
        'can_cancel_with_refund', (v_can_reschedule AND v_has_card_refund_eligible),
        'deposit_forfeited_on_late_cancel', v_deposit_forfeited,
        'can_self_manage', (v_can_reschedule OR v_can_cancel)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_appointment_by_token(UUID) TO anon, authenticated, service_role;

-- Corregir get_business_analytics (separar spei_revenue vs stripe_revenue, excluir impagos)
CREATE OR REPLACE FUNCTION public.get_business_analytics(
    p_business_id UUID,
    p_days INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
    v_days INT := GREATEST(1, COALESCE(p_days, 30));
    v_start_date DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date - v_days;
    v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
    v_biz RECORD;
    v_total_revenue NUMERIC(12,2) := 0;
    v_today_revenue NUMERIC(12,2) := 0;
    v_stripe_revenue NUMERIC(12,2) := 0;
    v_spei_revenue NUMERIC(12,2) := 0;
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
    v_current_net_per_deposit NUMERIC(10,2) := 0;
    v_platform_balance_due NUMERIC(10,2) := 0;
BEGIN
    IF NOT (public.is_business_member(p_business_id) OR auth.role() = 'service_role') THEN
        RAISE EXCEPTION 'Forbidden';
    END IF;

    SELECT deposit_type, deposit_value, maintenance_plan, maintenance_fee_per_booking,
           setup_total_amount, setup_paid_amount, setup_installment_per_booking, platform_balance_due
    INTO v_biz
    FROM public.businesses
    WHERE id = p_business_id;

    v_setup_total := COALESCE(v_biz.setup_total_amount, 0);
    v_setup_paid := COALESCE(v_biz.setup_paid_amount, 0);
    v_platform_balance_due := COALESCE(v_biz.platform_balance_due, 0);
    v_setup_pct := CASE WHEN v_setup_total > 0 THEN LEAST(100, ROUND((v_setup_paid / v_setup_total) * 100.0, 1)) ELSE 100 END;
    v_maint_fee := CASE WHEN COALESCE(v_biz.maintenance_plan, 'flexible') = 'flexible' THEN COALESCE(v_biz.maintenance_fee_per_booking, 0) ELSE 0 END;
    v_setup_inst := CASE WHEN GREATEST(v_setup_total - v_setup_paid, 0) > 0
                         THEN LEAST(COALESCE(v_biz.setup_installment_per_booking, 0), GREATEST(v_setup_total - v_setup_paid, 0))
                         ELSE 0 END;
    IF COALESCE(v_biz.deposit_type, 'none') = 'fixed' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
        v_current_net_per_deposit := GREATEST(v_biz.deposit_value - v_maint_fee - v_setup_inst, 0);
    END IF;

    SELECT
        COALESCE(SUM(CASE WHEN a.status NOT IN ('cancelada', 'no_show') AND a.payment_status <> 'pending_spei' THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.appointment_date = v_today AND a.status NOT IN ('cancelada', 'no_show') AND a.payment_status <> 'pending_spei' THEN a.total_price ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' AND a.payment_method = 'card' AND a.payment_status IN ('pagado', 'captured') THEN a.deposit_paid_amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN a.status <> 'cancelada' AND a.payment_status = 'spei_confirmed' THEN a.deposit_paid_amount ELSE 0 END), 0),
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
        COALESCE(AVG(CASE WHEN a.status NOT IN ('cancelada', 'no_show') AND a.payment_status <> 'pending_spei' THEN a.total_price END), 0)
    INTO
        v_total_revenue, v_today_revenue, v_stripe_revenue, v_spei_revenue, v_venue_revenue,
        v_deposits_received, v_authorized_pending, v_remaining_receivable,
        v_total_service_fees, v_total_maintenance_fees, v_total_setup_installments,
        v_net_business_deposits, v_final_payments_collected,
        v_total_appts, v_today_appts, v_confirmed, v_in_progress, v_completed,
        v_cancelled, v_no_show, v_pending_spei, v_pending_final_spei, v_avg_ticket
    FROM public.appointments a
    WHERE a.business_id = p_business_id
      AND a.appointment_date >= v_start_date;

    SELECT GREATEST(1, COUNT(*)::int) INTO v_staff_count
    FROM public.staff_specialists st
    WHERE st.business_id = p_business_id AND COALESCE(st.is_active, true) = true;

    SELECT COALESCE(SUM(COALESCE(s.duration_minutes, 45)), 0)::int INTO v_today_booked_mins
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.business_id = p_business_id AND a.appointment_date = v_today AND a.status NOT IN ('cancelada', 'no_show');

    v_occupancy_rate := LEAST(100, ROUND((v_today_booked_mins::numeric / (v_staff_count * 480.0)) * 100.0, 1));

    SELECT COUNT(*)::int, COUNT(*) FILTER (WHERE cp.total_visits >= 2)::int
    INTO v_total_clients, v_repeat_clients
    FROM public.client_profiles cp WHERE cp.business_id = p_business_id;

    IF v_total_clients > 0 THEN
        v_retention_rate := ROUND((v_repeat_clients::numeric / v_total_clients::numeric) * 100.0, 1);
    END IF;

    SELECT COUNT(*)::int INTO v_low_stock_count
    FROM public.inventory_stock i
    WHERE i.business_id = p_business_id AND i.current_stock <= i.min_stock;

    RETURN jsonb_build_object(
        'period_days', v_days,
        'total_revenue', ROUND(v_total_revenue, 2),
        'today_revenue', ROUND(v_today_revenue, 2),
        'stripe_revenue', ROUND(v_stripe_revenue, 2),
        'spei_revenue', ROUND(v_spei_revenue, 2),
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

REVOKE ALL ON FUNCTION public.get_business_analytics(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_business_analytics(UUID, INTEGER) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. PORTAL EMPLEADOS (PURERESERVE QR + PIN + DEVICE TOKEN) & OWNER PIN RBAC
-- ------------------------------------------------------------------------------
ALTER TABLE public.staff_specialists
    ADD COLUMN IF NOT EXISTS pin TEXT NOT NULL DEFAULT '1234',
    ADD COLUMN IF NOT EXISTS qr_pairing_token UUID DEFAULT gen_random_uuid(),
    ADD COLUMN IF NOT EXISTS qr_claimed BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS device_token TEXT,
    ADD COLUMN IF NOT EXISTS is_online BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.staff_shift_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    staff_id UUID REFERENCES public.staff_specialists(id) ON DELETE SET NULL,
    staff_name TEXT NOT NULL,
    started_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_by TEXT NOT NULL CHECK (ended_by IN ('employee', 'manager')),
    appointments_handled INT NOT NULL DEFAULT 0,
    completed_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.staff_shift_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_shift_reports_select" ON public.staff_shift_reports;
CREATE POLICY "staff_shift_reports_select" ON public.staff_shift_reports
    FOR SELECT
    TO authenticated
    USING (public.is_business_member(business_id));

GRANT SELECT ON public.staff_shift_reports TO authenticated;
GRANT ALL ON public.staff_shift_reports TO service_role;

-- Owner PIN RPCs
CREATE OR REPLACE FUNCTION public.verify_owner_pin(p_business_id UUID, p_pin TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_stored TEXT;
BEGIN
    IF NOT (public.is_business_member(p_business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    SELECT COALESCE(owner_pin, '1234') INTO v_stored FROM public.businesses WHERE id = p_business_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF trim(COALESCE(p_pin, '')) = v_stored THEN
        RETURN jsonb_build_object('ok', true, 'is_default', v_stored = '1234');
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'PIN incorrecto');
END;
$$;

REVOKE ALL ON FUNCTION public.verify_owner_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_owner_pin(UUID, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_owner_pin(p_business_id UUID, p_current_pin TEXT, p_new_pin TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_stored TEXT;
BEGIN
    IF NOT (public.is_business_owner(p_business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo el propietario puede cambiar el PIN.');
    END IF;
    IF p_new_pin !~ '^\d{4}$' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El nuevo PIN debe tener exactamente 4 dígitos.');
    END IF;
    SELECT COALESCE(owner_pin, '1234') INTO v_stored FROM public.businesses WHERE id = p_business_id;
    IF trim(COALESCE(p_current_pin, '')) <> v_stored THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El PIN actual no coincide.');
    END IF;
    PERFORM set_config('app.bypass_billing_guard', 'on', true);
    UPDATE public.businesses SET owner_pin = p_new_pin, updated_at = NOW() WHERE id = p_business_id;
    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.update_owner_pin(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_owner_pin(UUID, TEXT, TEXT) TO authenticated, service_role;

-- Staff Mobile Access RPCs (QR + PIN + device_token)
CREATE OR REPLACE FUNCTION public.verify_staff_mobile_access(
    p_staff_id UUID,
    p_business_id UUID,
    p_pin TEXT,
    p_qr_token UUID DEFAULT NULL,
    p_device_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_st RECORD;
    v_biz_name TEXT;
    v_new_device TEXT;
BEGIN
    SELECT st.*, b.name AS biz_name
    INTO v_st
    FROM public.staff_specialists st
    JOIN public.businesses b ON b.id = st.business_id
    WHERE st.id = p_staff_id
      AND st.business_id = p_business_id
      AND COALESCE(st.is_active, true) = true
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Especialista no encontrado o inactivo.');
    END IF;

    IF trim(COALESCE(p_pin, '')) <> COALESCE(v_st.pin, '1234') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'PIN de 4 dígitos incorrecto.');
    END IF;

    IF v_st.device_token IS NOT NULL AND length(v_st.device_token) > 0 THEN
        -- Ya está vinculado a un teléfono: permitir solo mismo device_token
        IF COALESCE(p_device_token, '') <> v_st.device_token THEN
            RETURN jsonb_build_object('ok', false, 'error', 'Este acceso ya está vinculado a otro teléfono. Pide al propietario generar un nuevo QR.');
        END IF;
        v_new_device := v_st.device_token;
    ELSE
        -- Primera vinculación: exigir QR válido
        IF p_qr_token IS NULL OR v_st.qr_pairing_token IS NULL OR p_qr_token <> v_st.qr_pairing_token THEN
            RETURN jsonb_build_object('ok', false, 'error', 'Código QR inválido o expirado. Solicita uno nuevo al propietario.');
        END IF;
        v_new_device := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    END IF;

    UPDATE public.staff_specialists
    SET device_token = v_new_device, qr_claimed = true, is_online = true, last_seen_at = NOW()
    WHERE id = v_st.id;

    RETURN jsonb_build_object(
        'ok', true,
        'device_token', v_new_device,
        'staff', jsonb_build_object(
            'id', v_st.id, 'business_id', v_st.business_id, 'business_name', v_st.biz_name,
            'name', v_st.name, 'role', v_st.role, 'status', v_st.status, 'avatar_url', v_st.avatar_url
        )
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_staff_mobile_access(UUID, UUID, TEXT, UUID, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_staff_portal_feed(
    p_staff_id UUID,
    p_business_id UUID,
    p_device_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_st RECORD;
    v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
    v_appts JSONB := '[]'::jsonb;
    v_notifs JSONB := '[]'::jsonb;
BEGIN
    SELECT st.*, b.name AS biz_name
    INTO v_st
    FROM public.staff_specialists st
    JOIN public.businesses b ON b.id = st.business_id
    WHERE st.id = p_staff_id
      AND st.business_id = p_business_id
      AND COALESCE(st.is_active, true) = true;

    IF NOT FOUND OR v_st.device_token IS NULL OR COALESCE(p_device_token, '') <> v_st.device_token THEN
        RETURN jsonb_build_object('ok', false, 'error', 'SESSION_REVOKED');
    END IF;

    UPDATE public.staff_specialists SET last_seen_at = NOW() WHERE id = v_st.id;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', a.id, 'client_name', a.client_name, 'appointment_date', a.appointment_date,
        'time_slot', a.time_slot, 'status', a.status, 'payment_status', a.payment_status,
        'final_payment_status', COALESCE(a.final_payment_status, 'none'),
        'final_payment_method', a.final_payment_method,
        'total_price', a.total_price, 'deposit_paid_amount', a.deposit_paid_amount,
        'remaining_balance', a.remaining_balance,
        'service_name', COALESCE(s.name, 'Servicio'),
        'duration_minutes', COALESCE(s.duration_minutes, 45)
    ) ORDER BY a.appointment_date ASC, a.time_slot ASC), '[]'::jsonb)
    INTO v_appts
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.business_id = p_business_id
      AND a.specialist_id = p_staff_id
      AND a.appointment_date >= v_today - 1
      AND a.appointment_date <= v_today + 7
      AND a.status NOT IN ('cancelada', 'no_show');

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', n.id, 'type', n.type, 'title', n.title, 'body', n.body,
        'is_read', n.is_read, 'created_at', n.created_at
    ) ORDER BY n.created_at DESC), '[]'::jsonb)
    INTO v_notifs
    FROM (
        SELECT * FROM public.notifications
        WHERE business_id = p_business_id AND recipient_staff_id = p_staff_id
        ORDER BY created_at DESC LIMIT 25
    ) n;

    RETURN jsonb_build_object(
        'ok', true,
        'staff', jsonb_build_object(
            'id', v_st.id, 'business_id', v_st.business_id, 'business_name', v_st.biz_name,
            'name', v_st.name, 'role', v_st.role, 'status', v_st.status, 'avatar_url', v_st.avatar_url
        ),
        'appointments', v_appts,
        'notifications', v_notifs
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_staff_portal_feed(UUID, UUID, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.staff_portal_action(
    p_staff_id UUID,
    p_business_id UUID,
    p_device_token TEXT,
    p_action TEXT,
    p_appointment_id UUID DEFAULT NULL,
    p_status TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_st RECORD;
    v_appt RECORD;
BEGIN
    SELECT * INTO v_st FROM public.staff_specialists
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
    ELSIF p_action = 'mark_notifications_read' THEN
        UPDATE public.notifications SET is_read = true
        WHERE business_id = p_business_id AND recipient_staff_id = v_st.id AND is_read = false;
        RETURN jsonb_build_object('ok', true);
    ELSIF p_action IN ('checkin', 'request_final_payment', 'complete_cash', 'complete_paid') THEN
        SELECT * INTO v_appt FROM public.appointments
        WHERE id = p_appointment_id AND business_id = p_business_id AND specialist_id = v_st.id
        FOR UPDATE;
        IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found'); END IF;

        IF p_action = 'checkin' THEN
            UPDATE public.appointments SET status = 'en_curso', checked_in_at = COALESCE(checked_in_at, NOW()) WHERE id = v_appt.id;
        ELSIF p_action = 'request_final_payment' THEN
            UPDATE public.appointments SET final_payment_status = 'requested', final_payment_requested_at = NOW() WHERE id = v_appt.id;
            INSERT INTO public.notifications (recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url)
            VALUES (v_appt.user_id, v_appt.client_phone, 'client', p_business_id, v_appt.id, 'final_payment_requested',
                'Liquida el saldo restante de tu sesión',
                format('Te resta por pagar $%s MXN. Elige Efectivo o Transferencia SPEI.', to_char(COALESCE(v_appt.remaining_balance, 0), 'FM999990')),
                '/?manage=' || v_appt.manage_token::text);
        ELSIF p_action = 'complete_cash' THEN
            UPDATE public.appointments
            SET status = 'completada', completed_at = COALESCE(completed_at, NOW()),
                final_payment_method = 'cash', final_payment_status = 'paid',
                final_amount_paid = GREATEST(0, COALESCE(remaining_balance, 0)), remaining_balance = 0,
                final_payment_confirmed_at = NOW()
            WHERE id = v_appt.id;
        ELSIF p_action = 'complete_paid' THEN
            UPDATE public.appointments
            SET status = 'completada', completed_at = COALESCE(completed_at, NOW())
            WHERE id = v_appt.id;
        END IF;
        RETURN jsonb_build_object('ok', true, 'action', p_action);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
END;
$$;

GRANT EXECUTE ON FUNCTION public.staff_portal_action(UUID, UUID, TEXT, TEXT, UUID, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.end_staff_shift(
    p_staff_id UUID,
    p_business_id UUID,
    p_ended_by TEXT,
    p_device_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_st RECORD;
    v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
    v_handled INT := 0;
    v_completed INT := 0;
BEGIN
    SELECT * INTO v_st FROM public.staff_specialists
    WHERE id = p_staff_id AND business_id = p_business_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;

    IF p_ended_by = 'manager' THEN
        IF NOT (public.is_business_member(p_business_id) OR auth.role() = 'service_role') THEN
            RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
        END IF;
    ELSE
        IF v_st.device_token IS NULL OR COALESCE(p_device_token, '') <> v_st.device_token THEN
            RETURN jsonb_build_object('ok', false, 'error', 'SESSION_REVOKED');
        END IF;
    END IF;

    SELECT COUNT(*)::int, COUNT(*) FILTER (WHERE status = 'completada')::int
    INTO v_handled, v_completed
    FROM public.appointments
    WHERE business_id = p_business_id AND specialist_id = p_staff_id AND appointment_date = v_today;

    INSERT INTO public.staff_shift_reports (
        business_id, staff_id, staff_name, started_at, ended_at, ended_by, appointments_handled, completed_count
    ) VALUES (
        p_business_id, v_st.id, v_st.name, v_st.last_seen_at, NOW(),
        CASE WHEN p_ended_by = 'manager' THEN 'manager' ELSE 'employee' END,
        v_handled, v_completed
    );

    UPDATE public.staff_specialists
    SET is_online = false,
        status = 'descanso',
        device_token = CASE WHEN p_ended_by = 'manager' THEN NULL ELSE device_token END,
        qr_claimed = CASE WHEN p_ended_by = 'manager' THEN false ELSE qr_claimed END,
        qr_pairing_token = CASE WHEN p_ended_by = 'manager' THEN gen_random_uuid() ELSE qr_pairing_token END
    WHERE id = v_st.id;

    RETURN jsonb_build_object('ok', true, 'appointments_handled', v_handled, 'completed_count', v_completed);
END;
$$;

GRANT EXECUTE ON FUNCTION public.end_staff_shift(UUID, UUID, TEXT, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.regenerate_staff_qr(p_staff_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_st RECORD;
    v_new_qr UUID := gen_random_uuid();
BEGIN
    SELECT * INTO v_st FROM public.staff_specialists WHERE id = p_staff_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'not_found'); END IF;
    IF NOT (public.is_business_member(v_st.business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    UPDATE public.staff_specialists
    SET qr_pairing_token = v_new_qr, qr_claimed = false, device_token = NULL, is_online = false
    WHERE id = v_st.id;
    RETURN jsonb_build_object('ok', true, 'qr_pairing_token', v_new_qr);
END;
$$;

REVOKE ALL ON FUNCTION public.regenerate_staff_qr(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.regenerate_staff_qr(UUID) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. MULTI-SUCURSAL (CREAR / ARCHIVAR / RESUMEN DE GRUPO)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_partner_branch(
    p_name TEXT,
    p_vertical_key TEXT,
    p_address TEXT DEFAULT 'Dirección por configurar',
    p_city TEXT DEFAULT NULL,
    p_enabled_modules JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_clean_name TEXT := trim(COALESCE(p_name, ''));
    v_vkey TEXT := lower(trim(COALESCE(p_vertical_key, 'general')));
    v_db_type TEXT;
    v_slug TEXT;
    v_new_biz public.businesses%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'Sesión requerida.'); END IF;
    IF length(v_clean_name) < 2 THEN RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un nombre válido para la sucursal.'); END IF;

    v_db_type := CASE
        WHEN v_vkey IN ('barberia', 'lashes', 'nails', 'estetica', 'spa', 'salon') THEN v_vkey
        ELSE 'general'
    END;

    v_slug := regexp_replace(lower(v_clean_name), '[^a-z0-9]+', '-', 'g');
    v_slug := trim(both '-' from v_slug);
    IF v_slug = '' THEN v_slug := 'sucursal'; END IF;
    v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

    INSERT INTO public.businesses (
        name, slug, type, subtitle, address, city, schedule, is_open,
        theme_config, enabled_modules, owner_pin, card_enabled, spei_enabled, spei_hold_minutes
    ) VALUES (
        v_clean_name, v_slug, v_db_type,
        'Sucursal registrada en Elevate Node',
        COALESCE(NULLIF(trim(p_address), ''), 'Dirección por configurar'),
        NULLIF(trim(COALESCE(p_city, '')), ''),
        'Lun a Sáb: 10:00 – 20:00',
        true,
        jsonb_build_object('vertical_key', v_vkey, 'city', COALESCE(NULLIF(trim(p_city), ''), '')),
        COALESCE(p_enabled_modules, '{}'::jsonb),
        '1234', false, true, 60
    )
    RETURNING * INTO v_new_biz;

    INSERT INTO public.business_owners (user_id, business_id, role)
    VALUES (v_uid, v_new_biz.id, 'owner');

    RETURN jsonb_build_object('ok', true, 'business', to_jsonb(v_new_biz));
END;
$$;

REVOKE ALL ON FUNCTION public.create_partner_branch(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_partner_branch(TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.archive_partner_branch(p_business_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_active_count INT;
BEGIN
    IF NOT (public.is_business_owner(p_business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo el propietario puede archivar esta sucursal.');
    END IF;
    SELECT COUNT(*)::int INTO v_active_count
    FROM public.business_owners bo
    JOIN public.businesses b ON b.id = bo.business_id
    WHERE bo.user_id = auth.uid() AND b.archived_at IS NULL;

    IF v_active_count <= 1 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'No puedes archivar tu única sucursal activa.');
    END IF;

    UPDATE public.businesses SET archived_at = NOW(), is_open = false, updated_at = NOW() WHERE id = p_business_id;
    RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.archive_partner_branch(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_partner_branch(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_group_branches_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
    v_rows JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN RETURN '[]'::jsonb; END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.name, 'slug', b.slug, 'type', b.type,
        'address', b.address, 'city', COALESCE(b.city, b.theme_config->>'city'),
        'is_open', b.is_open,
        'staff_count', (SELECT COUNT(*)::int FROM public.staff_specialists st WHERE st.business_id = b.id AND COALESCE(st.is_active, true) = true),
        'today_appointments', (SELECT COUNT(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.appointment_date = v_today AND a.status NOT IN ('cancelada', 'no_show')),
        'month_revenue', (SELECT COALESCE(SUM(a.total_price), 0) FROM public.appointments a WHERE a.business_id = b.id AND a.appointment_date >= v_today - 30 AND a.status NOT IN ('cancelada', 'no_show') AND a.payment_status <> 'pending_spei'),
        'pending_spei_count', (SELECT COUNT(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.status = 'confirmada' AND a.payment_status = 'pending_spei')
    ) ORDER BY b.created_at ASC), '[]'::jsonb)
    INTO v_rows
    FROM public.business_owners bo
    JOIN public.businesses b ON b.id = bo.business_id
    WHERE bo.user_id = v_uid AND b.archived_at IS NULL;

    RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.get_group_branches_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_branches_summary() TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 8. INVENTARIO INTELIGENTE BOM (STOCK DECIMAL, RECETAS, AUTO-DESCUENTO, KARDEX)
-- ------------------------------------------------------------------------------
ALTER TABLE public.inventory_stock
    ALTER COLUMN current_stock TYPE NUMERIC(12,3) USING current_stock::numeric(12,3),
    ALTER COLUMN min_stock TYPE NUMERIC(12,3) USING min_stock::numeric(12,3),
    ADD COLUMN IF NOT EXISTS unit_label TEXT NOT NULL DEFAULT 'pzas';

CREATE TABLE IF NOT EXISTS public.service_inventory_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
    inventory_item_id UUID NOT NULL REFERENCES public.inventory_stock(id) ON DELETE CASCADE,
    qty_per_service NUMERIC(12,3) NOT NULL CHECK (qty_per_service > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (service_id, inventory_item_id)
);

ALTER TABLE public.service_inventory_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_inventory_items_manage" ON public.service_inventory_items;
CREATE POLICY "service_inventory_items_manage" ON public.service_inventory_items
    FOR ALL
    TO authenticated
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.service_inventory_items TO authenticated;
GRANT ALL ON public.service_inventory_items TO service_role;

CREATE TABLE IF NOT EXISTS public.inventory_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    inventory_item_id UUID NOT NULL REFERENCES public.inventory_stock(id) ON DELETE CASCADE,
    appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    movement_type TEXT NOT NULL CHECK (movement_type IN ('service_consumption', 'restock', 'adjustment', 'waste')),
    qty_delta NUMERIC(12,3) NOT NULL,
    stock_after NUMERIC(12,3) NOT NULL,
    unit_cost_snapshot NUMERIC(10,2) NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_biz
    ON public.inventory_movements (business_id, created_at DESC);

ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "inventory_movements_select" ON public.inventory_movements;
CREATE POLICY "inventory_movements_select" ON public.inventory_movements
    FOR SELECT
    TO authenticated
    USING (public.is_business_member(business_id));

DROP POLICY IF EXISTS "inventory_movements_insert" ON public.inventory_movements;
CREATE POLICY "inventory_movements_insert" ON public.inventory_movements
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_business_member(business_id));

GRANT SELECT, INSERT ON public.inventory_movements TO authenticated;
GRANT ALL ON public.inventory_movements TO service_role;

-- Trigger automático e idempotente de descuento de inventario al completar cita
CREATE OR REPLACE FUNCTION public.deduct_inventory_on_appointment_complete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rec RECORD;
    v_stock RECORD;
    v_new_stock NUMERIC(12,3);
    v_svc_name TEXT;
BEGIN
    IF NEW.status <> 'completada'
       OR OLD.status = 'completada'
       OR NEW.inventory_deducted_at IS NOT NULL
       OR NEW.service_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT name INTO v_svc_name FROM public.services WHERE id = NEW.service_id;
    v_svc_name := COALESCE(v_svc_name, 'Servicio');

    FOR v_rec IN
        SELECT inventory_item_id, qty_per_service
        FROM public.service_inventory_items
        WHERE service_id = NEW.service_id
          AND business_id = NEW.business_id
    LOOP
        SELECT * INTO v_stock
        FROM public.inventory_stock
        WHERE id = v_rec.inventory_item_id
        FOR UPDATE;

        IF FOUND THEN
            v_new_stock := GREATEST(0, COALESCE(v_stock.current_stock, 0) - v_rec.qty_per_service);

            UPDATE public.inventory_stock
            SET
                current_stock = v_new_stock,
                severity = CASE WHEN v_new_stock <= COALESCE(min_stock, 0) THEN 'critica' ELSE 'sugerida' END,
                updated_at = NOW()
            WHERE id = v_stock.id;

            INSERT INTO public.inventory_movements (
                business_id, inventory_item_id, appointment_id, movement_type,
                qty_delta, stock_after, unit_cost_snapshot, notes
            ) VALUES (
                NEW.business_id, v_stock.id, NEW.id, 'service_consumption',
                -v_rec.qty_per_service, v_new_stock, COALESCE(v_stock.unit_cost, 0),
                format('Consumo automático: %s (%s)', v_svc_name, NEW.client_name)
            );

            IF v_new_stock <= COALESCE(v_stock.min_stock, 0)
               AND COALESCE(v_stock.current_stock, 0) > COALESCE(v_stock.min_stock, 0) THEN
                INSERT INTO public.notifications (
                    recipient_role, business_id, appointment_id, type, title, body, action_url
                ) VALUES (
                    'business', NEW.business_id, NEW.id, 'inventory_low',
                    format('Insumo bajo mínimo: %s', v_stock.item_name),
                    format('Quedan %s %s (mínimo %s %s). Programa resurtido para no frenar citas.', to_char(v_new_stock, 'FM999990.##'), COALESCE(v_stock.unit_label, 'pzas'), to_char(COALESCE(v_stock.min_stock, 0), 'FM999990.##'), COALESCE(v_stock.unit_label, 'pzas')),
                    '/?section=inventario'
                );
            END IF;
        END IF;
    END LOOP;

    UPDATE public.appointments SET inventory_deducted_at = NOW() WHERE id = NEW.id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_deduct_inventory_on_appointment_complete ON public.appointments;
CREATE TRIGGER trg_deduct_inventory_on_appointment_complete
    AFTER UPDATE OF status ON public.appointments
    FOR EACH ROW
    EXECUTE FUNCTION public.deduct_inventory_on_appointment_complete();

-- ------------------------------------------------------------------------------
-- 9. DELTA BRANDING & AVATARES PROPIOS (SIN FOTOS STOCK UNSPLASH)
-- ------------------------------------------------------------------------------
UPDATE public.staff_specialists
SET avatar_url = NULL
WHERE avatar_url ILIKE '%unsplash.com%';

DROP POLICY IF EXISTS "elevate_media_anon_staff_avatar_insert" ON storage.objects;
CREATE POLICY "elevate_media_anon_staff_avatar_insert" ON storage.objects
    FOR INSERT
    TO anon, authenticated
    WITH CHECK (
        bucket_id = 'elevate-media'
        AND (storage.foldername(name))[1] = 'staff-avatars'
    );

CREATE OR REPLACE FUNCTION public.get_appointment_by_token(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
    SELECT a.id, a.business_id, a.service_id, a.specialist_id, a.client_name, a.client_phone, a.appointment_date, a.time_slot, a.total_price, a.deposit_paid_amount, a.service_fee_amount, a.remaining_balance, a.payment_status, a.payment_method, a.payment_capture_mode, a.spei_payment_option, a.stripe_payment_intent_id, a.spei_receipt_url, a.spei_hold_expires_at, a.credit_applied_amount, a.final_payment_status, a.final_payment_method, a.final_spei_receipt_url, a.final_payment_requested_at, a.final_payment_confirmed_at, a.final_amount_paid, a.status, a.manage_token, a.cancellation_reason,
           b.name AS business_name, b.slug AS business_slug, b.address AS business_address, b.theme_config->>'logo_url' AS biz_logo_url, COALESCE(b.city, b.theme_config->>'city') AS business_city, b.latitude AS business_latitude, b.longitude AS business_longitude, b.maps_url AS business_maps_url, b.working_hours, b.cancellation_window_hours, b.spei_bank_name, b.spei_beneficiary, COALESCE(b.spei_clabe, b.clabe_payout) AS spei_clabe, COALESCE(b.spei_hold_minutes, 60) AS spei_hold_minutes,
           COALESCE(s.name, 'Servicio') AS service_name, COALESCE(s.duration_minutes, 45) AS duration_minutes, COALESCE(s.buffer_minutes, 15) AS buffer_minutes, COALESCE(st.name, 'Especialista') AS specialist_name
    INTO v_row
    FROM public.appointments a
    JOIN public.businesses b ON b.id = a.business_id
    LEFT JOIN public.services s ON s.id = a.service_id
    LEFT JOIN public.staff_specialists st ON st.id = a.specialist_id
    WHERE a.manage_token = p_token
    LIMIT 1;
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
    RETURN jsonb_build_object(
        'id', v_row.id, 'business_id', v_row.business_id, 'service_id', v_row.service_id, 'specialist_id', v_row.specialist_id,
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
        'deposit_forfeited_on_late_cancel', v_deposit_forfeited, 'can_self_manage', (v_can_reschedule OR v_can_cancel)
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.verify_staff_mobile_access(p_staff_id uuid, p_business_id uuid, p_pin text, p_qr_token uuid DEFAULT NULL::uuid, p_device_token text DEFAULT NULL::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_st RECORD;
    v_new_device TEXT;
BEGIN
    SELECT st.*, b.name AS biz_name, b.theme_config->>'logo_url' AS biz_logo_url
    INTO v_st
    FROM public.staff_specialists st
    JOIN public.businesses b ON b.id = st.business_id
    WHERE st.id = p_staff_id AND st.business_id = p_business_id AND COALESCE(st.is_active, true) = true
    FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Especialista no encontrado o inactivo.');
    END IF;
    IF trim(COALESCE(p_pin, '')) <> COALESCE(v_st.pin, '1234') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'PIN de 4 dígitos incorrecto.');
    END IF;
    IF v_st.device_token IS NOT NULL AND length(v_st.device_token) > 0 THEN
        IF COALESCE(p_device_token, '') <> v_st.device_token THEN
            RETURN jsonb_build_object('ok', false, 'error', 'Este acceso ya está vinculado a otro teléfono. Pide al propietario generar un nuevo QR.');
        END IF;
        v_new_device := v_st.device_token;
    ELSE
        IF p_qr_token IS NULL OR v_st.qr_pairing_token IS NULL OR p_qr_token <> v_st.qr_pairing_token THEN
            RETURN jsonb_build_object('ok', false, 'error', 'Código QR inválido o expirado. Solicita uno nuevo al propietario.');
        END IF;
        v_new_device := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    END IF;
    UPDATE public.staff_specialists SET device_token = v_new_device, qr_claimed = true, is_online = true, last_seen_at = NOW() WHERE id = v_st.id;
    RETURN jsonb_build_object(
        'ok', true,
        'device_token', v_new_device,
        'staff', jsonb_build_object(
            'id', v_st.id, 'business_id', v_st.business_id, 'business_name', v_st.biz_name,
            'business_logo_url', NULLIF(trim(COALESCE(v_st.biz_logo_url, '')), ''),
            'name', v_st.name, 'role', v_st.role, 'status', v_st.status, 'avatar_url', v_st.avatar_url
        )
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_staff_portal_feed(p_staff_id uuid, p_business_id uuid, p_device_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_st RECORD;
    v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
    v_appts JSONB := '[]'::jsonb;
    v_notifs JSONB := '[]'::jsonb;
BEGIN
    SELECT st.*, b.name AS biz_name, b.theme_config->>'logo_url' AS biz_logo_url
    INTO v_st
    FROM public.staff_specialists st
    JOIN public.businesses b ON b.id = st.business_id
    WHERE st.id = p_staff_id AND st.business_id = p_business_id AND COALESCE(st.is_active, true) = true;
    IF NOT FOUND OR v_st.device_token IS NULL OR COALESCE(p_device_token, '') <> v_st.device_token THEN
        RETURN jsonb_build_object('ok', false, 'error', 'SESSION_REVOKED');
    END IF;
    UPDATE public.staff_specialists SET last_seen_at = NOW() WHERE id = v_st.id;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', a.id, 'client_name', a.client_name, 'appointment_date', a.appointment_date, 'time_slot', a.time_slot,
        'status', a.status, 'payment_status', a.payment_status, 'final_payment_status', COALESCE(a.final_payment_status, 'none'),
        'final_payment_method', a.final_payment_method, 'total_price', a.total_price, 'deposit_paid_amount', a.deposit_paid_amount,
        'remaining_balance', a.remaining_balance, 'service_name', COALESCE(s.name, 'Servicio'), 'duration_minutes', COALESCE(s.duration_minutes, 45)
    ) ORDER BY a.appointment_date ASC, a.time_slot ASC), '[]'::jsonb)
    INTO v_appts
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.business_id = p_business_id AND a.specialist_id = p_staff_id
      AND a.appointment_date >= v_today - 1 AND a.appointment_date <= v_today + 7
      AND a.status NOT IN ('cancelada', 'no_show');
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', n.id, 'type', n.type, 'title', n.title, 'body', n.body, 'is_read', n.is_read, 'created_at', n.created_at
    ) ORDER BY n.created_at DESC), '[]'::jsonb)
    INTO v_notifs
    FROM (SELECT * FROM public.notifications WHERE business_id = p_business_id AND recipient_staff_id = p_staff_id ORDER BY created_at DESC LIMIT 25) n;
    RETURN jsonb_build_object(
        'ok', true,
        'staff', jsonb_build_object(
            'id', v_st.id, 'business_id', v_st.business_id, 'business_name', v_st.biz_name,
            'business_logo_url', NULLIF(trim(COALESCE(v_st.biz_logo_url, '')), ''),
            'name', v_st.name, 'role', v_st.role, 'status', v_st.status, 'avatar_url', v_st.avatar_url
        ),
        'appointments', v_appts,
        'notifications', v_notifs
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_group_branches_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_uid UUID := auth.uid();
    v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
    v_rows JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN RETURN '[]'::jsonb; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.name, 'slug', b.slug, 'type', b.type,
        'vertical_key', COALESCE(b.theme_config->>'vertical_key', b.type),
        'logo_url', NULLIF(trim(COALESCE(b.theme_config->>'logo_url', '')), ''),
        'address', b.address, 'city', COALESCE(b.city, b.theme_config->>'city'), 'is_open', b.is_open,
        'staff_count', (SELECT COUNT(*)::int FROM public.staff_specialists st WHERE st.business_id = b.id AND COALESCE(st.is_active, true) = true),
        'today_appointments', (SELECT COUNT(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.appointment_date = v_today AND a.status NOT IN ('cancelada', 'no_show')),
        'month_revenue', (SELECT COALESCE(SUM(a.total_price), 0) FROM public.appointments a WHERE a.business_id = b.id AND a.appointment_date >= v_today - 30 AND a.status NOT IN ('cancelada', 'no_show') AND a.payment_status <> 'pending_spei'),
        'pending_spei_count', (SELECT COUNT(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.status = 'confirmada' AND a.payment_status = 'pending_spei')
    ) ORDER BY b.created_at ASC), '[]'::jsonb)
    INTO v_rows
    FROM public.business_owners bo
    JOIN public.businesses b ON b.id = bo.business_id
    WHERE bo.user_id = v_uid AND b.archived_at IS NULL;
    RETURN v_rows;
END;
$function$;

DROP FUNCTION IF EXISTS public.staff_portal_action(uuid, uuid, text, text, uuid, text);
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
        IF v_clean_avatar IS NOT NULL AND v_clean_avatar NOT LIKE '%/storage/v1/object/public/elevate-media/staff-avatars/%' THEN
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
            UPDATE public.appointments SET status = 'en_curso', checked_in_at = COALESCE(checked_in_at, NOW()) WHERE id = v_appt.id;
        ELSIF p_action = 'request_final_payment' THEN
            UPDATE public.appointments SET final_payment_status = 'requested', final_payment_requested_at = NOW() WHERE id = v_appt.id;
            INSERT INTO public.notifications (recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url)
            VALUES (v_appt.user_id, v_appt.client_phone, 'client', p_business_id, v_appt.id, 'final_payment_requested', 'Liquida el saldo restante de tu sesión', format('Te resta por pagar $%s MXN. Elige Efectivo o Transferencia SPEI.', to_char(COALESCE(v_appt.remaining_balance, 0), 'FM999990')), '/?manage=' || v_appt.manage_token::text);
        ELSIF p_action = 'complete_cash' THEN
            UPDATE public.appointments SET status = 'completada', completed_at = COALESCE(completed_at, NOW()), final_payment_method = 'cash', final_payment_status = 'paid', final_amount_paid = GREATEST(0, COALESCE(remaining_balance, 0)), remaining_balance = 0, final_payment_confirmed_at = NOW() WHERE id = v_appt.id;
        ELSIF p_action = 'complete_paid' THEN
            UPDATE public.appointments SET status = 'completada', completed_at = COALESCE(completed_at, NOW()) WHERE id = v_appt.id;
        END IF;
        RETURN jsonb_build_object('ok', true, 'action', p_action);
    END IF;
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
END;
$function$;

GRANT EXECUTE ON FUNCTION public.staff_portal_action(uuid, uuid, text, text, uuid, text, text) TO anon, authenticated, service_role;
