-- ==============================================================================
-- ORDEN EJECUTIVA B2.1 — ELEVATE NODE
-- Despliegue Fase 2 (Plan Pro): Self-Service Upgrade Auditable,
-- Bitácoras COFEPRIS/RPBI, Escudo de Reputación Google Reviews,
-- Alerta Masiva de Contingencia y Activación de tech_notes en the-men-gallery
-- Base: Cero regresiones en Dary Lashes (plan_tier = 'base', multi_staff = false)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. ESQUEMA PLAN PRO EN public.businesses + PROTECCIÓN BILLING GUARD
-- ------------------------------------------------------------------------------
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS plan_tier TEXT NOT NULL DEFAULT 'base' CHECK (plan_tier IN ('base', 'pro')),
  ADD COLUMN IF NOT EXISTS plan_upgraded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS plan_accepted_price_mxn NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS google_reviews_url TEXT;

GRANT SELECT (plan_tier, plan_upgraded_at, plan_accepted_price_mxn, google_reviews_url)
  ON public.businesses TO authenticated;
GRANT SELECT (google_reviews_url)
  ON public.businesses TO anon;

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

-- ------------------------------------------------------------------------------
-- 2. TABLA CONTRACTUAL public.plan_upgrade_acceptances + RPC upgrade_business_to_pro
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.plan_upgrade_acceptances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  accepted_by_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  previous_tier TEXT NOT NULL DEFAULT 'base',
  new_tier TEXT NOT NULL DEFAULT 'pro',
  promo_price_mxn NUMERIC(10,2) NOT NULL,
  regular_price_mxn NUMERIC(10,2) NOT NULL,
  list_price_mxn NUMERIC(10,2) NOT NULL DEFAULT 1199.00,
  terms_version TEXT NOT NULL DEFAULT 'v1_pro_2026',
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_plan_upgrade_acceptances_business_id
  ON public.plan_upgrade_acceptances(business_id, accepted_at DESC);

ALTER TABLE public.plan_upgrade_acceptances ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.plan_upgrade_acceptances FROM anon, public;
GRANT SELECT, INSERT ON TABLE public.plan_upgrade_acceptances TO authenticated, service_role;

DROP POLICY IF EXISTS "plan_upgrade_acceptances_owner_select" ON public.plan_upgrade_acceptances;
CREATE POLICY "plan_upgrade_acceptances_owner_select"
  ON public.plan_upgrade_acceptances
  FOR SELECT
  TO authenticated
  USING (public.is_business_owner(business_id));

