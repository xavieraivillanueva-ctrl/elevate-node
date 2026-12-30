-- ============================================================================
-- Migration: 20261230000008_automated_saas_billing_and_receipts.sql
-- Purpose:
--   1. Add billing_cycle_day, next_billing_date, last_billing_reminder_at on
--      public.businesses + backfill based on created_at day (capped at 28).
--   2. Create public.platform_billing_settings (singleton SPEI receiving info).
--   3. Create public.platform_saas_payment_submissions (partner receipt uploads)
--      with RLS + Realtime publication.
--   4. Add storage policy allowing business owners to upload under saas-receipts/.
--   5. Create RPCs:
--      - partner_get_saas_billing_state(uuid)
--      - partner_submit_saas_payment_receipt(...)
--      - ceo_review_saas_payment_submission(...)
--      - ceo_update_platform_billing_settings(...)
--      - run_saas_billing_reminders() (scheduled daily via pg_cron)
--   6. Update ceo_get_dashboard_overview() to include billing cycle fields,
--      payment_submissions, billing_settings, and pending_receipts_count.
-- ============================================================================

-- 1. Columns on public.businesses
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS billing_cycle_day SMALLINT DEFAULT 1 CHECK (billing_cycle_day BETWEEN 1 AND 28),
  ADD COLUMN IF NOT EXISTS next_billing_date DATE,
  ADD COLUMN IF NOT EXISTS last_billing_reminder_at TIMESTAMPTZ;

DO $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
BEGIN
  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  UPDATE public.businesses b
  SET
    billing_cycle_day = LEAST(28, GREATEST(1, EXTRACT(DAY FROM (b.created_at AT TIME ZONE 'America/Mexico_City'))::int)),
    next_billing_date = COALESCE(
      b.next_billing_date,
      CASE
        WHEN make_date(
          EXTRACT(YEAR FROM v_today)::int,
          EXTRACT(MONTH FROM v_today)::int,
          LEAST(28, GREATEST(1, EXTRACT(DAY FROM (b.created_at AT TIME ZONE 'America/Mexico_City'))::int))
        ) > v_today
        THEN make_date(
          EXTRACT(YEAR FROM v_today)::int,
          EXTRACT(MONTH FROM v_today)::int,
          LEAST(28, GREATEST(1, EXTRACT(DAY FROM (b.created_at AT TIME ZONE 'America/Mexico_City'))::int))
        )
        ELSE (make_date(
          EXTRACT(YEAR FROM v_today)::int,
          EXTRACT(MONTH FROM v_today)::int,
          LEAST(28, GREATEST(1, EXTRACT(DAY FROM (b.created_at AT TIME ZONE 'America/Mexico_City'))::int))
        ) + interval '1 month')::date
      END
    )
  WHERE b.next_billing_date IS NULL;
END $$;

-- 2. Singleton platform billing settings
CREATE TABLE IF NOT EXISTS public.platform_billing_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  beneficiary_name TEXT NOT NULL DEFAULT 'Elévate IA',
  bank_name TEXT NOT NULL DEFAULT '',
  spei_clabe TEXT NOT NULL DEFAULT '',
  support_whatsapp TEXT NOT NULL DEFAULT '',
  payment_notes TEXT NOT NULL DEFAULT 'Incluye el folio de tu negocio (ej. EN-1000) en el concepto de tu transferencia SPEI.',
  reminder_days_before INT NOT NULL DEFAULT 3 CHECK (reminder_days_before BETWEEN 0 AND 15),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.platform_billing_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.platform_billing_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS platform_billing_settings_auth_select ON public.platform_billing_settings;
CREATE POLICY platform_billing_settings_auth_select
  ON public.platform_billing_settings
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE INSERT, UPDATE, DELETE ON public.platform_billing_settings FROM PUBLIC, anon, authenticated;

