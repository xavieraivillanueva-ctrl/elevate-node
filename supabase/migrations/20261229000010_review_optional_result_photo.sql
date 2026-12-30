-- Migration: 20261229000010_review_optional_result_photo.sql
-- Purpose:
--   1. Add optional result-sample photo_url column on public.appointment_reviews
--      with column-level SELECT grant to authenticated.
--   2. Allow anon & authenticated uploads into elevate-media/review-photos/.
--   3. Update submit_appointment_review (dropping old 3-arg overload to prevent PGRST203),
--      get_business_reviews, and get_appointment_by_token to accept/return photo_url.
--   4. Fix phantom seed rating/review_count cleanup in sync_business_review_stats()
--      and clean businesses that currently have 0 public reviews.

ALTER TABLE public.appointment_reviews
  ADD COLUMN IF NOT EXISTS photo_url TEXT;

GRANT SELECT (photo_url) ON public.appointment_reviews TO authenticated;

-- Public showcase photos (finished lashes/haircut/nails) uploaded at end of appointment
DROP POLICY IF EXISTS elevate_media_review_photos_insert ON storage.objects;
CREATE POLICY elevate_media_review_photos_insert
  ON storage.objects
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    bucket_id = 'elevate-media'
    AND (storage.foldername(name))[1] = 'review-photos'
  );

-- Drop old 3-argument signature to avoid PostgREST PGRST203 overload ambiguity
DROP FUNCTION IF EXISTS public.submit_appointment_review(uuid, integer, text);