DROP POLICY IF EXISTS "plan_upgrade_acceptances_owner_insert" ON public.plan_upgrade_acceptances;
CREATE POLICY "plan_upgrade_acceptances_owner_insert"
  ON public.plan_upgrade_acceptances
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_owner(business_id) AND accepted_by_user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.upgrade_business_to_pro(
  p_business_id uuid,
  p_terms_version text DEFAULT 'v1_pro_2026'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_biz RECORD;
  v_acceptance_id uuid;
  v_new_modules jsonb;
  v_clean_terms text := COALESCE(NULLIF(trim(p_terms_version), ''), 'v1_pro_2026');
BEGIN
  IF v_user_id IS NULL OR NOT public.is_business_owner(p_business_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo el propietario autenticado puede activar el Plan Pro.');
  END IF;

  SELECT id, plan_tier, modules_enabled
  INTO v_biz
  FROM public.businesses
  WHERE id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Negocio no encontrado.');
  END IF;

  IF v_biz.plan_tier = 'pro' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_pro', true,
      'plan_tier', 'pro',
      'modules_enabled', v_biz.modules_enabled
    );
  END IF;

  INSERT INTO public.plan_upgrade_acceptances (
    business_id,
    accepted_by_user_id,
    previous_tier,
    new_tier,
    promo_price_mxn,
    regular_price_mxn,
    list_price_mxn,
    terms_version
  ) VALUES (
    p_business_id,
    v_user_id,
    COALESCE(v_biz.plan_tier, 'base'),
    'pro',
    699.00,
    899.00,
    1199.00,
    v_clean_terms
  )
  RETURNING id INTO v_acceptance_id;

  v_new_modules := COALESCE(v_biz.modules_enabled, '{}'::jsonb) || jsonb_build_object(
    'compliance_checklists', true,
    'reputation_shield', true,
    'mass_contingency_alert', true
  );

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  UPDATE public.businesses
  SET
    plan_tier = 'pro',
    plan_upgraded_at = NOW(),
    plan_accepted_price_mxn = 699.00,
    modules_enabled = v_new_modules,
    updated_at = NOW()
  WHERE id = p_business_id;

  RETURN jsonb_build_object(
    'ok', true,
    'already_pro', false,
    'acceptance_id', v_acceptance_id,
    'plan_tier', 'pro',
    'promo_price_mxn', 699.00,
    'regular_price_mxn', 899.00,
    'list_price_mxn', 1199.00,
    'terms_version', v_clean_terms,
    'modules_enabled', v_new_modules
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.upgrade_business_to_pro(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upgrade_business_to_pro(uuid, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. MÓDULO PRO A: CUMPLIMIENTO SANITARIO Y BITÁCORAS (COFEPRIS / RPBI)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.compliance_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'higiene',
  frequency TEXT NOT NULL DEFAULT 'diaria',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.compliance_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES public.compliance_tasks(id) ON DELETE CASCADE,
  completed_by_name TEXT NOT NULL,
  completed_by_staff_id UUID REFERENCES public.staff_specialists(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_compliance_tasks_business_id
  ON public.compliance_tasks(business_id) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_compliance_logs_business_completed
  ON public.compliance_logs(business_id, completed_at DESC);
CREATE INDEX IF NOT EXISTS idx_compliance_logs_task_id
  ON public.compliance_logs(task_id);

ALTER TABLE public.compliance_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.compliance_tasks FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.compliance_tasks TO authenticated, service_role;

REVOKE ALL ON TABLE public.compliance_logs FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.compliance_logs TO authenticated, service_role;

DROP POLICY IF EXISTS "compliance_tasks_member_manage" ON public.compliance_tasks;
CREATE POLICY "compliance_tasks_member_manage"
  ON public.compliance_tasks
  FOR ALL
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));

DROP POLICY IF EXISTS "compliance_logs_member_manage" ON public.compliance_logs;
CREATE POLICY "compliance_logs_member_manage"
  ON public.compliance_logs
  FOR ALL
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));

CREATE OR REPLACE FUNCTION public.complete_compliance_task_by_staff(
  p_staff_id uuid,
  p_business_id uuid,
  p_device_token text,
  p_task_id uuid,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_st RECORD;
  v_task RECORD;
  v_log_id uuid;
BEGIN
  SELECT st.id, st.name, st.device_token
  INTO v_st
  FROM public.staff_specialists st
  WHERE st.id = p_staff_id
    AND st.business_id = p_business_id
    AND COALESCE(st.is_active, true) = true;

  IF NOT FOUND OR v_st.device_token IS NULL OR COALESCE(p_device_token, '') <> v_st.device_token THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SESSION_REVOKED');
  END IF;

  SELECT id, title
  INTO v_task
  FROM public.compliance_tasks
  WHERE id = p_task_id
    AND business_id = p_business_id
    AND is_active = true;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Tarea sanitaria no encontrada o inactiva.');
  END IF;

  INSERT INTO public.compliance_logs (
    business_id,
    task_id,
    completed_by_name,
    completed_by_staff_id,
    completed_at,
    notes
  ) VALUES (
    p_business_id,
    v_task.id,
    v_st.name,
    v_st.id,
    NOW(),
    NULLIF(trim(COALESCE(p_notes, '')), '')
  )
  RETURNING id INTO v_log_id;

  RETURN jsonb_build_object(
    'ok', true,
    'log_id', v_log_id,
    'task_id', v_task.id,
    'completed_by_name', v_st.name
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.complete_compliance_task_by_staff(uuid, uuid, text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_compliance_task_by_staff(uuid, uuid, text, uuid, text) TO anon, authenticated, service_role;

-- Actualizar get_staff_portal_feed para exponer tareas COFEPRIS cuando compliance_checklists = true
CREATE OR REPLACE FUNCTION public.get_staff_portal_feed(
  p_staff_id uuid,
  p_business_id uuid,
  p_device_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_st RECORD;
  v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
  v_appts JSONB := '[]'::jsonb;
  v_notifs JSONB := '[]'::jsonb;
  v_compliance_enabled BOOLEAN := false;
  v_compliance_tasks JSONB := '[]'::jsonb;
BEGIN
  SELECT
    st.*,
    b.name AS biz_name,
    b.theme_config->>'logo_url' AS biz_logo_url,
    COALESCE((b.modules_enabled->>'compliance_checklists')::boolean, false) AS biz_compliance_enabled
  INTO v_st
  FROM public.staff_specialists st
  JOIN public.businesses b ON b.id = st.business_id
  WHERE st.id = p_staff_id
    AND st.business_id = p_business_id
    AND COALESCE(st.is_active, true) = true;

  IF NOT FOUND OR v_st.device_token IS NULL OR COALESCE(p_device_token, '') <> v_st.device_token THEN
    RETURN jsonb_build_object('ok', false, 'error', 'SESSION_REVOKED');
  END IF;

  v_compliance_enabled := COALESCE(v_st.biz_compliance_enabled, false);

  UPDATE public.staff_specialists SET last_seen_at = NOW() WHERE id = v_st.id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'client_name', a.client_name,
    'appointment_date', a.appointment_date,
    'time_slot', a.time_slot,
    'status', a.status,
    'payment_status', a.payment_status,
    'final_payment_status', COALESCE(a.final_payment_status, 'none'),
    'final_payment_method', a.final_payment_method,
    'total_price', a.total_price,
    'deposit_paid_amount', a.deposit_paid_amount,
    'remaining_balance', a.remaining_balance,
    'service_name', COALESCE(s.name, 'Servicio'),
    'duration_minutes', COALESCE(s.duration_minutes, 45),
    'technical_notes', COALESCE(cp.technical_notes, ''),
    'total_visits', COALESCE(cp.total_visits, 0),
    'last_visit_at', cp.last_visit_at
  ) ORDER BY a.appointment_date ASC, a.time_slot ASC), '[]'::jsonb)
  INTO v_appts
  FROM public.appointments a
  LEFT JOIN public.services s ON s.id = a.service_id
  LEFT JOIN LATERAL (
    SELECT p.technical_notes, p.total_visits, p.last_visit_at
    FROM public.client_profiles p
    WHERE p.business_id = p_business_id
      AND (
        trim(p.client_phone) = trim(a.client_phone)
        OR (
          length(regexp_replace(COALESCE(a.client_phone, ''), '\D', '', 'g')) >= 7
          AND regexp_replace(COALESCE(p.client_phone, ''), '\D', '', 'g')
              = regexp_replace(COALESCE(a.client_phone, ''), '\D', '', 'g')
        )
      )
    ORDER BY (trim(p.client_phone) = trim(a.client_phone)) DESC, p.updated_at DESC
    LIMIT 1
  ) cp ON TRUE
  WHERE a.business_id = p_business_id
    AND a.specialist_id = p_staff_id
    AND a.appointment_date >= v_today - 1
    AND a.appointment_date <= v_today + 7
    AND a.status NOT IN ('cancelada', 'no_show');

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', n.id,
    'type', n.type,
    'title', n.title,
    'body', n.body,
    'is_read', n.is_read,
    'created_at', n.created_at
  ) ORDER BY n.created_at DESC), '[]'::jsonb)
  INTO v_notifs
  FROM (
    SELECT *
    FROM public.notifications
    WHERE business_id = p_business_id
      AND recipient_staff_id = p_staff_id
    ORDER BY created_at DESC
    LIMIT 25
  ) n;

  IF v_compliance_enabled THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', t.id,
      'title', t.title,
      'category', t.category,
      'frequency', t.frequency,
      'completed_today', EXISTS (
        SELECT 1
        FROM public.compliance_logs cl
        WHERE cl.task_id = t.id
          AND cl.business_id = p_business_id
          AND (cl.completed_at AT TIME ZONE 'America/Mexico_City')::date = v_today
      ),
      'last_completed_at', (
        SELECT cl.completed_at
        FROM public.compliance_logs cl
        WHERE cl.task_id = t.id
          AND cl.business_id = p_business_id
        ORDER BY cl.completed_at DESC
        LIMIT 1
      ),
      'last_completed_by', (
        SELECT cl.completed_by_name
        FROM public.compliance_logs cl
        WHERE cl.task_id = t.id
          AND cl.business_id = p_business_id
        ORDER BY cl.completed_at DESC
        LIMIT 1
      )
    ) ORDER BY t.created_at ASC), '[]'::jsonb)
    INTO v_compliance_tasks
    FROM public.compliance_tasks t
    WHERE t.business_id = p_business_id
      AND t.is_active = true;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'staff', jsonb_build_object(
      'id', v_st.id,
      'business_id', v_st.business_id,
      'business_name', v_st.biz_name,
      'business_logo_url', NULLIF(trim(COALESCE(v_st.biz_logo_url, '')), ''),
      'name', v_st.name,
      'role', v_st.role,
      'status', v_st.status,
      'avatar_url', v_st.avatar_url
    ),
    'appointments', v_appts,
    'notifications', v_notifs,
    'compliance_enabled', v_compliance_enabled,
    'compliance_tasks', v_compliance_tasks
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_staff_portal_feed(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_staff_portal_feed(uuid, uuid, text) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. NOTIFICACIONES: Agregar 'reputation_alert' y 'contingency_alert'
-- ------------------------------------------------------------------------------
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type = ANY (ARRAY[
    'new_booking'::text,
    'reminder_24h'::text,
    'reminder_2h'::text,
    'checkin_alert_20m'::text,
    'noshow_auto'::text,
    'cancellation'::text,
    'reschedule'::text,
    'spei_receipt_uploaded'::text,
    'spei_confirmed'::text,
    'credit_issued'::text,
    'final_payment_requested'::text,
    'final_payment_submitted'::text,
    'final_payment_confirmed'::text,
    'waitlist_open'::text,
    'retouch_invite'::text,
    'staff_alert'::text,
    'inventory_low'::text,
    'reputation_alert'::text,
    'contingency_alert'::text
  ]));

