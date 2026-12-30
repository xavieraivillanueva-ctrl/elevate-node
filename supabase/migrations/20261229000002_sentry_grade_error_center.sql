-- Upgrade elevate_support_events to Sentry-grade error tracking:
--   - Support payment_error & perf_warning event types
--   - Add fingerprint, occurrence_count, last_seen_at, app_release for issue grouping
--   - Update ceo_get_dashboard_overview() to expose grouped metadata & open error counts

ALTER TABLE public.elevate_support_events
  DROP CONSTRAINT IF EXISTS elevate_support_events_event_type_check;

ALTER TABLE public.elevate_support_events
  ADD CONSTRAINT elevate_support_events_event_type_check
  CHECK (event_type = ANY (ARRAY[
    'support_request'::text,
    'pilot_request'::text,
    'new_partner_draft'::text,
    'client_error'::text,
    'payment_error'::text,
    'perf_warning'::text
  ]));

ALTER TABLE public.elevate_support_events
  ADD COLUMN IF NOT EXISTS fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS occurrence_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS app_release TEXT;

CREATE INDEX IF NOT EXISTS idx_elevate_support_events_fp_open
  ON public.elevate_support_events (fingerprint, status)
  WHERE status <> 'resolved';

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
      b.name, b.slug, b.type, b.city, b.address, b.is_open, b.spei_enabled, b.card_enabled,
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
