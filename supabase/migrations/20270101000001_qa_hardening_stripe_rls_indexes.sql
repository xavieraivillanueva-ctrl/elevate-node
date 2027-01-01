-- ============================================================================
-- Migration: 20270101000001_qa_hardening_stripe_rls_indexes.sql
-- Purpose:
--   1. Fix mutable search_path on promo_clean_phone & resolve_vertical_module_presets
--   2. Revoke EXECUTE on trigger function process_promo_on_appointment_status()
--   3. Grant column-level SELECT on 4 newer columns of public.businesses (never table-level!)
--   4. Allow service_role + idempotency in attach_appointment_promo_verification
--   5. Harden guest ownership check + idempotency in apply_appointment_promo_or_referral
--   6. Fix 13 auth_rls_initplan & 52 multiple_permissive_policies warnings
--   7. Add covering indexes for all 19 unindexed foreign keys
-- ============================================================================

-- 1. Function search_path & REVOKE EXECUTE on trigger helper
ALTER FUNCTION public.promo_clean_phone(text) SET search_path = public, pg_temp;
ALTER FUNCTION public.resolve_vertical_module_presets(text) SET search_path = public, pg_temp;
REVOKE EXECUTE ON FUNCTION public.process_promo_on_appointment_status() FROM PUBLIC, anon, authenticated;

-- 2. Column-level SELECT grant on public.businesses (preserves owner_pin protection)
GRANT SELECT (billing_cycle_day, next_billing_date, last_billing_reminder_at, location_verified_by)
  ON public.businesses TO authenticated;

-- 3. attach_appointment_promo_verification: allow service_role + avoid duplicate notifications
CREATE OR REPLACE FUNCTION public.attach_appointment_promo_verification(
  p_appointment_id uuid,
  p_promo_label text,
  p_id_document_path text,
  p_promotion_id uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid UUID := auth.uid();
  v_is_service BOOLEAN := (auth.role() = 'service_role');
  v_effective_uid UUID;
  v_appt public.appointments%ROWTYPE;
  v_clean_path TEXT := trim(COALESCE(p_id_document_path, ''));
  v_clean_label TEXT := left(trim(COALESCE(p_promo_label, 'Promoción con verificación')), 120);
  v_expected_prefix TEXT;
BEGIN
  IF NOT v_is_service AND v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  SELECT * INTO v_appt
  FROM public.appointments
  WHERE id = p_appointment_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found');
  END IF;

  IF v_is_service THEN
    v_effective_uid := v_appt.user_id;
    IF v_effective_uid IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'missing_appointment_user');
    END IF;
  ELSE
    IF v_appt.user_id IS DISTINCT FROM v_uid THEN
      RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    v_effective_uid := v_uid;
  END IF;

  v_expected_prefix := v_appt.business_id::text || '/' || v_effective_uid::text || '/';
  IF v_clean_path = '' OR left(v_clean_path, length(v_expected_prefix)) <> v_expected_prefix OR v_clean_path ~* '(\.\.|[\s<>])' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_document_path');
  END IF;

  IF v_appt.promo_id_document_path = v_clean_path THEN
    RETURN jsonb_build_object(
      'ok', true,
      'appointment_id', v_appt.id,
      'status', COALESCE(v_appt.promo_verification_status, 'pending'),
      'already_attached', true
    );
  END IF;

  UPDATE public.appointments
  SET promotion_id = COALESCE(p_promotion_id, promotion_id),
      promo_label = CASE WHEN v_clean_label = '' THEN 'Promoción con verificación' ELSE v_clean_label END,
      promo_id_document_path = v_clean_path,
      promo_verification_status = 'pending',
      promo_verified_at = NULL
  WHERE id = v_appt.id;

  INSERT INTO public.notifications (
    recipient_role, business_id, appointment_id, type, title, body, action_url, is_read
  ) VALUES (
    'business',
    v_appt.business_id,
    v_appt.id,
    'new_booking',
    'Identificación recibida · Promoción',
    COALESCE(v_appt.client_name, 'Una clienta') || ' adjuntó su identificación para validar: ' || v_clean_label,
    '/?section=agenda',
    false
  );

  RETURN jsonb_build_object('ok', true, 'appointment_id', v_appt.id, 'status', 'pending');
END;
$function$;

