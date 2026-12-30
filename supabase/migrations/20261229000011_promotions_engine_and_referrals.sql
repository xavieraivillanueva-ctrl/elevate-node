-- Migration: 20261229000011_promotions_engine_and_referrals.sql
-- Purpose: Bloque 1 Promotions Engine (5 templates), viral referral codes,
--          promo rewards wallet, anti-fraud attribution, and automatic trigger
--          on appointment completion/cancellation/no_show.

-- 1. Extend public.promotions
ALTER TABLE public.promotions
  ADD COLUMN IF NOT EXISTS promo_type TEXT NOT NULL DEFAULT 'discount';

DO $$
BEGIN
  ALTER TABLE public.promotions DROP CONSTRAINT IF EXISTS promotions_promo_type_check;
  ALTER TABLE public.promotions
    ADD CONSTRAINT promotions_promo_type_check
    CHECK (promo_type IN ('discount', 'referral', 'birthday', 'loyalty', 'first_visit'));
END $$;

ALTER TABLE public.promotions
  ADD COLUMN IF NOT EXISTS rules_config JSONB NOT NULL DEFAULT '{}'::jsonb;

GRANT SELECT (promo_type, rules_config) ON public.promotions TO anon, authenticated;

-- 2. Normalized tables with RLS
CREATE TABLE IF NOT EXISTS public.client_referral_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  promotion_id uuid REFERENCES public.promotions(id) ON DELETE SET NULL,
  client_user_id uuid NOT NULL,
  client_phone text,
  client_name text,
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_client_referral_codes_unique_owner
  ON public.client_referral_codes (
    business_id,
    COALESCE(promotion_id, '00000000-0000-0000-0000-000000000000'::uuid),
    client_user_id
  );

ALTER TABLE public.client_referral_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_referral_codes_select_policy ON public.client_referral_codes;
CREATE POLICY client_referral_codes_select_policy
  ON public.client_referral_codes
  FOR SELECT
  TO authenticated
  USING (
    client_user_id = auth.uid()
    OR public.is_business_member(business_id)
  );

CREATE TABLE IF NOT EXISTS public.promo_referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  promotion_id uuid REFERENCES public.promotions(id) ON DELETE SET NULL,
  referral_code_id uuid NOT NULL REFERENCES public.client_referral_codes(id) ON DELETE CASCADE,
  referrer_user_id uuid NOT NULL,
  referrer_phone text,
  referred_user_id uuid,
  referred_phone text,
  referred_name text,
  referred_appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'booked', 'qualified', 'rejected')),
  qualified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_referrals_unique_referred_user
  ON public.promo_referrals (business_id, referred_user_id)
  WHERE referred_user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_referrals_unique_referred_phone
  ON public.promo_referrals (business_id, referred_phone)
  WHERE referred_phone IS NOT NULL AND length(referred_phone) >= 10;

CREATE INDEX IF NOT EXISTS idx_promo_referrals_referrer
  ON public.promo_referrals (business_id, referrer_user_id, status);

ALTER TABLE public.promo_referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS promo_referrals_select_policy ON public.promo_referrals;
CREATE POLICY promo_referrals_select_policy
  ON public.promo_referrals
  FOR SELECT
  TO authenticated
  USING (
    referrer_user_id = auth.uid()
    OR referred_user_id = auth.uid()
    OR public.is_business_member(business_id)
  );

CREATE TABLE IF NOT EXISTS public.client_promo_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  promotion_id uuid REFERENCES public.promotions(id) ON DELETE SET NULL,
  client_user_id uuid,
  client_phone text,
  reward_title text NOT NULL,
  reward_type text NOT NULL DEFAULT 'free_service' CHECK (reward_type IN ('free_service', 'percent', 'fixed')),
  reward_value numeric NOT NULL DEFAULT 100,
  applicable_service_ids uuid[],
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'redeemed', 'expired')),
  reserved_appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  redeemed_at timestamptz,
  expires_at timestamptz,
  source_type text NOT NULL DEFAULT 'referral',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_client_promo_rewards_owner
  ON public.client_promo_rewards (business_id, client_user_id, status);

