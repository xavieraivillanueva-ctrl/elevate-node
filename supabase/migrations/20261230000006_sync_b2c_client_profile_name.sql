-- ============================================================================
-- Migration: 20261230000006_sync_b2c_client_profile_name.sql
-- Purpose:
--   1. RPC public.sync_my_b2c_profile(p_full_name, p_phone) for authenticated
--      B2C users to propagate profile name/phone changes across all partner
--      B2B records (client_profiles, appointments, client_referral_codes, waitlist).
--   2. Trigger on auth.users (AFTER UPDATE OF raw_user_meta_data) so any future
--      auth.updateUser({ data: { full_name, phone } }) automatically propagates.
--   3. One-time backfill aligning auth.users.raw_user_meta_data.name and stale
--      client_profiles/appointments/client_referral_codes to full_name.
-- ============================================================================

-- ── A. RPC public.sync_my_b2c_profile ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.sync_my_b2c_profile(
  p_full_name TEXT,
  p_phone TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name TEXT;
  v_digits TEXT;
  v_phone TEXT;
  v_email TEXT;
  v_profiles INT := 0;
  v_appts INT := 0;
  v_refs INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unauthenticated');
  END IF;

  v_name := left(NULLIF(trim(COALESCE(p_full_name, '')), ''), 120);
  IF v_name IS NULL OR length(v_name) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_name');
  END IF;

  v_digits := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  v_phone := CASE WHEN length(v_digits) >= 10 THEN right(v_digits, 10) ELSE NULL END;

  SELECT lower(NULLIF(trim(COALESCE(u.email, '')), ''))
  INTO v_email
  FROM auth.users u
  WHERE u.id = v_uid;

  -- Update client_profiles name & link user_id
  UPDATE public.client_profiles cp
  SET client_name = v_name,
      user_id = COALESCE(cp.user_id, v_uid),
      updated_at = NOW()
  WHERE (
      cp.user_id = v_uid
      OR (v_email IS NOT NULL AND lower(trim(COALESCE(cp.client_email, ''))) = v_email)
    )
    AND (cp.client_name IS DISTINCT FROM v_name OR cp.user_id IS NULL);
  GET DIAGNOSTICS v_profiles = ROW_COUNT;

  -- Safely update phone when provided and no collision with UNIQUE(business_id, client_phone)
  IF v_phone IS NOT NULL THEN
    UPDATE public.client_profiles cp
    SET client_phone = v_phone,
        updated_at = NOW()
    WHERE (
        cp.user_id = v_uid
        OR (v_email IS NOT NULL AND lower(trim(COALESCE(cp.client_email, ''))) = v_email)
      )
      AND cp.client_phone IS DISTINCT FROM v_phone
      AND NOT EXISTS (
        SELECT 1
        FROM public.client_profiles cp2
        WHERE cp2.business_id = cp.business_id
          AND cp2.client_phone = v_phone
          AND cp2.id <> cp.id
      );
  END IF;

  -- Update appointments name (and placeholder/empty phone)
  UPDATE public.appointments a
  SET client_name = v_name,
      client_phone = CASE
        WHEN v_phone IS NOT NULL AND (NULLIF(trim(COALESCE(a.client_phone, '')), '') IS NULL OR a.client_phone LIKE 'cuenta:%')
          THEN v_phone
        ELSE a.client_phone
      END
  WHERE (
      a.user_id = v_uid
      OR (v_email IS NOT NULL AND lower(trim(COALESCE(a.client_email, ''))) = v_email)
    )
    AND (
      a.client_name IS DISTINCT FROM v_name
      OR (v_phone IS NOT NULL AND (NULLIF(trim(COALESCE(a.client_phone, '')), '') IS NULL OR a.client_phone LIKE 'cuenta:%'))
    );
  GET DIAGNOSTICS v_appts = ROW_COUNT;

  -- Update referral codes owned by this user
  UPDATE public.client_referral_codes crc
  SET client_name = v_name
  WHERE crc.client_user_id = v_uid
    AND crc.client_name IS DISTINCT FROM v_name;
  GET DIAGNOSTICS v_refs = ROW_COUNT;

  -- Update waitlist entries matching user's 10-digit phone
  IF v_phone IS NOT NULL THEN
    UPDATE public.waitlist w
    SET client_name = v_name
    WHERE right(regexp_replace(COALESCE(w.client_phone, ''), '\D', '', 'g'), 10) = v_phone
      AND w.client_name IS DISTINCT FROM v_name;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'updated_profiles', v_profiles,
    'updated_appointments', v_appts,
    'updated_referrals', v_refs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_my_b2c_profile(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_my_b2c_profile(TEXT, TEXT) TO authenticated;

-- ── B. Trigger on auth.users for automatic propagation ──────────────────────
CREATE OR REPLACE FUNCTION public.handle_auth_user_profile_updated()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new_name TEXT;
  v_old_name TEXT;
  v_new_digits TEXT;
  v_old_digits TEXT;
  v_new_phone TEXT;
  v_old_phone TEXT;
  v_email TEXT;
BEGIN
  BEGIN
    v_new_name := left(NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), ''), 120);
    v_old_name := left(NULLIF(trim(COALESCE(OLD.raw_user_meta_data->>'full_name', '')), ''), 120);

    v_new_digits := regexp_replace(COALESCE(NEW.raw_user_meta_data->>'phone', ''), '\D', '', 'g');
    v_old_digits := regexp_replace(COALESCE(OLD.raw_user_meta_data->>'phone', ''), '\D', '', 'g');
    v_new_phone := CASE WHEN length(v_new_digits) >= 10 THEN right(v_new_digits, 10) ELSE NULL END;
    v_old_phone := CASE WHEN length(v_old_digits) >= 10 THEN right(v_old_digits, 10) ELSE NULL END;

    IF (v_new_name IS NULL OR length(v_new_name) < 2 OR v_new_name IS NOT DISTINCT FROM v_old_name)
       AND (v_new_phone IS NULL OR v_new_phone IS NOT DISTINCT FROM v_old_phone) THEN
      RETURN NEW;
    END IF;

    v_email := lower(NULLIF(trim(COALESCE(NEW.email, '')), ''));

    IF v_new_name IS NOT NULL AND length(v_new_name) >= 2 AND v_new_name IS DISTINCT FROM v_old_name THEN
      UPDATE public.client_profiles cp
      SET client_name = v_new_name,
          user_id = COALESCE(cp.user_id, NEW.id),
          updated_at = NOW()
      WHERE (
          cp.user_id = NEW.id
          OR (v_email IS NOT NULL AND lower(trim(COALESCE(cp.client_email, ''))) = v_email)
        )
        AND cp.client_name IS DISTINCT FROM v_new_name;

      UPDATE public.appointments a
      SET client_name = v_new_name
      WHERE (
          a.user_id = NEW.id
          OR (v_email IS NOT NULL AND lower(trim(COALESCE(a.client_email, ''))) = v_email)
        )
        AND a.client_name IS DISTINCT FROM v_new_name;

      UPDATE public.client_referral_codes crc
      SET client_name = v_new_name
      WHERE crc.client_user_id = NEW.id
        AND crc.client_name IS DISTINCT FROM v_new_name;
    END IF;

    IF v_new_phone IS NOT NULL AND v_new_phone IS DISTINCT FROM v_old_phone THEN
      UPDATE public.client_profiles cp
      SET client_phone = v_new_phone,
          updated_at = NOW()
      WHERE (
          cp.user_id = NEW.id
          OR (v_email IS NOT NULL AND lower(trim(COALESCE(cp.client_email, ''))) = v_email)
        )
        AND cp.client_phone IS DISTINCT FROM v_new_phone
        AND NOT EXISTS (
          SELECT 1
          FROM public.client_profiles cp2
          WHERE cp2.business_id = cp.business_id
            AND cp2.client_phone = v_new_phone
            AND cp2.id <> cp.id
        );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_auth_user_profile_updated() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_profile_updated ON auth.users;
