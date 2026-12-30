-- Migration: Dary Lashes fixed monthly rent ($699 MXN, no $2500 setup) + CEO Partner Detail RPC & enhanced overview/telemetry
-- 1. Switch Dary Lashes to fixed monthly rent ($699.00 MXN), zero setup, zero per-booking maintenance fee, zero balance due.
-- 2. Clamp setup_paid_amount when setup_total_amount is reduced in ceo_update_business_billing().
-- 3. Extend ceo_get_dashboard_overview() with monthly_fixed_mrr, monthly_fixed_total, total_clients, and partner operational fields.
-- 4. Extend ceo_get_apps_telemetry() with business_id/client_phone on recent_appointments (limit 50) and billing/status fields on partners_ops.
-- 5. Create ceo_get_business_detail(p_business_id, p_appointments_limit, p_clients_limit) for per-partner status, reservations, and clients.

-- A. Update Dary Lashes billing (must bypass protect_business_billing_columns trigger)
DO $$
BEGIN
  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  UPDATE public.businesses
  SET
    maintenance_plan = 'fixed',
    monthly_fixed_fee = 699.00,
    maintenance_fee_per_booking = 0.00,
    setup_total_amount = 0.00,
    setup_paid_amount = 0.00,
    setup_installment_per_booking = 0.00,
    platform_balance_due = 0.00,
    updated_at = NOW()
  WHERE slug = 'dary-lashes'
     OR id = 'd1a2b3c4-5678-4abc-9def-100000000001';
END;
$$;

-- B. Improve ceo_update_business_billing to clamp setup_paid_amount <= setup_total_amount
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
  v_setup_total NUMERIC(10,2);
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

  v_setup_total := GREATEST(0, COALESCE(p_setup_total_amount, 0));

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  UPDATE public.businesses SET
    maintenance_plan = v_plan,
    maintenance_fee_per_booking = GREATEST(0, COALESCE(p_maintenance_fee_per_booking, 0)),
    monthly_fixed_fee = GREATEST(0, COALESCE(p_monthly_fixed_fee, 0)),
    setup_total_amount = v_setup_total,
    setup_paid_amount = LEAST(COALESCE(setup_paid_amount, 0), v_setup_total),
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