-- 4. apply_appointment_promo_or_referral: strict guest ownership check + idempotency
CREATE OR REPLACE FUNCTION public.apply_appointment_promo_or_referral(
  p_appointment_id uuid,
  p_referral_code text DEFAULT NULL::text,
  p_reward_id uuid DEFAULT NULL::uuid,
  p_promotion_id uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_appt public.appointments%ROWTYPE;
  v_uid uuid := auth.uid();
  v_phone text;
  v_clean_code text := NULLIF(upper(trim(COALESCE(p_referral_code, ''))), '');
  v_code_row public.client_referral_codes%ROWTYPE;
  v_ref_row public.promo_referrals%ROWTYPE;
  v_rw public.client_promo_rewards%ROWTYPE;
  v_promo public.promotions%ROWTYPE;
  v_discount numeric := 0;
  v_referral_linked boolean := false;
  v_completed_count int := 0;
  v_promo_label text := NULL;
BEGIN
  SELECT * INTO v_appt FROM public.appointments WHERE id = p_appointment_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Cita no encontrada.');
  END IF;

  IF NOT (
    (v_uid IS NOT NULL AND v_appt.user_id = v_uid)
    OR public.is_business_member(v_appt.business_id)
    OR auth.role() = 'service_role'
    OR (
      v_uid IS NOT NULL
      AND v_appt.user_id IS NULL
      AND (
        EXISTS (
          SELECT 1 FROM public.client_profiles cp
          WHERE cp.business_id = v_appt.business_id
            AND cp.user_id = v_uid
            AND public.promo_clean_phone(cp.client_phone) IS NOT NULL
            AND public.promo_clean_phone(cp.client_phone) = public.promo_clean_phone(v_appt.client_phone)
        )
        OR EXISTS (
          SELECT 1 FROM auth.users u
          WHERE u.id = v_uid
            AND (
              (v_appt.client_email IS NOT NULL AND lower(trim(u.email)) = lower(trim(v_appt.client_email)))
              OR (public.promo_clean_phone(u.raw_user_meta_data->>'phone') IS NOT NULL
                  AND public.promo_clean_phone(u.raw_user_meta_data->>'phone') = public.promo_clean_phone(v_appt.client_phone))
            )
        )
      )
    )
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autorizado.');
  END IF;

  v_phone := public.promo_clean_phone(v_appt.client_phone);

  SELECT COUNT(*)::int INTO v_completed_count
  FROM public.appointments a
  WHERE a.business_id = v_appt.business_id
    AND a.status = 'completada'
    AND a.id <> v_appt.id
    AND (
      (v_appt.user_id IS NOT NULL AND a.user_id = v_appt.user_id)
      OR (v_phone IS NOT NULL AND public.promo_clean_phone(a.client_phone) = v_phone)
    );

  IF v_clean_code IS NOT NULL THEN
    SELECT * INTO v_code_row
    FROM public.client_referral_codes
    WHERE business_id = v_appt.business_id AND upper(code) = v_clean_code
    LIMIT 1;
    IF FOUND
       AND v_completed_count = 0
       AND v_code_row.client_user_id <> COALESCE(v_appt.user_id, v_uid, '00000000-0000-0000-0000-000000000000'::uuid)
       AND (v_phone IS NULL OR v_code_row.client_phone IS NULL OR v_phone <> public.promo_clean_phone(v_code_row.client_phone)) THEN
      SELECT * INTO v_ref_row
      FROM public.promo_referrals
      WHERE business_id = v_appt.business_id
        AND (
          (v_appt.user_id IS NOT NULL AND referred_user_id = v_appt.user_id)
          OR (v_phone IS NOT NULL AND referred_phone = v_phone)
        )
      LIMIT 1;

      IF NOT FOUND THEN
        INSERT INTO public.promo_referrals (
          business_id, promotion_id, referral_code_id, referrer_user_id, referrer_phone,
          referred_user_id, referred_phone, referred_name, referred_appointment_id, status
        ) VALUES (
          v_appt.business_id, v_code_row.promotion_id, v_code_row.id, v_code_row.client_user_id, v_code_row.client_phone,
          COALESCE(v_appt.user_id, v_uid), v_phone, v_appt.client_name, v_appt.id, 'booked'
        );
        v_referral_linked := true;
      ELSIF v_ref_row.status IN ('registered', 'booked') THEN
        UPDATE public.promo_referrals
        SET referred_appointment_id = v_appt.id,
            referred_phone = COALESCE(referred_phone, v_phone),
            referred_name = COALESCE(NULLIF(trim(v_appt.client_name), ''), referred_name),
            status = 'booked'
        WHERE id = v_ref_row.id;
        v_referral_linked := true;
      END IF;

      IF v_referral_linked THEN
        UPDATE public.appointments SET referral_code_used = v_code_row.code WHERE id = v_appt.id;
      END IF;
    END IF;
  ELSE
    SELECT r.*
    INTO v_ref_row
    FROM public.promo_referrals r
    WHERE r.business_id = v_appt.business_id
      AND r.status = 'registered'
      AND (
        (v_appt.user_id IS NOT NULL AND r.referred_user_id = v_appt.user_id)
        OR (v_phone IS NOT NULL AND r.referred_phone = v_phone)
      )
    LIMIT 1;
    IF FOUND AND v_completed_count = 0 THEN
      UPDATE public.promo_referrals
      SET referred_appointment_id = v_appt.id,
          status = 'booked'
      WHERE id = v_ref_row.id;
      UPDATE public.appointments SET referral_code_used = (SELECT code FROM public.client_referral_codes WHERE id = v_ref_row.referral_code_id) WHERE id = v_appt.id;
      v_referral_linked := true;
    END IF;
  END IF;

  -- Idempotency guard: apply reward/promotion discount at most once per appointment
  IF v_appt.applied_reward_id IS NULL AND COALESCE(v_appt.promo_discount_amount, 0) = 0 THEN
    IF p_reward_id IS NOT NULL THEN
      SELECT * INTO v_rw
      FROM public.client_promo_rewards
      WHERE id = p_reward_id AND business_id = v_appt.business_id
      LIMIT 1;

      IF FOUND
         AND v_rw.status = 'available'
         AND (v_rw.expires_at IS NULL OR v_rw.expires_at >= NOW())
         AND (
           v_rw.client_user_id = COALESCE(v_appt.user_id, v_uid)
           OR public.is_business_member(v_appt.business_id)
           OR auth.role() = 'service_role'
         )
         AND (
           v_rw.applicable_service_ids IS NULL
           OR array_length(v_rw.applicable_service_ids, 1) IS NULL
           OR v_appt.service_id = ANY(v_rw.applicable_service_ids)
         ) THEN
        IF v_rw.reward_type = 'free_service' THEN
          v_discount := v_appt.total_price;
        ELSIF v_rw.reward_type = 'percent' THEN
          v_discount := ROUND(v_appt.total_price * GREATEST(0, LEAST(100, v_rw.reward_value)) / 100.0);
        ELSE
          v_discount := LEAST(v_appt.total_price, GREATEST(0, v_rw.reward_value));
        END IF;

        v_promo_label := v_rw.reward_title;

        UPDATE public.appointments
        SET applied_reward_id = v_rw.id,
            promotion_id = COALESCE(promotion_id, v_rw.promotion_id),
            promo_label = COALESCE(promo_label, v_promo_label),
            promo_discount_amount = v_discount,
            total_price = GREATEST(0, total_price - v_discount),
            remaining_balance = GREATEST(0, remaining_balance - v_discount)
        WHERE id = v_appt.id;

        UPDATE public.client_promo_rewards
        SET status = 'reserved',
            reserved_appointment_id = v_appt.id
        WHERE id = v_rw.id;
      END IF;
    ELSIF p_promotion_id IS NOT NULL THEN
      SELECT * INTO v_promo
      FROM public.promotions
      WHERE id = p_promotion_id
        AND business_id = v_appt.business_id
        AND is_active = true
        AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)
      LIMIT 1;

      IF FOUND AND v_promo.promo_type IN ('discount', 'first_visit') THEN
        IF v_promo.promo_type <> 'first_visit' OR v_completed_count = 0 THEN
          IF v_promo.promo_price IS NOT NULL AND v_promo.promo_price >= 0 AND v_promo.promo_price < v_appt.total_price THEN
            v_discount := v_appt.total_price - v_promo.promo_price;
          ELSIF NULLIF(v_promo.rules_config->>'discount_percent', '') IS NOT NULL THEN
            v_discount := ROUND(v_appt.total_price * GREATEST(0, LEAST(100, (v_promo.rules_config->>'discount_percent')::numeric)) / 100.0);
          ELSIF NULLIF(v_promo.rules_config->>'discount_fixed', '') IS NOT NULL THEN
            v_discount := LEAST(v_appt.total_price, GREATEST(0, (v_promo.rules_config->>'discount_fixed')::numeric));
          END IF;

          IF v_discount > 0 THEN
            UPDATE public.appointments
            SET promotion_id = COALESCE(promotion_id, v_promo.id),
                promo_label = COALESCE(promo_label, v_promo.title),
                promo_discount_amount = v_discount,
                total_price = GREATEST(0, total_price - v_discount),
                remaining_balance = GREATEST(0, remaining_balance - v_discount)
            WHERE id = v_appt.id;
          END IF;
        END IF;
      END IF;
    END IF;
  ELSE
    v_discount := COALESCE(v_appt.promo_discount_amount, 0);
  END IF;

  SELECT * INTO v_appt FROM public.appointments WHERE id = p_appointment_id;
  RETURN jsonb_build_object(
    'ok', true,
    'discount_amount', v_discount,
    'final_total', v_appt.total_price,
    'referral_linked', v_referral_linked
  );
END;
$function$;

-- 5. RLS optimizations (auth_rls_initplan + multiple_permissive_policies)

-- public.business_owners
DROP POLICY IF EXISTS business_owners_select_own ON public.business_owners;
CREATE POLICY business_owners_select_own
  ON public.business_owners
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

-- public.appointments
DROP POLICY IF EXISTS appointments_b2c_select ON public.appointments;
DROP POLICY IF EXISTS appointments_owner_manage ON public.appointments;
DROP POLICY IF EXISTS appointments_select ON public.appointments;
DROP POLICY IF EXISTS appointments_owner_insert ON public.appointments;
DROP POLICY IF EXISTS appointments_owner_update ON public.appointments;
DROP POLICY IF EXISTS appointments_owner_delete ON public.appointments;
CREATE POLICY appointments_select
  ON public.appointments
  FOR SELECT
  TO authenticated
  USING (((select auth.uid()) = user_id) OR public.is_business_member(business_id));
CREATE POLICY appointments_owner_insert
  ON public.appointments
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY appointments_owner_update
  ON public.appointments
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY appointments_owner_delete
  ON public.appointments
  FOR DELETE
  TO authenticated
  USING (public.is_business_member(business_id));

-- public.client_credits
DROP POLICY IF EXISTS client_credits_business_manage ON public.client_credits;
DROP POLICY IF EXISTS client_credits_select_own_or_business ON public.client_credits;
DROP POLICY IF EXISTS client_credits_select ON public.client_credits;
DROP POLICY IF EXISTS client_credits_business_insert ON public.client_credits;
DROP POLICY IF EXISTS client_credits_business_update ON public.client_credits;
DROP POLICY IF EXISTS client_credits_business_delete ON public.client_credits;
CREATE POLICY client_credits_select
  ON public.client_credits
  FOR SELECT
  TO authenticated
  USING (((select auth.uid()) = client_user_id) OR public.is_business_member(business_id));
CREATE POLICY client_credits_business_insert
  ON public.client_credits
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY client_credits_business_update
  ON public.client_credits
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY client_credits_business_delete
  ON public.client_credits
  FOR DELETE
  TO authenticated
  USING (public.is_business_member(business_id));

-- public.notifications
DROP POLICY IF EXISTS notifications_business_select ON public.notifications;
DROP POLICY IF EXISTS notifications_business_update ON public.notifications;
DROP POLICY IF EXISTS notifications_client_select ON public.notifications;
DROP POLICY IF EXISTS notifications_client_update ON public.notifications;
DROP POLICY IF EXISTS notifications_select ON public.notifications;
DROP POLICY IF EXISTS notifications_update ON public.notifications;
CREATE POLICY notifications_select
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (
    (recipient_role = 'business'::text AND business_id IS NOT NULL AND public.is_business_member(business_id))
    OR (recipient_role = 'client'::text AND (select auth.uid()) = recipient_user_id)
  );
CREATE POLICY notifications_update
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (
    (recipient_role = 'business'::text AND business_id IS NOT NULL AND public.is_business_member(business_id))
    OR (recipient_role = 'client'::text AND (select auth.uid()) = recipient_user_id)
  )
  WITH CHECK (
    (recipient_role = 'business'::text AND business_id IS NOT NULL AND public.is_business_member(business_id))
    OR (recipient_role = 'client'::text AND (select auth.uid()) = recipient_user_id)
  );

-- public.platform_saas_payment_submissions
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
        AND bo.user_id = (select auth.uid())
    )
  );