ALTER TABLE public.client_promo_rewards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_promo_rewards_select_policy ON public.client_promo_rewards;
CREATE POLICY client_promo_rewards_select_policy
  ON public.client_promo_rewards
  FOR SELECT
  TO authenticated
  USING (
    client_user_id = auth.uid()
    OR public.is_business_member(business_id)
  );

-- 3. Extend public.appointments
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS applied_reward_id uuid REFERENCES public.client_promo_rewards(id) ON DELETE SET NULL;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS promo_discount_amount numeric NOT NULL DEFAULT 0;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS referral_code_used text;

GRANT SELECT (applied_reward_id, promo_discount_amount, referral_code_used) ON public.appointments TO authenticated;

-- Helper: clean 10-digit Mexican phone
CREATE OR REPLACE FUNCTION public.promo_clean_phone(p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits text := regexp_replace(COALESCE(p_raw, ''), '\D', '', 'g');
BEGIN
  IF length(v_digits) >= 10 THEN
    RETURN right(v_digits, 10);
  END IF;
  RETURN NULLIF(v_digits, '');
END;
$$;

-- 4. RPC: get_or_create_client_referral_code
CREATE OR REPLACE FUNCTION public.get_or_create_client_referral_code(
  p_business_id uuid,
  p_promotion_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_biz RECORD;
  v_promo RECORD;
  v_code_row public.client_referral_codes%ROWTYPE;
  v_prefix text;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_candidate text;
  v_i int;
  v_tries int := 0;
  v_client_name text;
  v_client_phone text;
  v_required int := 3;
  v_reward_label text := 'Retoque o aplicación gratis';
  v_friend_benefit text := NULL;
  v_qualified_count int := 0;
  v_pending_count int := 0;
  v_referrals jsonb := '[]'::jsonb;
  v_rewards jsonb := '[]'::jsonb;
  v_effective_promo_id uuid := p_promotion_id;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Inicia sesión para obtener tu código de referida.');
  END IF;

  SELECT id, name, slug INTO v_biz FROM public.businesses WHERE id = p_business_id LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Negocio no encontrado.');
  END IF;

  IF v_effective_promo_id IS NULL THEN
    SELECT id INTO v_effective_promo_id
    FROM public.promotions
    WHERE business_id = p_business_id AND is_active = true AND promo_type = 'referral'
    ORDER BY sort_order ASC, created_at DESC
    LIMIT 1;
  END IF;

  IF v_effective_promo_id IS NOT NULL THEN
    SELECT * INTO v_promo FROM public.promotions WHERE id = v_effective_promo_id AND business_id = p_business_id LIMIT 1;
    IF FOUND THEN
      v_required := GREATEST(1, COALESCE(NULLIF(v_promo.rules_config->>'required_referrals', '')::int, 3));
      v_reward_label := COALESCE(NULLIF(trim(v_promo.title), ''), 'Premio por referidas');
      v_friend_benefit := NULLIF(trim(COALESCE(v_promo.rules_config->>'friend_benefit_label', '')), '');
    END IF;
  END IF;

  SELECT cp.client_name, cp.client_phone
  INTO v_client_name, v_client_phone
  FROM public.client_profiles cp
  WHERE cp.business_id = p_business_id AND cp.user_id = v_uid
  ORDER BY cp.updated_at DESC
  LIMIT 1;

  IF v_client_name IS NULL OR v_client_phone IS NULL THEN
    SELECT
      COALESCE(v_client_name, NULLIF(trim(COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''), split_part(COALESCE(u.email, ''), '@', 1)),
      COALESCE(v_client_phone, public.promo_clean_phone(COALESCE(u.raw_user_meta_data->>'phone', u.phone)))
    INTO v_client_name, v_client_phone
    FROM auth.users u
    WHERE u.id = v_uid
    LIMIT 1;
  END IF;

  v_client_phone := public.promo_clean_phone(v_client_phone);

  SELECT * INTO v_code_row
  FROM public.client_referral_codes
  WHERE business_id = p_business_id
    AND COALESCE(promotion_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(v_effective_promo_id, '00000000-0000-0000-0000-000000000000'::uuid)
    AND client_user_id = v_uid
  LIMIT 1;

  IF NOT FOUND THEN
    v_prefix := upper(left(regexp_replace(COALESCE(v_biz.slug, v_biz.name, 'ELEV'), '[^a-zA-Z0-9]', '', 'g'), 4));
    IF length(v_prefix) < 2 THEN
      v_prefix := 'PROM';
    END IF;
    LOOP
      v_tries := v_tries + 1;
      v_candidate := v_prefix || '-';
      FOR v_i IN 1..4 LOOP
        v_candidate := v_candidate || substr(v_chars, floor(random() * length(v_chars) + 1)::int, 1);
      END LOOP;
      BEGIN
        INSERT INTO public.client_referral_codes (
          business_id, promotion_id, client_user_id, client_phone, client_name, code
        ) VALUES (
          p_business_id, v_effective_promo_id, v_uid, v_client_phone, COALESCE(v_client_name, 'Clienta'), v_candidate
        )
        RETURNING * INTO v_code_row;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        IF v_tries >= 12 THEN
          SELECT * INTO v_code_row
          FROM public.client_referral_codes
          WHERE business_id = p_business_id
            AND COALESCE(promotion_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(v_effective_promo_id, '00000000-0000-0000-0000-000000000000'::uuid)
            AND client_user_id = v_uid
          LIMIT 1;
          EXIT WHEN FOUND;
          RETURN jsonb_build_object('ok', false, 'error', 'No se pudo generar el código, intenta de nuevo.');
        END IF;
      END;
    END LOOP;
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE status = 'qualified')::int,
    COUNT(*) FILTER (WHERE status IN ('registered', 'booked'))::int
  INTO v_qualified_count, v_pending_count
  FROM public.promo_referrals
  WHERE referral_code_id = v_code_row.id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'referred_name', COALESCE(NULLIF(trim(r.referred_name), ''), 'Amiga invitada'),
    'status', r.status,
    'created_at', r.created_at,
    'qualified_at', r.qualified_at
  ) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_referrals
  FROM public.promo_referrals r
  WHERE r.referral_code_id = v_code_row.id;

  UPDATE public.client_promo_rewards
  SET status = 'expired'
  WHERE business_id = p_business_id
    AND client_user_id = v_uid
    AND status = 'available'
    AND expires_at IS NOT NULL
    AND expires_at < NOW();

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', rw.id,
    'reward_title', rw.reward_title,
    'reward_type', rw.reward_type,
    'reward_value', rw.reward_value,
    'applicable_service_ids', rw.applicable_service_ids,
    'status', rw.status,
    'expires_at', rw.expires_at,
    'source_type', rw.source_type
  ) ORDER BY rw.created_at DESC), '[]'::jsonb)
  INTO v_rewards
  FROM public.client_promo_rewards rw
  WHERE rw.business_id = p_business_id
    AND rw.client_user_id = v_uid
    AND rw.status = 'available';

  RETURN jsonb_build_object(
    'ok', true,
    'code', v_code_row.code,
    'referral_code_id', v_code_row.id,
    'promotion_id', v_effective_promo_id,
    'required_referrals', v_required,
    'qualified_count', v_qualified_count,
    'pending_count', v_pending_count,
    'cycle_progress', (v_qualified_count % v_required),
    'reward_label', v_reward_label,
    'friend_benefit_label', v_friend_benefit,
    'referrals', v_referrals,
    'available_rewards', v_rewards
  );
