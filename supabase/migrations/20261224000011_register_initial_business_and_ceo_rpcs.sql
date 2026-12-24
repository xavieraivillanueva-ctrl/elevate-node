-- Migration #37: Draft self-service onboarding RPC + CEO support & overview/telemetry RPC updates
CREATE OR REPLACE FUNCTION public.register_initial_business(
  p_name text,
  p_vertical_key text,
  p_legal_accepted_version text DEFAULT 'v1.0-2026-12'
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
  v_modules JSONB;
  v_theme JSONB;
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

  v_db_type := CASE
    WHEN v_vkey IN ('barberia', 'lashes', 'nails', 'estetica', 'spa', 'salon') THEN v_vkey
    ELSE 'general'
  END;

  v_slug := regexp_replace(lower(v_clean_name), '[^a-z0-9]+', '-', 'g');
  v_slug := trim(both '-' from v_slug);
  IF v_slug = '' THEN v_slug := 'negocio'; END IF;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  v_modules := CASE v_vkey
    WHEN 'lashes' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', true, 'staffPortal', true)
    WHEN 'nails' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', false, 'staffPortal', true)
    WHEN 'estetica' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', true, 'staffPortal', true)
    WHEN 'spa' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', true, 'staffPortal', true)
    WHEN 'salon' THEN jsonb_build_object('retouchCycles', true, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', false, 'staffPortal', true)
    WHEN 'barberia' THEN jsonb_build_object('retouchCycles', false, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', false, 'staffPortal', true)
    ELSE jsonb_build_object('retouchCycles', false, 'inventoryBom', true, 'promotions', true, 'clinicalNotes', false, 'staffPortal', true)
  END;

  v_theme := jsonb_build_object(
    'vertical_key', v_vkey,
    'primary_color', '#0A1628',
    'accent_color', '#D8B25A',
    'cta_text', 'Agendar cita'
  );

  INSERT INTO public.businesses (
    name, slug, type, subtitle, address, schedule, is_open,
    theme_config, enabled_modules, owner_pin, card_enabled, spei_enabled,
    spei_hold_minutes, plan_tier, legal_accepted_at, legal_accepted_version, legal_accepted_by
  ) VALUES (
    v_clean_name, v_slug, v_db_type, 'Negocio en borrador · Elevate Node',
    'Dirección por configurar', 'Lun a Sáb: 10:00 – 20:00', false,
    v_theme, v_modules, '1234', false, false,
    60, 'base', NOW(), COALESCE(NULLIF(trim(p_legal_accepted_version), ''), 'v1.0-2026-12'), v_uid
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

REVOKE ALL ON FUNCTION public.register_initial_business(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_initial_business(text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.ceo_update_support_event(
  p_event_id uuid,
  p_status text,
  p_ceo_notes text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_status NOT IN ('open', 'in_progress', 'resolved') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Estado inválido');
  END IF;

  UPDATE public.elevate_support_events
  SET
    status = p_status,
    ceo_notes = COALESCE(NULLIF(trim(COALESCE(p_ceo_notes, '')), ''), ceo_notes),
    resolved_at = CASE WHEN p_status = 'resolved' THEN NOW() ELSE NULL END
  WHERE id = p_event_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Evento no encontrado');
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_event_id, 'status', p_status);
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_update_support_event(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_update_support_event(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.ceo_get_dashboard_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_totals JSONB;
  v_businesses JSONB;
  v_payments JSONB;
  v_support JSONB;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT jsonb_build_object(
    'total_businesses', count(*),
    'active_businesses', count(*) FILTER (WHERE b.is_open = true),
    'paused_businesses', count(*) FILTER (WHERE b.is_open = false),
    'draft_businesses', count(*) FILTER (WHERE b.is_open = false),
    'total_balance_due', COALESCE(sum(b.platform_balance_due), 0),
    'total_setup_amount', COALESCE(sum(b.setup_total_amount), 0),
    'total_setup_paid', COALESCE(sum(b.setup_paid_amount), 0),
    'total_setup_pending', COALESCE(sum(GREATEST(0, b.setup_total_amount - b.setup_paid_amount)), 0),
    'total_appointments', COALESCE((SELECT count(*) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL), 0),
    'appointments_30d', COALESCE((SELECT count(*) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days'), 0),
    'completed_appointments', COALESCE((SELECT count(*) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.status = 'completada'), 0),
    'gmv_total', COALESCE((SELECT sum(a.total_price) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.status IN ('confirmada', 'en_curso', 'completada')), 0),
    'gmv_30d', COALESCE((SELECT sum(a.total_price) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.status IN ('confirmada', 'en_curso', 'completada') AND a.created_at >= NOW() - interval '30 days'), 0),
    'saas_collected_total', COALESCE((SELECT sum(p.amount) FROM public.platform_saas_payments p), 0),
    'saas_collected_30d', COALESCE((SELECT sum(p.amount) FROM public.platform_saas_payments p WHERE p.created_at >= NOW() - interval '30 days'), 0),
    'open_support_count', COALESCE((SELECT count(*)::int FROM public.elevate_support_events ev WHERE ev.status <> 'resolved'), 0),
    'ceo_push_subscribers', COALESCE((SELECT count(*)::int FROM public.push_subscriptions ps WHERE ps.role = 'ceo'), 0)
  ) INTO v_totals
  FROM public.businesses b
  WHERE b.archived_at IS NULL;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.created_at DESC), '[]'::jsonb)
  INTO v_businesses
  FROM (
    SELECT
      b.id,
      b.client_number,
      ('EN-' || b.client_number::text) AS client_folio,
      b.name, b.slug, b.type, b.city, b.address, b.is_open, b.spei_enabled, b.card_enabled,
      COALESCE(b.plan_tier, 'base') AS plan_tier,
      b.maintenance_plan,
      COALESCE(b.maintenance_fee_per_booking, 0) AS maintenance_fee_per_booking,
      COALESCE(b.monthly_fixed_fee, 0) AS monthly_fixed_fee,
      COALESCE(b.booking_fee_amount, 0) AS booking_fee_amount,
      COALESCE(b.booking_fee_payer, 'client') AS booking_fee_payer,
      COALESCE(b.setup_total_amount, 0) AS setup_total_amount,
      COALESCE(b.setup_paid_amount, 0) AS setup_paid_amount,
      COALESCE(b.setup_installment_per_booking, 0) AS setup_installment_per_booking,
      COALESCE(b.platform_balance_due, 0) AS platform_balance_due,
      COALESCE(b.owner_pin_configured, false) AS owner_pin_configured,
      b.created_at,
      (SELECT count(*)::int FROM public.push_subscriptions ps WHERE ps.business_id = b.id AND ps.role = 'business') AS push_subscriptions_count,
      (SELECT count(*) FROM public.staff_specialists s WHERE s.business_id = b.id AND s.is_active = true) AS staff_count,
      (SELECT count(*) FROM public.services sv WHERE sv.business_id = b.id AND sv.is_active = true) AS services_count,
      (SELECT count(*) FROM public.client_profiles cp WHERE cp.business_id = b.id) AS clients_count,
      (SELECT count(*) FROM public.appointments a WHERE a.business_id = b.id) AS appointments_total,
      (SELECT count(*) FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= NOW() - interval '30 days') AS appointments_30d,
      COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv_total,
      COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.status IN ('confirmada', 'en_curso', 'completada') AND a.created_at >= NOW() - interval '30 days'), 0) AS gmv_30d,
      (SELECT string_agg(u.email, ', ' ORDER BY u.email) FROM public.business_owners bo JOIN auth.users u ON u.id = bo.user_id WHERE bo.business_id = b.id) AS owner_emails
    FROM public.businesses b
    WHERE b.archived_at IS NULL
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(p) ORDER BY p.created_at DESC), '[]'::jsonb)
  INTO v_payments
  FROM (
    SELECT
      sp.id, sp.business_id, b.client_number, ('EN-' || b.client_number::text) AS client_folio,
      b.name AS business_name, sp.amount, sp.applied_to, sp.payment_method, sp.notes, sp.created_at
    FROM public.platform_saas_payments sp
    JOIN public.businesses b ON b.id = sp.business_id
    ORDER BY sp.created_at DESC
    LIMIT 30
  ) p;

  SELECT COALESCE(jsonb_agg(row_to_json(ev) ORDER BY CASE WHEN ev.status = 'resolved' THEN 1 ELSE 0 END ASC, ev.created_at DESC), '[]'::jsonb)
  INTO v_support
  FROM (
    SELECT
      e.id, e.event_type, e.severity, e.source_app, e.business_id, e.business_folio,
      e.business_name, e.vertical_key, e.reporter_email, e.reporter_phone, e.section,
      e.subject, e.message, e.metadata, e.status, e.ceo_notes, e.email_dispatched,
      e.push_dispatched, e.resolved_at, e.created_at
    FROM public.elevate_support_events e
    ORDER BY CASE WHEN e.status = 'resolved' THEN 1 ELSE 0 END ASC, e.created_at DESC
    LIMIT 40
  ) ev;

  RETURN jsonb_build_object(
    'ok', true,
    'totals', v_totals,
    'businesses', v_businesses,
    'recent_payments', v_payments,
    'support_events', v_support
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_get_dashboard_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_get_dashboard_overview() TO authenticated;

CREATE OR REPLACE FUNCTION public.ceo_get_apps_telemetry()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_b2c JSONB; v_b2b JSONB; v_db JSONB;
  v_status_map JSONB; v_method_map JSONB; v_by_day JSONB;
  v_recent_appts JSONB; v_partners_ops JSONB; v_recent_notifs JSONB; v_tables JSONB;
  v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT COALESCE(jsonb_object_agg(s.status, s.cnt), '{}'::jsonb) INTO v_status_map
  FROM (
    SELECT a.status, count(*)::int AS cnt
    FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days'
    GROUP BY a.status
  ) s;

  SELECT COALESCE(jsonb_object_agg(m.payment_method, m.cnt), '{}'::jsonb) INTO v_method_map
  FROM (
    SELECT COALESCE(a.payment_method, 'spei_direct') AS payment_method, count(*)::int AS cnt
    FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days'
    GROUP BY COALESCE(a.payment_method, 'spei_direct')
  ) m;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'day', to_char(d.dt, 'YYYY-MM-DD'), 'label', to_char(d.dt, 'DD/MM'),
    'count', COALESCE(x.cnt, 0), 'gmv', COALESCE(x.gmv, 0)
  ) ORDER BY d.dt ASC), '[]'::jsonb) INTO v_by_day
  FROM generate_series(v_today - 6, v_today, interval '1 day') AS d(dt)
  LEFT JOIN (
    SELECT
      (a.created_at AT TIME ZONE 'America/Mexico_City')::date AS day_key,
      count(*)::int AS cnt,
      COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv
    FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 6
    GROUP BY (a.created_at AT TIME ZONE 'America/Mexico_City')::date
  ) x ON x.day_key = d.dt::date;

  SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_recent_appts
  FROM (
    SELECT
      a.id, a.folio_number, ('RES-' || a.folio_number::text) AS appointment_folio,
      bx.name AS business_name, a.client_name, COALESCE(sv.name, 'Servicio') AS service_name,
      a.appointment_date, a.time_slot, COALESCE(a.total_price, 0) AS total_price,
      COALESCE(a.payment_method, 'spei_direct') AS payment_method,
      COALESCE(a.payment_status, 'pendiente') AS payment_status,
      a.status, a.created_at
    FROM public.appointments a
    JOIN public.businesses bx ON bx.id = a.business_id
    LEFT JOIN public.services sv ON sv.id = a.service_id
    WHERE bx.archived_at IS NULL
    ORDER BY a.created_at DESC
    LIMIT 15
  ) r;

  SELECT jsonb_build_object(
    'total_clients', COALESCE((SELECT count(*)::int FROM public.client_profiles cp JOIN public.businesses bx ON bx.id = cp.business_id WHERE bx.archived_at IS NULL), 0),
    'new_clients_7d', COALESCE((SELECT count(*)::int FROM public.client_profiles cp JOIN public.businesses bx ON bx.id = cp.business_id WHERE bx.archived_at IS NULL AND cp.created_at >= NOW() - interval '7 days'), 0),
    'appointments_total', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL), 0),
    'appointments_30d', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days'), 0),
    'completed_30d', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days' AND a.status = 'completada'), 0),
    'cancelled_30d', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days' AND a.status = 'cancelada'), 0),
    'no_show_30d', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days' AND a.status = 'no_show'), 0),
    'pending_spei', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.payment_status = 'pending_spei'), 0),
    'avg_ticket', COALESCE((SELECT round(avg(a.total_price)::numeric, 2) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days' AND a.status IN ('confirmada', 'en_curso', 'completada')), 0),
    'push_subscribers', COALESCE((SELECT count(*)::int FROM public.push_subscriptions), 0),
    'bookings_by_status', v_status_map, 'bookings_by_method', v_method_map,
    'bookings_by_day', v_by_day, 'recent_appointments', v_recent_appts
  ) INTO v_b2c;

  SELECT COALESCE(jsonb_agg(row_to_json(p) ORDER BY p.created_at DESC), '[]'::jsonb) INTO v_partners_ops
  FROM (
    SELECT
      b.id, b.client_number, ('EN-' || b.client_number::text) AS client_folio,
      COALESCE(b.plan_tier, 'base') AS plan_tier,
      b.name, b.slug, b.type, b.city, b.is_open,
      COALESCE(b.owner_pin_configured, false) AS owner_pin_configured,
      COALESCE(b.spei_enabled, true) AS spei_enabled,
      COALESCE(b.card_enabled, false) AS card_enabled,
      b.created_at,
      (SELECT count(*)::int FROM public.push_subscriptions ps WHERE ps.business_id = b.id AND ps.role = 'business') AS push_subscriptions_count,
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

  SELECT COALESCE(jsonb_agg(row_to_json(n) ORDER BY n.created_at DESC), '[]'::jsonb) INTO v_recent_notifs
  FROM (
    SELECT nt.id, COALESCE(bx.name, 'Sistema') AS business_name, nt.type, nt.title, nt.body, nt.recipient_role, nt.is_read, nt.created_at
    FROM public.notifications nt LEFT JOIN public.businesses bx ON bx.id = nt.business_id
    ORDER BY nt.created_at DESC LIMIT 12
  ) n;

  SELECT jsonb_build_object(
    'total_staff', COALESCE((SELECT count(*)::int FROM public.staff_specialists s JOIN public.businesses bx ON bx.id = s.business_id WHERE bx.archived_at IS NULL AND s.is_active = true), 0),
    'total_services', COALESCE((SELECT count(*)::int FROM public.services sv JOIN public.businesses bx ON bx.id = sv.business_id WHERE bx.archived_at IS NULL AND sv.is_active = true), 0),
    'total_inventory_items', COALESCE((SELECT count(*)::int FROM public.inventory_stock inv JOIN public.businesses bx ON bx.id = inv.business_id WHERE bx.archived_at IS NULL), 0),
    'low_stock_alerts', COALESCE((SELECT count(*)::int FROM public.inventory_stock inv JOIN public.businesses bx ON bx.id = inv.business_id WHERE bx.archived_at IS NULL AND inv.current_stock <= inv.min_stock), 0),
    'active_promotions', COALESCE((SELECT count(*)::int FROM public.promotions pr JOIN public.businesses bx ON bx.id = pr.business_id WHERE bx.archived_at IS NULL AND pr.is_active = true), 0),
    'notifications_7d', COALESCE((SELECT count(*)::int FROM public.notifications nt WHERE nt.created_at >= NOW() - interval '7 days'), 0),
    'partners_ops', v_partners_ops, 'recent_notifications', v_recent_notifs
  ) INTO v_b2b;

  SELECT jsonb_build_array(
    jsonb_build_object('name', 'businesses', 'label', 'Negocios / Sucursales', 'domain', 'Core', 'count', (SELECT count(*)::int FROM public.businesses WHERE archived_at IS NULL)),
    jsonb_build_object('name', 'appointments', 'label', 'Reservas y Citas', 'domain', 'B2C', 'count', (SELECT count(*)::int FROM public.appointments)),
    jsonb_build_object('name', 'services', 'label', 'Servicios Publicados', 'domain', 'B2B', 'count', (SELECT count(*)::int FROM public.services WHERE is_active = true)),
    jsonb_build_object('name', 'staff_specialists', 'label', 'Especialistas Activos', 'domain', 'B2B', 'count', (SELECT count(*)::int FROM public.staff_specialists WHERE is_active = true)),
    jsonb_build_object('name', 'client_profiles', 'label', 'Directorio Clientes', 'domain', 'B2C', 'count', (SELECT count(*)::int FROM public.client_profiles)),
    jsonb_build_object('name', 'inventory_stock', 'label', 'Insumos Inventario', 'domain', 'B2B', 'count', (SELECT count(*)::int FROM public.inventory_stock)),
    jsonb_build_object('name', 'promotions', 'label', 'Promociones', 'domain', 'B2C', 'count', (SELECT count(*)::int FROM public.promotions)),
    jsonb_build_object('name', 'compliance_tasks', 'label', 'Tareas COFEPRIS', 'domain', 'B2B', 'count', (SELECT count(*)::int FROM public.compliance_tasks)),
    jsonb_build_object('name', 'compliance_logs', 'label', 'Bitácora Sanitaria', 'domain', 'B2B', 'count', (SELECT count(*)::int FROM public.compliance_logs)),
    jsonb_build_object('name', 'appointment_reviews', 'label', 'Reseñas Escudo', 'domain', 'B2C', 'count', (SELECT count(*)::int FROM public.appointment_reviews)),
    jsonb_build_object('name', 'notifications', 'label', 'Notificaciones In-App', 'domain', 'Core', 'count', (SELECT count(*)::int FROM public.notifications)),
    jsonb_build_object('name', 'push_subscriptions', 'label', 'Suscripciones Push', 'domain', 'B2C', 'count', (SELECT count(*)::int FROM public.push_subscriptions)),
    jsonb_build_object('name', 'elevate_support_events', 'label', 'Soporte y Eventos CEO', 'domain', 'CEO', 'count', (SELECT count(*)::int FROM public.elevate_support_events)),
    jsonb_build_object('name', 'plan_upgrade_acceptances', 'label', 'Upgrades Pro', 'domain', 'CEO', 'count', (SELECT count(*)::int FROM public.plan_upgrade_acceptances)),
    jsonb_build_object('name', 'platform_saas_payments', 'label', 'Pagos SaaS (CEO)', 'domain', 'CEO', 'count', (SELECT count(*)::int FROM public.platform_saas_payments))
  ) INTO v_tables;

  v_db := jsonb_build_object('tables', v_tables);

  RETURN jsonb_build_object('ok', true, 'generated_at', NOW(), 'b2c', v_b2c, 'b2b', v_b2b, 'database', v_db);
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_get_apps_telemetry() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_get_apps_telemetry() TO authenticated;