-- public.platform_admins
DROP POLICY IF EXISTS platform_admins_select_own ON public.platform_admins;
CREATE POLICY platform_admins_select_own
  ON public.platform_admins
  FOR SELECT
  TO authenticated
  USING (user_id = (select auth.uid()));

-- public.plan_upgrade_acceptances
DROP POLICY IF EXISTS plan_upgrade_acceptances_owner_insert ON public.plan_upgrade_acceptances;
CREATE POLICY plan_upgrade_acceptances_owner_insert
  ON public.plan_upgrade_acceptances
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_owner(business_id) AND accepted_by_user_id = (select auth.uid()));

-- public.elevate_support_events
DROP POLICY IF EXISTS elevate_support_events_ceo_all ON public.elevate_support_events;
DROP POLICY IF EXISTS elevate_support_events_own_select ON public.elevate_support_events;
DROP POLICY IF EXISTS elevate_support_events_select ON public.elevate_support_events;
DROP POLICY IF EXISTS elevate_support_events_ceo_insert ON public.elevate_support_events;
DROP POLICY IF EXISTS elevate_support_events_ceo_update ON public.elevate_support_events;
DROP POLICY IF EXISTS elevate_support_events_ceo_delete ON public.elevate_support_events;
CREATE POLICY elevate_support_events_select
  ON public.elevate_support_events
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_ceo()
    OR reporter_user_id = (select auth.uid())
    OR (business_id IS NOT NULL AND public.is_business_owner(business_id))
  );
