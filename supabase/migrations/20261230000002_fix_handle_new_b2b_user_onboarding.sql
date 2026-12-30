-- Migration: Fix handle_new_b2b_user() onboarding trigger to match register_initial_business()
-- Fixes:
--   1. Persist legal_accepted_at, legal_accepted_version, legal_accepted_by from signup metadata
--   2. Transliterate Spanish accents/ñ when generating business slug (e.g. "Uñas" -> "unas")
--   3. Initialize vertical_key, theme_config, and enabled_modules per vertical
--   4. Align billing defaults to fixed monthly ($599 MXN, zero $2500 setup, zero per-booking fee)
--   5. Default card_enabled = false and spei_enabled = false until CLABE/Stripe are configured
--   6. Leave subtitle and address empty (no placeholder strings polluting Google Maps searches)
--   7. Create business_folio_counters row and emit new_partner_draft event to CEO dashboard

CREATE OR REPLACE FUNCTION public.handle_new_b2b_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_inv RECORD;
  v_linked BOOLEAN := false;
  biz_name TEXT;
  v_vkey TEXT;
  biz_type TEXT;
  v_base_slug TEXT;
  biz_slug TEXT;
  v_modules JSONB;
  v_primary_color TEXT;
  v_accent_color TEXT;
  v_theme JSONB;
  v_legal_ver TEXT;
  v_legal_at TIMESTAMPTZ;
  v_new_biz public.businesses%ROWTYPE;
  v_folio TEXT;
  user_role TEXT;
