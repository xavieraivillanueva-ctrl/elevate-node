-- Migration #32: Sequential immutable client_number / folio (>= 1000) for public.businesses
-- Deterministic backfill ordered by created_at ASC, id ASC:
--   Dary Lashes     -> 1000 (EN-1000)
--   The Men Gallery -> 1001 (EN-1001)
--   Future tenants  -> 1002+

-- 1. Sequence & column
CREATE SEQUENCE IF NOT EXISTS public.businesses_client_number_seq
  START WITH 1000
  INCREMENT BY 1
  MINVALUE 1000;

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS client_number INTEGER;

-- 2. Deterministic backfill & sequence sync
DO $$
DECLARE
  v_next INTEGER;
  v_row RECORD;
BEGIN
  SELECT GREATEST(1000, COALESCE(MAX(client_number) + 1, 1000))
  INTO v_next
  FROM public.businesses;

  FOR v_row IN
    SELECT id
    FROM public.businesses
    WHERE client_number IS NULL
    ORDER BY created_at ASC, id ASC
  LOOP
    UPDATE public.businesses
    SET client_number = v_next
    WHERE id = v_row.id;
    v_next := v_next + 1;
  END LOOP;

  PERFORM setval(
    'public.businesses_client_number_seq',
    GREATEST(1000, COALESCE((SELECT MAX(client_number) FROM public.businesses), 1000)),
    EXISTS (SELECT 1 FROM public.businesses WHERE client_number IS NOT NULL)
  );
END $$;

ALTER TABLE public.businesses
  ALTER COLUMN client_number SET DEFAULT nextval('public.businesses_client_number_seq');

ALTER TABLE public.businesses
  ALTER COLUMN client_number SET NOT NULL;

ALTER SEQUENCE public.businesses_client_number_seq
  OWNED BY public.businesses.client_number;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'businesses_client_number_key'
      AND conrelid = 'public.businesses'::regclass
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_client_number_key UNIQUE (client_number);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'businesses_client_number_min_check'
      AND conrelid = 'public.businesses'::regclass
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT businesses_client_number_min_check CHECK (client_number >= 1000);
  END IF;
END $$;

-- 3. Column-level SELECT grant (C3.6) - authenticated only (not exposed to anon)
GRANT SELECT (client_number) ON public.businesses TO authenticated;

-- 4. Guard client_number immutability inside protect_business_billing_columns()
CREATE OR REPLACE FUNCTION public.protect_business_billing_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() = 'service_role' OR COALESCE(current_setting('app.bypass_billing_guard', true), '') = 'on' THEN
    RETURN NEW;
  END IF;
  NEW.client_number := OLD.client_number;
  NEW.platform_balance_due := OLD.platform_balance_due;
  NEW.setup_total_amount := OLD.setup_total_amount;
  NEW.setup_paid_amount := OLD.setup_paid_amount;
  NEW.setup_installment_per_booking := OLD.setup_installment_per_booking;
  NEW.maintenance_fee_per_booking := OLD.maintenance_fee_per_booking;
  NEW.maintenance_plan := OLD.maintenance_plan;
  NEW.monthly_fixed_fee := OLD.monthly_fixed_fee;
  NEW.booking_fee_amount := OLD.booking_fee_amount;
  NEW.booking_fee_payer := OLD.booking_fee_payer;
  NEW.platform_suspended := OLD.platform_suspended;
  NEW.owner_pin := OLD.owner_pin;
  NEW.owner_pin_configured := OLD.owner_pin_configured;
  NEW.plan_tier := OLD.plan_tier;
  NEW.plan_upgraded_at := OLD.plan_upgraded_at;
  NEW.plan_accepted_price_mxn := OLD.plan_accepted_price_mxn;
  RETURN NEW;
END;
$function$;

-- 5. Expose client_number and client_folio in ceo_get_dashboard_overview()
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
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT jsonb_build_object(
    'total_businesses', count(*),
    'active_businesses', count(*) FILTER (WHERE b.is_open = true),
    'paused_businesses', count(*) FILTER (WHERE b.is_open = false),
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
    'saas_collected_30d', COALESCE((SELECT sum(p.amount) FROM public.platform_saas_payments p WHERE p.created_at >= NOW() - interval '30 days'), 0)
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
      sp.id,
      sp.business_id,
      b.client_number,
      ('EN-' || b.client_number::text) AS client_folio,
      b.name AS business_name,
      sp.amount, sp.applied_to, sp.payment_method, sp.notes, sp.created_at
    FROM public.platform_saas_payments sp
    JOIN public.businesses b ON b.id = sp.business_id
    ORDER BY sp.created_at DESC
    LIMIT 30
  ) p;

  RETURN jsonb_build_object('ok', true, 'totals', v_totals, 'businesses', v_businesses, 'recent_payments', v_payments);
END;
$function$;

REVOKE ALL ON FUNCTION public.ceo_get_dashboard_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_get_dashboard_overview() TO authenticated;

-- 6. Expose client_number and client_folio in get_group_branches_summary()
CREATE OR REPLACE FUNCTION public.get_group_branches_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_uid UUID := auth.uid();
    v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
    v_rows JSONB := '[]'::jsonb;
BEGIN
    IF v_uid IS NULL THEN RETURN '[]'::jsonb; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', b.id,
        'client_number', b.client_number,
        'client_folio', ('EN-' || b.client_number::text),
        'name', b.name, 'slug', b.slug, 'type', b.type,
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

REVOKE ALL ON FUNCTION public.get_group_branches_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_group_branches_summary() TO authenticated;
