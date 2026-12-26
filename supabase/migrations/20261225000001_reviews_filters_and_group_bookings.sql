-- ==============================================================================
-- MIGRATION: Reseñas Públicas, Filtros Avanzados y Citas de Grupo
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. EXTENDER public.appointment_reviews
-- ------------------------------------------------------------------------------
ALTER TABLE public.appointment_reviews
  ALTER COLUMN appointment_id DROP NOT NULL;

ALTER TABLE public.appointment_reviews
  ADD COLUMN IF NOT EXISTS author_name TEXT,
  ADD COLUMN IF NOT EXISTS author_avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS service_id UUID REFERENCES public.services(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS specialist_id UUID REFERENCES public.staff_specialists(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS business_reply TEXT,
  ADD COLUMN IF NOT EXISTS business_replied_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_appointment_reviews_business_rating
  ON public.appointment_reviews(business_id, rating);

CREATE INDEX IF NOT EXISTS idx_appointment_reviews_business_specialist
  ON public.appointment_reviews(business_id, specialist_id);

CREATE INDEX IF NOT EXISTS idx_appointment_reviews_service_id
  ON public.appointment_reviews(service_id)
  WHERE service_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_appointment_reviews_specialist_id
  ON public.appointment_reviews(specialist_id)
  WHERE specialist_id IS NOT NULL;

-- Backfill seguro de filas existentes
UPDATE public.appointment_reviews r
SET
  author_name = COALESCE(
    r.author_name,
    CASE
      WHEN array_length(regexp_split_to_array(trim(a.client_name), '\s+'), 1) >= 2
        THEN (regexp_split_to_array(trim(a.client_name), '\s+'))[1] || ' ' ||
             upper(left((regexp_split_to_array(trim(a.client_name), '\s+'))[2], 1))
      ELSE trim(a.client_name)
    END
  ),
  service_id = COALESCE(r.service_id, a.service_id),
  specialist_id = COALESCE(r.specialist_id, a.specialist_id)
FROM public.appointments a
WHERE r.appointment_id = a.id
  AND (r.author_name IS NULL OR r.service_id IS NULL OR r.specialist_id IS NULL);

-- RLS: miembros autenticados del negocio pueden responder/moderar visibilidad
ALTER TABLE public.appointment_reviews ENABLE ROW LEVEL SECURITY;

GRANT UPDATE (business_reply, business_replied_at, is_public)
  ON TABLE public.appointment_reviews TO authenticated;

DROP POLICY IF EXISTS "appointment_reviews_member_update" ON public.appointment_reviews;
CREATE POLICY "appointment_reviews_member_update"
  ON public.appointment_reviews
  FOR UPDATE
  TO authenticated
  USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));

