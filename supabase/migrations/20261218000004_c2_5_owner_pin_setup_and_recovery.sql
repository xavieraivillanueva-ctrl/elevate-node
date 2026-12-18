-- ==============================================================================
-- C2.5 — Owner PIN First-Time Registration & Verified Recovery RPCs
-- ==============================================================================

-- 1. Track whether the business owner has configured a custom PIN
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS owner_pin_configured BOOLEAN NOT NULL DEFAULT false;

UPDATE public.businesses
  SET owner_pin_configured = true
  WHERE owner_pin IS NOT NULL
    AND trim(owner_pin) <> ''
    AND trim(owner_pin) <> '1234';

-- 2. Extend protect_business_billing_columns() to also lock owner_pin_configured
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
    NEW.owner_pin := OLD.owner_pin;
    NEW.owner_pin_configured := OLD.owner_pin_configured;
    RETURN NEW;
END;
$function$;

-- 3. Status RPC (never exposes the actual PIN)
CREATE OR REPLACE FUNCTION public.get_owner_pin_status(p_business_id UUID)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_configured BOOLEAN;
    v_is_owner BOOLEAN;
BEGIN
    IF NOT (public.is_business_member(p_business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;

    SELECT owner_pin_configured INTO v_configured
    FROM public.businesses
    WHERE id = p_business_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    v_is_owner := (public.is_business_owner(p_business_id) OR auth.role() = 'service_role');

    RETURN jsonb_build_object(
        'ok', true,
        'is_configured', COALESCE(v_configured, false),
        'is_owner', v_is_owner
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_owner_pin_status(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owner_pin_status(UUID) TO authenticated, service_role;

-- 4. First-time PIN registration (only allowed when owner_pin_configured = false)
CREATE OR REPLACE FUNCTION public.setup_initial_owner_pin(p_business_id UUID, p_new_pin TEXT)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_configured BOOLEAN;
BEGIN
    IF NOT (public.is_business_owner(p_business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo el propietario puede registrar el PIN.');
    END IF;

    IF p_new_pin IS NULL OR p_new_pin !~ '^\d{4}$' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El PIN debe tener exactamente 4 dígitos numéricos.');
    END IF;

    SELECT owner_pin_configured INTO v_configured
    FROM public.businesses
    WHERE id = p_business_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;

    IF COALESCE(v_configured, false) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'already_configured');
    END IF;

    PERFORM set_config('app.bypass_billing_guard', 'on', true);
    UPDATE public.businesses
    SET owner_pin = p_new_pin,
        owner_pin_configured = true,
        updated_at = NOW()
    WHERE id = p_business_id;

    RETURN jsonb_build_object('ok', true, 'is_configured', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.setup_initial_owner_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.setup_initial_owner_pin(UUID, TEXT) TO authenticated, service_role;

-- 5. Update update_owner_pin to mark owner_pin_configured = true
CREATE OR REPLACE FUNCTION public.update_owner_pin(p_business_id UUID, p_current_pin TEXT, p_new_pin TEXT)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_stored TEXT;
BEGIN
    IF NOT (public.is_business_owner(p_business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo el propietario puede cambiar el PIN.');
    END IF;
    IF p_new_pin !~ '^\d{4}$' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El nuevo PIN debe tener exactamente 4 dígitos.');
    END IF;
    SELECT COALESCE(owner_pin, '1234') INTO v_stored
    FROM public.businesses
    WHERE id = p_business_id;
    IF trim(COALESCE(p_current_pin, '')) <> v_stored THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El PIN actual no coincide.');
    END IF;
    PERFORM set_config('app.bypass_billing_guard', 'on', true);
    UPDATE public.businesses
    SET owner_pin = p_new_pin,
        owner_pin_configured = true,
        updated_at = NOW()
    WHERE id = p_business_id;
    RETURN jsonb_build_object('ok', true, 'is_configured', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.update_owner_pin(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_owner_pin(UUID, TEXT, TEXT) TO authenticated, service_role;

-- 6. Authenticated Owner PIN Recovery (verifies owner account email match + audit notification)
CREATE OR REPLACE FUNCTION public.reset_owner_pin_authenticated(
    p_business_id UUID,
    p_confirm_email TEXT,
    p_new_pin TEXT
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_owner_email TEXT;
BEGIN
    IF NOT (public.is_business_owner(p_business_id) OR auth.role() = 'service_role') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Solo el titular de la cuenta puede recuperar el PIN.');
    END IF;

    IF p_new_pin IS NULL OR p_new_pin !~ '^\d{4}$' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'El nuevo PIN debe tener exactamente 4 dígitos numéricos.');
    END IF;

    IF auth.role() <> 'service_role' THEN
        SELECT email INTO v_owner_email
        FROM auth.users
        WHERE id = auth.uid();

        IF v_owner_email IS NULL OR lower(trim(COALESCE(p_confirm_email, ''))) <> lower(trim(v_owner_email)) THEN
            RETURN jsonb_build_object('ok', false, 'error', 'El correo ingresado no coincide con el titular de la cuenta.');
        END IF;
    END IF;

    PERFORM set_config('app.bypass_billing_guard', 'on', true);
    UPDATE public.businesses
    SET owner_pin = p_new_pin,
        owner_pin_configured = true,
        updated_at = NOW()
    WHERE id = p_business_id;

    INSERT INTO public.notifications (
        recipient_role,
        business_id,
        type,
        title,
        body,
        action_url
    ) VALUES (
        'business',
        p_business_id,
        'staff_alert',
        'PIN de propietario restablecido',
        'El titular restableció el PIN de propietario desde su cuenta verificada.',
        '/?section=perfil'
    );

    RETURN jsonb_build_object('ok', true, 'is_configured', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.reset_owner_pin_authenticated(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_owner_pin_authenticated(UUID, TEXT, TEXT) TO authenticated, service_role;