CREATE TRIGGER on_auth_user_profile_updated
  AFTER UPDATE OF raw_user_meta_data ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_auth_user_profile_updated();

-- ── C. One-time backfill ────────────────────────────────────────────────────
-- 1. Align raw_user_meta_data.name with full_name when full_name is customized
UPDATE auth.users u
SET raw_user_meta_data = jsonb_set(
  u.raw_user_meta_data,
  '{name}',
  to_jsonb(left(trim(u.raw_user_meta_data->>'full_name'), 120)),
  true
)
WHERE length(trim(COALESCE(u.raw_user_meta_data->>'full_name', ''))) >= 2
  AND (u.raw_user_meta_data->>'name') IS DISTINCT FROM trim(u.raw_user_meta_data->>'full_name');

-- 2. Sync existing client_profiles to auth.users.raw_user_meta_data.full_name
UPDATE public.client_profiles cp
SET client_name = left(trim(u.raw_user_meta_data->>'full_name'), 120),
    user_id = COALESCE(cp.user_id, u.id),
    updated_at = NOW()
FROM auth.users u
WHERE (
    cp.user_id = u.id
    OR (cp.client_email IS NOT NULL AND lower(trim(cp.client_email)) = lower(trim(COALESCE(u.email, ''))))
  )
  AND length(trim(COALESCE(u.raw_user_meta_data->>'full_name', ''))) >= 2
  AND cp.client_name IS DISTINCT FROM left(trim(u.raw_user_meta_data->>'full_name'), 120);

-- 3. Sync existing appointments & referral codes
UPDATE public.appointments a
SET client_name = left(trim(u.raw_user_meta_data->>'full_name'), 120)
FROM auth.users u
WHERE (
    a.user_id = u.id
    OR (a.client_email IS NOT NULL AND lower(trim(a.client_email)) = lower(trim(COALESCE(u.email, ''))))
  )
  AND length(trim(COALESCE(u.raw_user_meta_data->>'full_name', ''))) >= 2
  AND a.client_name IS DISTINCT FROM left(trim(u.raw_user_meta_data->>'full_name'), 120);

UPDATE public.client_referral_codes crc
SET client_name = left(trim(u.raw_user_meta_data->>'full_name'), 120)
FROM auth.users u
WHERE crc.client_user_id = u.id
  AND length(trim(COALESCE(u.raw_user_meta_data->>'full_name', ''))) >= 2
  AND crc.client_name IS DISTINCT FROM left(trim(u.raw_user_meta_data->>'full_name'), 120);
