-- Migration: Synchronize module presets by operational family across all business creation paths
-- 1. Create pure helper public.resolve_vertical_module_presets(p_vertical_key text)
-- 2. Update handle_new_b2b_user(), register_initial_business(), and create_partner_branch()
--    to share identical enabled_modules, modules_enabled, theme_config, slug transliteration, and billing defaults.
-- Does NOT modify existing businesses (Dary Lashes and The Men Gallery remain untouched).

CREATE OR REPLACE FUNCTION public.resolve_vertical_module_presets(p_vertical_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_vkey TEXT := lower(trim(COALESCE(NULLIF(p_vertical_key, ''), 'general')));
  v_db_type TEXT;
  v_enabled_modules JSONB;
  v_modules_enabled JSONB;
  v_primary_color TEXT;
  v_accent_color TEXT;
BEGIN
  v_db_type := CASE
    WHEN v_vkey IN ('barberia', 'lashes', 'nails', 'estetica', 'spa', 'salon') THEN v_vkey
    ELSE 'general'
  END;

  -- enabled_modules: retouchCycles = true ONLY for lashes & nails (cycle/renewal workflows)
  v_enabled_modules := CASE v_vkey
    WHEN 'lashes'      THEN jsonb_build_object('retouchCycles', true,  'inventoryBom', true,  'promotions', true,  'clinicalNotes', true,  'staffPortal', true)
    WHEN 'nails'       THEN jsonb_build_object('retouchCycles', true,  'inventoryBom', true,  'promotions', true,  'clinicalNotes', false, 'staffPortal', true)
    WHEN 'estetica'    THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true,  'promotions', true,  'clinicalNotes', true,  'staffPortal', true)
    WHEN 'spa'         THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true,  'promotions', true,  'clinicalNotes', true,  'staffPortal', true)
    WHEN 'salon'       THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true,  'promotions', true,  'clinicalNotes', false, 'staffPortal', true)
    WHEN 'barberia'    THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true,  'promotions', true,  'clinicalNotes', false, 'staffPortal', true)
    WHEN 'salud'       THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', false, 'promotions', false, 'clinicalNotes', true,  'staffPortal', true)
    WHEN 'dental'      THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true,  'promotions', false, 'clinicalNotes', true,  'staffPortal', true)
    WHEN 'veterinaria' THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true,  'promotions', true,  'clinicalNotes', true,  'staffPortal', true)
    WHEN 'fitness'     THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', false, 'promotions', true,  'clinicalNotes', false, 'staffPortal', true)
    WHEN 'consultoria' THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', false, 'promotions', false, 'clinicalNotes', true,  'staffPortal', true)
    WHEN 'automotriz'  THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true,  'promotions', true,  'clinicalNotes', true,  'staffPortal', true)
    ELSE                    jsonb_build_object('retouchCycles', false, 'inventoryBom', true,  'promotions', true,  'clinicalNotes', false, 'staffPortal', true)
  END;

  -- modules_enabled: synchronized by operational family
  v_modules_enabled := CASE
    -- Familia 2 (Alto flujo / Sillas / Walk-ins)
    WHEN v_vkey IN ('barberia', 'salon') THEN
      jsonb_build_object('multi_staff', true,  'walk_ins', true,  'retail_pos', false, 'commissions', true,  'tech_notes', true)
    -- Familia 1B (Spa y Estética multi-especialista)
    WHEN v_vkey IN ('spa', 'estetica') THEN
      jsonb_build_object('multi_staff', true,  'walk_ins', false, 'retail_pos', false, 'commissions', false, 'tech_notes', true)
    -- Familia 1A (Pestañas y Uñas) y resto
    ELSE
      jsonb_build_object('multi_staff', false, 'walk_ins', false, 'retail_pos', false, 'commissions', false, 'tech_notes', true)
  END;

  v_primary_color := CASE v_vkey
    WHEN 'nails'       THEN '#3A0D26'
    WHEN 'lashes'      THEN '#2C1338'
    WHEN 'estetica'    THEN '#161C36'
    WHEN 'spa'         THEN '#0D2818'
    WHEN 'salon'       THEN '#161B26'
    WHEN 'salud'       THEN '#0F2537'
    WHEN 'dental'      THEN '#0C2340'
    WHEN 'fitness'     THEN '#121B2B'
    WHEN 'veterinaria' THEN '#132A24'
    WHEN 'automotriz'  THEN '#111827'
    ELSE '#0A1628'
  END;

  v_accent_color := CASE v_vkey
    WHEN 'nails'  THEN '#E5A93C'
    WHEN 'lashes' THEN '#E5A93C'
    ELSE '#D8B25A'
  END;

  RETURN jsonb_build_object(
    'vertical_key', v_vkey,
    'db_type', v_db_type,
    'enabled_modules', v_enabled_modules,
    'modules_enabled', v_modules_enabled,
    'theme_config', jsonb_build_object(
      'vertical_key', v_vkey,
      'primary_color', v_primary_color,
      'accent_color', v_accent_color,
      'cta_text', 'Agendar cita'
    )
  );
