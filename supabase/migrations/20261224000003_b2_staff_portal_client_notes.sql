-- ==============================================================================
-- ORDEN EJECUTIVA B2 — ELEVATE NODE
-- Historial y Preferencias del Cliente en Portal Móvil del Staff
-- Agrega LEFT JOIN LATERAL hacia public.client_profiles aislado por business_id
-- ==============================================================================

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
BEGIN
    SELECT st.*, b.name AS biz_name, b.theme_config->>'logo_url' AS biz_logo_url
    INTO v_st
    FROM public.staff_specialists st
    JOIN public.businesses b ON b.id = st.business_id
    WHERE st.id = p_staff_id
      AND st.business_id = p_business_id
      AND COALESCE(st.is_active, true) = true;

    IF NOT FOUND OR v_st.device_token IS NULL OR COALESCE(p_device_token, '') <> v_st.device_token THEN
        RETURN jsonb_build_object('ok', false, 'error', 'SESSION_REVOKED');
    END IF;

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
        'notifications', v_notifs
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_staff_portal_feed(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_staff_portal_feed(uuid, uuid, text) TO anon, authenticated, service_role;