-- Helper para nombre público corto sin PII
CREATE OR REPLACE FUNCTION public.format_public_author_name(p_full_name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_parts TEXT[];
  v_count INT;
BEGIN
  IF p_full_name IS NULL OR length(trim(p_full_name)) = 0 THEN
    RETURN 'Cliente verificado';
  END IF;
  v_parts := regexp_split_to_array(trim(p_full_name), '\s+');
  v_count := COALESCE(array_length(v_parts, 1), 0);
  IF v_count >= 3 THEN
    RETURN v_parts[1] || ' ' || v_parts[2] || ' ' || upper(left(v_parts[3], 1));
  ELSIF v_count = 2 THEN
    RETURN v_parts[1] || ' ' || upper(left(v_parts[2], 1));
  ELSE
    RETURN v_parts[1];
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.format_public_author_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.format_public_author_name(text) TO anon, authenticated, service_role;

-- Trigger para sincronizar rating y review_count en businesses.theme_config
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

  -- Solo sobrescribir theme_config cuando existen reseñas públicas reales
  IF v_count > 0 THEN
    UPDATE public.businesses b
    SET theme_config = COALESCE(b.theme_config, '{}'::jsonb)
      || jsonb_build_object('rating', v_avg, 'review_count', v_count)
    WHERE b.id = v_biz_id;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS trg_sync_business_review_stats ON public.appointment_reviews;
CREATE TRIGGER trg_sync_business_review_stats
  AFTER INSERT OR UPDATE OF rating, is_public OR DELETE
  ON public.appointment_reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_business_review_stats();

REVOKE ALL ON FUNCTION public.sync_business_review_stats() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 2. ACTUALIZAR public.submit_appointment_review
--    Permite calificar cualquier cita completada y guarda metadatos públicos
-- ------------------------------------------------------------------------------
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
  v_author_name text;
BEGIN
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'La calificación debe ser entre 1 y 5 estrellas.');
  END IF;

  SELECT
    a.id,
    a.business_id,
    a.service_id,
    a.specialist_id,
    a.client_name,
    a.status,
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
    business_id,
    appointment_id,
    author_name,
    service_id,
    specialist_id,
    rating,
    comment,
    routed_to_google,
    is_public
  ) VALUES (
    v_appt.business_id,
    v_appt.id,
    v_author_name,
    v_appt.service_id,
    v_appt.specialist_id,
    p_rating,
    v_clean_comment,
    v_routed,
    true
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
      format('Alerta de satisfacción (%s★) · %s', p_rating, v_author_name),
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
-- 3. RPC PÚBLICA: public.get_business_reviews (filtros, búsqueda y ordenamiento)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_business_reviews(
  p_business_id uuid,
  p_ratings int[] DEFAULT NULL,
  p_specialist_ids uuid[] DEFAULT NULL,
  p_only_with_reply boolean DEFAULT false,
  p_search text DEFAULT NULL,
  p_sort text DEFAULT 'relevance',
  p_limit int DEFAULT 100,
  p_offset int DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
    SELECT 1
    FROM public.businesses b
    WHERE b.id = p_business_id
      AND b.archived_at IS NULL
      AND COALESCE(b.platform_suspended, false) = false
  ) INTO v_biz_exists;

  IF NOT v_biz_exists THEN
    RETURN jsonb_build_object(
      'summary', jsonb_build_object(
        'average_rating', 0,
        'total_count', 0,
        'distribution', jsonb_build_object('5', 0, '4', 0, '3', 0, '2', 0, '1', 0),
        'with_reply_count', 0
      ),
      'staff_ratings', '[]'::jsonb,
      'filtered_count', 0,
      'reviews', '[]'::jsonb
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
  )
  INTO v_summary
  FROM public.appointment_reviews r
  WHERE r.business_id = p_business_id
    AND r.is_public = true;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'specialist_id', s.id,
        'name', s.name,
        'role', s.role,
        'avatar_url', s.avatar_url,
        'avg_rating', COALESCE(ROUND(stats.avg_rating::NUMERIC, 1), 0),
        'review_count', COALESCE(stats.review_count, 0)
      )
      ORDER BY COALESCE(stats.review_count, 0) DESC, COALESCE(stats.avg_rating, 0) DESC, s.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_staff_ratings
  FROM public.staff_specialists s
  LEFT JOIN (
    SELECT
      COALESCE(r.specialist_id, a.specialist_id) AS spec_id,
      AVG(r.rating) AS avg_rating,
      COUNT(*)::INT AS review_count
    FROM public.appointment_reviews r
    LEFT JOIN public.appointments a ON a.id = r.appointment_id
    WHERE r.business_id = p_business_id
      AND r.is_public = true
      AND COALESCE(r.specialist_id, a.specialist_id) IS NOT NULL
    GROUP BY COALESCE(r.specialist_id, a.specialist_id)
  ) stats ON stats.spec_id = s.id
  WHERE s.business_id = p_business_id
    AND COALESCE(s.is_active, true) = true;

  SELECT COUNT(*)::INT
  INTO v_filtered_count
  FROM public.appointment_reviews r
  LEFT JOIN public.appointments a ON a.id = r.appointment_id
  LEFT JOIN public.services sv ON sv.id = COALESCE(r.service_id, a.service_id)
  LEFT JOIN public.staff_specialists st ON st.id = COALESCE(r.specialist_id, a.specialist_id)
  WHERE r.business_id = p_business_id
    AND r.is_public = true
    AND (NOT v_has_ratings OR r.rating = ANY(p_ratings))
    AND (NOT v_has_specs OR COALESCE(r.specialist_id, a.specialist_id) = ANY(p_specialist_ids))
    AND (NOT COALESCE(p_only_with_reply, false) OR NULLIF(trim(COALESCE(r.business_reply, '')), '') IS NOT NULL)
    AND (
      v_clean_search IS NULL
      OR lower(COALESCE(r.comment, '')) LIKE '%' || v_clean_search || '%'
      OR lower(COALESCE(r.author_name, '')) LIKE '%' || v_clean_search || '%'
      OR lower(COALESCE(r.business_reply, '')) LIKE '%' || v_clean_search || '%'
      OR lower(COALESCE(sv.name, '')) LIKE '%' || v_clean_search || '%'
      OR lower(COALESCE(st.name, '')) LIKE '%' || v_clean_search || '%'
    );

  WITH matched AS (
    SELECT
      r.id,
      COALESCE(NULLIF(trim(COALESCE(r.author_name, '')), ''), public.format_public_author_name(a.client_name)) AS author_name,
      r.author_avatar_url,
      r.rating,
      r.comment,
      COALESCE(r.service_id, a.service_id) AS service_id,
      sv.name AS service_name,
      COALESCE(r.specialist_id, a.specialist_id) AS specialist_id,
      st.name AS specialist_name,
      st.avatar_url AS specialist_avatar_url,
      r.business_reply,
      r.business_replied_at,
      r.created_at,
      (
        CASE WHEN NULLIF(trim(COALESCE(r.comment, '')), '') IS NOT NULL THEN 2 ELSE 0 END +
        CASE WHEN NULLIF(trim(COALESCE(r.business_reply, '')), '') IS NOT NULL THEN 1 ELSE 0 END
      ) AS relevance_score
    FROM public.appointment_reviews r
    LEFT JOIN public.appointments a ON a.id = r.appointment_id
    LEFT JOIN public.services sv ON sv.id = COALESCE(r.service_id, a.service_id)
    LEFT JOIN public.staff_specialists st ON st.id = COALESCE(r.specialist_id, a.specialist_id)
    WHERE r.business_id = p_business_id
      AND r.is_public = true
      AND (NOT v_has_ratings OR r.rating = ANY(p_ratings))
      AND (NOT v_has_specs OR COALESCE(r.specialist_id, a.specialist_id) = ANY(p_specialist_ids))
      AND (NOT COALESCE(p_only_with_reply, false) OR NULLIF(trim(COALESCE(r.business_reply, '')), '') IS NOT NULL)
      AND (
        v_clean_search IS NULL
        OR lower(COALESCE(r.comment, '')) LIKE '%' || v_clean_search || '%'
        OR lower(COALESCE(r.author_name, '')) LIKE '%' || v_clean_search || '%'
        OR lower(COALESCE(r.business_reply, '')) LIKE '%' || v_clean_search || '%'
        OR lower(COALESCE(sv.name, '')) LIKE '%' || v_clean_search || '%'
        OR lower(COALESCE(st.name, '')) LIKE '%' || v_clean_search || '%'
      )
    ORDER BY
      CASE WHEN v_sort = 'relevance' THEN (
        CASE WHEN NULLIF(trim(COALESCE(r.comment, '')), '') IS NOT NULL THEN 2 ELSE 0 END +
        CASE WHEN NULLIF(trim(COALESCE(r.business_reply, '')), '') IS NOT NULL THEN 1 ELSE 0 END
      ) END DESC NULLS LAST,
      CASE WHEN v_sort IN ('relevance', 'highest') THEN r.rating END DESC NULLS LAST,
      CASE WHEN v_sort = 'lowest' THEN r.rating END ASC NULLS LAST,
      r.created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'author_name', m.author_name,
        'author_avatar_url', m.author_avatar_url,
        'rating', m.rating,
        'comment', m.comment,
        'service_id', m.service_id,
        'service_name', m.service_name,
        'specialist_id', m.specialist_id,
        'specialist_name', m.specialist_name,
        'specialist_avatar_url', m.specialist_avatar_url,
        'business_reply', m.business_reply,
        'business_replied_at', m.business_replied_at,
        'created_at', m.created_at
      )
    ),
    '[]'::jsonb
  )
  INTO v_reviews
  FROM matched m;

  RETURN jsonb_build_object(
    'summary', v_summary,
    'staff_ratings', v_staff_ratings,
    'filtered_count', v_filtered_count,
    'reviews', v_reviews
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_business_reviews(uuid, int[], uuid[], boolean, text, text, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_business_reviews(uuid, int[], uuid[], boolean, text, text, int, int) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 4. RPC B2B: public.reply_to_business_review
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reply_to_business_review(
  p_review_id uuid,
  p_reply text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_business_id UUID;
  v_clean_reply TEXT := NULLIF(trim(COALESCE(p_reply, '')), '');
  v_replied_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Sesión requerida.');
  END IF;

  SELECT business_id INTO v_business_id
  FROM public.appointment_reviews
  WHERE id = p_review_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Reseña no encontrada.');
  END IF;

  IF NOT public.is_business_member(v_business_id) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No autorizado para responder reseñas de este negocio.');
  END IF;

  v_replied_at := CASE WHEN v_clean_reply IS NOT NULL THEN NOW() ELSE NULL END;

  UPDATE public.appointment_reviews
  SET business_reply = v_clean_reply,
      business_replied_at = v_replied_at
  WHERE id = p_review_id;

  RETURN jsonb_build_object(
    'ok', true,
    'review_id', p_review_id,
    'business_reply', v_clean_reply,
    'business_replied_at', v_replied_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.reply_to_business_review(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reply_to_business_review(uuid, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. EXTENDER public.appointments PARA CITAS DE GRUPO
-- ------------------------------------------------------------------------------
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS booking_group_id UUID NULL,
  ADD COLUMN IF NOT EXISTS group_size INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS guest_name TEXT NULL;

ALTER TABLE public.appointments
  DROP CONSTRAINT IF EXISTS appointments_group_size_check;

ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_group_size_check CHECK (group_size >= 1 AND group_size <= 8);

CREATE INDEX IF NOT EXISTS idx_appointments_booking_group_id
  ON public.appointments(booking_group_id)
  WHERE booking_group_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 6. ACTUALIZAR public.get_appointment_by_token
--    Preserva todos los campos de 20261224000009 + agrega grupo y respuesta
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_appointment_by_token(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
    'rating', r.rating,
    'comment', r.comment,
    'routed_to_google', r.routed_to_google,
    'business_reply', r.business_reply,
    'business_replied_at', r.business_replied_at,
    'created_at', r.created_at
  )
  INTO v_existing_review FROM public.appointment_reviews r WHERE r.appointment_id = v_row.id LIMIT 1;
  RETURN jsonb_build_object(
    'id', v_row.id, 'folio_number', v_row.folio_number,
    'appointment_folio', CASE WHEN v_row.folio_number IS NOT NULL THEN ('RES-' || v_row.folio_number::text) ELSE NULL END,
    'client_number', v_row.client_number,
    'client_folio', CASE WHEN v_row.client_number IS NOT NULL THEN ('CLI-' || v_row.client_number::text) ELSE NULL END,
    'booking_group_id', v_row.booking_group_id,
    'group_size', COALESCE(v_row.group_size, 1),
    'guest_name', v_row.guest_name,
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

REVOKE ALL ON FUNCTION public.get_appointment_by_token(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_appointment_by_token(uuid) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. RPC: public.get_group_busy_slots
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_group_busy_slots(
  p_business_id uuid,
  p_date date,
  p_group_size int DEFAULT 2,
  p_total_duration_minutes int DEFAULT 90
)
RETURNS TABLE(
  time_slot text,
  available_chairs int,
  booked_chairs int
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_multi_staff BOOLEAN := FALSE;
  v_dow INT := EXTRACT(DOW FROM p_date)::INT;
  v_needed INT := GREATEST(1, LEAST(8, COALESCE(p_group_size, 2)));
  v_total_dur INT := GREATEST(15, COALESCE(p_total_duration_minutes, 90));
BEGIN
  SELECT COALESCE((b.modules_enabled->>'multi_staff')::boolean, FALSE)
  INTO v_multi_staff
  FROM public.businesses b
  WHERE b.id = p_business_id;

  IF v_multi_staff IS TRUE AND v_needed > 1 THEN
    RETURN QUERY
    WITH operating_slots AS (
      SELECT
        gs.slot_min,
        make_time(gs.slot_min / 60, gs.slot_min % 60, 0) AS slot_time,
        ((p_date::text || ' ' || to_char(make_time(gs.slot_min / 60, gs.slot_min % 60, 0), 'HH24:MI'))::timestamp AT TIME ZONE 'America/Mexico_City') AS slot_start_ts,
        (((p_date::text || ' ' || to_char(make_time(gs.slot_min / 60, gs.slot_min % 60, 0), 'HH24:MI'))::timestamp AT TIME ZONE 'America/Mexico_City') + interval '30 minutes') AS slot_end_ts
      FROM generate_series(0, 1410, 30) AS gs(slot_min)
    ),
    active_staff AS (
      SELECT ss.id, ss.schedule_config
      FROM public.staff_specialists ss
      WHERE ss.business_id = p_business_id
        AND COALESCE(ss.is_active, TRUE) = TRUE
    ),
    active_appts AS (
      SELECT
        a.id,
        a.specialist_id,
        ((split_part(a.time_slot, ':', 1)::int) * 60 + (split_part(a.time_slot, ':', 2)::int)) AS start_m,
        ((split_part(a.time_slot, ':', 1)::int) * 60 + (split_part(a.time_slot, ':', 2)::int))
          + COALESCE(s.duration_minutes, 45)
          + COALESCE(s.buffer_minutes, 15) AS end_m
      FROM public.appointments a
      LEFT JOIN public.services s ON s.id = a.service_id
      WHERE a.business_id = p_business_id
        AND a.appointment_date = p_date
        AND a.status NOT IN ('cancelada', 'no_show')
        AND (
          a.payment_status <> 'pending_spei'
          OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
        )
        AND a.time_slot ~ '^\d{2}:\d{2}$'
    ),
    slot_metrics AS (
      SELECT
        os.slot_min,
        os.slot_time,
        (
          SELECT COUNT(*)::INT
          FROM active_staff s
          WHERE public.is_specialist_available_at(s.schedule_config, v_dow, os.slot_time) = TRUE
            AND NOT EXISTS (
              SELECT 1
              FROM public.blocked_slots bs
              WHERE bs.business_id = p_business_id
                AND (bs.specialist_id IS NULL OR bs.specialist_id = s.id)
                AND bs.start_at < os.slot_end_ts
                AND bs.end_at > os.slot_start_ts
            )
        ) AS avail_chairs,
        (
          SELECT COUNT(DISTINCT COALESCE(aa.specialist_id, aa.id))::INT
          FROM active_appts aa
          WHERE os.slot_min >= aa.start_m
            AND os.slot_min < aa.end_m
            AND (
              aa.specialist_id IS NULL
              OR EXISTS (
                SELECT 1
                FROM active_staff s
                WHERE s.id = aa.specialist_id
                  AND public.is_specialist_available_at(s.schedule_config, v_dow, os.slot_time) = TRUE
                  AND NOT EXISTS (
                    SELECT 1
                    FROM public.blocked_slots bs
                    WHERE bs.business_id = p_business_id
                      AND (bs.specialist_id IS NULL OR bs.specialist_id = s.id)
                      AND bs.start_at < os.slot_end_ts
                      AND bs.end_at > os.slot_start_ts
                  )
              )
            )
        ) AS busy_chairs
      FROM operating_slots os
    )
    SELECT
      to_char(sm.slot_time, 'HH24:MI') AS time_slot,
      sm.avail_chairs AS available_chairs,
      sm.busy_chairs AS booked_chairs
    FROM slot_metrics sm
    WHERE (sm.avail_chairs - sm.busy_chairs) < v_needed
    ORDER BY sm.slot_min;
    RETURN;
  END IF;

  -- Negocio de un solo especialista: devolver slots donde una ventana consecutiva v_total_dur no cabe
  RETURN QUERY
  WITH operating_slots AS (
    SELECT
      gs.slot_min,
      make_time(gs.slot_min / 60, gs.slot_min % 60, 0) AS slot_time,
      ((p_date::text || ' ' || to_char(make_time(gs.slot_min / 60, gs.slot_min % 60, 0), 'HH24:MI'))::timestamp AT TIME ZONE 'America/Mexico_City') AS slot_start_ts,
      (((p_date::text || ' ' || to_char(make_time(gs.slot_min / 60, gs.slot_min % 60, 0), 'HH24:MI'))::timestamp AT TIME ZONE 'America/Mexico_City') + make_interval(mins => v_total_dur)) AS slot_end_ts
    FROM generate_series(0, 1410, 30) AS gs(slot_min)
  ),
  active_appts AS (
    SELECT
      ((split_part(a.time_slot, ':', 1)::int) * 60 + (split_part(a.time_slot, ':', 2)::int)) AS start_m,
      ((split_part(a.time_slot, ':', 1)::int) * 60 + (split_part(a.time_slot, ':', 2)::int))
        + COALESCE(s.duration_minutes, 45)
        + COALESCE(s.buffer_minutes, 15) AS end_m
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.business_id = p_business_id
      AND a.appointment_date = p_date
      AND a.status NOT IN ('cancelada', 'no_show')
      AND (
        a.payment_status <> 'pending_spei'
        OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
      )
      AND a.time_slot ~ '^\d{2}:\d{2}$'
  )
  SELECT
    to_char(os.slot_time, 'HH24:MI') AS time_slot,
    0 AS available_chairs,
    1 AS booked_chairs
  FROM operating_slots os
  WHERE (os.slot_min + v_total_dur) > 1440
     OR EXISTS (
       SELECT 1 FROM active_appts aa
       WHERE os.slot_min < aa.end_m AND aa.start_m < (os.slot_min + v_total_dur)
     )
     OR EXISTS (
       SELECT 1 FROM public.blocked_slots bs
       WHERE bs.business_id = p_business_id
         AND bs.start_at < os.slot_end_ts
         AND bs.end_at > os.slot_start_ts
     )
  ORDER BY os.slot_min;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_group_busy_slots(uuid, date, int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_group_busy_slots(uuid, date, int, int) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 8. RPC: public.create_group_booking_spei_or_venue
--    Reserva atómica todo-o-nada (simultánea en multi_staff o consecutiva en 1 staff)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_group_booking_spei_or_venue(
  p_business_id uuid,
  p_organizer_name text,
  p_organizer_phone text,
  p_organizer_email text,
  p_appointment_date date,
  p_time_slot text,
  p_payment_mode text,
  p_guests jsonb,
  p_spei_option text DEFAULT 'deposit'::text,
  p_spei_receipt_url text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_biz RECORD;
  v_multi_staff BOOLEAN := FALSE;
  v_clean_phone TEXT;
  v_dow INT;
  v_base_start_min INT;
  v_base_start_ts TIMESTAMPTZ;
  v_guest_count INT;
  v_group_id UUID := gen_random_uuid();
  v_receipt TEXT := NULLIF(trim(COALESCE(p_spei_receipt_url, '')), '');
  v_spei_opt TEXT := CASE WHEN p_spei_option = 'full' THEN 'full' ELSE 'deposit' END;
  v_hold_mins INT;
  v_hold_expires TIMESTAMPTZ := NULL;
  v_pay_status TEXT;
  v_pay_method TEXT;
  v_total_price NUMERIC(10,2) := 0;
  v_group_deposit NUMERIC(10,2) := 0;
  v_deposit_left NUMERIC(10,2) := 0;
  v_cursor_min INT;
  v_client_number INT;
  v_item RECORD;
  v_svc RECORD;
  v_spec_id UUID;
  v_spec_name TEXT;
  v_spec_schedule JSONB;
  v_start_min INT;
  v_end_min INT;
  v_start_ts TIMESTAMPTZ;
  v_end_ts TIMESTAMPTZ;
  v_slot_text TEXT;
  v_duration INT;
  v_buffer INT;
  v_row_price NUMERIC(10,2);
  v_row_deposit NUMERIC(10,2);
  v_row_remaining NUMERIC(10,2);
  v_conflict BOOLEAN;
  v_appt_id UUID;
  v_token UUID;
  v_folio_number INT;
  v_results JSONB := '[]'::jsonb;
  v_guest_label TEXT;
BEGIN
  IF length(trim(COALESCE(p_organizer_name, ''))) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ingresa tu nombre completo.');
  END IF;

  v_clean_phone := regexp_replace(COALESCE(p_organizer_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) < 10 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Ingresa un número de teléfono válido (mínimo 10 dígitos).');
  END IF;

  IF p_time_slot IS NULL OR p_time_slot !~ '^\d{2}:\d{2}$' OR p_appointment_date IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Fecha u horario inválido.');
  END IF;

  IF v_receipt IS NOT NULL AND (v_receipt NOT LIKE 'https://%/storage/v1/object/public/elevate-media/spei-receipts/%' OR v_receipt ~* '(\.\.|[\s<>])') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'URL de comprobante inválida.');
  END IF;

  IF p_guests IS NULL OR jsonb_typeof(p_guests) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Debes indicar los invitados y servicios del grupo.');
  END IF;

  v_guest_count := jsonb_array_length(p_guests);
  IF v_guest_count < 2 OR v_guest_count > 8 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Una cita de grupo debe incluir entre 2 y 8 personas.');
  END IF;

  -- Lock transaccional por negocio y fecha (idéntico al flujo individual)
  PERFORM pg_advisory_xact_lock(hashtext(p_business_id::text || ':' || p_appointment_date::text));

  SELECT * INTO v_biz
  FROM public.businesses
  WHERE id = p_business_id
    AND is_open = true
    AND archived_at IS NULL
    AND COALESCE(platform_suspended, false) = false;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El negocio no está aceptando reservas en este momento.');
  END IF;

  v_multi_staff := COALESCE((v_biz.modules_enabled->>'multi_staff')::boolean, false);
  v_dow := EXTRACT(DOW FROM p_appointment_date)::INT;
  v_base_start_min := split_part(p_time_slot, ':', 1)::int * 60 + split_part(p_time_slot, ':', 2)::int;
  v_base_start_ts := ((p_appointment_date::text || ' ' || p_time_slot)::timestamp AT TIME ZONE 'America/Mexico_City');

  IF v_base_start_ts <= NOW() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'El horario seleccionado ya pasó.');
  END IF;

  -- Pre-validar todos los servicios y calcular total del grupo
  FOR v_item IN
    SELECT
      ord::INT AS idx,
      NULLIF(trim(COALESCE(elem->>'guest_name', '')), '') AS guest_name,
      NULLIF(trim(COALESCE(elem->>'service_id', '')), '') AS service_id_txt,
      NULLIF(trim(COALESCE(elem->>'specialist_id', '')), '') AS specialist_id_txt
    FROM jsonb_array_elements(p_guests) WITH ORDINALITY AS t(elem, ord)
  LOOP
    IF v_item.service_id_txt IS NULL OR v_item.service_id_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN jsonb_build_object('ok', false, 'error', format('Selecciona un servicio válido para la persona %s.', v_item.idx));
    END IF;
    SELECT * INTO v_svc
    FROM public.services
    WHERE id = v_item.service_id_txt::uuid
      AND business_id = p_business_id
      AND is_active = true;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', format('El servicio de la persona %s ya no está disponible.', v_item.idx));
    END IF;
    v_total_price := v_total_price + GREATEST(0, COALESCE(v_svc.price, 0));
  END LOOP;

  -- Validar modalidad de pago y calcular anticipo total del grupo
  IF p_payment_mode = 'venue' THEN
    IF NOT COALESCE(v_biz.allow_pay_at_venue, false)
       OR (COALESCE(v_biz.deposit_type, 'none') <> 'none' AND COALESCE(v_biz.deposit_value, 0) > 0) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Este negocio requiere anticipo para reservar.');
    END IF;
    v_pay_status := 'en_local';
    v_pay_method := 'card';
    v_group_deposit := 0;
  ELSIF p_payment_mode = 'spei_direct' THEN
    IF NOT COALESCE(v_biz.spei_enabled, false)
       OR length(regexp_replace(COALESCE(v_biz.spei_clabe, v_biz.clabe_payout, ''), '\D', '', 'g')) <> 18 THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Transferencia SPEI no disponible hasta que el negocio configure su CLABE.');
    END IF;
    IF v_spei_opt = 'full' THEN
      v_group_deposit := v_total_price;
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'fixed' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
      v_group_deposit := LEAST(v_total_price, ROUND(v_biz.deposit_value, 2));
    ELSIF COALESCE(v_biz.deposit_type, 'none') = 'percent' AND COALESCE(v_biz.deposit_value, 0) > 0 THEN
      v_group_deposit := ROUND((v_total_price * LEAST(100, GREATEST(0, v_biz.deposit_value))) / 100.0, 2);
    ELSE
      v_group_deposit := v_total_price;
    END IF;
    IF v_group_deposit <= 0 THEN
      v_group_deposit := v_total_price;
    END IF;
    v_hold_mins := GREATEST(15, LEAST(240, COALESCE(v_biz.spei_hold_minutes, 60)));
    v_hold_expires := CASE WHEN v_receipt IS NOT NULL THEN NOW() + interval '24 hours' ELSE NOW() + make_interval(mins => v_hold_mins) END;
    v_pay_status := 'pending_spei';
    v_pay_method := 'spei_direct';
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Modalidad de pago no válida.');
  END IF;

  v_deposit_left := v_group_deposit;
  v_cursor_min := v_base_start_min;

  -- Bloque atómico con subtransacción para rollback limpio si algún invitado no cabe
  BEGIN
    -- Procesar primero invitados con especialista explícito en multi_staff, luego automáticos
    FOR v_item IN
      SELECT
        ord::INT AS idx,
        NULLIF(trim(COALESCE(elem->>'guest_name', '')), '') AS guest_name,
        (elem->>'service_id')::uuid AS service_id,
        CASE
          WHEN NULLIF(trim(COALESCE(elem->>'specialist_id', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (trim(elem->>'specialist_id'))::uuid
          ELSE NULL
        END AS specialist_id
      FROM jsonb_array_elements(p_guests) WITH ORDINALITY AS t(elem, ord)
      ORDER BY
        CASE WHEN v_multi_staff AND NULLIF(trim(COALESCE(elem->>'specialist_id', '')), '') IS NOT NULL THEN 0 ELSE 1 END,
        ord ASC
    LOOP
      SELECT * INTO v_svc
      FROM public.services
      WHERE id = v_item.service_id
        AND business_id = p_business_id
        AND is_active = true;

      v_duration := COALESCE(v_svc.duration_minutes, 45);
      v_buffer := COALESCE(v_svc.buffer_minutes, 10);
      v_row_price := GREATEST(0, COALESCE(v_svc.price, 0));
      v_guest_label := COALESCE(
        v_item.guest_name,
        CASE WHEN v_item.idx = 1 THEN trim(p_organizer_name) ELSE format('Invitado %s', v_item.idx) END
      );

      v_spec_id := NULL;
      v_spec_name := NULL;

      IF v_multi_staff THEN
        IF v_item.specialist_id IS NOT NULL THEN
          SELECT ss.id, ss.name, ss.schedule_config
          INTO v_spec_id, v_spec_name, v_spec_schedule
          FROM public.staff_specialists ss
          WHERE ss.id = v_item.specialist_id
            AND ss.business_id = p_business_id
            AND COALESCE(ss.is_active, true) = true;

          IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('El especialista elegido para %s no está disponible.', v_guest_label);
          END IF;

          -- Intentar en el horario base; si otro invitado del mismo grupo ya ocupó a este especialista, avanzar consecutivo
          v_start_min := v_base_start_min;
          v_end_min := v_start_min + v_duration + v_buffer;
          v_slot_text := lpad((v_start_min / 60)::text, 2, '0') || ':' || lpad((v_start_min % 60)::text, 2, '0');
          v_start_ts := ((p_appointment_date::text || ' ' || v_slot_text)::timestamp AT TIME ZONE 'America/Mexico_City');
          v_end_ts := v_start_ts + make_interval(mins => v_duration + v_buffer);

          SELECT EXISTS (
            SELECT 1 FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = p_business_id
              AND o.appointment_date = p_appointment_date
              AND o.status NOT IN ('cancelada', 'no_show')
              AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
              AND o.specialist_id = v_spec_id
              AND o.time_slot ~ '^\d{2}:\d{2}$'
              AND v_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
              AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_end_min
          ) INTO v_conflict;

          -- Si chocó con una cita del mismo booking_group_id, encadenar justo después
          IF v_conflict THEN
            SELECT MAX(split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
            INTO v_start_min
            FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = p_business_id
              AND o.booking_group_id = v_group_id
              AND o.specialist_id = v_spec_id
              AND o.time_slot ~ '^\d{2}:\d{2}$';

            IF v_start_min IS NULL THEN
              RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('%s no está disponible en ese horario. Elige otro horario o especialista.', v_spec_name);
            END IF;

            v_end_min := v_start_min + v_duration + v_buffer;
            IF v_end_min > 1440 THEN
              RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay suficiente tiempo disponible en el día para este grupo.';
            END IF;
            v_slot_text := lpad((v_start_min / 60)::text, 2, '0') || ':' || lpad((v_start_min % 60)::text, 2, '0');
            v_start_ts := ((p_appointment_date::text || ' ' || v_slot_text)::timestamp AT TIME ZONE 'America/Mexico_City');
            v_end_ts := v_start_ts + make_interval(mins => v_duration + v_buffer);
          END IF;

          IF public.is_specialist_available_at(v_spec_schedule, v_dow, v_slot_text::TIME) IS NOT TRUE THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('%s no labora o está en descanso a las %s.', v_spec_name, v_slot_text);
          END IF;

          SELECT EXISTS (
            SELECT 1 FROM public.appointments o LEFT JOIN public.services os ON os.id = o.service_id
            WHERE o.business_id = p_business_id
              AND o.appointment_date = p_appointment_date
              AND o.status NOT IN ('cancelada', 'no_show')
              AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
              AND o.specialist_id = v_spec_id
              AND o.time_slot ~ '^\d{2}:\d{2}$'
              AND v_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
              AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_end_min
          ) INTO v_conflict;

          IF v_conflict THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('%s no tiene espacio libre suficiente para tu grupo en ese horario.', v_spec_name);
          END IF;

          SELECT EXISTS (
            SELECT 1 FROM public.blocked_slots bs
            WHERE bs.business_id = p_business_id
              AND (bs.specialist_id IS NULL OR bs.specialist_id = v_spec_id)
              AND bs.start_at < v_end_ts
              AND bs.end_at > v_start_ts
          ) INTO v_conflict;

          IF v_conflict THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('El horario seleccionado está bloqueado para %s.', v_spec_name);
          END IF;
        ELSE
          -- Auto-asignación simultánea en el horario base
          v_start_min := v_base_start_min;
          v_end_min := v_start_min + v_duration + v_buffer;
          IF v_end_min > 1440 THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay suficiente tiempo disponible en el día para este grupo.';
          END IF;
          v_slot_text := p_time_slot;
          v_start_ts := v_base_start_ts;
          v_end_ts := v_start_ts + make_interval(mins => v_duration + v_buffer);

          SELECT s.id, s.name
          INTO v_spec_id, v_spec_name
          FROM public.staff_specialists s
          LEFT JOIN (
            SELECT a.specialist_id, COUNT(*)::INT AS current_load
            FROM public.appointments a
            WHERE a.business_id = p_business_id
              AND a.appointment_date = p_appointment_date
              AND a.status NOT IN ('cancelada', 'no_show')
              AND (a.payment_status <> 'pending_spei' OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW()))
            GROUP BY a.specialist_id
          ) workload ON workload.specialist_id = s.id
          WHERE s.business_id = p_business_id
            AND COALESCE(s.is_active, TRUE) = TRUE
            AND public.is_specialist_available_at(s.schedule_config, v_dow, v_slot_text::TIME) = TRUE
            AND NOT EXISTS (
              SELECT 1
              FROM public.appointments o
              LEFT JOIN public.services os ON os.id = o.service_id
              WHERE o.business_id = p_business_id
                AND o.appointment_date = p_appointment_date
                AND o.status NOT IN ('cancelada', 'no_show')
                AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
                AND (o.specialist_id IS NULL OR o.specialist_id = s.id)
                AND o.time_slot ~ '^\d{2}:\d{2}$'
                AND v_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
                AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_end_min
            )
            AND NOT EXISTS (
              SELECT 1
              FROM public.blocked_slots bs
              WHERE bs.business_id = p_business_id
                AND (bs.specialist_id IS NULL OR bs.specialist_id = s.id)
                AND bs.start_at < v_end_ts
                AND bs.end_at > v_start_ts
            )
          ORDER BY COALESCE(workload.current_load, 0) ASC, s.created_at ASC, s.id ASC
          LIMIT 1;

          IF v_spec_id IS NULL THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('No hay suficientes lugares disponibles en este horario para las %s personas de tu grupo. Elige otro horario.', v_guest_count);
          END IF;
        END IF;
      ELSE
        -- Negocio de un solo especialista: programación consecutiva
        v_start_min := v_cursor_min;
        v_end_min := v_start_min + v_duration + v_buffer;
        IF v_end_min > 1440 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay suficiente tiempo consecutivo disponible en este horario para todo tu grupo.';
        END IF;
        v_slot_text := lpad((v_start_min / 60)::text, 2, '0') || ':' || lpad((v_start_min % 60)::text, 2, '0');
        v_start_ts := ((p_appointment_date::text || ' ' || v_slot_text)::timestamp AT TIME ZONE 'America/Mexico_City');
        v_end_ts := v_start_ts + make_interval(mins => v_duration + v_buffer);

        IF v_item.specialist_id IS NOT NULL THEN
          SELECT ss.id, ss.name, ss.schedule_config
          INTO v_spec_id, v_spec_name, v_spec_schedule
          FROM public.staff_specialists ss
          WHERE ss.id = v_item.specialist_id
            AND ss.business_id = p_business_id
            AND COALESCE(ss.is_active, true) = true;
        ELSE
          SELECT ss.id, ss.name, ss.schedule_config
          INTO v_spec_id, v_spec_name, v_spec_schedule
          FROM public.staff_specialists ss
          WHERE ss.business_id = p_business_id
            AND COALESCE(ss.is_active, true) = true
          ORDER BY ss.created_at ASC
          LIMIT 1;
        END IF;

        IF v_spec_id IS NOT NULL AND public.is_specialist_available_at(v_spec_schedule, v_dow, v_slot_text::TIME) IS NOT TRUE THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = format('No hay disponibilidad consecutiva para tu grupo a las %s.', v_slot_text);
        END IF;

        SELECT EXISTS (
          SELECT 1
          FROM public.appointments o
          LEFT JOIN public.services os ON os.id = o.service_id
          WHERE o.business_id = p_business_id
            AND o.appointment_date = p_appointment_date
            AND o.status NOT IN ('cancelada', 'no_show')
            AND (o.payment_status <> 'pending_spei' OR (o.spei_hold_expires_at IS NOT NULL AND o.spei_hold_expires_at > NOW()))
            AND o.time_slot ~ '^\d{2}:\d{2}$'
            AND v_start_min < (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int + COALESCE(os.duration_minutes, 45) + COALESCE(os.buffer_minutes, 10))
            AND (split_part(o.time_slot, ':', 1)::int * 60 + split_part(o.time_slot, ':', 2)::int) < v_end_min
        ) INTO v_conflict;

        IF v_conflict THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No hay suficientes espacios consecutivos libres en este horario para tu grupo.';
        END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.blocked_slots bs
          WHERE bs.business_id = p_business_id
            AND (bs.specialist_id IS NULL OR v_spec_id IS NULL OR bs.specialist_id = v_spec_id)
            AND bs.start_at < v_end_ts
            AND bs.end_at > v_start_ts
        ) INTO v_conflict;

        IF v_conflict THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Uno de los horarios consecutivos para tu grupo está bloqueado por el negocio.';
        END IF;

        v_cursor_min := v_end_min;
      END IF;

      -- Distribución exacta del anticipo total del grupo entre filas
      IF p_payment_mode = 'venue' THEN
        v_row_deposit := 0;
      ELSIF v_spei_opt = 'full' THEN
        v_row_deposit := v_row_price;
      ELSE
        v_row_deposit := LEAST(v_row_price, GREATEST(0, v_deposit_left));
        v_deposit_left := GREATEST(0, v_deposit_left - v_row_deposit);
      END IF;
      v_row_remaining := GREATEST(0, v_row_price - v_row_deposit);

      v_token := gen_random_uuid();

      INSERT INTO public.appointments (
        business_id, service_id, specialist_id, user_id,
        client_name, client_phone, client_email,
        appointment_date, time_slot,
        total_price, deposit_paid_amount, service_fee_amount, remaining_balance,
        payment_method, payment_capture_mode, spei_payment_option, payment_status,
        spei_receipt_url, spei_hold_expires_at, status, manage_token,
        booking_group_id, group_size, guest_name
      ) VALUES (
        p_business_id, v_svc.id, v_spec_id, auth.uid(),
        trim(p_organizer_name), trim(p_organizer_phone), NULLIF(trim(COALESCE(p_organizer_email, '')), ''),
        p_appointment_date, v_slot_text,
        v_row_price, v_row_deposit, 0, v_row_remaining,
        v_pay_method, 'none', v_spei_opt, v_pay_status,
        v_receipt, v_hold_expires, 'confirmada', v_token,
        v_group_id, v_guest_count, v_guest_label
      )
      RETURNING id, folio_number INTO v_appt_id, v_folio_number;

      v_results := v_results || jsonb_build_object(
        'appointment_id', v_appt_id,
        'manage_token', v_token,
        'folio_number', v_folio_number,
        'appointment_folio', CASE WHEN v_folio_number IS NOT NULL THEN ('RES-' || v_folio_number::text) ELSE NULL END,
        'guest_name', v_guest_label,
        'service_id', v_svc.id,
        'service_name', v_svc.name,
        'specialist_id', v_spec_id,
        'specialist_name', COALESCE(v_spec_name, 'Especialista'),
        'time_slot', v_slot_text,
        'price', v_row_price,
        'deposit_paid_amount', v_row_deposit,
        'remaining_balance', v_row_remaining
      );
    END LOOP;
  EXCEPTION
    WHEN SQLSTATE 'P0001' THEN
      RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;

  SELECT cp.client_number INTO v_client_number
  FROM public.client_profiles cp
  WHERE cp.business_id = p_business_id
    AND cp.client_phone = trim(p_organizer_phone)
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'booking_group_id', v_group_id,
    'group_size', v_guest_count,
    'scheduling_mode', CASE WHEN v_multi_staff THEN 'simultaneous' ELSE 'consecutive' END,
    'total_price', v_total_price,
    'deposit_paid_amount', v_group_deposit,
    'remaining_balance', GREATEST(0, v_total_price - v_group_deposit),
    'payment_status', v_pay_status,
    'client_number', v_client_number,
    'client_folio', CASE WHEN v_client_number IS NOT NULL THEN ('CLI-' || v_client_number::text) ELSE NULL END,
    'appointments', v_results
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_group_booking_spei_or_venue(uuid, text, text, text, date, text, text, jsonb, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_group_booking_spei_or_venue(uuid, text, text, text, date, text, text, jsonb, text, text) TO anon, authenticated, service_role;