-- C. Extend ceo_get_dashboard_overview() preserving all existing fields
CREATE OR REPLACE FUNCTION public.ceo_get_dashboard_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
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
    'monthly_fixed_mrr', COALESCE(sum(CASE WHEN b.is_open = true AND b.maintenance_plan = 'fixed' THEN b.monthly_fixed_fee ELSE 0 END), 0),
    'monthly_fixed_total', COALESCE(sum(CASE WHEN b.maintenance_plan = 'fixed' THEN b.monthly_fixed_fee ELSE 0 END), 0),
    'total_clients', COALESCE((SELECT count(*)::int FROM public.client_profiles cp JOIN public.businesses bx ON bx.id = cp.business_id WHERE bx.archived_at IS NULL), 0),
    'total_appointments', COALESCE((SELECT count(*) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL), 0),
    'appointments_30d', COALESCE((SELECT count(*) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= NOW() - interval '30 days'), 0),
    'completed_appointments', COALESCE((SELECT count(*) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.status = 'completada'), 0),
    'gmv_total', COALESCE((SELECT sum(a.total_price) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.status IN ('confirmada', 'en_curso', 'completada')), 0),
    'gmv_30d', COALESCE((SELECT sum(a.total_price) FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.status IN ('confirmada', 'en_curso', 'completada') AND a.created_at >= NOW() - interval '30 days'), 0),
    'saas_collected_total', COALESCE((SELECT sum(p.amount) FROM public.platform_saas_payments p), 0),
    'saas_collected_30d', COALESCE((SELECT sum(p.amount) FROM public.platform_saas_payments p WHERE p.created_at >= NOW() - interval '30 days'), 0),
    'open_support_count', COALESCE((SELECT count(*)::int FROM public.elevate_support_events ev WHERE ev.status <> 'resolved'), 0),
    'payment_error_count', COALESCE((SELECT count(*)::int FROM public.elevate_support_events ev WHERE ev.status <> 'resolved' AND ev.event_type = 'payment_error'), 0),
    'client_error_count', COALESCE((SELECT count(*)::int FROM public.elevate_support_events ev WHERE ev.status <> 'resolved' AND ev.event_type = 'client_error'), 0),
    'ceo_push_subscribers', COALESCE((SELECT count(*)::int FROM public.push_subscriptions ps WHERE ps.role = 'ceo'), 0)
  ) INTO v_totals
  FROM public.businesses b
  WHERE b.archived_at IS NULL;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.created_at DESC), '[]'::jsonb)
  INTO v_businesses
  FROM (
    SELECT
      b.id, b.client_number, ('EN-' || b.client_number::text) AS client_folio,
      b.name, b.slug, b.type, b.city, b.address, b.is_open,
      COALESCE(b.platform_suspended, false) AS platform_suspended,
      b.legal_accepted_at,
      COALESCE(b.location_verified, false) AS location_verified,
      b.spei_enabled, b.card_enabled,
      COALESCE(b.plan_tier, 'base') AS plan_tier, b.maintenance_plan,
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
      (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.appointment_date >= v_today AND a.status IN ('confirmada', 'en_curso')) AS upcoming_appointments,
      (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.status = 'completada') AS completed_appointments,
      (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.status = 'confirmada' AND a.payment_status = 'pending_spei') AS pending_spei_count,
      (SELECT max(a.created_at) FROM public.appointments a WHERE a.business_id = b.id) AS last_appointment_at,
      COALESCE((SELECT sum(p.amount) FROM public.platform_saas_payments p WHERE p.business_id = b.id), 0) AS saas_paid_total,
      (SELECT max(p.created_at) FROM public.platform_saas_payments p WHERE p.business_id = b.id) AS last_saas_payment_at,
      COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv_total,
      COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.status IN ('confirmada', 'en_curso', 'completada') AND a.created_at >= NOW() - interval '30 days'), 0) AS gmv_30d,
      (SELECT string_agg(u.email, ', ' ORDER BY u.email) FROM public.business_owners bo JOIN auth.users u ON u.id = bo.user_id WHERE bo.business_id = b.id) AS owner_emails
    FROM public.businesses b
    WHERE b.archived_at IS NULL
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(p) ORDER BY p.created_at DESC), '[]'::jsonb)
  INTO v_payments
  FROM (
    SELECT sp.id, sp.business_id, b.client_number, ('EN-' || b.client_number::text) AS client_folio,
      b.name AS business_name, sp.amount, sp.applied_to, sp.payment_method, sp.notes, sp.created_at
    FROM public.platform_saas_payments sp
    JOIN public.businesses b ON b.id = sp.business_id
    ORDER BY sp.created_at DESC LIMIT 30
  ) p;

  SELECT COALESCE(jsonb_agg(row_to_json(ev) ORDER BY CASE WHEN ev.status = 'resolved' THEN 1 ELSE 0 END ASC, COALESCE(ev.last_seen_at, ev.created_at) DESC), '[]'::jsonb)
  INTO v_support
  FROM (
    SELECT e.id, e.event_type, e.severity, e.source_app, e.business_id, e.business_folio,
      e.business_name, e.vertical_key, e.reporter_email, e.reporter_phone, e.section,
      e.subject, e.message, e.metadata, e.status, e.ceo_notes, e.email_dispatched,
      e.push_dispatched, e.resolved_at, e.created_at,
      e.fingerprint, e.occurrence_count, e.last_seen_at, e.app_release
    FROM public.elevate_support_events e
    ORDER BY CASE WHEN e.status = 'resolved' THEN 1 ELSE 0 END ASC, COALESCE(e.last_seen_at, e.created_at) DESC LIMIT 60
  ) ev;

  RETURN jsonb_build_object('ok', true, 'totals', v_totals, 'businesses', v_businesses, 'recent_payments', v_payments, 'support_events', v_support);
END;
$function$;

