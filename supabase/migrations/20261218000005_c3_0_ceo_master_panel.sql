-- ==============================================================================
-- C3.0 — Elevate Node Master CEO Panel (Zero-Trust platform_admins & CEO RPCs)
-- ==============================================================================

-- 1. Platform Admins table (CEO allowlist — zero public/partner write access)
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'ceo' CHECK (role IN ('ceo', 'superadmin', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "platform_admins_select_own" ON public.platform_admins;
CREATE POLICY "platform_admins_select_own"
  ON public.platform_admins
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

INSERT INTO public.platform_admins (user_id, email, role)
VALUES ('86c11e92-f977-4e05-882e-725b0c70759d', 'xavieraivillanueva@gmail.com', 'ceo')
ON CONFLICT (user_id) DO UPDATE
  SET email = EXCLUDED.email, role = EXCLUDED.role;

-- 2. SaaS Payments Ledger (tracks balance & setup payments recorded by CEO)
CREATE TABLE IF NOT EXISTS public.platform_saas_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  applied_to TEXT NOT NULL CHECK (applied_to IN ('balance', 'setup')),
  payment_method TEXT NOT NULL DEFAULT 'spei',
  notes TEXT,
  recorded_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_saas_payments_business
  ON public.platform_saas_payments (business_id, created_at DESC);

ALTER TABLE public.platform_saas_payments ENABLE ROW LEVEL SECURITY;

-- 3. Strict CEO check helper
CREATE OR REPLACE FUNCTION public.is_platform_ceo()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN true;
  END IF;
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = auth.uid();

  RETURN EXISTS (
    SELECT 1 FROM public.platform_admins pa
    WHERE pa.user_id = auth.uid()
       OR (v_email IS NOT NULL AND lower(pa.email) = lower(v_email))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.is_platform_ceo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_platform_ceo() TO authenticated, service_role;

-- 4. RPC: Check CEO Access
CREATE OR REPLACE FUNCTION public.ceo_check_access()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
BEGIN
  IF auth.uid() IS NULL AND auth.role() <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'is_ceo', false, 'email', NULL);
  END IF;
  SELECT email INTO v_email FROM auth.users WHERE id = auth.uid();
  RETURN jsonb_build_object(
    'ok', true,
    'is_ceo', public.is_platform_ceo(),
    'email', v_email
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ceo_check_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_check_access() TO authenticated, service_role;

-- 5. RPC: Master CEO Overview
CREATE OR REPLACE FUNCTION public.ceo_get_dashboard_overview()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
      b.name,
      b.slug,
      b.type,
      b.city,
      b.address,
      b.is_open,
      b.spei_enabled,
      b.card_enabled,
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
      b.name AS business_name,
      sp.amount,
      sp.applied_to,
      sp.payment_method,
      sp.notes,
      sp.created_at
    FROM public.platform_saas_payments sp
    JOIN public.businesses b ON b.id = sp.business_id
    ORDER BY sp.created_at DESC
    LIMIT 30
  ) p;

  RETURN jsonb_build_object(
    'ok', true,
    'totals', v_totals,
    'businesses', v_businesses,
    'recent_payments', v_payments
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ceo_get_dashboard_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_get_dashboard_overview() TO authenticated, service_role;

-- 6. RPC: Toggle Business Open / Paused (Kill-switch)
CREATE OR REPLACE FUNCTION public.ceo_toggle_business_open(
  p_business_id UUID,
  p_is_open BOOLEAN,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  UPDATE public.businesses
  SET is_open = p_is_open, updated_at = NOW()
  WHERE id = p_business_id
  RETURNING name INTO v_name;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  INSERT INTO public.notifications (
    recipient_role, business_id, type, title, body, action_url
  ) VALUES (
    'business',
    p_business_id,
    'staff_alert',
    CASE WHEN p_is_open THEN 'Negocio reactivado en Elevate Node' ELSE 'Negocio pausado temporalmente' END,
    CASE
      WHEN p_is_open THEN format('%s ya está visible y abierto para recibir nuevas reservas.', v_name)
      ELSE COALESCE(NULLIF(trim(p_reason), ''), format('%s fue pausado por administración. Contacta a soporte de Elevate Node para reactivarlo.', v_name))
    END,
    '/?section=ajustes'
  );

  RETURN jsonb_build_object('ok', true, 'business_id', p_business_id, 'is_open', p_is_open);
END;
$$;

REVOKE ALL ON FUNCTION public.ceo_toggle_business_open(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_toggle_business_open(UUID, BOOLEAN, TEXT) TO authenticated, service_role;

-- 7. RPC: Update Business Commercial Billing Terms
CREATE OR REPLACE FUNCTION public.ceo_update_business_billing(
  p_business_id UUID,
  p_maintenance_plan TEXT,
  p_maintenance_fee_per_booking NUMERIC,
  p_monthly_fixed_fee NUMERIC,
  p_setup_total_amount NUMERIC,
  p_setup_installment_per_booking NUMERIC,
  p_booking_fee_amount NUMERIC,
  p_booking_fee_payer TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  UPDATE public.businesses
  SET
    maintenance_plan = p_maintenance_plan,
    maintenance_fee_per_booking = GREATEST(0, COALESCE(p_maintenance_fee_per_booking, 0)),
    monthly_fixed_fee = GREATEST(0, COALESCE(p_monthly_fixed_fee, 0)),
    setup_total_amount = GREATEST(0, COALESCE(p_setup_total_amount, 0)),
    setup_installment_per_booking = GREATEST(0, COALESCE(p_setup_installment_per_booking, 0)),
    booking_fee_amount = GREATEST(0, COALESCE(p_booking_fee_amount, 0)),
    booking_fee_payer = p_booking_fee_payer,
    updated_at = NOW()
  WHERE id = p_business_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  RETURN jsonb_build_object('ok', true, 'business_id', p_business_id);
END;
$$;

REVOKE ALL ON FUNCTION public.ceo_update_business_billing(UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_update_business_billing(UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT) TO authenticated, service_role;

-- 8. RPC: Record SaaS Payment (Balance or Setup) + audit + B2B notification
CREATE OR REPLACE FUNCTION public.ceo_record_saas_payment(
  p_business_id UUID,
  p_amount NUMERIC,
  p_applied_to TEXT,
  p_payment_method TEXT DEFAULT 'spei',
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_biz RECORD;
  v_new_balance NUMERIC(10,2);
  v_new_setup_paid NUMERIC(10,2);
  v_payment_id UUID;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;

  IF p_applied_to NOT IN ('balance', 'setup') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_target');
  END IF;

  SELECT id, name, platform_balance_due, setup_total_amount, setup_paid_amount
  INTO v_biz
  FROM public.businesses
  WHERE id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  INSERT INTO public.platform_saas_payments (
    business_id, amount, applied_to, payment_method, notes, recorded_by
  ) VALUES (
    p_business_id, p_amount, p_applied_to, COALESCE(NULLIF(trim(p_payment_method), ''), 'spei'),
    NULLIF(trim(p_notes), ''), auth.uid()
  )
  RETURNING id INTO v_payment_id;

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  IF p_applied_to = 'balance' THEN
    v_new_balance := GREATEST(0.00, COALESCE(v_biz.platform_balance_due, 0.00) - p_amount);
    v_new_setup_paid := COALESCE(v_biz.setup_paid_amount, 0.00);
    UPDATE public.businesses
    SET platform_balance_due = v_new_balance, updated_at = NOW()
    WHERE id = p_business_id;
  ELSE
    v_new_balance := COALESCE(v_biz.platform_balance_due, 0.00);
    v_new_setup_paid := LEAST(COALESCE(v_biz.setup_total_amount, p_amount), COALESCE(v_biz.setup_paid_amount, 0.00) + p_amount);
    UPDATE public.businesses
    SET setup_paid_amount = v_new_setup_paid, updated_at = NOW()
    WHERE id = p_business_id;
  END IF;

  INSERT INTO public.notifications (
    recipient_role, business_id, type, title, body, action_url
  ) VALUES (
    'business',
    p_business_id,
    'staff_alert',
    'Pago de plataforma registrado',
    format(
      'Elevate Node registró tu pago de $%s MXN aplicado a %s (%s).',
      to_char(p_amount, 'FM999990.00'),
      CASE WHEN p_applied_to = 'setup' THEN 'Setup inicial' ELSE 'Mensualidad / comisiones' END,
      upper(COALESCE(NULLIF(trim(p_payment_method), ''), 'spei'))
    ),
    '/?section=contabilidad'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'payment_id', v_payment_id,
    'platform_balance_due', v_new_balance,
    'setup_paid_amount', v_new_setup_paid
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ceo_record_saas_payment(UUID, NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_record_saas_payment(UUID, NUMERIC, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- 9. RPC: Send SaaS Payment Reminder Notification directly into Partner B2B Panel
CREATE OR REPLACE FUNCTION public.ceo_send_saas_payment_reminder(
  p_business_id UUID,
  p_custom_message TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_biz RECORD;
  v_amt NUMERIC(10,2);
  v_body TEXT;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT id, name, maintenance_plan, platform_balance_due, monthly_fixed_fee, maintenance_fee_per_booking
  INTO v_biz
  FROM public.businesses
  WHERE id = p_business_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  v_amt := CASE
    WHEN COALESCE(v_biz.platform_balance_due, 0) > 0 THEN v_biz.platform_balance_due
    ELSE COALESCE(v_biz.monthly_fixed_fee, 0)
  END;

  v_body := COALESCE(
    NULLIF(trim(p_custom_message), ''),
    CASE
      WHEN v_amt > 0 THEN format(
        'Tu saldo pendiente de plataforma Elevate Node es de $%s MXN (plan %s). Realiza tu transferencia para mantener tus reservas activas sin interrupciones.',
        to_char(v_amt, 'FM999990.00'),
        v_biz.maintenance_plan
      )
      ELSE format(
        'Recordatorio de tu suscripción mensual Elevate Node (plan %s). Si tienes dudas sobre tu estado de cuenta, contáctanos.',
        v_biz.maintenance_plan
      )
    END
  );

  INSERT INTO public.notifications (
    recipient_role, business_id, type, title, body, action_url
  ) VALUES (
    'business',
    p_business_id,
    'staff_alert',
    'Recordatorio de pago · Elevate Node',
    v_body,
    '/?section=contabilidad'
  );

  RETURN jsonb_build_object('ok', true, 'business_id', p_business_id, 'amount_referenced', v_amt);
END;
$$;

REVOKE ALL ON FUNCTION public.ceo_send_saas_payment_reminder(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_send_saas_payment_reminder(UUID, TEXT) TO authenticated, service_role;