-- 3. Payment submissions table
CREATE TABLE IF NOT EXISTS public.platform_saas_payment_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  submitted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  applied_to TEXT NOT NULL DEFAULT 'balance' CHECK (applied_to IN ('balance', 'setup')),
  payment_method TEXT NOT NULL DEFAULT 'spei',
  reference_code TEXT,
  billing_period TEXT,
  receipt_url TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  approved_payment_id UUID REFERENCES public.platform_saas_payments(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saas_pay_sub_biz_created
  ON public.platform_saas_payment_submissions(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_saas_pay_sub_status
  ON public.platform_saas_payment_submissions(status, created_at DESC);

ALTER TABLE public.platform_saas_payment_submissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS saas_pay_sub_select ON public.platform_saas_payment_submissions;
CREATE POLICY saas_pay_sub_select
  ON public.platform_saas_payment_submissions
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_ceo()
    OR EXISTS (
      SELECT 1 FROM public.business_owners bo
      WHERE bo.business_id = platform_saas_payment_submissions.business_id
        AND bo.user_id = auth.uid()
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.platform_saas_payment_submissions FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'platform_saas_payment_submissions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.platform_saas_payment_submissions;
  END IF;
END $$;

-- 4. Storage policy for saas-receipts/ inside elevate-media
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'elevate_media_saas_receipts_insert'
  ) THEN
    CREATE POLICY elevate_media_saas_receipts_insert
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'elevate-media'
        AND (storage.foldername(name))[1] = 'saas-receipts'
        AND EXISTS (
          SELECT 1 FROM public.business_owners bo
          WHERE bo.user_id = auth.uid()
        )
      );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'storage policy skip: %', SQLERRM;
END $$;

-- 5a. Partner: get SaaS billing state
CREATE OR REPLACE FUNCTION public.partner_get_saas_billing_state(
  p_business_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_biz RECORD;
  v_settings JSONB;
  v_submissions JSONB;
  v_payments JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
  END IF;

  IF NOT public.is_platform_ceo() AND NOT EXISTS (
    SELECT 1 FROM public.business_owners bo
    WHERE bo.business_id = p_business_id AND bo.user_id = v_uid
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  SELECT
    id, client_number, ('EN-' || client_number::text) AS client_folio, name,
    maintenance_plan, COALESCE(monthly_fixed_fee, 0) AS monthly_fixed_fee,
    COALESCE(maintenance_fee_per_booking, 0) AS maintenance_fee_per_booking,
    COALESCE(setup_total_amount, 0) AS setup_total_amount,
    COALESCE(setup_paid_amount, 0) AS setup_paid_amount,
    COALESCE(platform_balance_due, 0) AS platform_balance_due,
    COALESCE(billing_cycle_day, 1) AS billing_cycle_day,
    next_billing_date,
    last_billing_reminder_at,
    is_open,
    COALESCE(platform_suspended, false) AS platform_suspended
  INTO v_biz
  FROM public.businesses
  WHERE id = p_business_id AND archived_at IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  SELECT to_jsonb(s) INTO v_settings
  FROM (
    SELECT beneficiary_name, bank_name, spei_clabe, support_whatsapp, payment_notes, reminder_days_before, updated_at
    FROM public.platform_billing_settings WHERE id = 1
  ) s;

  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY sub.created_at DESC), '[]'::jsonb)
  INTO v_submissions
  FROM (
    SELECT id, amount, applied_to, payment_method, reference_code, billing_period,
           receipt_url, notes, status, rejection_reason, reviewed_at, created_at
    FROM public.platform_saas_payment_submissions
    WHERE business_id = p_business_id
    ORDER BY created_at DESC
    LIMIT 25
  ) sub;

  SELECT COALESCE(jsonb_agg(row_to_json(p) ORDER BY p.created_at DESC), '[]'::jsonb)
  INTO v_payments
  FROM (
    SELECT id, amount, applied_to, payment_method, notes, created_at
    FROM public.platform_saas_payments
    WHERE business_id = p_business_id
    ORDER BY created_at DESC
    LIMIT 25
  ) p;

  RETURN jsonb_build_object(
    'ok', true,
    'business', to_jsonb(v_biz),
    'settings', COALESCE(v_settings, '{}'::jsonb),
    'submissions', v_submissions,
    'payments', v_payments
  );
END;
$$;

REVOKE ALL ON FUNCTION public.partner_get_saas_billing_state(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.partner_get_saas_billing_state(UUID) TO authenticated;

-- 5b. Partner: submit SaaS payment receipt
CREATE OR REPLACE FUNCTION public.partner_submit_saas_payment_receipt(
  p_business_id UUID,
  p_amount NUMERIC,
  p_receipt_url TEXT,
  p_reference_code TEXT DEFAULT NULL,
  p_applied_to TEXT DEFAULT 'balance',
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_biz RECORD;
  v_sub_id UUID;
  v_url TEXT := trim(COALESCE(p_receipt_url, ''));
  v_target TEXT := CASE WHEN p_applied_to = 'setup' THEN 'setup' ELSE 'balance' END;
  v_period TEXT := to_char((NOW() AT TIME ZONE 'America/Mexico_City')::date, 'YYYY-MM');
  v_email TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
  END IF;

  IF NOT public.is_platform_ceo() AND NOT EXISTS (
    SELECT 1 FROM public.business_owners bo
    WHERE bo.business_id = p_business_id AND bo.user_id = v_uid
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 500000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_amount');
  END IF;

  IF v_url = '' OR (v_url NOT LIKE 'https://%' AND v_url NOT LIKE 'http://%') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_receipt_url');
  END IF;

  SELECT id, name, client_number, ('EN-' || client_number::text) AS client_folio, type
  INTO v_biz
  FROM public.businesses
  WHERE id = p_business_id AND archived_at IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  INSERT INTO public.platform_saas_payment_submissions (
    business_id, submitted_by, amount, applied_to, payment_method,
    reference_code, billing_period, receipt_url, notes, status
  )
  VALUES (
    p_business_id, v_uid, round(p_amount, 2), v_target, 'spei',
    NULLIF(trim(COALESCE(p_reference_code, '')), ''),
    v_period, v_url,
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    'pending_review'
  )
  RETURNING id INTO v_sub_id;

  -- Create live alert event for CEO Dashboard
  INSERT INTO public.elevate_support_events (
    event_type, severity, source_app, business_id, business_folio, business_name,
    vertical_key, reporter_user_id, reporter_email, section, subject, message,
    metadata, status
  )
  VALUES (
    'support_request', 'info', 'b2b', v_biz.id, v_biz.client_folio, v_biz.name,
    v_biz.type, v_uid, v_email, 'saas_billing',
    format('Comprobante de pago SaaS recibido · %s', v_biz.name),
    format('El socio subió una captura de pago SPEI por $%s MXN (%s). Ref: %s. Revísalo en Finanzas y SaaS.',
      to_char(round(p_amount, 2), 'FM999990.00'),
      CASE WHEN v_target = 'setup' THEN 'Setup inicial' ELSE 'Mensualidad / Balance' END,
      COALESCE(NULLIF(trim(COALESCE(p_reference_code, '')), ''), 'Sin referencia')
    ),
    jsonb_build_object('submission_id', v_sub_id, 'amount', round(p_amount, 2), 'receipt_url', v_url),
    'open'
  );

  RETURN jsonb_build_object('ok', true, 'submission_id', v_sub_id, 'status', 'pending_review');
END;
$$;

REVOKE ALL ON FUNCTION public.partner_submit_saas_payment_receipt(UUID, NUMERIC, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.partner_submit_saas_payment_receipt(UUID, NUMERIC, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- 5c. CEO: approve or reject payment submission
CREATE OR REPLACE FUNCTION public.ceo_review_saas_payment_submission(
  p_submission_id UUID,
  p_action TEXT,
  p_rejection_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sub RECORD;
  v_biz RECORD;
  v_action TEXT := lower(COALESCE(p_action, ''));
  v_payment_id UUID;
  v_new_balance NUMERIC(10,2);
  v_new_setup_paid NUMERIC(10,2);
  v_next_date DATE;
  v_cycle_day INT;
  v_reason TEXT;
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF v_action NOT IN ('approve', 'reject') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_action');
  END IF;

  SELECT * INTO v_sub
  FROM public.platform_saas_payment_submissions
  WHERE id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF v_sub.status <> 'pending_review' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_reviewed');
  END IF;

  SELECT * INTO v_biz
  FROM public.businesses
  WHERE id = v_sub.business_id
  FOR UPDATE;

  IF v_action = 'approve' THEN
    INSERT INTO public.platform_saas_payments (business_id, amount, applied_to, payment_method, notes, recorded_by)
    VALUES (
      v_sub.business_id,
      v_sub.amount,
      v_sub.applied_to,
      COALESCE(v_sub.payment_method, 'spei'),
      COALESCE(NULLIF(trim(COALESCE(v_sub.notes, '')), ''), 'Comprobante aprobado') ||
        CASE WHEN v_sub.reference_code IS NOT NULL THEN ' · Ref: ' || v_sub.reference_code ELSE '' END,
      auth.uid()
    )
    RETURNING id INTO v_payment_id;

    PERFORM set_config('app.bypass_billing_guard', 'on', true);

    v_cycle_day := LEAST(28, GREATEST(1, COALESCE(v_biz.billing_cycle_day, 1)));
    v_next_date := v_biz.next_billing_date;

    IF v_sub.applied_to = 'balance' THEN
      v_new_balance := GREATEST(0.00, COALESCE(v_biz.platform_balance_due, 0.00) - v_sub.amount);
      v_new_setup_paid := COALESCE(v_biz.setup_paid_amount, 0.00);
      IF v_biz.maintenance_plan IN ('fixed', 'monthly') THEN
        v_next_date := make_date(
          EXTRACT(YEAR FROM (COALESCE(v_biz.next_billing_date, (NOW() AT TIME ZONE 'America/Mexico_City')::date) + interval '1 month'))::int,
          EXTRACT(MONTH FROM (COALESCE(v_biz.next_billing_date, (NOW() AT TIME ZONE 'America/Mexico_City')::date) + interval '1 month'))::int,
          v_cycle_day
        );
      END IF;
      UPDATE public.businesses
      SET platform_balance_due = v_new_balance,
          next_billing_date = v_next_date,
          updated_at = NOW()
      WHERE id = v_sub.business_id;
    ELSE
      v_new_balance := COALESCE(v_biz.platform_balance_due, 0.00);
      v_new_setup_paid := LEAST(COALESCE(v_biz.setup_total_amount, v_sub.amount), COALESCE(v_biz.setup_paid_amount, 0.00) + v_sub.amount);
      UPDATE public.businesses
      SET setup_paid_amount = v_new_setup_paid,
          updated_at = NOW()
      WHERE id = v_sub.business_id;
    END IF;

    UPDATE public.platform_saas_payment_submissions
    SET status = 'approved',
        reviewed_by = auth.uid(),
        reviewed_at = NOW(),
        approved_payment_id = v_payment_id
    WHERE id = p_submission_id;

    UPDATE public.elevate_support_events
    SET status = 'resolved', resolved_at = NOW()
    WHERE section = 'saas_billing'
      AND status <> 'resolved'
      AND (metadata->>'submission_id') = p_submission_id::text;

    INSERT INTO public.notifications (recipient_role, business_id, type, title, body, action_url)
    VALUES (
      'business', v_sub.business_id, 'staff_alert', 'Pago de suscripción aprobado',
      format('¡Gracias! Validamos tu comprobante de $%s MXN (%s). %s',
        to_char(v_sub.amount, 'FM999990.00'),
        CASE WHEN v_sub.applied_to = 'setup' THEN 'Setup inicial' ELSE 'Mensualidad SaaS' END,
        CASE WHEN v_next_date IS NOT NULL AND v_sub.applied_to = 'balance' THEN 'Próximo corte: ' || to_char(v_next_date, 'DD/MM/YYYY') || '.' ELSE 'Tu cuenta está actualizada.' END
      ),
      '/?section=contabilidad&subtab=suscripcion'
    );

    RETURN jsonb_build_object(
      'ok', true,
      'status', 'approved',
      'payment_id', v_payment_id,
      'platform_balance_due', v_new_balance,
      'next_billing_date', v_next_date
    );
  ELSE
    v_reason := COALESCE(NULLIF(trim(COALESCE(p_rejection_reason, '')), ''), 'No pudimos validar la captura. Por favor sube una imagen más clara o verifica la referencia.');

    UPDATE public.platform_saas_payment_submissions
    SET status = 'rejected',
        reviewed_by = auth.uid(),
        reviewed_at = NOW(),
        rejection_reason = v_reason
    WHERE id = p_submission_id;

    UPDATE public.elevate_support_events
    SET status = 'resolved', resolved_at = NOW()
    WHERE section = 'saas_billing'
      AND status <> 'resolved'
      AND (metadata->>'submission_id') = p_submission_id::text;

    INSERT INTO public.notifications (recipient_role, business_id, type, title, body, action_url)
    VALUES (
      'business', v_sub.business_id, 'staff_alert', 'Comprobante de pago rechazado',
      format('Revisa tu comprobante de $%s MXN: %s', to_char(v_sub.amount, 'FM999990.00'), v_reason),
      '/?section=contabilidad&subtab=suscripcion'
    );

    RETURN jsonb_build_object('ok', true, 'status', 'rejected', 'rejection_reason', v_reason);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.ceo_review_saas_payment_submission(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_review_saas_payment_submission(UUID, TEXT, TEXT) TO authenticated;

-- 5d. CEO: update receiving SPEI billing settings
CREATE OR REPLACE FUNCTION public.ceo_update_platform_billing_settings(
  p_beneficiary_name TEXT,
  p_bank_name TEXT,
  p_spei_clabe TEXT,
  p_support_whatsapp TEXT,
  p_payment_notes TEXT,
  p_reminder_days_before INT DEFAULT 3
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clabe TEXT := regexp_replace(COALESCE(p_spei_clabe, ''), '\D', '', 'g');
  v_days INT := LEAST(15, GREATEST(0, COALESCE(p_reminder_days_before, 3)));
BEGIN
  IF NOT public.is_platform_ceo() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  IF v_clabe <> '' AND length(v_clabe) <> 18 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La CLABE debe tener exactamente 18 dígitos.');
  END IF;

  INSERT INTO public.platform_billing_settings (
    id, beneficiary_name, bank_name, spei_clabe, support_whatsapp, payment_notes, reminder_days_before, updated_at
  )
  VALUES (
    1,
    COALESCE(NULLIF(trim(COALESCE(p_beneficiary_name, '')), ''), 'Elévate IA'),
    trim(COALESCE(p_bank_name, '')),
    v_clabe,
    trim(COALESCE(p_support_whatsapp, '')),
    trim(COALESCE(p_payment_notes, '')),
    v_days,
    NOW()
  )
  ON CONFLICT (id) DO UPDATE SET
    beneficiary_name = EXCLUDED.beneficiary_name,
    bank_name = EXCLUDED.bank_name,
    spei_clabe = EXCLUDED.spei_clabe,
    support_whatsapp = EXCLUDED.support_whatsapp,
    payment_notes = EXCLUDED.payment_notes,
    reminder_days_before = EXCLUDED.reminder_days_before,
    updated_at = NOW();

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.ceo_update_platform_billing_settings(TEXT, TEXT, TEXT, TEXT, TEXT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ceo_update_platform_billing_settings(TEXT, TEXT, TEXT, TEXT, TEXT, INT) TO authenticated;

-- 5e. Daily automated billing reminder cron function
CREATE OR REPLACE FUNCTION public.run_saas_billing_reminders()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'America/Mexico_City')::date;
  v_days_before INT := 3;
  v_biz RECORD;
  v_sent INT := 0;
  v_has_pending BOOLEAN;
  v_amt NUMERIC(10,2);
  v_msg TEXT;
BEGIN
  SELECT COALESCE(reminder_days_before, 3) INTO v_days_before
  FROM public.platform_billing_settings WHERE id = 1;

  PERFORM set_config('app.bypass_billing_guard', 'on', true);

  FOR v_biz IN
    SELECT id, name, maintenance_plan, COALESCE(monthly_fixed_fee, 0) AS monthly_fixed_fee,
           COALESCE(platform_balance_due, 0) AS platform_balance_due,
           next_billing_date, last_billing_reminder_at
    FROM public.businesses
    WHERE archived_at IS NULL
      AND is_open = true
      AND COALESCE(platform_suspended, false) = false
      AND maintenance_plan IN ('fixed', 'monthly')
      AND COALESCE(monthly_fixed_fee, 0) > 0
      AND next_billing_date IS NOT NULL
      AND next_billing_date <= (v_today + v_days_before)
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.platform_saas_payment_submissions s
      WHERE s.business_id = v_biz.id AND s.status = 'pending_review'
    ) INTO v_has_pending;

    IF v_has_pending THEN
      CONTINUE;
    END IF;

    -- Avoid spamming: max 1 automatic reminder every 24h
    IF v_biz.last_billing_reminder_at IS NOT NULL AND v_biz.last_billing_reminder_at >= NOW() - interval '24 hours' THEN
      CONTINUE;
    END IF;

    v_amt := v_biz.monthly_fixed_fee;

    -- Accrue monthly balance on or after due date if balance is still 0
    IF v_biz.next_billing_date <= v_today AND v_biz.platform_balance_due <= 0 THEN
      UPDATE public.businesses
      SET platform_balance_due = v_amt,
          updated_at = NOW()
      WHERE id = v_biz.id;
    END IF;

    IF v_biz.next_billing_date <= v_today THEN
      v_msg := format('Tu renta mensual de $%s MXN venció el %s. Realiza tu transferencia SPEI y sube tu captura en Contabilidad → Suscripción para validar tu pago.',
        to_char(v_amt, 'FM999990.00'),
        to_char(v_biz.next_billing_date, 'DD/MM/YYYY')
      );
    ELSE
      v_msg := format('Tu próximo corte de renta fija ($%s MXN) es el %s. Ya puedes transferir por SPEI y subir tu comprobante en Contabilidad → Suscripción.',
        to_char(v_amt, 'FM999990.00'),
        to_char(v_biz.next_billing_date, 'DD/MM/YYYY')
      );
    END IF;

    INSERT INTO public.notifications (recipient_role, business_id, type, title, body, action_url)
    VALUES ('business', v_biz.id, 'staff_alert', 'Recordatorio automático de suscripción', v_msg, '/?section=contabilidad&subtab=suscripcion');

    UPDATE public.businesses
    SET last_billing_reminder_at = NOW()
    WHERE id = v_biz.id;

    v_sent := v_sent + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'reminders_sent', v_sent, 'ran_at', NOW());
END;
$$;

REVOKE ALL ON FUNCTION public.run_saas_billing_reminders() FROM PUBLIC, anon, authenticated;

-- Schedule daily cron at 15:00 UTC (09:00 America/Mexico_City)
DO $$
BEGIN
  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname = 'elevate_saas_billing_reminders_daily';

  PERFORM cron.schedule(
    'elevate_saas_billing_reminders_daily',
    '0 15 * * *',
    $$SELECT public.run_saas_billing_reminders();$$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'cron schedule skip: %', SQLERRM;
END $$;

-- 6. Update ceo_get_dashboard_overview() with billing cycle, submissions & settings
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
  v_submissions JSONB;
  v_settings JSONB;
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
    'ceo_push_subscribers', COALESCE((SELECT count(*)::int FROM public.push_subscriptions ps WHERE ps.role = 'ceo'), 0),
    'pending_receipts_count', COALESCE((SELECT count(*)::int FROM public.platform_saas_payment_submissions s WHERE s.status = 'pending_review'), 0)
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
      COALESCE(b.billing_cycle_day, 1) AS billing_cycle_day,
      b.next_billing_date,
      (SELECT count(*)::int FROM public.platform_saas_payment_submissions s WHERE s.business_id = b.id AND s.status = 'pending_review') AS pending_receipts_count,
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

  SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY CASE WHEN sub.status = 'pending_review' THEN 0 ELSE 1 END ASC, sub.created_at DESC), '[]'::jsonb)
  INTO v_submissions
  FROM (
    SELECT s.id, s.business_id, ('EN-' || b.client_number::text) AS client_folio,
      b.name AS business_name, s.submitted_by, s.amount, s.applied_to, s.payment_method,
      s.reference_code, s.billing_period, s.receipt_url, s.notes, s.status,
      s.reviewed_by, s.reviewed_at, s.rejection_reason, s.approved_payment_id, s.created_at
    FROM public.platform_saas_payment_submissions s
    JOIN public.businesses b ON b.id = s.business_id
    ORDER BY CASE WHEN s.status = 'pending_review' THEN 0 ELSE 1 END ASC, s.created_at DESC
    LIMIT 30
  ) sub;

  SELECT to_jsonb(bs) INTO v_settings
  FROM (
    SELECT beneficiary_name, bank_name, spei_clabe, support_whatsapp, payment_notes, reminder_days_before, updated_at
    FROM public.platform_billing_settings WHERE id = 1
  ) bs;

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

  RETURN jsonb_build_object(
    'ok', true,
    'totals', v_totals,
    'businesses', v_businesses,
    'recent_payments', v_payments,
    'payment_submissions', v_submissions,
    'billing_settings', COALESCE(v_settings, '{}'::jsonb),
    'support_events', v_support
  );
END;
$function$;
