-- Migration: birthday_promo_id_verification
-- Zero-Trust private storage bucket and RPCs for birthday/ID-required promotions.
-- Client uploads ID photo via camera/gallery into private path: <business_id>/<auth.uid()>/<filename>
-- Business members view via temporary signed URL (5 min) and can validate or validate + delete photo.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'id-verifications',
  'id-verifications',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DROP POLICY IF EXISTS id_verif_auth_insert ON storage.objects;
CREATE POLICY id_verif_auth_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'id-verifications'
    AND (storage.foldername(name))[2] = auth.uid()::text
  );

DROP POLICY IF EXISTS id_verif_auth_select ON storage.objects;
CREATE POLICY id_verif_auth_select
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'id-verifications'
    AND (
      owner = auth.uid()
      OR (
        (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.is_business_member(((storage.foldername(name))[1])::uuid)
      )
    )
  );

DROP POLICY IF EXISTS id_verif_auth_delete ON storage.objects;
CREATE POLICY id_verif_auth_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'id-verifications'
    AND (
      owner = auth.uid()
      OR (
        (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND public.is_business_member(((storage.foldername(name))[1])::uuid)
      )
    )
  );

ALTER TABLE public.promotions
  ADD COLUMN IF NOT EXISTS requires_id_verification BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS promotion_id UUID REFERENCES public.promotions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS promo_label TEXT,
  ADD COLUMN IF NOT EXISTS promo_id_document_path TEXT,
  ADD COLUMN IF NOT EXISTS promo_verification_status TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS promo_verified_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'appointments_promo_verification_status_check'
      AND conrelid = 'public.appointments'::regclass
  ) THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_promo_verification_status_check
      CHECK (promo_verification_status IN ('none', 'pending', 'verified', 'rejected'));
  END IF;
END $$;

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
  v_appt public.appointments%ROWTYPE;
  v_clean_path TEXT := trim(COALESCE(p_id_document_path, ''));
  v_clean_label TEXT := left(trim(COALESCE(p_promo_label, 'Promoción con verificación')), 120);
  v_expected_prefix TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_authenticated');
  END IF;

  SELECT * INTO v_appt
  FROM public.appointments
  WHERE id = p_appointment_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found');
  END IF;

  IF v_appt.user_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  v_expected_prefix := v_appt.business_id::text || '/' || v_uid::text || '/';
  IF v_clean_path = '' OR left(v_clean_path, length(v_expected_prefix)) <> v_expected_prefix OR v_clean_path ~* '(\.\.|[\s<>])' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_document_path');
  END IF;

  UPDATE public.appointments
  SET promotion_id = p_promotion_id,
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

REVOKE ALL ON FUNCTION public.attach_appointment_promo_verification(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attach_appointment_promo_verification(uuid, text, text, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.review_appointment_promo_verification(
  p_appointment_id uuid,
  p_approved boolean,
  p_clear_document_path boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_appt public.appointments%ROWTYPE;
  v_next_status TEXT := CASE WHEN p_approved THEN 'verified' ELSE 'rejected' END;
  v_biz_name TEXT := 'el estudio';
BEGIN
  SELECT * INTO v_appt
  FROM public.appointments
  WHERE id = p_appointment_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'appointment_not_found');
  END IF;

  IF NOT (public.is_business_member(v_appt.business_id) OR auth.role() = 'service_role') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
  END IF;

  UPDATE public.appointments
  SET promo_verification_status = v_next_status,
      promo_verified_at = NOW(),
      promo_id_document_path = CASE WHEN p_clear_document_path THEN NULL ELSE promo_id_document_path END
  WHERE id = v_appt.id;

  SELECT COALESCE(name, 'el estudio') INTO v_biz_name
  FROM public.businesses
  WHERE id = v_appt.business_id;

  INSERT INTO public.notifications (
    recipient_user_id, recipient_phone, recipient_role, business_id, appointment_id, type, title, body, action_url, is_read
  ) VALUES (
    v_appt.user_id,
    v_appt.client_phone,
    'client',
    v_appt.business_id,
    v_appt.id,
    'new_booking',
    CASE WHEN p_approved THEN '¡Promoción validada!' ELSE 'Promoción no validada' END,
    CASE
      WHEN p_approved THEN 'Tu identificación fue validada en ' || v_biz_name || ' para ' || COALESCE(v_appt.promo_label, 'tu promoción') || '.'
      ELSE v_biz_name || ' no pudo validar tu identificación para ' || COALESCE(v_appt.promo_label, 'la promoción') || '. Escríbenos o lleva tu INE en tu cita.'
    END,
    '/?tab=citas',
    false
  );

  RETURN jsonb_build_object(
    'ok', true,
    'appointment_id', v_appt.id,
    'promo_verification_status', v_next_status,
    'cleared_document', COALESCE(p_clear_document_path, false)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.review_appointment_promo_verification(uuid, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_appointment_promo_verification(uuid, boolean, boolean) TO authenticated, service_role;
