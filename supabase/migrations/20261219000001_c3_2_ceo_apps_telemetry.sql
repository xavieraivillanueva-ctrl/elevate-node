-- ==============================================================================
-- C3.2 — Elevate Node CEO Apps Telemetry RPC (Zero-Trust B2C / B2B / DB Metrics)
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.ceo_get_apps_telemetry()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  -- B2C: Status distribution (last 30 days)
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

  -- B2C: Payment method distribution (last 30 days)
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

  -- B2C: Bookings by day (last 7 days)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'day', to_char(d.dt, 'YYYY-MM-DD'),
    'label', to_char(d.dt, 'DD/MM'),
    'count', COALESCE(x.cnt, 0),
    'gmv', COALESCE(x.gmv, 0)
  ) ORDER BY d.dt ASC), '[]'::jsonb)
  INTO v_by_day
  FROM generate_series(CURRENT_DATE - 6, CURRENT_DATE, interval '1 day') AS d(dt)
  LEFT JOIN (
    SELECT
      a.created_at::date AS day_key,
      count(*)::int AS cnt,
      COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv
    FROM public.appointments a
    JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL
      AND a.created_at::date >= CURRENT_DATE - 6
    GROUP BY a.created_at::date
  ) x ON x.day_key = d.dt::date;

  -- B2C: Recent appointments (last 15)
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

  -- B2C summary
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

  -- B2B: Partners operational matrix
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

  -- B2B: Recent notifications (last 12)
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

  -- B2B summary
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

  -- Database tables row counts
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
$$;

REVOKE ALL ON FUNCTION public.ceo_get_apps_telemetry() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_get_apps_telemetry() TO authenticated, service_role;