CREATE POLICY elevate_support_events_ceo_insert
  ON public.elevate_support_events
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_platform_ceo());
CREATE POLICY elevate_support_events_ceo_update
  ON public.elevate_support_events
  FOR UPDATE
  TO authenticated
  USING (public.is_platform_ceo())
  WITH CHECK (public.is_platform_ceo());
CREATE POLICY elevate_support_events_ceo_delete
  ON public.elevate_support_events
  FOR DELETE
  TO authenticated
  USING (public.is_platform_ceo());

-- public.push_subscriptions
DROP POLICY IF EXISTS push_subscriptions_own_manage ON public.push_subscriptions;
CREATE POLICY push_subscriptions_own_manage
  ON public.push_subscriptions
  FOR ALL
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK (
    (select auth.uid()) = user_id
    AND (
      (role = 'client'::text AND business_id IS NULL)
      OR (role = 'business'::text AND business_id IS NOT NULL AND public.is_business_member(business_id))
      OR (role = 'ceo'::text AND business_id IS NULL AND public.is_platform_ceo())
    )
  );

-- public.client_referral_codes
DROP POLICY IF EXISTS client_referral_codes_select_policy ON public.client_referral_codes;
CREATE POLICY client_referral_codes_select_policy
  ON public.client_referral_codes
  FOR SELECT
  TO authenticated
  USING ((client_user_id = (select auth.uid())) OR public.is_business_member(business_id));