-- D. Extend ceo_get_apps_telemetry() preserving all existing fields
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
    SELECT (a.created_at AT TIME ZONE 'America/Mexico_City')::date AS day_key,
      count(*)::int AS cnt,
      COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv
    FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 6
    GROUP BY (a.created_at AT TIME ZONE 'America/Mexico_City')::date
  ) x ON x.day_key = d.dt::date;

  SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_recent_appts
  FROM (
    SELECT a.id, a.business_id, a.folio_number, ('RES-' || a.folio_number::text) AS appointment_folio,
      bx.name AS business_name, a.client_name, a.client_phone, COALESCE(sv.name, 'Servicio') AS service_name,
      a.appointment_date, a.time_slot, COALESCE(a.total_price, 0) AS total_price,
      COALESCE(a.payment_method, 'spei_direct') AS payment_method,
      COALESCE(a.payment_status, 'pendiente') AS payment_status,
      a.status, a.created_at
    FROM public.appointments a
    JOIN public.businesses bx ON bx.id = a.business_id
    LEFT JOIN public.services sv ON sv.id = a.service_id
    WHERE bx.archived_at IS NULL ORDER BY a.created_at DESC LIMIT 50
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
    SELECT b.id, b.client_number, ('EN-' || b.client_number::text) AS client_folio,
      COALESCE(b.plan_tier, 'base') AS plan_tier, b.name, b.slug, b.type, b.city, b.is_open,
      b.maintenance_plan,
      COALESCE(b.monthly_fixed_fee, 0) AS monthly_fixed_fee,
      COALESCE(b.platform_balance_due, 0) AS platform_balance_due,
      COALESCE(b.platform_suspended, false) AS platform_suspended,
      COALESCE(b.owner_pin_configured, false) AS owner_pin_configured,
      COALESCE(b.spei_enabled, false) AS spei_enabled,
      COALESCE(b.card_enabled, false) AS card_enabled,
      b.created_at,
      (SELECT count(*)::int FROM public.push_subscriptions ps WHERE ps.business_id = b.id AND ps.role = 'business') AS push_subscriptions_count,
      (SELECT count(*)::int FROM public.staff_specialists s WHERE s.business_id = b.id AND s.is_active = true) AS staff_count,
      (SELECT count(*)::int FROM public.services sv WHERE sv.business_id = b.id AND sv.is_active = true) AS services_count,
      (SELECT count(*)::int FROM public.client_profiles cp WHERE cp.business_id = b.id) AS clients_count,
      (SELECT count(*)::int FROM public.inventory_stock inv WHERE inv.business_id = b.id) AS inventory_count,
      (SELECT count(*)::int FROM public.inventory_stock inv WHERE inv.business_id = b.id AND inv.current_stock <= inv.min_stock) AS low_stock_count,
      (SELECT count(*)::int FROM public.promotions pr WHERE pr.business_id = b.id AND pr.is_active = true) AS promotions_count,
      (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id) AS appointments_total,
      (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.appointment_date >= v_today AND a.status IN ('confirmada', 'en_curso')) AS upcoming_appointments,
      (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.status = 'confirmada' AND a.payment_status = 'pending_spei') AS pending_spei_count,
      (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= NOW() - interval '30 days') AS appointments_30d,
      COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.status IN ('confirmada', 'en_curso', 'completada') AND a.created_at >= NOW() - interval '30 days'), 0) AS gmv_30d
    FROM public.businesses b WHERE b.archived_at IS NULL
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