BEGIN
  IF NEW.email IS NOT NULL THEN
    FOR v_inv IN
      SELECT id, business_id, role
      FROM public.business_owner_invitations
      WHERE lower(email) = lower(NEW.email)
    LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM public.business_owners
        WHERE user_id = NEW.id
          AND business_id = v_inv.business_id
      ) THEN
        INSERT INTO public.business_owners (user_id, business_id, role)
        VALUES (NEW.id, v_inv.business_id, v_inv.role);
      END IF;

      UPDATE public.business_owner_invitations
      SET accepted_at = now(),
          accepted_user_id = NEW.id
      WHERE id = v_inv.id;

      v_linked := true;
    END LOOP;

    IF v_linked THEN
      RETURN NEW;
    END IF;
  END IF;

  user_role := COALESCE(NEW.raw_user_meta_data->>'role', 'client');

  IF user_role = 'partner' OR NEW.raw_user_meta_data->>'business_name' IS NOT NULL THEN
    PERFORM set_config('app.bypass_billing_guard', 'on', true);

    biz_name := COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'business_name'), ''), 'Nuevo Negocio');
    v_vkey := lower(trim(COALESCE(
      NULLIF(NEW.raw_user_meta_data->>'vertical_key', ''),
      NULLIF(NEW.raw_user_meta_data->>'business_type', ''),
      'general'
    )));

    biz_type := CASE
      WHEN v_vkey IN ('barberia', 'lashes', 'nails', 'estetica', 'spa', 'salon') THEN v_vkey
      ELSE 'general'
    END;

    v_base_slug := regexp_replace(
      translate(lower(biz_name), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun'),
      '[^a-z0-9]+', '-', 'g'
    );
    v_base_slug := trim(both '-' from v_base_slug);
    IF v_base_slug = '' THEN v_base_slug := 'negocio'; END IF;
    biz_slug := v_base_slug || '-' || substr(replace(NEW.id::text, '-', ''), 1, 6);

    v_modules := CASE v_vkey
      WHEN 'lashes' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', true, 'staffPortal', true)
      WHEN 'nails' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', false, 'staffPortal', true)
      WHEN 'estetica' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', true, 'staffPortal', true)
      WHEN 'spa' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', true, 'staffPortal', true)
      WHEN 'salon' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', false, 'staffPortal', true)
      WHEN 'barberia' THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', false, 'staffPortal', true)
      ELSE jsonb_build_object('retouchCycles', false, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', false, 'staffPortal', true)
    END;

    v_primary_color := CASE v_vkey
      WHEN 'nails' THEN '#3A0D26'
      WHEN 'lashes' THEN '#2C1338'
      WHEN 'estetica' THEN '#161C36'
      WHEN 'spa' THEN '#0D2818'
      WHEN 'salon' THEN '#161B26'
      ELSE '#0A1628'
    END;

    v_accent_color := CASE v_vkey
      WHEN 'nails' THEN '#E5A93C'
      WHEN 'lashes' THEN '#E5A93C'
      ELSE '#D8B25A'
    END;

    v_theme := jsonb_build_object(
      'vertical_key', v_vkey,
      'primary_color', v_primary_color,
      'accent_color', v_accent_color,
      'cta_text', 'Agendar cita'
    );

    v_legal_ver := NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'legal_accepted_version', '')), '');
    BEGIN
      v_legal_at := CASE
        WHEN NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'legal_accepted_at', '')), '') IS NOT NULL
          THEN (NEW.raw_user_meta_data->>'legal_accepted_at')::timestamptz
        WHEN v_legal_ver IS NOT NULL
          THEN NOW()
        ELSE NULL
      END;
    EXCEPTION WHEN OTHERS THEN
      v_legal_at := CASE WHEN v_legal_ver IS NOT NULL THEN NOW() ELSE NULL END;
    END;

    INSERT INTO public.businesses (
      id, name, slug, type, subtitle, address, schedule, is_open,
      theme_config, enabled_modules, owner_pin,
      card_enabled, spei_enabled, spei_hold_minutes, plan_tier,
      maintenance_plan, monthly_fixed_fee, maintenance_fee_per_booking,
      setup_total_amount, setup_paid_amount, setup_installment_per_booking,
      booking_fee_amount, booking_fee_payer,
      legal_accepted_at, legal_accepted_version, legal_accepted_by
    )
    VALUES (
      gen_random_uuid(),
      biz_name,
      biz_slug,
      biz_type,
      '',
      '',
      'Lun a Sáb: 10:00 – 20:00',
      false,
      v_theme,
      v_modules,
      '1234',
      false,
      false,
      60,
      'base',
      'fixed',
      599.00,
      0.00,
      0.00,
      0.00,
      0.00,
      0.00,
      'business',
      v_legal_at,
      v_legal_ver,
      CASE WHEN v_legal_at IS NOT NULL THEN NEW.id ELSE NULL END
    )
    RETURNING * INTO v_new_biz;

    INSERT INTO public.business_owners (user_id, business_id, role)
    VALUES (NEW.id, v_new_biz.id, 'owner');

    INSERT INTO public.business_folio_counters (business_id, next_client_number, next_appointment_number, updated_at)
    VALUES (v_new_biz.id, 1000, 1000, NOW())
    ON CONFLICT (business_id) DO NOTHING;

    v_folio := 'EN-' || v_new_biz.client_number::text;

    INSERT INTO public.elevate_support_events (
      event_type, severity, source_app, business_id, business_folio, business_name,
      vertical_key, reporter_user_id, reporter_email, section, subject, message, metadata
    ) VALUES (
      'new_partner_draft',
      'info',
      'b2b',
      v_new_biz.id,
      v_folio,
      v_new_biz.name,
      v_vkey,
      NEW.id,
      NEW.email,
      'onboarding',
      'Nuevo socio en borrador: ' || v_new_biz.name,
      format('Se dio de alta %s (%s) en giro "%s" en modo borrador (is_open=false).', v_new_biz.name, v_folio, v_vkey),
      jsonb_build_object(
        'slug', v_new_biz.slug,
        'db_type', biz_type,
        'legal_version', v_legal_ver,
        'source', 'signup_trigger'
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Error en trigger de onboarding: %', SQLERRM;
  RETURN NEW;
END;
$function$;