-- public.promo_referrals
DROP POLICY IF EXISTS promo_referrals_select_policy ON public.promo_referrals;
CREATE POLICY promo_referrals_select_policy
  ON public.promo_referrals
  FOR SELECT
  TO authenticated
  USING ((referrer_user_id = (select auth.uid())) OR (referred_user_id = (select auth.uid())) OR public.is_business_member(business_id));

-- public.client_promo_rewards
DROP POLICY IF EXISTS client_promo_rewards_select_policy ON public.client_promo_rewards;
CREATE POLICY client_promo_rewards_select_policy
  ON public.client_promo_rewards
  FOR SELECT
  TO authenticated
  USING ((client_user_id = (select auth.uid())) OR public.is_business_member(business_id));

-- public.blocked_slots
DROP POLICY IF EXISTS blocked_slots_owner_manage ON public.blocked_slots;
DROP POLICY IF EXISTS blocked_slots_public_select ON public.blocked_slots;
DROP POLICY IF EXISTS blocked_slots_owner_insert ON public.blocked_slots;
DROP POLICY IF EXISTS blocked_slots_owner_update ON public.blocked_slots;
DROP POLICY IF EXISTS blocked_slots_owner_delete ON public.blocked_slots;
CREATE POLICY blocked_slots_public_select
  ON public.blocked_slots
  FOR SELECT
  TO anon, authenticated
  USING (true);