-- ------------------------------------------------------------------------------
-- 5. MÓDULO PRO B: ESCUDO DE REPUTACIÓN (public.appointment_reviews)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.appointment_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  appointment_id UUID NOT NULL UNIQUE REFERENCES public.appointments(id) ON DELETE CASCADE,
  rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT,
  routed_to_google BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_appointment_reviews_business_created
  ON public.appointment_reviews(business_id, created_at DESC);

ALTER TABLE public.appointment_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.appointment_reviews FROM anon, public;
GRANT SELECT ON TABLE public.appointment_reviews TO authenticated, service_role;

DROP POLICY IF EXISTS "appointment_reviews_member_select" ON public.appointment_reviews;
CREATE POLICY "appointment_reviews_member_select"
  ON public.appointment_reviews
  FOR SELECT
  TO authenticated
  USING (public.is_business_member(business_id));

-- Actualizar get_appointment_by_token para incluir reputación
CREATE OR REPLACE FUNCTION public.get_appointment_by_token(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row RECORD;
  v_appt_ts TIMESTAMPTZ;
  v_window_hours INT;
  v_can_reschedule BOOLEAN := false;
  v_can_cancel BOOLEAN := false;
  v_deposit_forfeited BOOLEAN := false;
  v_has_card_refund_eligible BOOLEAN := false;
  v_has_credit_eligible BOOLEAN := false;
  v_existing_review JSONB := NULL;
BEGIN
  SELECT
    a.id, a.business_id, a.service_id, a.specialist_id, a.client_name, a.client_phone,
    a.appointment_date, a.time_slot, a.total_price, a.deposit_paid_amount, a.service_fee_amount,
    a.remaining_balance, a.payment_status, a.payment_method, a.payment_capture_mode,
    a.spei_payment_option, a.stripe_payment_intent_id, a.spei_receipt_url, a.spei_hold_expires_at,
    a.credit_applied_amount, a.final_payment_status, a.final_payment_method, a.final_spei_receipt_url,
    a.final_payment_requested_at, a.final_payment_confirmed_at, a.final_amount_paid, a.status,
    a.manage_token, a.cancellation_reason,
    b.name AS business_name, b.slug AS business_slug, b.address AS business_address,
    b.theme_config->>'logo_url' AS biz_logo_url,
    COALESCE(b.city, b.theme_config->>'city') AS business_city,
    b.latitude AS business_latitude, b.longitude AS business_longitude,
    b.maps_url AS business_maps_url, b.working_hours, b.cancellation_window_hours,
    b.spei_bank_name, b.spei_beneficiary,
    COALESCE(b.spei_clabe, b.clabe_payout) AS spei_clabe,
    COALESCE(b.spei_hold_minutes, 60) AS spei_hold_minutes,
    COALESCE((b.modules_enabled->>'reputation_shield')::boolean, false) AS reputation_shield_enabled,
    NULLIF(trim(COALESCE(b.google_reviews_url, '')), '') AS google_reviews_url,
    COALESCE(s.name, 'Servicio') AS service_name,
    COALESCE(s.duration_minutes, 45) AS duration_minutes,
    COALESCE(s.buffer_minutes, 15) AS buffer_minutes,
    COALESCE(st.name, 'Especialista') AS specialist_name
  INTO v_row
  FROM public.appointments a
  JOIN public.businesses b ON b.id = a.business_id
  LEFT JOIN public.services s ON s.id = a.service_id
  LEFT JOIN public.staff_specialists st ON st.id = a.specialist_id
  WHERE a.manage_token = p_token
  LIMIT 1;

  IF NOT FOUND THEN RETURN NULL; END IF;

  v_window_hours := COALESCE(v_row.cancellation_window_hours, 24);
  v_appt_ts := ((v_row.appointment_date::text || ' ' || v_row.time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');
  v_has_card_refund_eligible := (COALESCE(v_row.payment_method, 'card') = 'card' AND v_row.payment_status IN ('authorized', 'captured', 'pagado') AND COALESCE(v_row.deposit_paid_amount, 0) > 0);
  v_has_credit_eligible := (v_row.payment_status IN ('captured', 'pagado', 'spei_confirmed') AND COALESCE(v_row.deposit_paid_amount, 0) > 0);

  IF v_row.status = 'confirmada' AND v_appt_ts > NOW() THEN
    v_can_cancel := true;
    v_can_reschedule := ((v_appt_ts - NOW()) >= make_interval(hours => v_window_hours));
    v_deposit_forfeited := NOT v_can_reschedule;
  END IF;

  SELECT jsonb_build_object(
    'rating', r.rating,
    'comment', r.comment,
    'routed_to_google', r.routed_to_google,
    'created_at', r.created_at
  )
  INTO v_existing_review
  FROM public.appointment_reviews r
  WHERE r.appointment_id = v_row.id
  LIMIT 1;

  RETURN jsonb_build_object(
    'id', v_row.id, 'business_id', v_row.business_id, 'service_id', v_row.service_id, 'specialist_id', v_row.specialist_id,
    'client_name', v_row.client_name, 'client_phone', v_row.client_phone, 'appointment_date', v_row.appointment_date, 'time_slot', v_row.time_slot,
    'total_price', v_row.total_price, 'deposit_paid_amount', v_row.deposit_paid_amount, 'service_fee_amount', COALESCE(v_row.service_fee_amount, 0),
    'remaining_balance', v_row.remaining_balance, 'payment_status', v_row.payment_status, 'payment_method', v_row.payment_method,
    'payment_capture_mode', v_row.payment_capture_mode, 'spei_payment_option', COALESCE(v_row.spei_payment_option, 'deposit'),
    'spei_receipt_url', v_row.spei_receipt_url, 'spei_hold_expires_at', v_row.spei_hold_expires_at,
    'credit_applied_amount', COALESCE(v_row.credit_applied_amount, 0), 'final_payment_status', COALESCE(v_row.final_payment_status, 'none'),
    'final_payment_method', v_row.final_payment_method, 'final_spei_receipt_url', v_row.final_spei_receipt_url,
    'final_amount_paid', COALESCE(v_row.final_amount_paid, 0), 'status', v_row.status, 'manage_token', v_row.manage_token,
    'cancellation_reason', v_row.cancellation_reason, 'business_name', v_row.business_name, 'business_slug', v_row.business_slug,
    'business_address', v_row.business_address, 'business_logo_url', NULLIF(trim(COALESCE(v_row.biz_logo_url, '')), ''),
    'business_city', v_row.business_city, 'business_latitude', v_row.business_latitude, 'business_longitude', v_row.business_longitude,
    'business_maps_url', v_row.business_maps_url, 'working_hours', v_row.working_hours, 'cancellation_window_hours', v_window_hours,
    'spei_bank_name', v_row.spei_bank_name, 'spei_beneficiary', v_row.spei_beneficiary, 'spei_clabe', v_row.spei_clabe,
    'spei_hold_minutes', v_row.spei_hold_minutes, 'service_name', v_row.service_name, 'duration_minutes', v_row.duration_minutes,
    'buffer_minutes', v_row.buffer_minutes, 'specialist_name', v_row.specialist_name, 'can_reschedule', v_can_reschedule,
    'can_cancel', v_can_cancel, 'can_cancel_with_credit', (v_can_reschedule AND v_has_credit_eligible),
    'can_cancel_with_refund', (v_can_reschedule AND v_has_card_refund_eligible),
    'deposit_forfeited_on_late_cancel', v_deposit_forfeited, 'can_self_manage', (v_can_reschedule OR v_can_cancel),
    'reputation_shield_enabled', v_row.reputation_shield_enabled,
    'google_reviews_url', CASE WHEN v_row.reputation_shield_enabled THEN v_row.google_reviews_url ELSE NULL END,
    'existing_review', v_existing_review
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_appointment_by_token(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_appointment_by_token(uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_appointment_review(
  p_token uuid,
  p_rating int,
  p_comment text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_appt RECORD;
  v_clean_comment text := NULLIF(trim(COALESCE(p_comment, '')), '');
  v_routed boolean := false;
  v_google_url text := NULL;
  v_review_id uuid;
BEGIN
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La calificación debe ser entre 1 y 5 estrellas.');
  END IF;

  SELECT
    a.id, a.business_id, a.client_name, a.status,
    COALESCE((b.modules_enabled->>'reputation_shield')::boolean, false) AS shield_enabled,
    NULLIF(trim(COALESCE(b.google_reviews_url, '')), '') AS google_reviews_url,
    b.name AS business_name
  INTO v_appt
  FROM public.appointments a
  JOIN public.businesses b ON b.id = a.business_id
  WHERE a.manage_token = p_token
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Cita no encontrada.');
  END IF;

  IF NOT v_appt.shield_enabled THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El módulo de encuesta post-servicio no está activo para este negocio.');
  END IF;

  IF v_appt.status <> 'completada' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo puedes calificar una cita completada.');
  END IF;

  IF EXISTS (SELECT 1 FROM public.appointment_reviews WHERE appointment_id = v_appt.id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ya enviaste una calificación para esta cita.');
  END IF;

  IF p_rating >= 4 AND v_appt.google_reviews_url IS NOT NULL THEN
    v_routed := true;
    v_google_url := v_appt.google_reviews_url;
  END IF;

  INSERT INTO public.appointment_reviews (
    business_id,
    appointment_id,
    rating,
    comment,
    routed_to_google
  ) VALUES (
    v_appt.business_id,
    v_appt.id,
    p_rating,
    v_clean_comment,
    v_routed
  )
  RETURNING id INTO v_review_id;

  IF p_rating <= 3 THEN
    INSERT INTO public.notifications (
      recipient_role,
      business_id,
      appointment_id,
      type,
      title,
      body,
      action_url
    ) VALUES (
      'business',
      v_appt.business_id,
      v_appt.id,
      'reputation_alert',
      format('Alerta de satisfacción (%s★) · %s', p_rating, v_appt.client_name),
      COALESCE(v_clean_comment, 'El cliente reportó inconformidad sin comentario adicional. Atiende de forma privada.'),
      '/?section=perfil'
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'review_id', v_review_id,
    'rating', p_rating,
    'routed_to_google', v_routed,
    'google_reviews_url', v_google_url
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_appointment_review(uuid, int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_appointment_review(uuid, int, text) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 6. MÓDULO PRO C: ALERTA MASIVA / BOTÓN DE CONTINGENCIA
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_contingency_alert(
  p_business_id uuid,
  p_date date,
  p_reason text,
  p_block_rest_of_day boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_biz RECORD;
  v_clean_reason text := COALESCE(NULLIF(trim(p_reason), ''), 'Contingencia operativa en el local');
  v_appt RECORD;
  v_count int := 0;
  v_blocked_id uuid := NULL;
  v_recipients jsonb := '[]'::jsonb;
  v_day_start timestamptz;
  v_day_end timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_business_owner(p_business_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo el propietario del negocio puede emitir una alerta masiva.');
  END IF;

  SELECT
    id,
    name,
    COALESCE((modules_enabled->>'mass_contingency_alert')::boolean, false) AS alert_enabled
  INTO v_biz
  FROM public.businesses
  WHERE id = p_business_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Negocio no encontrado.');
  END IF;

  IF NOT v_biz.alert_enabled THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El módulo de alerta masiva requiere Plan Pro activo.');
  END IF;

  FOR v_appt IN
    SELECT id, user_id, client_name, client_phone, client_email, time_slot, manage_token
    FROM public.appointments
    WHERE business_id = p_business_id
      AND appointment_date = p_date
      AND status IN ('confirmada', 'en_curso')
    ORDER BY time_slot ASC
  LOOP
    INSERT INTO public.notifications (
      recipient_role,
      recipient_user_id,
      recipient_phone,
      business_id,
      appointment_id,
      type,
      title,
      body,
      action_url
    ) VALUES (
      'client',
      v_appt.user_id,
      v_appt.client_phone,
      p_business_id,
      v_appt.id,
      'contingency_alert',
      format('Aviso importante de %s', v_biz.name),
      format('Hola %s, por %s debemos reprogramar tu cita del %s a las %s hrs. Toca aquí para elegir un nuevo horario.', v_appt.client_name, v_clean_reason, p_date::text, v_appt.time_slot),
      format('/?manage=%s', v_appt.manage_token)
    );

    v_count := v_count + 1;
    v_recipients := v_recipients || jsonb_build_object(
      'appointment_id', v_appt.id,
      'client_name', v_appt.client_name,
      'client_email', v_appt.client_email,
      'time_slot', v_appt.time_slot,
      'manage_token', v_appt.manage_token
    );
  END LOOP;

  IF COALESCE(p_block_rest_of_day, true) THEN
    v_day_start := GREATEST(
      NOW(),
      (p_date::text || ' 00:00:00')::timestamp AT TIME ZONE 'America/Mexico_City'
    );
    v_day_end := (p_date::text || ' 23:59:59')::timestamp AT TIME ZONE 'America/Mexico_City';

    IF v_day_end > v_day_start THEN
      INSERT INTO public.blocked_slots (
        business_id,
        specialist_id,
        start_at,
        end_at,
        reason
      ) VALUES (
        p_business_id,
        NULL,
        v_day_start,
        v_day_end,
        'Contingencia: ' || v_clean_reason
      )
      RETURNING id INTO v_blocked_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'business_name', v_biz.name,
    'date', p_date,
    'reason', v_clean_reason,
    'notified_count', v_count,
    'blocked_slot_id', v_blocked_id,
    'recipients', v_recipients
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.trigger_contingency_alert(uuid, date, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.trigger_contingency_alert(uuid, date, text, boolean) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. BLOQUE 5: ACTIVACIÓN OBLIGATORIA DE tech_notes EN the-men-gallery
--    (Sin tocar barberos, reglas de comisiones ni citas existentes)
-- ------------------------------------------------------------------------------
UPDATE public.businesses
SET modules_enabled = jsonb_set(
  COALESCE(modules_enabled, '{}'::jsonb),
  '{tech_notes}',
  'true'::jsonb,
  true
)
WHERE slug = 'the-men-gallery';