CREATE OR REPLACE FUNCTION public.submit_appointment_review(
  p_token uuid,
  p_rating integer,
  p_comment text DEFAULT NULL::text,
  p_photo_url text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_appt RECORD;
  v_clean_comment text := NULLIF(trim(COALESCE(p_comment, '')), '');
  v_clean_photo text := NULLIF(trim(COALESCE(p_photo_url, '')), '');
  v_routed boolean := false;
  v_google_url text := NULL;
  v_review_id uuid;
  v_author_name text;
BEGIN
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La calificación debe ser entre 1 y 5 estrellas.');
  END IF;

  IF v_clean_photo IS NOT NULL THEN
    IF position('..' in v_clean_photo) > 0
       OR v_clean_photo !~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/elevate-media/review-photos/[0-9a-fA-F-]+/[0-9A-Za-z._-]+$' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'URL de foto de muestra no válida.');
    END IF;
  END IF;

  SELECT
    a.id, a.business_id, a.service_id, a.specialist_id, a.client_name, a.status,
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

  IF v_appt.status <> 'completada' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Solo puedes calificar una cita completada.');
  END IF;

  IF EXISTS (SELECT 1 FROM public.appointment_reviews WHERE appointment_id = v_appt.id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ya enviaste una calificación para esta cita.');
  END IF;

  IF v_appt.shield_enabled AND p_rating >= 4 AND v_appt.google_reviews_url IS NOT NULL THEN
    v_routed := true;
    v_google_url := v_appt.google_reviews_url;
  END IF;

  v_author_name := public.format_public_author_name(v_appt.client_name);

  INSERT INTO public.appointment_reviews (
    business_id, appointment_id, author_name, service_id, specialist_id,
    rating, comment, photo_url, routed_to_google, is_public
  ) VALUES (
    v_appt.business_id, v_appt.id, v_author_name, v_appt.service_id, v_appt.specialist_id,
    p_rating, v_clean_comment, v_clean_photo, v_routed, true
  )
  RETURNING id INTO v_review_id;

  IF p_rating <= 3 THEN
    INSERT INTO public.notifications (
      recipient_role, business_id, appointment_id, type, title, body, action_url
    ) VALUES (
      'business', v_appt.business_id, v_appt.id, 'reputation_alert',
      format('Alerta de satisfacción (%s★) · %s', p_rating, v_author_name),
      COALESCE(v_clean_comment, 'El cliente reportó inconformidad sin comentario adicional. Atiende de forma privada.'),
      '/?section=perfil'
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'review_id', v_review_id, 'rating', p_rating,
    'photo_url', v_clean_photo,
    'routed_to_google', v_routed, 'google_reviews_url', v_google_url
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.submit_appointment_review(uuid, integer, text, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_business_reviews(
  p_business_id uuid,
  p_ratings integer[] DEFAULT NULL::integer[],
  p_specialist_ids uuid[] DEFAULT NULL::uuid[],
  p_only_with_reply boolean DEFAULT false,
  p_search text DEFAULT NULL::text,
  p_sort text DEFAULT 'relevance'::text,
  p_limit integer DEFAULT 100,
  p_offset integer DEFAULT 0
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_biz_exists BOOLEAN := false;
  v_clean_search TEXT := NULLIF(lower(trim(COALESCE(p_search, ''))), '');
  v_sort TEXT := lower(trim(COALESCE(p_sort, 'relevance')));
  v_limit INT := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
  v_offset INT := GREATEST(COALESCE(p_offset, 0), 0);
  v_has_ratings BOOLEAN := (p_ratings IS NOT NULL AND COALESCE(array_length(p_ratings, 1), 0) > 0);
  v_has_specs BOOLEAN := (p_specialist_ids IS NOT NULL AND COALESCE(array_length(p_specialist_ids, 1), 0) > 0);
  v_summary JSONB;
  v_staff_ratings JSONB;
  v_filtered_count INT := 0;
  v_reviews JSONB := '[]'::jsonb;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id = p_business_id AND b.archived_at IS NULL AND COALESCE(b.platform_suspended, false) = false
  ) INTO v_biz_exists;

  IF NOT v_biz_exists THEN
    RETURN jsonb_build_object(
      'summary', jsonb_build_object('average_rating', 0, 'total_count', 0, 'distribution', jsonb_build_object('5', 0, '4', 0, '3', 0, '2', 0, '1', 0), 'with_reply_count', 0),
      'staff_ratings', '[]'::jsonb, 'filtered_count', 0, 'reviews', '[]'::jsonb
    );
  END IF;

  SELECT jsonb_build_object(
    'average_rating', COALESCE(ROUND(AVG(r.rating)::NUMERIC, 1), 0),
    'total_count', COUNT(*)::INT,
    'distribution', jsonb_build_object(
      '5', COUNT(*) FILTER (WHERE r.rating = 5)::INT,
      '4', COUNT(*) FILTER (WHERE r.rating = 4)::INT,
      '3', COUNT(*) FILTER (WHERE r.rating = 3)::INT,
      '2', COUNT(*) FILTER (WHERE r.rating = 2)::INT,
      '1', COUNT(*) FILTER (WHERE r.rating = 1)::INT
    ),
    'with_reply_count', COUNT(*) FILTER (WHERE NULLIF(trim(COALESCE(r.business_reply, '')), '') IS NOT NULL)::INT
  ) INTO v_summary
  FROM public.appointment_reviews r
  WHERE r.business_id = p_business_id AND r.is_public = true;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'specialist_id', s.id, 'name', s.name, 'role', s.role, 'avatar_url', s.avatar_url,
    'avg_rating', COALESCE(ROUND(stats.avg_rating::NUMERIC, 1), 0),
    'review_count', COALESCE(stats.review_count, 0)
  ) ORDER BY COALESCE(stats.review_count, 0) DESC, COALESCE(stats.avg_rating, 0) DESC, s.created_at ASC), '[]'::jsonb)
  INTO v_staff_ratings
  FROM public.staff_specialists s
  LEFT JOIN (
    SELECT COALESCE(r.specialist_id, a.specialist_id) AS spec_id, AVG(r.rating) AS avg_rating, COUNT(*)::INT AS review_count
    FROM public.appointment_reviews r
    LEFT JOIN public.appointments a ON a.id = r.appointment_id
    WHERE r.business_id = p_business_id AND r.is_public = true AND COALESCE(r.specialist_id, a.specialist_id) IS NOT NULL
    GROUP BY COALESCE(r.specialist_id, a.specialist_id)
  ) stats ON stats.spec_id = s.id
  WHERE s.business_id = p_business_id AND COALESCE(s.is_active, true) = true;

  SELECT COUNT(*)::INT INTO v_filtered_count
  FROM public.appointment_reviews r
  LEFT JOIN public.appointments a ON a.id = r.appointment_id
  LEFT JOIN public.services sv ON sv.id = COALESCE(r.service_id, a.service_id)
  LEFT JOIN public.staff_specialists st ON st.id = COALESCE(r.specialist_id, a.specialist_id)
  WHERE r.business_id = p_business_id AND r.is_public = true
    AND (NOT v_has_ratings OR r.rating = ANY(p_ratings))
    AND (NOT v_has_specs OR COALESCE(r.specialist_id, a.specialist_id) = ANY(p_specialist_ids))
    AND (NOT COALESCE(p_only_with_reply, false) OR NULLIF(trim(COALESCE(r.business_reply, '')), '') IS NOT NULL)
    AND (v_clean_search IS NULL
      OR lower(COALESCE(r.comment, '')) LIKE '%' || v_clean_search || '%'
      OR lower(COALESCE(r.author_name, '')) LIKE '%' || v_clean_search || '%'
      OR lower(COALESCE(r.business_reply, '')) LIKE '%' || v_clean_search || '%'
      OR lower(COALESCE(sv.name, '')) LIKE '%' || v_clean_search || '%'
      OR lower(COALESCE(st.name, '')) LIKE '%' || v_clean_search || '%');

  WITH matched AS (
    SELECT
      r.id,
      COALESCE(NULLIF(trim(COALESCE(r.author_name, '')), ''), public.format_public_author_name(a.client_name)) AS author_name,
      r.author_avatar_url, r.rating, r.comment, r.photo_url,
      COALESCE(r.service_id, a.service_id) AS service_id, sv.name AS service_name,
      COALESCE(r.specialist_id, a.specialist_id) AS specialist_id, st.name AS specialist_name, st.avatar_url AS specialist_avatar_url,
      r.business_reply, r.business_replied_at, r.created_at
    FROM public.appointment_reviews r
    LEFT JOIN public.appointments a ON a.id = r.appointment_id
    LEFT JOIN public.services sv ON sv.id = COALESCE(r.service_id, a.service_id)
    LEFT JOIN public.staff_specialists st ON st.id = COALESCE(r.specialist_id, a.specialist_id)
    WHERE r.business_id = p_business_id AND r.is_public = true
      AND (NOT v_has_ratings OR r.rating = ANY(p_ratings))
      AND (NOT v_has_specs OR COALESCE(r.specialist_id, a.specialist_id) = ANY(p_specialist_ids))
      AND (NOT COALESCE(p_only_with_reply, false) OR NULLIF(trim(COALESCE(r.business_reply, '')), '') IS NOT NULL)
      AND (v_clean_search IS NULL
        OR lower(COALESCE(r.comment, '')) LIKE '%' || v_clean_search || '%'
        OR lower(COALESCE(r.author_name, '')) LIKE '%' || v_clean_search || '%'
        OR lower(COALESCE(r.business_reply, '')) LIKE '%' || v_clean_search || '%'
        OR lower(COALESCE(sv.name, '')) LIKE '%' || v_clean_search || '%'
        OR lower(COALESCE(st.name, '')) LIKE '%' || v_clean_search || '%')
    ORDER BY
      CASE WHEN v_sort = 'relevance' THEN (
        CASE WHEN NULLIF(trim(COALESCE(r.comment, '')), '') IS NOT NULL THEN 2 ELSE 0 END +
        CASE WHEN NULLIF(trim(COALESCE(r.photo_url, '')), '') IS NOT NULL THEN 2 ELSE 0 END +
        CASE WHEN NULLIF(trim(COALESCE(r.business_reply, '')), '') IS NOT NULL THEN 1 ELSE 0 END
      ) END DESC NULLS LAST,
      CASE WHEN v_sort IN ('relevance', 'highest') THEN r.rating END DESC NULLS LAST,
      CASE WHEN v_sort = 'lowest' THEN r.rating END ASC NULLS LAST,
      r.created_at DESC
    LIMIT v_limit OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', m.id, 'author_name', m.author_name, 'author_avatar_url', m.author_avatar_url,
    'rating', m.rating, 'comment', m.comment, 'photo_url', m.photo_url,
    'service_id', m.service_id, 'service_name', m.service_name,
    'specialist_id', m.specialist_id, 'specialist_name', m.specialist_name, 'specialist_avatar_url', m.specialist_avatar_url,
    'business_reply', m.business_reply, 'business_replied_at', m.business_replied_at, 'created_at', m.created_at
  )), '[]'::jsonb) INTO v_reviews FROM matched m;

  RETURN jsonb_build_object('summary', v_summary, 'staff_ratings', v_staff_ratings, 'filtered_count', v_filtered_count, 'reviews', v_reviews);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_business_reviews(uuid, integer[], uuid[], boolean, text, text, integer, integer) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_appointment_by_token(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_row RECORD; v_appt_ts TIMESTAMPTZ; v_window_hours INT;
  v_can_reschedule BOOLEAN := false; v_can_cancel BOOLEAN := false; v_deposit_forfeited BOOLEAN := false;
  v_has_card_refund_eligible BOOLEAN := false; v_has_credit_eligible BOOLEAN := false; v_existing_review JSONB := NULL;
BEGIN
  SELECT
    a.id, a.folio_number, a.business_id, a.service_id, a.specialist_id, a.client_name, a.client_phone,
    a.appointment_date, a.time_slot, a.total_price, a.deposit_paid_amount, a.service_fee_amount,
    a.remaining_balance, a.payment_status, a.payment_method, a.payment_capture_mode,
    a.spei_payment_option, a.stripe_payment_intent_id, a.spei_receipt_url, a.spei_hold_expires_at,
    a.credit_applied_amount, a.final_payment_status, a.final_payment_method, a.final_spei_receipt_url,
    a.final_payment_requested_at, a.final_payment_confirmed_at, a.final_amount_paid, a.status,
    a.manage_token, a.cancellation_reason, a.booking_group_id, a.group_size, a.guest_name,
    cp.client_number,
    b.name AS business_name, b.slug AS business_slug, b.address AS business_address,
    b.theme_config->>'logo_url' AS biz_logo_url, COALESCE(b.city, b.theme_config->>'city') AS business_city,
    b.latitude AS business_latitude, b.longitude AS business_longitude, b.maps_url AS business_maps_url,
    b.working_hours, b.cancellation_window_hours, b.spei_bank_name, b.spei_beneficiary,
    COALESCE(b.spei_clabe, b.clabe_payout) AS spei_clabe, COALESCE(b.spei_hold_minutes, 60) AS spei_hold_minutes,
    COALESCE((b.modules_enabled->>'reputation_shield')::boolean, false) AS reputation_shield_enabled,
    NULLIF(trim(COALESCE(b.google_reviews_url, '')), '') AS google_reviews_url,
    COALESCE(s.name, 'Servicio') AS service_name, COALESCE(s.duration_minutes, 45) AS duration_minutes,
    COALESCE(s.buffer_minutes, 15) AS buffer_minutes, COALESCE(st.name, 'Especialista') AS specialist_name
  INTO v_row
  FROM public.appointments a
  JOIN public.businesses b ON b.id = a.business_id
  LEFT JOIN public.client_profiles cp ON cp.business_id = a.business_id AND cp.client_phone = a.client_phone
  LEFT JOIN public.services s ON s.id = a.service_id
  LEFT JOIN public.staff_specialists st ON st.id = a.specialist_id
  WHERE a.manage_token = p_token LIMIT 1;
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
    'rating', r.rating, 'comment', r.comment, 'photo_url', r.photo_url, 'routed_to_google', r.routed_to_google,
    'business_reply', r.business_reply, 'business_replied_at', r.business_replied_at, 'created_at', r.created_at
  )
  INTO v_existing_review FROM public.appointment_reviews r WHERE r.appointment_id = v_row.id LIMIT 1;
  RETURN jsonb_build_object(
    'id', v_row.id, 'folio_number', v_row.folio_number,
    'appointment_folio', CASE WHEN v_row.folio_number IS NOT NULL THEN ('RES-' || v_row.folio_number::text) ELSE NULL END,
    'client_number', v_row.client_number,
    'client_folio', CASE WHEN v_row.client_number IS NOT NULL THEN ('CLI-' || v_row.client_number::text) ELSE NULL END,
    'booking_group_id', v_row.booking_group_id, 'group_size', COALESCE(v_row.group_size, 1), 'guest_name', v_row.guest_name,
    'business_id', v_row.business_id, 'service_id', v_row.service_id, 'specialist_id', v_row.specialist_id,
    'client_name', v_row.client_name, 'client_phone', v_row.client_phone, 'appointment_date', v_row.appointment_date, 'time_slot', v_row.time_slot,
    'total_price', v_row.total_price, 'deposit_paid_amount', v_row.deposit_paid_amount, 'service_fee_amount', COALESCE(v_row.service_fee_amount, 0),
    'remaining_balance', v_row.remaining_balance, 'payment_status', v_row.payment_status, 'payment_method', v_row.payment_method,
    'payment_capture_mode', v_row.payment_capture_mode, 'spei_payment_option', COALESCE(v_row.spei_payment_option, 'deposit'),
    'spei_receipt_url', v_row.spei_receipt_url, 'spei_hold_expires_at', v_row.spei_hold_expires_at,
    'credit_applied_amount', COALESCE(v_row.credit_applied_amount, 0), 'final_payment_status', COALESCE(v_row.final_payment_status, 'none'),
    'final_payment_method', v_row.final_payment_method, 'final_spei_receipt_url', v_row.final_spei_receipt_url,
    'final_amount_paid', COALESCE(v_row.final_amount_paid, 0), 'status', v_row.status, 'manage_token', v_row.manage_token,
    'cancellation_reason', v_row.cancellation_reason
  ) || jsonb_build_object(
    'business_name', v_row.business_name, 'business_slug', v_row.business_slug,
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

CREATE OR REPLACE FUNCTION public.sync_business_review_stats()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_biz_id UUID := COALESCE(NEW.business_id, OLD.business_id);
  v_count INT;
  v_avg NUMERIC(3,1);
BEGIN
  IF v_biz_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT COUNT(*)::INT, ROUND(AVG(r.rating)::NUMERIC, 1)
  INTO v_count, v_avg
  FROM public.appointment_reviews r
  WHERE r.business_id = v_biz_id
    AND r.is_public = true;

  IF v_count > 0 THEN
    UPDATE public.businesses b
    SET theme_config = COALESCE(b.theme_config, '{}'::jsonb)
      || jsonb_build_object('rating', v_avg, 'review_count', v_count)
    WHERE b.id = v_biz_id;
  ELSE
    UPDATE public.businesses b
    SET theme_config = COALESCE(b.theme_config, '{}'::jsonb) - 'rating' - 'review_count'
    WHERE b.id = v_biz_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- Clean phantom seed ratings from businesses with 0 real public reviews
UPDATE public.businesses b
SET theme_config = COALESCE(b.theme_config, '{}'::jsonb) - 'rating' - 'review_count'
WHERE NOT EXISTS (
  SELECT 1 FROM public.appointment_reviews r
  WHERE r.business_id = b.id AND r.is_public = true
)
AND (b.theme_config ? 'rating' OR b.theme_config ? 'review_count');