CREATE POLICY blocked_slots_owner_insert
  ON public.blocked_slots
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY blocked_slots_owner_update
  ON public.blocked_slots
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY blocked_slots_owner_delete
  ON public.blocked_slots
  FOR DELETE
  TO authenticated
  USING (public.is_business_member(business_id));

-- public.extra_open_slots
DROP POLICY IF EXISTS extra_open_slots_member_write ON public.extra_open_slots;
DROP POLICY IF EXISTS extra_open_slots_public_select ON public.extra_open_slots;
DROP POLICY IF EXISTS extra_open_slots_member_insert ON public.extra_open_slots;
DROP POLICY IF EXISTS extra_open_slots_member_update ON public.extra_open_slots;
DROP POLICY IF EXISTS extra_open_slots_member_delete ON public.extra_open_slots;
CREATE POLICY extra_open_slots_public_select
  ON public.extra_open_slots
  FOR SELECT
  TO anon, authenticated
  USING (true);
CREATE POLICY extra_open_slots_member_insert
  ON public.extra_open_slots
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY extra_open_slots_member_update
  ON public.extra_open_slots
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY extra_open_slots_member_delete
  ON public.extra_open_slots
  FOR DELETE
  TO authenticated
  USING (public.is_business_member(business_id));

-- public.staff_specialists
DROP POLICY IF EXISTS staff_owner_manage ON public.staff_specialists;
DROP POLICY IF EXISTS staff_public_select ON public.staff_specialists;
DROP POLICY IF EXISTS staff_owner_insert ON public.staff_specialists;
DROP POLICY IF EXISTS staff_owner_update ON public.staff_specialists;
DROP POLICY IF EXISTS staff_owner_delete ON public.staff_specialists;
CREATE POLICY staff_public_select
  ON public.staff_specialists
  FOR SELECT
  TO anon, authenticated
  USING (true);
CREATE POLICY staff_owner_insert
  ON public.staff_specialists
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY staff_owner_update
  ON public.staff_specialists
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY staff_owner_delete
  ON public.staff_specialists
  FOR DELETE
  TO authenticated
  USING (public.is_business_member(business_id));

-- public.businesses (leave businesses_member_update untouched)
DROP POLICY IF EXISTS businesses_public_select ON public.businesses;
DROP POLICY IF EXISTS businesses_member_select ON public.businesses;
DROP POLICY IF EXISTS businesses_anon_select ON public.businesses;
DROP POLICY IF EXISTS businesses_auth_select ON public.businesses;
CREATE POLICY businesses_anon_select
  ON public.businesses
  FOR SELECT
  TO anon
  USING (is_open = true AND archived_at IS NULL AND COALESCE(platform_suspended, false) = false);
CREATE POLICY businesses_auth_select
  ON public.businesses
  FOR SELECT
  TO authenticated
  USING (
    (is_open = true AND archived_at IS NULL AND COALESCE(platform_suspended, false) = false)
    OR public.is_business_member(id)
  );

-- public.promotions
DROP POLICY IF EXISTS promotions_public_select ON public.promotions;
DROP POLICY IF EXISTS promotions_owner_manage ON public.promotions;
DROP POLICY IF EXISTS promotions_anon_select ON public.promotions;
DROP POLICY IF EXISTS promotions_auth_select ON public.promotions;
DROP POLICY IF EXISTS promotions_owner_insert ON public.promotions;
DROP POLICY IF EXISTS promotions_owner_update ON public.promotions;
DROP POLICY IF EXISTS promotions_owner_delete ON public.promotions;
CREATE POLICY promotions_anon_select
  ON public.promotions
  FOR SELECT
  TO anon
  USING (is_active = true);
CREATE POLICY promotions_auth_select
  ON public.promotions
  FOR SELECT
  TO authenticated
  USING (is_active = true OR public.is_business_member(business_id));
CREATE POLICY promotions_owner_insert
  ON public.promotions
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY promotions_owner_update
  ON public.promotions
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY promotions_owner_delete
  ON public.promotions
  FOR DELETE
  TO authenticated
  USING (public.is_business_member(business_id));

-- public.services
DROP POLICY IF EXISTS services_public_select ON public.services;
DROP POLICY IF EXISTS services_owner_manage ON public.services;
DROP POLICY IF EXISTS services_anon_select ON public.services;
DROP POLICY IF EXISTS services_auth_select ON public.services;
DROP POLICY IF EXISTS services_owner_insert ON public.services;
DROP POLICY IF EXISTS services_owner_update ON public.services;
DROP POLICY IF EXISTS services_owner_delete ON public.services;
CREATE POLICY services_anon_select
  ON public.services
  FOR SELECT
  TO anon
  USING (is_active = true);
