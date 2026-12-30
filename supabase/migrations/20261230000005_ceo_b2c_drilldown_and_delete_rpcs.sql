-- CEO B2C KPI drill-down analytics + safe delete RPCs for Elevate Node Dashboard Maestro

-- 1. Delete appointments (and linked notifications)
CREATE OR REPLACE FUNCTION public.ceo_delete_appointments(p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_ids IS NULL OR COALESCE(array_length(p_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_ids');
  END IF;

  DELETE FROM public.notifications WHERE appointment_id = ANY(p_ids);
  DELETE FROM public.appointments WHERE id = ANY(p_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'deleted_count', v_deleted);
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_delete_appointments(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_delete_appointments(uuid[]) TO authenticated, service_role;

-- 2. Delete notifications (selected or entire log)
CREATE OR REPLACE FUNCTION public.ceo_delete_notifications(
  p_ids uuid[] DEFAULT NULL,
  p_delete_all boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF COALESCE(p_delete_all, false) THEN
    DELETE FROM public.notifications;
  ELSE
    IF p_ids IS NULL OR COALESCE(array_length(p_ids, 1), 0) = 0 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'empty_ids');
    END IF;
    DELETE FROM public.notifications WHERE id = ANY(p_ids);
  END IF;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'deleted_count', v_deleted);
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_delete_notifications(uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_delete_notifications(uuid[], boolean) TO authenticated, service_role;

-- 3. Delete client profiles
CREATE OR REPLACE FUNCTION public.ceo_delete_client_profiles(p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_ids IS NULL OR COALESCE(array_length(p_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_ids');
  END IF;

  DELETE FROM public.client_profiles WHERE id = ANY(p_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'deleted_count', v_deleted);
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_delete_client_profiles(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_delete_client_profiles(uuid[]) TO authenticated, service_role;

-- 4. Delete push subscriptions
CREATE OR REPLACE FUNCTION public.ceo_delete_push_subscriptions(p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_deleted integer := 0;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;
  IF p_ids IS NULL OR COALESCE(array_length(p_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'empty_ids');
  END IF;

  DELETE FROM public.push_subscriptions WHERE id = ANY(p_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'deleted_count', v_deleted);
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_delete_push_subscriptions(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_delete_push_subscriptions(uuid[]) TO authenticated, service_role;

-- 5. Drill-down analytics & rows for B2C KPI cards and Notifications log
CREATE OR REPLACE FUNCTION public.ceo_get_b2c_kpi_detail(
  p_metric text,
  p_days integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_metric text := lower(COALESCE(p_metric, ''));
  v_days integer := LEAST(90, GREATEST(7, COALESCE(p_days, 30)));
  v_today date := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
  v_since timestamptz := NOW() - make_interval(days => v_days);
  v_summary jsonb := '{}'::jsonb;
  v_daily jsonb := '[]'::jsonb;
  v_by_biz jsonb := '[]'::jsonb;
  v_by_cat jsonb := '[]'::jsonb;
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF v_metric = 'clients' THEN
    SELECT jsonb_build_object(
      'total', count(*)::int,
      'new_7d', count(*) FILTER (WHERE cp.created_at >= NOW() - interval '7 days')::int,
      'new_period', count(*) FILTER (WHERE cp.created_at >= v_since)::int,
      'repeat_count', count(*) FILTER (WHERE COALESCE(cp.total_visits, 0) >= 2)::int,
      'existing_count', count(*) FILTER (WHERE COALESCE(cp.is_existing_client, false))::int
    ) INTO v_summary
    FROM public.client_profiles cp
    JOIN public.businesses bx ON bx.id = cp.business_id
    WHERE bx.archived_at IS NULL;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(d.dt, 'YYYY-MM-DD'),
      'label', to_char(d.dt, 'DD/MM'),
      'primary', COALESCE(x.cnt, 0)
    ) ORDER BY d.dt ASC), '[]'::jsonb) INTO v_daily
    FROM generate_series(v_today - 13, v_today, interval '1 day') AS d(dt)
    LEFT JOIN (
      SELECT (cp.created_at AT TIME ZONE 'America/Mexico_City')::date AS dk, count(*)::int AS cnt
      FROM public.client_profiles cp
      JOIN public.businesses bx ON bx.id = cp.business_id
      WHERE bx.archived_at IS NULL AND (cp.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 13
      GROUP BY 1
    ) x ON x.dk = d.dt::date;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.count DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT bx.id AS business_id, bx.name AS business_name,
        count(*)::int AS count,
        count(*) FILTER (WHERE COALESCE(cp.total_visits, 0) >= 2)::int AS secondary_count
      FROM public.client_profiles cp
      JOIN public.businesses bx ON bx.id = cp.business_id
      WHERE bx.archived_at IS NULL
      GROUP BY bx.id, bx.name
    ) t;

    SELECT jsonb_build_array(
      jsonb_build_object('label', 'Recurrentes (2+ visitas)', 'count', COALESCE((SELECT count(*)::int FROM public.client_profiles cp JOIN public.businesses bx ON bx.id = cp.business_id WHERE bx.archived_at IS NULL AND COALESCE(cp.total_visits, 0) >= 2), 0)),
      jsonb_build_object('label', 'Frecuentes marcados', 'count', COALESCE((SELECT count(*)::int FROM public.client_profiles cp JOIN public.businesses bx ON bx.id = cp.business_id WHERE bx.archived_at IS NULL AND COALESCE(cp.is_existing_client, false)), 0)),
      jsonb_build_object('label', 'Nuevos / 1 visita', 'count', COALESCE((SELECT count(*)::int FROM public.client_profiles cp JOIN public.businesses bx ON bx.id = cp.business_id WHERE bx.archived_at IS NULL AND COALESCE(cp.total_visits, 0) < 2), 0))
    ) INTO v_by_cat;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT cp.id, cp.business_id, bx.name AS business_name, cp.client_name, cp.client_number,
        cp.client_phone, cp.client_email, COALESCE(cp.total_visits, 0) AS total_visits,
        COALESCE(cp.is_existing_client, false) AS is_existing_client,
        cp.last_visit_at, cp.created_at
      FROM public.client_profiles cp
      JOIN public.businesses bx ON bx.id = cp.business_id
      WHERE bx.archived_at IS NULL
      ORDER BY cp.created_at DESC
      LIMIT 150
    ) r;

  ELSIF v_metric IN ('appointments', 'completion', 'cancellations', 'ticket') THEN
    IF v_metric = 'appointments' THEN
      SELECT jsonb_build_object(
        'total_all', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL), 0),
        'period_count', count(*)::int,
        'active_count', count(*) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada'))::int,
        'completed_count', count(*) FILTER (WHERE a.status = 'completada')::int,
        'gmv_period', COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0)
      ) INTO v_summary
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.created_at >= v_since;

      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'day', to_char(d.dt, 'YYYY-MM-DD'), 'label', to_char(d.dt, 'DD/MM'),
        'primary', COALESCE(x.cnt, 0), 'secondary', COALESCE(x.comp_cnt, 0), 'gmv', COALESCE(x.gmv, 0)
      ) ORDER BY d.dt ASC), '[]'::jsonb) INTO v_daily
      FROM generate_series(v_today - 13, v_today, interval '1 day') AS d(dt)
      LEFT JOIN (
        SELECT (a.created_at AT TIME ZONE 'America/Mexico_City')::date AS dk,
          count(*)::int AS cnt,
          count(*) FILTER (WHERE a.status = 'completada')::int AS comp_cnt,
          COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 13
        GROUP BY 1
      ) x ON x.dk = d.dt::date;

      SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.count DESC), '[]'::jsonb) INTO v_by_biz
      FROM (
        SELECT bx.id AS business_id, bx.name AS business_name,
          count(*)::int AS count,
          count(*) FILTER (WHERE a.status = 'completada')::int AS secondary_count,
          COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS amount
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since
        GROUP BY bx.id, bx.name
      ) t;

      SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.count DESC), '[]'::jsonb) INTO v_by_cat
      FROM (
        SELECT a.status AS label, count(*)::int AS count
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since
        GROUP BY a.status
      ) c;

      SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_rows
      FROM (
        SELECT a.id, a.business_id, bx.name AS business_name,
          ('RES-' || a.folio_number::text) AS appointment_folio,
          a.client_name, a.client_phone, COALESCE(sv.name, 'Servicio') AS service_name,
          a.appointment_date, a.time_slot, COALESCE(a.payment_method, 'spei_direct') AS payment_method,
          COALESCE(a.payment_status, 'pendiente') AS payment_status,
          COALESCE(a.total_price, 0) AS total_price, a.status, a.created_at
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        LEFT JOIN public.services sv ON sv.id = a.service_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since
        ORDER BY a.created_at DESC
        LIMIT 150
      ) r;

    ELSIF v_metric = 'completion' THEN
      SELECT jsonb_build_object(
        'period_total', count(*)::int,
        'completed_count', count(*) FILTER (WHERE a.status = 'completada')::int,
        'completion_pct', CASE WHEN count(*) > 0 THEN round((count(*) FILTER (WHERE a.status = 'completada')::numeric / count(*)::numeric) * 100, 1) ELSE 0 END,
        'confirmed_count', count(*) FILTER (WHERE a.status = 'confirmada')::int,
        'in_progress_count', count(*) FILTER (WHERE a.status = 'en_curso')::int
      ) INTO v_summary
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.created_at >= v_since;

      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'day', to_char(d.dt, 'YYYY-MM-DD'), 'label', to_char(d.dt, 'DD/MM'),
        'primary', COALESCE(x.comp_cnt, 0), 'secondary', COALESCE(x.tot_cnt, 0)
      ) ORDER BY d.dt ASC), '[]'::jsonb) INTO v_daily
      FROM generate_series(v_today - 13, v_today, interval '1 day') AS d(dt)
      LEFT JOIN (
        SELECT (a.created_at AT TIME ZONE 'America/Mexico_City')::date AS dk,
          count(*) FILTER (WHERE a.status = 'completada')::int AS comp_cnt,
          count(*)::int AS tot_cnt
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 13
        GROUP BY 1
      ) x ON x.dk = d.dt::date;

      SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.rate_pct DESC, t.secondary_count DESC), '[]'::jsonb) INTO v_by_biz
      FROM (
        SELECT bx.id AS business_id, bx.name AS business_name,
          count(*) FILTER (WHERE a.status = 'completada')::int AS count,
          count(*)::int AS secondary_count,
          CASE WHEN count(*) > 0 THEN round((count(*) FILTER (WHERE a.status = 'completada')::numeric / count(*)::numeric) * 100, 1) ELSE 0 END AS rate_pct
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since
        GROUP BY bx.id, bx.name
      ) t;

      SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.count DESC), '[]'::jsonb) INTO v_by_cat
      FROM (
        SELECT a.status AS label, count(*)::int AS count
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since
        GROUP BY a.status
      ) c;

      SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.status_rank ASC, r.created_at DESC), '[]'::jsonb) INTO v_rows
      FROM (
        SELECT a.id, a.business_id, bx.name AS business_name,
          ('RES-' || a.folio_number::text) AS appointment_folio,
          a.client_name, a.client_phone, COALESCE(sv.name, 'Servicio') AS service_name,
          a.appointment_date, a.time_slot, COALESCE(a.payment_method, 'spei_direct') AS payment_method,
          COALESCE(a.payment_status, 'pendiente') AS payment_status,
          COALESCE(a.total_price, 0) AS total_price, a.status, a.created_at,
          CASE WHEN a.status = 'completada' THEN 1 WHEN a.status = 'en_curso' THEN 2 WHEN a.status = 'confirmada' THEN 3 ELSE 4 END AS status_rank
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        LEFT JOIN public.services sv ON sv.id = a.service_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since
        ORDER BY status_rank ASC, a.created_at DESC
        LIMIT 150
      ) r;

    ELSIF v_metric = 'cancellations' THEN
      SELECT jsonb_build_object(
        'period_total', count(*)::int,
        'cancelled_count', count(*) FILTER (WHERE a.status = 'cancelada')::int,
        'no_show_count', count(*) FILTER (WHERE a.status = 'no_show')::int,
        'cancel_rate_pct', CASE WHEN count(*) > 0 THEN round((count(*) FILTER (WHERE a.status IN ('cancelada', 'no_show'))::numeric / count(*)::numeric) * 100, 1) ELSE 0 END,
        'lost_gmv', COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('cancelada', 'no_show')), 0)
      ) INTO v_summary
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.created_at >= v_since;

      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'day', to_char(d.dt, 'YYYY-MM-DD'), 'label', to_char(d.dt, 'DD/MM'),
        'primary', COALESCE(x.canc_cnt, 0), 'secondary', COALESCE(x.ns_cnt, 0)
      ) ORDER BY d.dt ASC), '[]'::jsonb) INTO v_daily
      FROM generate_series(v_today - 13, v_today, interval '1 day') AS d(dt)
      LEFT JOIN (
        SELECT (a.created_at AT TIME ZONE 'America/Mexico_City')::date AS dk,
          count(*) FILTER (WHERE a.status = 'cancelada')::int AS canc_cnt,
          count(*) FILTER (WHERE a.status = 'no_show')::int AS ns_cnt
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 13
        GROUP BY 1
      ) x ON x.dk = d.dt::date;

      SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.count DESC), '[]'::jsonb) INTO v_by_biz
      FROM (
        SELECT bx.id AS business_id, bx.name AS business_name,
          count(*) FILTER (WHERE a.status IN ('cancelada', 'no_show'))::int AS count,
          count(*)::int AS secondary_count,
          CASE WHEN count(*) > 0 THEN round((count(*) FILTER (WHERE a.status IN ('cancelada', 'no_show'))::numeric / count(*)::numeric) * 100, 1) ELSE 0 END AS rate_pct,
          COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('cancelada', 'no_show')), 0) AS amount
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since
        GROUP BY bx.id, bx.name
      ) t;

      SELECT jsonb_build_array(
        jsonb_build_object('label', 'cancelada', 'count', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= v_since AND a.status = 'cancelada'), 0)),
        jsonb_build_object('label', 'no_show', 'count', COALESCE((SELECT count(*)::int FROM public.appointments a JOIN public.businesses bx ON bx.id = a.business_id WHERE bx.archived_at IS NULL AND a.created_at >= v_since AND a.status = 'no_show'), 0))
      ) INTO v_by_cat;

      SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_rows
      FROM (
        SELECT a.id, a.business_id, bx.name AS business_name,
          ('RES-' || a.folio_number::text) AS appointment_folio,
          a.client_name, a.client_phone, COALESCE(sv.name, 'Servicio') AS service_name,
          a.appointment_date, a.time_slot, COALESCE(a.payment_method, 'spei_direct') AS payment_method,
          COALESCE(a.payment_status, 'pendiente') AS payment_status,
          COALESCE(a.total_price, 0) AS total_price, a.status, a.cancellation_reason, a.created_at
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        LEFT JOIN public.services sv ON sv.id = a.service_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since AND a.status IN ('cancelada', 'no_show')
        ORDER BY a.created_at DESC
        LIMIT 150
      ) r;

    ELSE -- ticket
      SELECT jsonb_build_object(
        'avg_ticket', COALESCE(round(avg(a.total_price)::numeric, 2), 0),
        'min_ticket', COALESCE(min(a.total_price), 0),
        'max_ticket', COALESCE(max(a.total_price), 0),
        'total_gmv', COALESCE(sum(a.total_price), 0),
        'priced_count', count(*)::int,
        'pending_spei', COALESCE((SELECT count(*)::int FROM public.appointments a2 JOIN public.businesses bx2 ON bx2.id = a2.business_id WHERE bx2.archived_at IS NULL AND a2.payment_status = 'pending_spei'), 0)
      ) INTO v_summary
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada');

      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'day', to_char(d.dt, 'YYYY-MM-DD'), 'label', to_char(d.dt, 'DD/MM'),
        'primary', COALESCE(x.avg_tk, 0), 'gmv', COALESCE(x.gmv, 0)
      ) ORDER BY d.dt ASC), '[]'::jsonb) INTO v_daily
      FROM generate_series(v_today - 13, v_today, interval '1 day') AS d(dt)
      LEFT JOIN (
        SELECT (a.created_at AT TIME ZONE 'America/Mexico_City')::date AS dk,
          round(avg(a.total_price)::numeric, 2) AS avg_tk,
          COALESCE(sum(a.total_price), 0) AS gmv
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND a.status IN ('confirmada', 'en_curso', 'completada')
          AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 13
        GROUP BY 1
      ) x ON x.dk = d.dt::date;

      SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.gmv DESC), '[]'::jsonb) INTO v_by_biz
      FROM (
        SELECT bx.id AS business_id, bx.name AS business_name,
          count(*)::int AS count,
          COALESCE(round(avg(a.total_price)::numeric, 2), 0) AS amount,
          COALESCE(sum(a.total_price), 0) AS gmv
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada')
        GROUP BY bx.id, bx.name
      ) t;

      SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.amount DESC), '[]'::jsonb) INTO v_by_cat
      FROM (
        SELECT COALESCE(a.payment_method, 'spei_direct') AS label,
          count(*)::int AS count,
          COALESCE(sum(a.total_price), 0) AS amount
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada')
        GROUP BY 1
      ) c;

      SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.total_price DESC, r.created_at DESC), '[]'::jsonb) INTO v_rows
      FROM (
        SELECT a.id, a.business_id, bx.name AS business_name,
          ('RES-' || a.folio_number::text) AS appointment_folio,
          a.client_name, a.client_phone, COALESCE(sv.name, 'Servicio') AS service_name,
          a.appointment_date, a.time_slot, COALESCE(a.payment_method, 'spei_direct') AS payment_method,
          COALESCE(a.payment_status, 'pendiente') AS payment_status,
          COALESCE(a.total_price, 0) AS total_price, a.status, a.created_at
        FROM public.appointments a
        JOIN public.businesses bx ON bx.id = a.business_id
        LEFT JOIN public.services sv ON sv.id = a.service_id
        WHERE bx.archived_at IS NULL AND a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada')
        ORDER BY a.total_price DESC, a.created_at DESC
        LIMIT 150
      ) r;
    END IF;

  ELSIF v_metric = 'push' THEN
    SELECT jsonb_build_object(
      'total', count(*)::int,
      'client_count', count(*) FILTER (WHERE ps.role = 'client')::int,
      'business_count', count(*) FILTER (WHERE ps.role = 'business')::int,
      'ceo_count', count(*) FILTER (WHERE ps.role = 'ceo')::int
    ) INTO v_summary
    FROM public.push_subscriptions ps;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(d.dt, 'YYYY-MM-DD'), 'label', to_char(d.dt, 'DD/MM'),
      'primary', COALESCE(x.cnt, 0)
    ) ORDER BY d.dt ASC), '[]'::jsonb) INTO v_daily
    FROM generate_series(v_today - 13, v_today, interval '1 day') AS d(dt)
    LEFT JOIN (
      SELECT (ps.created_at AT TIME ZONE 'America/Mexico_City')::date AS dk, count(*)::int AS cnt
      FROM public.push_subscriptions ps
      WHERE (ps.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 13
      GROUP BY 1
    ) x ON x.dk = d.dt::date;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.count DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT ps.business_id, COALESCE(bx.name, 'Holding CEO') AS business_name, count(*)::int AS count
      FROM public.push_subscriptions ps
      LEFT JOIN public.businesses bx ON bx.id = ps.business_id
      GROUP BY ps.business_id, bx.name
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.count DESC), '[]'::jsonb) INTO v_by_cat
    FROM (
      SELECT COALESCE(ps.role, 'client') AS label, count(*)::int AS count
      FROM public.push_subscriptions ps
      GROUP BY 1
    ) c;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT ps.id, ps.business_id, COALESCE(bx.name, 'Holding CEO') AS business_name,
        COALESCE(ps.role, 'client') AS role,
        ps.user_agent,
        split_part(replace(replace(COALESCE(ps.endpoint, ''), 'https://', ''), 'http://', ''), '/', 1) AS endpoint_host,
        ps.created_at
      FROM public.push_subscriptions ps
      LEFT JOIN public.businesses bx ON bx.id = ps.business_id
      ORDER BY ps.created_at DESC
      LIMIT 150
    ) r;

  ELSIF v_metric = 'notifications' THEN
    SELECT jsonb_build_object(
      'total', count(*)::int,
      'last_7d', count(*) FILTER (WHERE nt.created_at >= NOW() - interval '7 days')::int,
      'unread_count', count(*) FILTER (WHERE NOT COALESCE(nt.is_read, false))::int,
      'push_dispatched_count', count(*) FILTER (WHERE COALESCE(nt.push_dispatched, false))::int
    ) INTO v_summary
    FROM public.notifications nt;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(d.dt, 'YYYY-MM-DD'), 'label', to_char(d.dt, 'DD/MM'),
      'primary', COALESCE(x.cnt, 0), 'secondary', COALESCE(x.unread_cnt, 0)
    ) ORDER BY d.dt ASC), '[]'::jsonb) INTO v_daily
    FROM generate_series(v_today - 13, v_today, interval '1 day') AS d(dt)
    LEFT JOIN (
      SELECT (nt.created_at AT TIME ZONE 'America/Mexico_City')::date AS dk,
        count(*)::int AS cnt,
        count(*) FILTER (WHERE NOT COALESCE(nt.is_read, false))::int AS unread_cnt
      FROM public.notifications nt
      WHERE (nt.created_at AT TIME ZONE 'America/Mexico_City')::date >= v_today - 13
      GROUP BY 1
    ) x ON x.dk = d.dt::date;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.count DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT nt.business_id, COALESCE(bx.name, 'Sistema') AS business_name, count(*)::int AS count
      FROM public.notifications nt
      LEFT JOIN public.businesses bx ON bx.id = nt.business_id
      GROUP BY nt.business_id, bx.name
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.count DESC), '[]'::jsonb) INTO v_by_cat
    FROM (
      SELECT COALESCE(nt.type, 'general') AS label, count(*)::int AS count
      FROM public.notifications nt
      GROUP BY 1
    ) c;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT nt.id, nt.business_id, COALESCE(bx.name, 'Sistema') AS business_name,
        nt.recipient_role, nt.type, nt.title, nt.body,
        COALESCE(nt.is_read, false) AS is_read,
        COALESCE(nt.push_dispatched, false) AS push_dispatched,
        nt.created_at
      FROM public.notifications nt
      LEFT JOIN public.businesses bx ON bx.id = nt.business_id
      ORDER BY nt.created_at DESC
      LIMIT 150
    ) r;

  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_metric');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'metric', v_metric,
    'days', v_days,
    'generated_at', NOW(),
    'summary', v_summary,
    'daily_series', v_daily,
    'by_business', v_by_biz,
    'by_category', v_by_cat,
    'rows', v_rows
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_get_b2c_kpi_detail(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_get_b2c_kpi_detail(text, integer) TO authenticated, service_role;

-- 6. Enhance ceo_get_apps_telemetry() so recent_notifications includes business_id and LIMIT 25
CREATE OR REPLACE FUNCTION public.ceo_get_apps_telemetry()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
    SELECT nt.id, nt.business_id, COALESCE(bx.name, 'Sistema') AS business_name, nt.type, nt.title, nt.body, nt.recipient_role, nt.is_read, nt.created_at
    FROM public.notifications nt LEFT JOIN public.businesses bx ON bx.id = nt.business_id
    ORDER BY nt.created_at DESC LIMIT 25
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