END;
$$;

-- 5. RPC: claim_referral_code
CREATE OR REPLACE FUNCTION public.claim_referral_code(
  p_business_id uuid,
  p_code text,
  p_client_phone text DEFAULT NULL,
  p_client_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_code text := upper(trim(COALESCE(p_code, '')));
  v_phone text := public.promo_clean_phone(p_client_phone);
  v_name text := NULLIF(trim(COALESCE(p_client_name, '')), '');
  v_code_row public.client_referral_codes%ROWTYPE;
  v_existing public.promo_referrals%ROWTYPE;
  v_completed_count int := 0;
  v_friend_benefit text := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Inicia sesión para registrar el código.');
  END IF;
  IF v_clean_code = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Código vacío.');
  END IF;

  SELECT * INTO v_code_row
  FROM public.client_referral_codes
  WHERE business_id = p_business_id AND upper(code) = v_clean_code
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Código de referida no encontrado en este negocio.');
  END IF;

  IF v_phone IS NULL OR v_name IS NULL THEN
    SELECT
      COALESCE(v_phone, public.promo_clean_phone(cp.client_phone)),
      COALESCE(v_name, NULLIF(trim(cp.client_name), ''))
    INTO v_phone, v_name
    FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id AND cp.user_id = v_uid
    LIMIT 1;
  END IF;

  IF v_phone IS NULL OR v_name IS NULL THEN
    SELECT
      COALESCE(v_phone, public.promo_clean_phone(COALESCE(u.raw_user_meta_data->>'phone', u.phone))),
      COALESCE(v_name, NULLIF(trim(COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')), ''))
    INTO v_phone, v_name
    FROM auth.users u
    WHERE u.id = v_uid
    LIMIT 1;
  END IF;

  -- Anti-fraud: no self-referral
  IF v_code_row.client_user_id = v_uid
     OR (v_phone IS NOT NULL AND v_code_row.client_phone IS NOT NULL AND v_phone = public.promo_clean_phone(v_code_row.client_phone)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No puedes usar tu propio código de referida.');
  END IF;

  -- Anti-fraud: only new clients
  SELECT COUNT(*)::int INTO v_completed_count
  FROM public.appointments a
  WHERE a.business_id = p_business_id
    AND a.status = 'completada'
    AND (
      a.user_id = v_uid
      OR (v_phone IS NOT NULL AND public.promo_clean_phone(a.client_phone) = v_phone)
    );

  IF v_completed_count > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'only_new_clients');
  END IF;

  IF v_code_row.promotion_id IS NOT NULL THEN
    SELECT NULLIF(trim(COALESCE(rules_config->>'friend_benefit_label', '')), '')
    INTO v_friend_benefit
    FROM public.promotions
    WHERE id = v_code_row.promotion_id
    LIMIT 1;
  END IF;

  -- Check if already attributed
  SELECT * INTO v_existing
  FROM public.promo_referrals
  WHERE business_id = p_business_id
    AND (
      referred_user_id = v_uid
      OR (v_phone IS NOT NULL AND referred_phone = v_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_attributed', true,
      'code', v_code_row.code,
      'referrer_name', COALESCE(v_code_row.client_name, 'Tu amiga'),
      'promotion_id', v_code_row.promotion_id,
      'friend_benefit_label', v_friend_benefit
    );
  END IF;

  INSERT INTO public.promo_referrals (
    business_id, promotion_id, referral_code_id, referrer_user_id, referrer_phone,
    referred_user_id, referred_phone, referred_name, status
  ) VALUES (
    p_business_id, v_code_row.promotion_id, v_code_row.id, v_code_row.client_user_id, v_code_row.client_phone,
    v_uid, v_phone, COALESCE(v_name, 'Clienta invitada'), 'registered'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_attributed', false,
    'code', v_code_row.code,
    'referrer_name', COALESCE(v_code_row.client_name, 'Tu amiga'),
    'promotion_id', v_code_row.promotion_id,
    'friend_benefit_label', v_friend_benefit
  );
END;
$$;

-- 6. RPC: get_client_promo_wallet
CREATE OR REPLACE FUNCTION public.get_client_promo_wallet(
  p_business_id uuid,
  p_client_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_phone text := public.promo_clean_phone(p_client_phone);
  v_completed_visits int := 0;
  v_rewards jsonb := '[]'::jsonb;
  v_pending_ref jsonb := NULL;
  v_loyalty jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sesión requerida.');
  END IF;

  IF v_phone IS NULL THEN
    SELECT public.promo_clean_phone(cp.client_phone)
    INTO v_phone
    FROM public.client_profiles cp
    WHERE cp.business_id = p_business_id AND cp.user_id = v_uid
    LIMIT 1;
  END IF;

  UPDATE public.client_promo_rewards
  SET status = 'expired'
  WHERE business_id = p_business_id
    AND client_user_id = v_uid
    AND status = 'available'
    AND expires_at IS NOT NULL
    AND expires_at < NOW();

  SELECT COUNT(*)::int INTO v_completed_visits
  FROM public.appointments a
  WHERE a.business_id = p_business_id
    AND a.status = 'completada'
    AND (
      a.user_id = v_uid
      OR (v_phone IS NOT NULL AND public.promo_clean_phone(a.client_phone) = v_phone)
    );

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', rw.id,
    'promotion_id', rw.promotion_id,
    'reward_title', rw.reward_title,
    'reward_type', rw.reward_type,
    'reward_value', rw.reward_value,
    'applicable_service_ids', rw.applicable_service_ids,
    'status', rw.status,
    'expires_at', rw.expires_at,
    'source_type', rw.source_type
  ) ORDER BY rw.created_at DESC), '[]'::jsonb)
  INTO v_rewards
  FROM public.client_promo_rewards rw
  WHERE rw.business_id = p_business_id
    AND rw.client_user_id = v_uid
    AND rw.status = 'available';

  SELECT jsonb_build_object(
    'code', c.code,
    'referrer_name', COALESCE(c.client_name, 'Tu amiga'),
    'status', r.status,
    'promotion_id', r.promotion_id
  )
  INTO v_pending_ref
  FROM public.promo_referrals r
  JOIN public.client_referral_codes c ON c.id = r.referral_code_id
  WHERE r.business_id = p_business_id
    AND r.status IN ('registered', 'booked')
    AND (r.referred_user_id = v_uid OR (v_phone IS NOT NULL AND r.referred_phone = v_phone))
  ORDER BY r.created_at DESC
  LIMIT 1;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'promotion_id', p.id,
    'title', p.title,
    'required_visits', GREATEST(1, COALESCE(NULLIF(p.rules_config->>'required_visits', '')::int, 5)),
    'completed_visits', v_completed_visits,
    'cycle_progress', (v_completed_visits % GREATEST(1, COALESCE(NULLIF(p.rules_config->>'required_visits', '')::int, 5)))
  ) ORDER BY p.sort_order ASC, p.created_at DESC), '[]'::jsonb)
  INTO v_loyalty
  FROM public.promotions p
  WHERE p.business_id = p_business_id
    AND p.is_active = true
    AND p.promo_type = 'loyalty';

  RETURN jsonb_build_object(
    'ok', true,
    'is_new_client', (v_completed_visits = 0),
    'completed_visits', v_completed_visits,
    'available_rewards', v_rewards,
    'pending_referral', v_pending_ref,
    'loyalty_progress', v_loyalty
  );