-- E. New RPC: ceo_get_business_detail(p_business_id, p_appointments_limit, p_clients_limit)
CREATE OR REPLACE FUNCTION public.ceo_get_business_detail(
  p_business_id uuid,
  p_appointments_limit integer DEFAULT 100,
  p_clients_limit integer DEFAULT 100
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
  v_appt_limit INT := LEAST(GREATEST(COALESCE(p_appointments_limit, 100), 1), 300);
  v_client_limit INT := LEAST(GREATEST(COALESCE(p_clients_limit, 100), 1), 300);
  v_business JSONB;
  v_kpis JSONB;
  v_appointments JSONB;
  v_clients JSONB;
  v_saas_payments JSONB;
  v_staff JSONB;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT row_to_json(bx)::jsonb INTO v_business
  FROM (
    SELECT
      b.id,
      b.client_number,
      ('EN-' || b.client_number::text) AS client_folio,
      b.name,
      b.slug,
      b.type,
      b.city,
      b.address,
      b.is_open,
      COALESCE(b.platform_suspended, false) AS platform_suspended,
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
      COALESCE(b.spei_enabled, false) AS spei_enabled,
      COALESCE(b.card_enabled, false) AS card_enabled,
      COALESCE(b.owner_pin_configured, false) AS owner_pin_configured,
      b.legal_accepted_at,
      COALESCE(b.location_verified, false) AS location_verified,
      (SELECT string_agg(u.email, ', ' ORDER BY u.email) FROM public.business_owners bo JOIN auth.users u ON u.id = bo.user_id WHERE bo.business_id = b.id) AS owner_emails,
      (SELECT count(*)::int FROM public.push_subscriptions ps WHERE ps.business_id = b.id AND ps.role = 'business') AS push_subscriptions_count,
      b.created_at
    FROM public.businesses b
    WHERE b.id = p_business_id
  ) bx;

  IF v_business IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  SELECT jsonb_build_object(
    'appointments_total', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id),
    'appointments_30d', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id AND a.created_at >= NOW() - interval '30 days'),
    'upcoming_count', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id AND a.appointment_date >= v_today AND a.status IN ('confirmada', 'en_curso')),
    'confirmed_count', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id AND a.status = 'confirmada'),
    'in_progress_count', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id AND a.status = 'en_curso'),
    'completed_count', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id AND a.status = 'completada'),
    'cancelled_count', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id AND a.status = 'cancelada'),
    'no_show_count', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id AND a.status = 'no_show'),
    'pending_spei_count', (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = p_business_id AND a.status = 'confirmada' AND a.payment_status = 'pending_spei'),
    'clients_total', (SELECT count(*)::int FROM public.client_profiles cp WHERE cp.business_id = p_business_id),
    'repeat_clients_count', (SELECT count(*)::int FROM public.client_profiles cp WHERE cp.business_id = p_business_id AND COALESCE(cp.total_visits, 0) >= 2),
    'new_clients_30d', (SELECT count(*)::int FROM public.client_profiles cp WHERE cp.business_id = p_business_id AND cp.created_at >= NOW() - interval '30 days'),
    'staff_count', (SELECT count(*)::int FROM public.staff_specialists s WHERE s.business_id = p_business_id AND s.is_active = true),
    'services_count', (SELECT count(*)::int FROM public.services sv WHERE sv.business_id = p_business_id AND sv.is_active = true),
    'gmv_total', COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = p_business_id AND a.status IN ('confirmada', 'en_curso', 'completada')), 0),
    'gmv_30d', COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = p_business_id AND a.status IN ('confirmada', 'en_curso', 'completada') AND a.created_at >= NOW() - interval '30 days'), 0),
    'saas_paid_total', COALESCE((SELECT sum(p.amount) FROM public.platform_saas_payments p WHERE p.business_id = p_business_id), 0),
    'last_saas_payment_at', (SELECT max(p.created_at) FROM public.platform_saas_payments p WHERE p.business_id = p_business_id),
    'last_appointment_at', (SELECT max(a.created_at) FROM public.appointments a WHERE a.business_id = p_business_id)
  ) INTO v_kpis;

  SELECT COALESCE(jsonb_agg(row_to_json(ap) ORDER BY ap.appointment_date DESC, ap.time_slot DESC, ap.created_at DESC), '[]'::jsonb)
  INTO v_appointments
  FROM (
    SELECT
      a.id,
      a.folio_number,
      ('RES-' || a.folio_number::text) AS appointment_folio,
      a.client_name,
      a.client_phone,
      a.client_email,
      COALESCE(sv.name, 'Servicio') AS service_name,
      sp.name AS specialist_name,
      a.appointment_date,
      a.time_slot,
      COALESCE(a.total_price, 0) AS total_price,
      COALESCE(a.deposit_paid_amount, 0) AS deposit_paid_amount,
      COALESCE(a.remaining_balance, 0) AS remaining_balance,
      COALESCE(a.final_amount_paid, 0) AS final_amount_paid,
      COALESCE(a.payment_method, 'spei_direct') AS payment_method,
      COALESCE(a.payment_status, 'pendiente') AS payment_status,
      COALESCE(a.final_payment_status, 'none') AS final_payment_status,
      a.status,
      COALESCE(a.is_walk_in, false) AS is_walk_in,
      a.created_at
    FROM public.appointments a
    LEFT JOIN public.services sv ON sv.id = a.service_id
    LEFT JOIN public.staff_specialists sp ON sp.id = a.specialist_id
    WHERE a.business_id = p_business_id
    ORDER BY a.appointment_date DESC, a.time_slot DESC, a.created_at DESC
    LIMIT v_appt_limit
  ) ap;

  -- Safely aggregate appointment stats per client profile without matching placeholder phones ('', 'Por registrar', 'cuenta:%')
  SELECT COALESCE(jsonb_agg(row_to_json(cl) ORDER BY cl.sort_ts DESC), '[]'::jsonb)
  INTO v_clients
  FROM (
    SELECT
      cp.id,
      cp.client_number,
      cp.client_name,
      cp.client_phone,
      cp.client_email,
      COALESCE(cp.total_visits, 0) AS total_visits,
      COALESCE(cp.is_existing_client, false) AS is_existing_client,
      cp.last_visit_at,
      cp.created_at,
      COALESCE(stats.appointments_count, 0) AS appointments_count,
      COALESCE(stats.completed_count, 0) AS completed_count,
      COALESCE(stats.total_spent, 0) AS total_spent,
      stats.last_appointment_date,
      stats.last_appointment_status,
      stats.last_appointment_at,
      COALESCE(stats.last_appointment_at, cp.last_visit_at, cp.created_at) AS sort_ts
    FROM public.client_profiles cp
    LEFT JOIN LATERAL (
      SELECT
        count(*)::int AS appointments_count,
        count(*) FILTER (WHERE a.status = 'completada')::int AS completed_count,
        COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS total_spent,
        (array_agg(a.appointment_date ORDER BY a.appointment_date DESC, a.time_slot DESC, a.created_at DESC))[1] AS last_appointment_date,
        (array_agg(a.status ORDER BY a.appointment_date DESC, a.time_slot DESC, a.created_at DESC))[1] AS last_appointment_status,
        max(a.created_at) AS last_appointment_at
      FROM public.appointments a
      WHERE a.business_id = p_business_id
        AND (
          (cp.user_id IS NOT NULL AND a.user_id = cp.user_id)
          OR (
            COALESCE(trim(cp.client_phone), '') <> ''
            AND lower(trim(cp.client_phone)) <> 'por registrar'
            AND lower(trim(cp.client_phone)) NOT LIKE 'cuenta:%'
            AND COALESCE(trim(a.client_phone), '') <> ''
            AND lower(trim(a.client_phone)) <> 'por registrar'
            AND lower(trim(a.client_phone)) NOT LIKE 'cuenta:%'
            AND length(regexp_replace(cp.client_phone, '\D', '', 'g')) >= 7
            AND regexp_replace(a.client_phone, '\D', '', 'g') = regexp_replace(cp.client_phone, '\D', '', 'g')
          )
          OR (
            NULLIF(lower(trim(cp.client_email)), '') IS NOT NULL
            AND lower(trim(a.client_email)) = lower(trim(cp.client_email))
          )
        )
    ) stats ON true
    WHERE cp.business_id = p_business_id
    ORDER BY COALESCE(stats.last_appointment_at, cp.last_visit_at, cp.created_at) DESC
    LIMIT v_client_limit
  ) cl;

  SELECT COALESCE(jsonb_agg(row_to_json(sp) ORDER BY sp.created_at DESC), '[]'::jsonb)
  INTO v_saas_payments
  FROM (
    SELECT p.id, p.business_id, p.amount, p.applied_to, p.payment_method, p.notes, p.created_at
    FROM public.platform_saas_payments p
    WHERE p.business_id = p_business_id
    ORDER BY p.created_at DESC
    LIMIT 25
  ) sp;

  SELECT COALESCE(jsonb_agg(row_to_json(st) ORDER BY st.is_active DESC, st.name ASC), '[]'::jsonb)
  INTO v_staff
  FROM (
    SELECT s.id, s.name, s.role, COALESCE(s.is_active, true) AS is_active
    FROM public.staff_specialists s
    WHERE s.business_id = p_business_id
    ORDER BY s.is_active DESC, s.name ASC
  ) st;

  RETURN jsonb_build_object(
    'ok', true,
    'business', v_business,
    'kpis', v_kpis,
    'appointments', v_appointments,
    'clients', v_clients,
    'saas_payments', v_saas_payments,
    'staff', v_staff
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_get_business_detail(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_get_business_detail(uuid, integer, integer) TO authenticated;