END;
$function$;

-- 1. handle_new_b2b_user()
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
  v_preset JSONB;
  biz_type TEXT;
  v_base_slug TEXT;
  biz_slug TEXT;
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

    v_preset := public.resolve_vertical_module_presets(v_vkey);
    biz_type := v_preset->>'db_type';

    v_base_slug := regexp_replace(
      translate(lower(biz_name), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun'),
      '[^a-z0-9]+', '-', 'g'
    );
    v_base_slug := trim(both '-' from v_base_slug);
    IF v_base_slug = '' THEN v_base_slug := 'negocio'; END IF;
    biz_slug := v_base_slug || '-' || substr(replace(NEW.id::text, '-', ''), 1, 6);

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
      theme_config, enabled_modules, modules_enabled, owner_pin,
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
      v_preset->'theme_config',
      v_preset->'enabled_modules',
      v_preset->'modules_enabled',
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

-- 2. register_initial_business()
CREATE OR REPLACE FUNCTION public.register_initial_business(
  p_name text,
  p_vertical_key text,
  p_legal_accepted_version text DEFAULT 'v1.0-2026-12'::text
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
  v_preset JSONB;
  v_db_type TEXT;
  v_slug TEXT;
  v_email TEXT;
  v_new_biz public.businesses%ROWTYPE;
  v_folio TEXT;
  v_event_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Inicia sesión primero para crear tu negocio.');
  END IF;

  IF length(v_clean_name) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un nombre comercial válido (mínimo 2 caracteres).');
  END IF;

  IF NOT public.is_platform_ceo() AND EXISTS (
    SELECT 1 FROM public.business_owners bo WHERE bo.user_id = v_uid
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ya tienes un negocio vinculado. Usa Mis Sucursales para agregar otra ubicación.');
  END IF;

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  v_preset := public.resolve_vertical_module_presets(v_vkey);
  v_db_type := v_preset->>'db_type';

  v_slug := regexp_replace(
    translate(lower(v_clean_name), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun'),
    '[^a-z0-9]+', '-', 'g'
  );
  v_slug := trim(both '-' from v_slug);
  IF v_slug = '' THEN v_slug := 'negocio'; END IF;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  INSERT INTO public.businesses (
    name, slug, type, subtitle, address, schedule, is_open,
    theme_config, enabled_modules, modules_enabled, owner_pin,
    card_enabled, spei_enabled, spei_hold_minutes, plan_tier,
    maintenance_plan, monthly_fixed_fee, maintenance_fee_per_booking,
    setup_total_amount, setup_paid_amount, setup_installment_per_booking,
    booking_fee_amount, booking_fee_payer,
    legal_accepted_at, legal_accepted_version, legal_accepted_by
  ) VALUES (
    v_clean_name, v_slug, v_db_type, '', '', 'Lun a Sáb: 10:00 – 20:00', false,
    v_preset->'theme_config', v_preset->'enabled_modules', v_preset->'modules_enabled', '1234',
    false, false, 60, 'base',
    'fixed', 599.00, 0.00,
    0.00, 0.00, 0.00,
    0.00, 'business',
    NOW(), COALESCE(NULLIF(trim(p_legal_accepted_version), ''), 'v1.0-2026-12'), v_uid
  )
  RETURNING * INTO v_new_biz;

  INSERT INTO public.business_owners (user_id, business_id, role)
  VALUES (v_uid, v_new_biz.id, 'owner');

  INSERT INTO public.business_folio_counters (business_id, next_client_number, next_appointment_number, updated_at)
  VALUES (v_new_biz.id, 1000, 1000, NOW())
  ON CONFLICT (business_id) DO NOTHING;

  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;
  v_folio := 'EN-' || v_new_biz.client_number::text;

  INSERT INTO public.elevate_support_events (
    event_type, severity, source_app, business_id, business_folio, business_name,
    vertical_key, reporter_user_id, reporter_email, section, subject, message, metadata
  ) VALUES (
    'new_partner_draft', 'info', 'b2b', v_new_biz.id, v_folio, v_new_biz.name,
    v_vkey, v_uid, v_email, 'onboarding',
    'Nuevo socio en borrador: ' || v_new_biz.name,
    format('Se dio de alta %s (%s) en giro "%s" en modo borrador (is_open=false).', v_new_biz.name, v_folio, v_vkey),
    jsonb_build_object('slug', v_new_biz.slug, 'db_type', v_db_type, 'legal_version', COALESCE(p_legal_accepted_version, 'v1.0-2026-12'))
  )
  RETURNING id INTO v_event_id;

  RETURN jsonb_build_object(
    'ok', true,
    'business', to_jsonb(v_new_biz) - 'owner_pin',
    'client_folio', v_folio,
    'event_id', v_event_id
  );
END;
$function$;

-- 3. create_partner_branch()
CREATE OR REPLACE FUNCTION public.create_partner_branch(
  p_name text,
  p_vertical_key text,
  p_address text DEFAULT ''::text,
  p_city text DEFAULT NULL::text,
  p_enabled_modules jsonb DEFAULT '{}'::jsonb,
  p_latitude numeric DEFAULT NULL::numeric,
  p_longitude numeric DEFAULT NULL::numeric,
  p_maps_url text DEFAULT NULL::text,
  p_location_verified boolean DEFAULT false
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
  v_preset JSONB;
  v_db_type TEXT;
  v_slug TEXT;
  v_new_biz public.businesses%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sesión requerida.');
  END IF;
  IF NOT (public.is_platform_ceo() OR EXISTS (SELECT 1 FROM public.business_owners bo WHERE bo.user_id = v_uid)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autorizado para crear sucursales.');
  END IF;
  IF length(v_clean_name) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un nombre válido para la sucursal.');
  END IF;

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  v_preset := public.resolve_vertical_module_presets(v_vkey);
  v_db_type := v_preset->>'db_type';

  v_slug := regexp_replace(
    translate(lower(v_clean_name), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun'),
    '[^a-z0-9]+', '-', 'g'
  );
  v_slug := trim(both '-' from v_slug);
  IF v_slug = '' THEN v_slug := 'sucursal'; END IF;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  INSERT INTO public.businesses (
    name, slug, type, subtitle, address, city,
    latitude, longitude, maps_url,
    location_verified, location_verified_at, location_verified_by,
    schedule, is_open, theme_config,
    enabled_modules, modules_enabled, owner_pin,
    card_enabled, spei_enabled, spei_hold_minutes,
    maintenance_plan, monthly_fixed_fee, maintenance_fee_per_booking,
    setup_total_amount, setup_paid_amount, setup_installment_per_booking,
    booking_fee_amount, booking_fee_payer
  ) VALUES (
    v_clean_name,
    v_slug,
    v_db_type,
    '',
    COALESCE(NULLIF(trim(p_address), ''), ''),
    NULLIF(trim(COALESCE(p_city, '')), ''),
    p_latitude,
    p_longitude,
    NULLIF(trim(COALESCE(p_maps_url, '')), ''),
    COALESCE(p_location_verified, false),
    CASE WHEN COALESCE(p_location_verified, false) THEN NOW() ELSE NULL END,
    CASE WHEN COALESCE(p_location_verified, false) THEN v_uid ELSE NULL END,
    'Lun a Sáb: 10:00 – 20:00',
    true,
    (v_preset->'theme_config') || jsonb_build_object('city', COALESCE(NULLIF(trim(p_city), ''), '')),
    (v_preset->'enabled_modules') || COALESCE(p_enabled_modules, '{}'::jsonb),
    v_preset->'modules_enabled',
    '1234',
    false,
    false,
    60,
    'fixed',
    599.00,
    0.00,
    0.00,
    0.00,
    0.00,
    0.00,
    'business'
  )
  RETURNING * INTO v_new_biz;

  INSERT INTO public.business_owners (user_id, business_id, role)
  VALUES (v_uid, v_new_biz.id, 'owner');

  INSERT INTO public.business_folio_counters (business_id, next_client_number, next_appointment_number, updated_at)
  VALUES (v_new_biz.id, 1000, 1000, NOW())
  ON CONFLICT (business_id) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'business', to_jsonb(v_new_biz) - 'owner_pin');
END;
$function$;