END;
$$;

-- 7. RPC: apply_appointment_promo_or_referral
CREATE OR REPLACE FUNCTION public.apply_appointment_promo_or_referral(
  p_appointment_id uuid,
  p_referral_code text DEFAULT NULL,
  p_reward_id uuid DEFAULT NULL,
  p_promotion_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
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
    OR (v_uid IS NOT NULL AND v_appt.user_id IS NULL)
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

  -- Referral link (explicit code OR existing registered referral)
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
    SELECT r.*, c.code AS ref_code
    INTO v_ref_row
    FROM public.promo_referrals r
    JOIN public.client_referral_codes c ON c.id = r.referral_code_id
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

  -- Reward redemption reservation
  IF p_reward_id IS NOT NULL THEN
    SELECT * INTO v_rw
    FROM public.client_promo_rewards
    WHERE id = p_reward_id AND business_id = v_appt.business_id
    LIMIT 1;

    IF FOUND
       AND v_rw.status = 'available'
       AND (v_rw.expires_at IS NULL OR v_rw.expires_at >= NOW())
       AND (v_rw.client_user_id = COALESCE(v_appt.user_id, v_uid) OR public.is_business_member(v_appt.business_id))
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
    -- Direct promo (discount / first_visit)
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

  SELECT * INTO v_appt FROM public.appointments WHERE id = p_appointment_id;
  RETURN jsonb_build_object(
    'ok', true,
    'discount_amount', v_discount,
    'final_total', v_appt.total_price,
    'referral_linked', v_referral_linked
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_or_create_client_referral_code(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_referral_code(uuid, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_client_promo_wallet(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.apply_appointment_promo_or_referral(uuid, text, uuid, uuid) TO authenticated, service_role;

-- 8. Automatic trigger on appointment status changes
CREATE OR REPLACE FUNCTION public.process_promo_on_appointment_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_phone text;
  v_prior_completed int := 0;
  v_total_completed int := 0;
  v_ref public.promo_referrals%ROWTYPE;
  v_promo public.promotions%ROWTYPE;
  v_required int := 3;
  v_qualified_count int := 0;
  v_issued_count int := 0;
  v_reward_type text := 'free_service';
  v_reward_value numeric := 100;
  v_reward_title text;
  v_expiry_days int := 60;
  v_service_ids uuid[];
  v_loyalty_promo RECORD;
  v_req_visits int;
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  v_phone := public.promo_clean_phone(NEW.client_phone);

  -- Case A: Appointment completed
  IF NEW.status = 'completada' AND OLD.status <> 'completada' THEN
    -- Redeem reserved reward
    IF NEW.applied_reward_id IS NOT NULL THEN
      UPDATE public.client_promo_rewards
      SET status = 'redeemed', redeemed_at = NOW()
      WHERE id = NEW.applied_reward_id AND status IN ('available', 'reserved');
    END IF;

    -- Count prior completed visits (excluding this one)
    SELECT COUNT(*)::int INTO v_prior_completed
    FROM public.appointments a
    WHERE a.business_id = NEW.business_id
      AND a.status = 'completada'
      AND a.id <> NEW.id
      AND (
        (NEW.user_id IS NOT NULL AND a.user_id = NEW.user_id)
        OR (v_phone IS NOT NULL AND public.promo_clean_phone(a.client_phone) = v_phone)
      );

    -- Qualify referral ONLY on referred client's first completed visit
    IF v_prior_completed = 0 THEN
      SELECT * INTO v_ref
      FROM public.promo_referrals r
      WHERE r.business_id = NEW.business_id
        AND r.status IN ('registered', 'booked')
        AND (
          r.referred_appointment_id = NEW.id
          OR (NEW.user_id IS NOT NULL AND r.referred_user_id = NEW.user_id)
          OR (v_phone IS NOT NULL AND r.referred_phone = v_phone)
        )
      ORDER BY r.created_at ASC
      LIMIT 1;

      IF FOUND THEN
        UPDATE public.promo_referrals
        SET status = 'qualified',
            qualified_at = NOW(),
            referred_appointment_id = NEW.id
        WHERE id = v_ref.id;

        IF v_ref.promotion_id IS NOT NULL THEN
          SELECT * INTO v_promo FROM public.promotions WHERE id = v_ref.promotion_id LIMIT 1;
        ELSE
          SELECT * INTO v_promo
          FROM public.promotions
          WHERE business_id = NEW.business_id AND is_active = true AND promo_type = 'referral'
          ORDER BY sort_order ASC, created_at DESC
          LIMIT 1;
        END IF;

        v_required := GREATEST(1, COALESCE(NULLIF(v_promo.rules_config->>'required_referrals', '')::int, 3));
        v_reward_type := COALESCE(NULLIF(v_promo.rules_config->>'reward_type', ''), 'free_service');
        IF v_reward_type NOT IN ('free_service', 'percent', 'fixed') THEN
          v_reward_type := 'free_service';
        END IF;
        v_reward_value := COALESCE(NULLIF(v_promo.rules_config->>'reward_value', '')::numeric, 100);
        v_expiry_days := COALESCE(NULLIF(v_promo.rules_config->>'reward_expiry_days', '')::int, 60);
        v_reward_title := COALESCE(NULLIF(trim(v_promo.title), ''), 'Premio por referidas');

        IF v_promo.rules_config ? 'reward_service_ids' AND jsonb_typeof(v_promo.rules_config->'reward_service_ids') = 'array' THEN
          SELECT array_agg(val::uuid) INTO v_service_ids
          FROM jsonb_array_elements_text(v_promo.rules_config->'reward_service_ids') AS val
          WHERE val ~ '^[0-9a-fA-F-]{36}$';
        END IF;

        SELECT COUNT(*)::int INTO v_qualified_count
        FROM public.promo_referrals
        WHERE referral_code_id = v_ref.referral_code_id AND status = 'qualified';

        SELECT COUNT(*)::int INTO v_issued_count
        FROM public.client_promo_rewards
        WHERE business_id = NEW.business_id
          AND client_user_id = v_ref.referrer_user_id
          AND source_type = 'referral'
          AND COALESCE(promotion_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(v_ref.promotion_id, '00000000-0000-0000-0000-000000000000'::uuid);

        IF v_qualified_count >= ((v_issued_count + 1) * v_required) THEN
          INSERT INTO public.client_promo_rewards (
            business_id, promotion_id, client_user_id, client_phone,
            reward_title, reward_type, reward_value, applicable_service_ids,
            status, expires_at, source_type
          ) VALUES (
            NEW.business_id, v_ref.promotion_id, v_ref.referrer_user_id, v_ref.referrer_phone,
            v_reward_title, v_reward_type, v_reward_value, v_service_ids,
            'available', NOW() + make_interval(days => GREATEST(7, v_expiry_days)), 'referral'
          );

          INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id,
            type, title, body, action_url, is_read
          ) VALUES (
            v_ref.referrer_user_id, v_ref.referrer_phone, 'client', NEW.business_id, NEW.id,
            'new_booking',
            '¡Desbloqueaste tu premio por referidas!',
            format('Completaste %s amigas recomendadas. Ya puedes aplicar "%s" en tu próxima reserva.', v_required, v_reward_title),
            '/',
            false
          );

          INSERT INTO public.notifications (
            recipient_role, business_id, appointment_id,
            type, title, body, action_url, is_read
          ) VALUES (
            'business', NEW.business_id, NEW.id,
            'new_booking',
            'Premio de referidas desbloqueado',
            format('Una clienta completó %s/%s referidas y desbloqueó "%s".', v_required, v_required, v_reward_title),
            '/?section=agenda',
            false
          );
        END IF;
      END IF;
    END IF;

    -- Loyalty stamps check
    v_total_completed := v_prior_completed + 1;
    IF NEW.user_id IS NOT NULL THEN
      FOR v_loyalty_promo IN
        SELECT * FROM public.promotions
        WHERE business_id = NEW.business_id AND is_active = true AND promo_type = 'loyalty'
      LOOP
        v_req_visits := GREATEST(1, COALESCE(NULLIF(v_loyalty_promo.rules_config->>'required_visits', '')::int, 5));
        IF v_total_completed > 0 AND (v_total_completed % v_req_visits) = 0 THEN
          v_reward_type := COALESCE(NULLIF(v_loyalty_promo.rules_config->>'reward_type', ''), 'free_service');
          IF v_reward_type NOT IN ('free_service', 'percent', 'fixed') THEN
            v_reward_type := 'free_service';
          END IF;
          v_reward_value := COALESCE(NULLIF(v_loyalty_promo.rules_config->>'reward_value', '')::numeric, 100);
          v_expiry_days := COALESCE(NULLIF(v_loyalty_promo.rules_config->>'reward_expiry_days', '')::int, 60);

          INSERT INTO public.client_promo_rewards (
            business_id, promotion_id, client_user_id, client_phone,
            reward_title, reward_type, reward_value, status, expires_at, source_type
          ) VALUES (
            NEW.business_id, v_loyalty_promo.id, NEW.user_id, v_phone,
            v_loyalty_promo.title, v_reward_type, v_reward_value, 'available',
            NOW() + make_interval(days => GREATEST(7, v_expiry_days)), 'loyalty'
          );

          INSERT INTO public.notifications (
            recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id,
            type, title, body, action_url, is_read
          ) VALUES (
            NEW.user_id, v_phone, 'client', NEW.business_id, NEW.id,
            'new_booking',
            '¡Premio de lealtad desbloqueado!',
            format('Completaste %s visitas. Ya puedes usar "%s" en tu siguiente cita.', v_total_completed, v_loyalty_promo.title),
            '/',
            false
          );
        END IF;
      END LOOP;
    END IF;
  END IF;

  -- Case B: Cancelled or no_show -> restore reserved reward and unlink booked referral
  IF NEW.status IN ('cancelada', 'no_show') AND OLD.status NOT IN ('cancelada', 'no_show') THEN
    IF NEW.applied_reward_id IS NOT NULL THEN
      UPDATE public.client_promo_rewards
      SET status = 'available', reserved_appointment_id = NULL
      WHERE id = NEW.applied_reward_id AND status = 'reserved';
    END IF;

    UPDATE public.promo_referrals
    SET status = 'registered', referred_appointment_id = NULL
    WHERE referred_appointment_id = NEW.id AND status = 'booked';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_process_promo_on_appointment_status ON public.appointments;
CREATE TRIGGER trg_process_promo_on_appointment_status
  AFTER UPDATE OF status ON public.appointments
  FOR EACH ROW
  EXECUTE FUNCTION public.process_promo_on_appointment_status();
