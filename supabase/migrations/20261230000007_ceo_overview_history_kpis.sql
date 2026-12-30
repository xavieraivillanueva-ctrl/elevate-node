-- ============================================================================
-- Migration: 20261230000007_ceo_overview_history_kpis.sql
-- Purpose: Expand public.ceo_get_b2c_kpi_detail(p_metric, p_days) so EVERY
--          Elevate Node KPI card (Resumen, Finanzas, B2B, B2C, Notificaciones)
--          returns real historical series (7d/30d daily, 90d weekly/6m monthly),
--          per-business breakdown, categories, and underlying rows.
-- ============================================================================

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
  v_step integer := CASE WHEN v_days <= 30 THEN 1 ELSE 7 END;
  v_buckets date[];
  v_summary jsonb := '{}'::jsonb;
  v_daily jsonb := '[]'::jsonb;
  v_by_biz jsonb := '[]'::jsonb;
  v_by_cat jsonb := '[]'::jsonb;
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF v_days <= 30 THEN
    SELECT array_agg(d::date ORDER BY d) INTO v_buckets
    FROM generate_series(v_today - (v_days - 1), v_today, interval '1 day') AS d;
  ELSE
    SELECT array_agg(d::date ORDER BY d) INTO v_buckets
    FROM generate_series(
      date_trunc('week', v_today::timestamp) - interval '12 weeks',
      date_trunc('week', v_today::timestamp),
      interval '1 week'
    ) AS d;
  END IF;

  -- ── 1. CLIENTES ───────────────────────────────────────────────────────────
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
      'day', to_char(b.bs, 'YYYY-MM-DD'),
      'label', to_char(b.bs, 'DD/MM'),
      'primary', COALESCE(x.cnt, 0)
    ) ORDER BY b.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS b(bs)
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS cnt
      FROM public.client_profiles cp
      JOIN public.businesses bx ON bx.id = cp.business_id
      WHERE bx.archived_at IS NULL
        AND (cp.created_at AT TIME ZONE 'America/Mexico_City')::date >= b.bs
        AND (cp.created_at AT TIME ZONE 'America/Mexico_City')::date < b.bs + v_step
    ) x ON true;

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

  -- ── 2. CITAS ──────────────────────────────────────────────────────────────
  ELSIF v_metric = 'appointments' THEN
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
      'day', to_char(b.bs, 'YYYY-MM-DD'), 'label', to_char(b.bs, 'DD/MM'),
      'primary', COALESCE(x.cnt, 0), 'secondary', COALESCE(x.comp_cnt, 0), 'gmv', COALESCE(x.gmv, 0)
    ) ORDER BY b.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS b(bs)
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS cnt,
        count(*) FILTER (WHERE a.status = 'completada')::int AS comp_cnt,
        COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= b.bs
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date < b.bs + v_step
    ) x ON true;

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

  -- ── 3. COMPLETACIÓN ───────────────────────────────────────────────────────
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
      'day', to_char(b.bs, 'YYYY-MM-DD'), 'label', to_char(b.bs, 'DD/MM'),
      'primary', COALESCE(x.comp_cnt, 0), 'secondary', COALESCE(x.tot_cnt, 0)
    ) ORDER BY b.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS b(bs)
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE a.status = 'completada')::int AS comp_cnt,
        count(*)::int AS tot_cnt
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= b.bs
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date < b.bs + v_step
    ) x ON true;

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

  -- ── 4. CANCELACIONES / NO-SHOW ────────────────────────────────────────────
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
      'day', to_char(b.bs, 'YYYY-MM-DD'), 'label', to_char(b.bs, 'DD/MM'),
      'primary', COALESCE(x.canc_cnt, 0), 'secondary', COALESCE(x.ns_cnt, 0)
    ) ORDER BY b.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS b(bs)
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE a.status = 'cancelada')::int AS canc_cnt,
        count(*) FILTER (WHERE a.status = 'no_show')::int AS ns_cnt
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= b.bs
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date < b.bs + v_step
    ) x ON true;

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

  -- ── 5. TICKET PROMEDIO ────────────────────────────────────────────────────
  ELSIF v_metric = 'ticket' THEN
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
      'day', to_char(b.bs, 'YYYY-MM-DD'), 'label', to_char(b.bs, 'DD/MM'),
      'primary', COALESCE(x.avg_tk, 0), 'gmv', COALESCE(x.gmv, 0)
    ) ORDER BY b.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS b(bs)
    LEFT JOIN LATERAL (
      SELECT round(avg(a.total_price)::numeric, 2) AS avg_tk,
        COALESCE(sum(a.total_price), 0) AS gmv
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL AND a.status IN ('confirmada', 'en_curso', 'completada')
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= b.bs
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date < b.bs + v_step
    ) x ON true;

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

  -- ── 6. SUSCRIPTORES PUSH ──────────────────────────────────────────────────
  ELSIF v_metric = 'push' THEN
    SELECT jsonb_build_object(
      'total', count(*)::int,
      'client_count', count(*) FILTER (WHERE ps.role = 'client')::int,
      'business_count', count(*) FILTER (WHERE ps.role = 'business')::int,
      'ceo_count', count(*) FILTER (WHERE ps.role = 'ceo')::int
    ) INTO v_summary
    FROM public.push_subscriptions ps;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(b.bs, 'YYYY-MM-DD'), 'label', to_char(b.bs, 'DD/MM'),
      'primary', COALESCE(x.cnt, 0)
    ) ORDER BY b.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS b(bs)
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS cnt
      FROM public.push_subscriptions ps
      WHERE (ps.created_at AT TIME ZONE 'America/Mexico_City')::date >= b.bs
        AND (ps.created_at AT TIME ZONE 'America/Mexico_City')::date < b.bs + v_step
    ) x ON true;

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

  -- ── 7. NOTIFICACIONES ─────────────────────────────────────────────────────
  ELSIF v_metric = 'notifications' THEN
    SELECT jsonb_build_object(
      'total', count(*)::int,
      'last_7d', count(*) FILTER (WHERE nt.created_at >= NOW() - interval '7 days')::int,
      'unread_count', count(*) FILTER (WHERE NOT COALESCE(nt.is_read, false))::int,
      'push_dispatched_count', count(*) FILTER (WHERE COALESCE(nt.push_dispatched, false))::int
    ) INTO v_summary
    FROM public.notifications nt;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(b.bs, 'YYYY-MM-DD'), 'label', to_char(b.bs, 'DD/MM'),
      'primary', COALESCE(x.cnt, 0), 'secondary', COALESCE(x.unread_cnt, 0)
    ) ORDER BY b.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS b(bs)
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS cnt,
        count(*) FILTER (WHERE NOT COALESCE(nt.is_read, false))::int AS unread_cnt
      FROM public.notifications nt
      WHERE (nt.created_at AT TIME ZONE 'America/Mexico_City')::date >= b.bs
        AND (nt.created_at AT TIME ZONE 'America/Mexico_City')::date < b.bs + v_step
    ) x ON true;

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

  -- ── 8. SOCIOS ACTIVOS (partners) ──────────────────────────────────────────
  ELSIF v_metric = 'partners' THEN
    SELECT jsonb_build_object(
      'total', count(*)::int,
      'active', count(*) FILTER (WHERE b.is_open AND NOT COALESCE(b.platform_suspended, false))::int,
      'paused', count(*) FILTER (WHERE NOT b.is_open OR COALESCE(b.platform_suspended, false))::int,
      'fixed_count', count(*) FILTER (WHERE b.maintenance_plan IN ('fixed', 'monthly'))::int,
      'gmv_period', COALESCE((SELECT sum(a.total_price) FROM public.appointments a JOIN public.businesses bx2 ON bx2.id = a.business_id WHERE bx2.archived_at IS NULL AND a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada')), 0)
    ) INTO v_summary
    FROM public.businesses b
    WHERE b.archived_at IS NULL;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(bk.bs, 'YYYY-MM-DD'), 'label', to_char(bk.bs, 'DD/MM'),
      'primary', COALESCE(x.new_cnt, 0), 'secondary', COALESCE(x.cum_cnt, 0)
    ) ORDER BY bk.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS bk(bs)
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (
          WHERE (b.created_at AT TIME ZONE 'America/Mexico_City')::date >= bk.bs
            AND (b.created_at AT TIME ZONE 'America/Mexico_City')::date < bk.bs + v_step
        )::int AS new_cnt,
        count(*) FILTER (
          WHERE (b.created_at AT TIME ZONE 'America/Mexico_City')::date < bk.bs + v_step
        )::int AS cum_cnt
      FROM public.businesses b
      WHERE b.archived_at IS NULL
    ) x ON true;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.amount DESC, t.count DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT b.id AS business_id, b.name AS business_name,
        COALESCE((SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= v_since), 0) AS count,
        COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS amount
      FROM public.businesses b
      WHERE b.archived_at IS NULL
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.count DESC), '[]'::jsonb) INTO v_by_cat
    FROM (
      SELECT COALESCE(b.type, 'General') AS label, count(*)::int AS count
      FROM public.businesses b
      WHERE b.archived_at IS NULL
      GROUP BY 1
    ) c;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT b.id, b.id AS business_id, b.name AS business_name,
        ('EN-' || b.client_number::text) AS client_folio,
        b.type, b.maintenance_plan,
        COALESCE(b.monthly_fixed_fee, 0) AS monthly_fixed_fee,
        b.is_open, COALESCE(b.platform_suspended, false) AS platform_suspended,
        (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= v_since) AS appointments_count,
        (SELECT count(*)::int FROM public.client_profiles cp WHERE cp.business_id = b.id) AS clients_count,
        COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv_period,
        b.created_at
      FROM public.businesses b
      WHERE b.archived_at IS NULL
      ORDER BY b.created_at DESC
    ) r;

  -- ── 9. RENTA FIJA MENSUAL / MRR (mrr) ─────────────────────────────────────
  ELSIF v_metric = 'mrr' THEN
    SELECT jsonb_build_object(
      'active_mrr', COALESCE(sum(b.monthly_fixed_fee) FILTER (WHERE b.maintenance_plan IN ('fixed', 'monthly') AND b.is_open AND NOT COALESCE(b.platform_suspended, false)), 0),
      'total_mrr', COALESCE(sum(b.monthly_fixed_fee) FILTER (WHERE b.maintenance_plan IN ('fixed', 'monthly')), 0),
      'fixed_count', count(*) FILTER (WHERE b.maintenance_plan IN ('fixed', 'monthly'))::int,
      'flexible_count', count(*) FILTER (WHERE b.maintenance_plan NOT IN ('fixed', 'monthly'))::int,
      'collected_period', COALESCE((SELECT sum(p.amount) FROM public.platform_saas_payments p JOIN public.businesses bx2 ON bx2.id = p.business_id WHERE bx2.archived_at IS NULL AND p.created_at >= v_since), 0)
    ) INTO v_summary
    FROM public.businesses b
    WHERE b.archived_at IS NULL;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(m.ms, 'YYYY-MM-DD'),
      'label', to_char(m.ms, 'MM/YY'),
      'primary', COALESCE(x.mrr_val, 0),
      'secondary', COALESCE(y.paid_val, 0)
    ) ORDER BY m.ms ASC), '[]'::jsonb) INTO v_daily
    FROM generate_series(
      date_trunc('month', v_today::timestamp) - interval '5 months',
      date_trunc('month', v_today::timestamp),
      interval '1 month'
    ) AS m(ms)
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(b.monthly_fixed_fee), 0) AS mrr_val
      FROM public.businesses b
      WHERE b.archived_at IS NULL
        AND b.maintenance_plan IN ('fixed', 'monthly')
        AND (b.created_at AT TIME ZONE 'America/Mexico_City')::date < (m.ms + interval '1 month')::date
    ) x ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(p.amount), 0) AS paid_val
      FROM public.platform_saas_payments p
      JOIN public.businesses b ON b.id = p.business_id
      WHERE b.archived_at IS NULL
        AND (p.created_at AT TIME ZONE 'America/Mexico_City')::date >= m.ms::date
        AND (p.created_at AT TIME ZONE 'America/Mexico_City')::date < (m.ms + interval '1 month')::date
    ) y ON true;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.amount DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT b.id AS business_id, b.name AS business_name,
        1 AS count,
        CASE WHEN b.maintenance_plan IN ('fixed', 'monthly') THEN COALESCE(b.monthly_fixed_fee, 0) ELSE 0 END AS amount
      FROM public.businesses b
      WHERE b.archived_at IS NULL
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.count DESC), '[]'::jsonb) INTO v_by_cat
    FROM (
      SELECT COALESCE(b.maintenance_plan, 'flexible') AS label, count(*)::int AS count,
        COALESCE(sum(CASE WHEN b.maintenance_plan IN ('fixed', 'monthly') THEN b.monthly_fixed_fee ELSE 0 END), 0) AS amount
      FROM public.businesses b
      WHERE b.archived_at IS NULL
      GROUP BY 1
    ) c;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.monthly_fixed_fee DESC, r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT b.id, b.id AS business_id, b.name AS business_name,
        ('EN-' || b.client_number::text) AS client_folio,
        b.maintenance_plan,
        COALESCE(b.monthly_fixed_fee, 0) AS monthly_fixed_fee,
        COALESCE(b.maintenance_fee_per_booking, 0) AS maintenance_fee_per_booking,
        COALESCE(b.platform_balance_due, 0) AS platform_balance_due,
        b.is_open, b.created_at
      FROM public.businesses b
      WHERE b.archived_at IS NULL
    ) r;

  -- ── 10. GMV MOVIDO (gmv) ──────────────────────────────────────────────────
  ELSIF v_metric = 'gmv' THEN
    SELECT jsonb_build_object(
      'gmv_period', COALESCE(sum(a.total_price) FILTER (WHERE a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada')), 0),
      'gmv_total', COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0),
      'appointments_period', count(*) FILTER (WHERE a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada'))::int,
      'avg_ticket', COALESCE(round(avg(a.total_price) FILTER (WHERE a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada'))::numeric, 2), 0),
      'completed_gmv', COALESCE(sum(a.total_price) FILTER (WHERE a.created_at >= v_since AND a.status = 'completada'), 0)
    ) INTO v_summary
    FROM public.appointments a
    JOIN public.businesses bx ON bx.id = a.business_id
    WHERE bx.archived_at IS NULL;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(bk.bs, 'YYYY-MM-DD'), 'label', to_char(bk.bs, 'DD/MM'),
      'primary', COALESCE(x.gmv, 0), 'secondary', COALESCE(x.comp_gmv, 0)
    ) ORDER BY bk.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS bk(bs)
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(sum(a.total_price) FILTER (WHERE a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv,
        COALESCE(sum(a.total_price) FILTER (WHERE a.status = 'completada'), 0) AS comp_gmv
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= bk.bs
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date < bk.bs + v_step
    ) x ON true;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.amount DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT bx.id AS business_id, bx.name AS business_name,
        count(*)::int AS count,
        COALESCE(sum(a.total_price), 0) AS amount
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

  -- ── 11. SALDO SAAS / SETUP (saas_balance) ─────────────────────────────────
  ELSIF v_metric = 'saas_balance' THEN
    SELECT jsonb_build_object(
      'total_balance_due', COALESCE(sum(b.platform_balance_due), 0),
      'setup_total', COALESCE(sum(b.setup_total_amount), 0),
      'setup_paid', COALESCE(sum(b.setup_paid_amount), 0),
      'setup_pending', COALESCE(sum(GREATEST(0, COALESCE(b.setup_total_amount, 0) - COALESCE(b.setup_paid_amount, 0))), 0),
      'partners_with_debt', count(*) FILTER (WHERE COALESCE(b.platform_balance_due, 0) > 0)::int
    ) INTO v_summary
    FROM public.businesses b
    WHERE b.archived_at IS NULL;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(bk.bs, 'YYYY-MM-DD'), 'label', to_char(bk.bs, 'DD/MM'),
      'primary', COALESCE(x.bal_paid, 0), 'secondary', COALESCE(x.setup_paid, 0)
    ) ORDER BY bk.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS bk(bs)
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(sum(p.amount) FILTER (WHERE p.applied_to <> 'setup'), 0) AS bal_paid,
        COALESCE(sum(p.amount) FILTER (WHERE p.applied_to = 'setup'), 0) AS setup_paid
      FROM public.platform_saas_payments p
      JOIN public.businesses b ON b.id = p.business_id
      WHERE b.archived_at IS NULL
        AND (p.created_at AT TIME ZONE 'America/Mexico_City')::date >= bk.bs
        AND (p.created_at AT TIME ZONE 'America/Mexico_City')::date < bk.bs + v_step
    ) x ON true;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.amount DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT b.id AS business_id, b.name AS business_name,
        1 AS count,
        (COALESCE(b.platform_balance_due, 0) + GREATEST(0, COALESCE(b.setup_total_amount, 0) - COALESCE(b.setup_paid_amount, 0))) AS amount
      FROM public.businesses b
      WHERE b.archived_at IS NULL
    ) t;

    SELECT jsonb_build_array(
      jsonb_build_object('label', 'Al corriente', 'count', COALESCE((SELECT count(*)::int FROM public.businesses b WHERE b.archived_at IS NULL AND COALESCE(b.platform_balance_due, 0) <= 0), 0)),
      jsonb_build_object('label', 'Con adeudo', 'count', COALESCE((SELECT count(*)::int FROM public.businesses b WHERE b.archived_at IS NULL AND COALESCE(b.platform_balance_due, 0) > 0), 0)),
      jsonb_build_object('label', 'Con setup', 'count', COALESCE((SELECT count(*)::int FROM public.businesses b WHERE b.archived_at IS NULL AND COALESCE(b.setup_total_amount, 0) > 0), 0)),
      jsonb_build_object('label', 'Sin setup', 'count', COALESCE((SELECT count(*)::int FROM public.businesses b WHERE b.archived_at IS NULL AND COALESCE(b.setup_total_amount, 0) <= 0), 0))
    ) INTO v_by_cat;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.platform_balance_due DESC, r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT b.id, b.id AS business_id, b.name AS business_name,
        ('EN-' || b.client_number::text) AS client_folio,
        b.maintenance_plan,
        COALESCE(b.monthly_fixed_fee, 0) AS monthly_fixed_fee,
        COALESCE(b.platform_balance_due, 0) AS platform_balance_due,
        COALESCE(b.setup_total_amount, 0) AS setup_total_amount,
        COALESCE(b.setup_paid_amount, 0) AS setup_paid_amount,
        b.created_at
      FROM public.businesses b
      WHERE b.archived_at IS NULL
    ) r;

  -- ── 12. COBRADO PLATAFORMA (saas_collected) ───────────────────────────────
  ELSIF v_metric = 'saas_collected' THEN
    SELECT jsonb_build_object(
      'collected_total', COALESCE(sum(p.amount), 0),
      'collected_period', COALESCE(sum(p.amount) FILTER (WHERE p.created_at >= v_since), 0),
      'payments_count', count(*)::int,
      'balance_collected', COALESCE(sum(p.amount) FILTER (WHERE p.applied_to <> 'setup'), 0),
      'setup_collected', COALESCE(sum(p.amount) FILTER (WHERE p.applied_to = 'setup'), 0)
    ) INTO v_summary
    FROM public.platform_saas_payments p
    JOIN public.businesses b ON b.id = p.business_id
    WHERE b.archived_at IS NULL;

    IF v_days <= 30 THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'day', to_char(bk.bs, 'YYYY-MM-DD'), 'label', to_char(bk.bs, 'DD/MM'),
        'primary', COALESCE(x.amt, 0), 'secondary', COALESCE(x.cnt, 0)
      ) ORDER BY bk.bs ASC), '[]'::jsonb) INTO v_daily
      FROM unnest(v_buckets) AS bk(bs)
      LEFT JOIN LATERAL (
        SELECT COALESCE(sum(p.amount), 0) AS amt, count(*)::int AS cnt
        FROM public.platform_saas_payments p
        JOIN public.businesses b ON b.id = p.business_id
        WHERE b.archived_at IS NULL
          AND (p.created_at AT TIME ZONE 'America/Mexico_City')::date >= bk.bs
          AND (p.created_at AT TIME ZONE 'America/Mexico_City')::date < bk.bs + v_step
      ) x ON true;
    ELSE
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'day', to_char(m.ms, 'YYYY-MM-DD'), 'label', to_char(m.ms, 'MM/YY'),
        'primary', COALESCE(x.amt, 0), 'secondary', COALESCE(x.cnt, 0)
      ) ORDER BY m.ms ASC), '[]'::jsonb) INTO v_daily
      FROM generate_series(
        date_trunc('month', v_today::timestamp) - interval '5 months',
        date_trunc('month', v_today::timestamp),
        interval '1 month'
      ) AS m(ms)
      LEFT JOIN LATERAL (
        SELECT COALESCE(sum(p.amount), 0) AS amt, count(*)::int AS cnt
        FROM public.platform_saas_payments p
        JOIN public.businesses b ON b.id = p.business_id
        WHERE b.archived_at IS NULL
          AND (p.created_at AT TIME ZONE 'America/Mexico_City')::date >= m.ms::date
          AND (p.created_at AT TIME ZONE 'America/Mexico_City')::date < (m.ms + interval '1 month')::date
      ) x ON true;
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.amount DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT p.business_id, b.name AS business_name,
        count(*)::int AS count,
        COALESCE(sum(p.amount), 0) AS amount
      FROM public.platform_saas_payments p
      JOIN public.businesses b ON b.id = p.business_id
      WHERE b.archived_at IS NULL
      GROUP BY p.business_id, b.name
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.amount DESC), '[]'::jsonb) INTO v_by_cat
    FROM (
      SELECT COALESCE(p.payment_method, 'spei') AS label,
        count(*)::int AS count,
        COALESCE(sum(p.amount), 0) AS amount
      FROM public.platform_saas_payments p
      JOIN public.businesses b ON b.id = p.business_id
      WHERE b.archived_at IS NULL
      GROUP BY 1
    ) c;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT p.id, p.business_id, b.name AS business_name,
        p.applied_to, p.payment_method, COALESCE(p.amount, 0) AS amount,
        p.notes, p.created_at
      FROM public.platform_saas_payments p
      JOIN public.businesses b ON b.id = p.business_id
      WHERE b.archived_at IS NULL
      ORDER BY p.created_at DESC
      LIMIT 150
    ) r;

  -- ── 13. SOPORTE / ALERTAS (support) ───────────────────────────────────────
  ELSIF v_metric = 'support' THEN
    SELECT jsonb_build_object(
      'total_all', count(*)::int,
      'open_count', count(*) FILTER (WHERE ev.status = 'open')::int,
      'in_progress_count', count(*) FILTER (WHERE ev.status = 'in_progress')::int,
      'resolved_count', count(*) FILTER (WHERE ev.status = 'resolved')::int,
      'period_count', count(*) FILTER (WHERE ev.created_at >= v_since)::int
    ) INTO v_summary
    FROM public.elevate_support_events ev;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(bk.bs, 'YYYY-MM-DD'), 'label', to_char(bk.bs, 'DD/MM'),
      'primary', COALESCE(x.created_cnt, 0), 'secondary', COALESCE(x.res_cnt, 0)
    ) ORDER BY bk.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS bk(bs)
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (
          WHERE (ev.created_at AT TIME ZONE 'America/Mexico_City')::date >= bk.bs
            AND (ev.created_at AT TIME ZONE 'America/Mexico_City')::date < bk.bs + v_step
        )::int AS created_cnt,
        count(*) FILTER (
          WHERE ev.resolved_at IS NOT NULL
            AND (ev.resolved_at AT TIME ZONE 'America/Mexico_City')::date >= bk.bs
            AND (ev.resolved_at AT TIME ZONE 'America/Mexico_City')::date < bk.bs + v_step
        )::int AS res_cnt
      FROM public.elevate_support_events ev
    ) x ON true;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.count DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT ev.business_id, COALESCE(bx.name, 'Sistema / General') AS business_name,
        count(*)::int AS count
      FROM public.elevate_support_events ev
      LEFT JOIN public.businesses bx ON bx.id = ev.business_id
      GROUP BY ev.business_id, bx.name
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.count DESC), '[]'::jsonb) INTO v_by_cat
    FROM (
      SELECT COALESCE(ev.event_type, 'support_request') AS label, count(*)::int AS count
      FROM public.elevate_support_events ev
      GROUP BY 1
    ) c;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT ev.id, ev.business_id, COALESCE(bx.name, 'Sistema / General') AS business_name,
        ev.event_type, ev.source_app, ev.subject, ev.status,
        COALESCE(ev.occurrence_count, 1) AS occurrence_count, ev.created_at
      FROM public.elevate_support_events ev
      LEFT JOIN public.businesses bx ON bx.id = ev.business_id
      ORDER BY ev.created_at DESC
      LIMIT 150
    ) r;

  -- ── 14. OPERACIÓN B2B (b2b_ops) ───────────────────────────────────────────
  ELSIF v_metric = 'b2b_ops' THEN
    SELECT jsonb_build_object(
      'total_staff', COALESCE((SELECT count(*)::int FROM public.staff_specialists s JOIN public.businesses bx ON bx.id = s.business_id WHERE bx.archived_at IS NULL AND s.is_active = true), 0),
      'total_services', COALESCE((SELECT count(*)::int FROM public.services sv JOIN public.businesses bx ON bx.id = sv.business_id WHERE bx.archived_at IS NULL AND sv.is_active = true), 0),
      'total_inventory', COALESCE((SELECT count(*)::int FROM public.inventory_stock inv JOIN public.businesses bx ON bx.id = inv.business_id WHERE bx.archived_at IS NULL), 0),
      'low_stock_alerts', COALESCE((SELECT count(*)::int FROM public.inventory_stock inv JOIN public.businesses bx ON bx.id = inv.business_id WHERE bx.archived_at IS NULL AND inv.current_stock <= inv.min_stock), 0),
      'active_promotions', COALESCE((SELECT count(*)::int FROM public.promotions pr JOIN public.businesses bx ON bx.id = pr.business_id WHERE bx.archived_at IS NULL AND pr.is_active = true), 0)
    ) INTO v_summary;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'day', to_char(bk.bs, 'YYYY-MM-DD'), 'label', to_char(bk.bs, 'DD/MM'),
      'primary', COALESCE(x.tot_cnt, 0), 'secondary', COALESCE(x.comp_cnt, 0)
    ) ORDER BY bk.bs ASC), '[]'::jsonb) INTO v_daily
    FROM unnest(v_buckets) AS bk(bs)
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS tot_cnt,
        count(*) FILTER (WHERE a.status = 'completada')::int AS comp_cnt
      FROM public.appointments a
      JOIN public.businesses bx ON bx.id = a.business_id
      WHERE bx.archived_at IS NULL
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date >= bk.bs
        AND (a.created_at AT TIME ZONE 'America/Mexico_City')::date < bk.bs + v_step
    ) x ON true;

    SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.count DESC), '[]'::jsonb) INTO v_by_biz
    FROM (
      SELECT b.id AS business_id, b.name AS business_name,
        (SELECT count(*)::int FROM public.services sv WHERE sv.business_id = b.id AND sv.is_active = true) AS count,
        (SELECT count(*)::int FROM public.staff_specialists s WHERE s.business_id = b.id AND s.is_active = true) AS secondary_count
      FROM public.businesses b
      WHERE b.archived_at IS NULL
    ) t;

    SELECT jsonb_build_array(
      jsonb_build_object('label', 'Especialistas', 'count', COALESCE((SELECT count(*)::int FROM public.staff_specialists s JOIN public.businesses bx ON bx.id = s.business_id WHERE bx.archived_at IS NULL AND s.is_active = true), 0)),
      jsonb_build_object('label', 'Servicios', 'count', COALESCE((SELECT count(*)::int FROM public.services sv JOIN public.businesses bx ON bx.id = sv.business_id WHERE bx.archived_at IS NULL AND sv.is_active = true), 0)),
      jsonb_build_object('label', 'Insumos', 'count', COALESCE((SELECT count(*)::int FROM public.inventory_stock inv JOIN public.businesses bx ON bx.id = inv.business_id WHERE bx.archived_at IS NULL), 0)),
      jsonb_build_object('label', 'Stock bajo', 'count', COALESCE((SELECT count(*)::int FROM public.inventory_stock inv JOIN public.businesses bx ON bx.id = inv.business_id WHERE bx.archived_at IS NULL AND inv.current_stock <= inv.min_stock), 0)),
      jsonb_build_object('label', 'Promociones', 'count', COALESCE((SELECT count(*)::int FROM public.promotions pr JOIN public.businesses bx ON bx.id = pr.business_id WHERE bx.archived_at IS NULL AND pr.is_active = true), 0))
    ) INTO v_by_cat;

    SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.services_count DESC, r.created_at DESC), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT b.id, b.id AS business_id, b.name AS business_name,
        ('EN-' || b.client_number::text) AS client_folio,
        (SELECT count(*)::int FROM public.staff_specialists s WHERE s.business_id = b.id AND s.is_active = true) AS staff_count,
        (SELECT count(*)::int FROM public.services sv WHERE sv.business_id = b.id AND sv.is_active = true) AS services_count,
        (SELECT count(*)::int FROM public.inventory_stock inv WHERE inv.business_id = b.id) AS inventory_count,
        (SELECT count(*)::int FROM public.inventory_stock inv WHERE inv.business_id = b.id AND inv.current_stock <= inv.min_stock) AS low_stock_count,
        (SELECT count(*)::int FROM public.promotions pr WHERE pr.business_id = b.id AND pr.is_active = true) AS promotions_count,
        (SELECT count(*)::int FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= v_since) AS appointments_30d,
        COALESCE((SELECT sum(a.total_price) FROM public.appointments a WHERE a.business_id = b.id AND a.created_at >= v_since AND a.status IN ('confirmada', 'en_curso', 'completada')), 0) AS gmv_30d,
        b.created_at
      FROM public.businesses b
      WHERE b.archived_at IS NULL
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