CREATE POLICY services_auth_select
  ON public.services
  FOR SELECT
  TO authenticated
  USING (is_active = true OR public.is_business_member(business_id));
CREATE POLICY services_owner_insert
  ON public.services
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY services_owner_update
  ON public.services
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY services_owner_delete
  ON public.services
  FOR DELETE
  TO authenticated
  USING (public.is_business_member(business_id));

-- public.waitlist
DROP POLICY IF EXISTS waitlist_owner_manage ON public.waitlist;
DROP POLICY IF EXISTS waitlist_public_insert ON public.waitlist;
DROP POLICY IF EXISTS waitlist_owner_select ON public.waitlist;
DROP POLICY IF EXISTS waitlist_owner_update ON public.waitlist;
DROP POLICY IF EXISTS waitlist_owner_delete ON public.waitlist;
CREATE POLICY waitlist_public_insert
  ON public.waitlist
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    client_name IS NOT NULL
    AND length(trim(client_name)) > 0
    AND client_phone IS NOT NULL
    AND length(trim(client_phone)) > 0
  );
CREATE POLICY waitlist_owner_select
  ON public.waitlist
  FOR SELECT
  TO authenticated
  USING (public.is_business_member(business_id));
CREATE POLICY waitlist_owner_update
  ON public.waitlist
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));
CREATE POLICY waitlist_owner_delete
  ON public.waitlist
  FOR DELETE
  TO authenticated
  USING (public.is_business_member(business_id));

-- 6. Covering indexes for all 19 unindexed foreign keys
CREATE INDEX IF NOT EXISTS idx_appointments_applied_reward_id
  ON public.appointments(applied_reward_id);
CREATE INDEX IF NOT EXISTS idx_appointments_promotion_id
  ON public.appointments(promotion_id);
CREATE INDEX IF NOT EXISTS idx_business_owner_invitations_business_id
  ON public.business_owner_invitations(business_id);
CREATE INDEX IF NOT EXISTS idx_businesses_location_verified_by
  ON public.businesses(location_verified_by);
CREATE INDEX IF NOT EXISTS idx_client_profiles_user_id
  ON public.client_profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_client_promo_rewards_promotion_id
  ON public.client_promo_rewards(promotion_id);
CREATE INDEX IF NOT EXISTS idx_client_promo_rewards_reserved_appointment_id
  ON public.client_promo_rewards(reserved_appointment_id);
CREATE INDEX IF NOT EXISTS idx_client_referral_codes_promotion_id
  ON public.client_referral_codes(promotion_id);
CREATE INDEX IF NOT EXISTS idx_compliance_logs_completed_by_staff_id
  ON public.compliance_logs(completed_by_staff_id);
CREATE INDEX IF NOT EXISTS idx_elevate_support_events_business_id
  ON public.elevate_support_events(business_id);
CREATE INDEX IF NOT EXISTS idx_elevate_support_events_reporter_user_id
  ON public.elevate_support_events(reporter_user_id);
CREATE INDEX IF NOT EXISTS idx_extra_open_slots_specialist_id
  ON public.extra_open_slots(specialist_id);
CREATE INDEX IF NOT EXISTS idx_plan_upgrade_acceptances_accepted_by_user_id
  ON public.plan_upgrade_acceptances(accepted_by_user_id);
CREATE INDEX IF NOT EXISTS idx_platform_saas_pay_sub_approved_payment_id
  ON public.platform_saas_payment_submissions(approved_payment_id);
CREATE INDEX IF NOT EXISTS idx_platform_saas_pay_sub_reviewed_by
  ON public.platform_saas_payment_submissions(reviewed_by);
CREATE INDEX IF NOT EXISTS idx_platform_saas_pay_sub_submitted_by
  ON public.platform_saas_payment_submissions(submitted_by);
CREATE INDEX IF NOT EXISTS idx_promo_referrals_promotion_id
  ON public.promo_referrals(promotion_id);
CREATE INDEX IF NOT EXISTS idx_promo_referrals_referral_code_id
  ON public.promo_referrals(referral_code_id);
CREATE INDEX IF NOT EXISTS idx_promo_referrals_referred_appointment_id
  ON public.promo_referrals(referred_appointment_id);
