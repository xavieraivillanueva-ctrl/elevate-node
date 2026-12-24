-- ==============================================================================
-- ORDEN EJECUTIVA B1 — ELEVATE NODE
-- Arquitectura Multi-Tenant Vertical Barbería:
-- Feature Flags, Diccionario Dinámico, Multi-Staff, Walk-Ins y Comisiones
-- Base: Dary Lashes preservada 100% con defaults seguros (multi_staff = false)
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- BLOQUE 1 — FEATURE FLAGS Y DICCIONARIO DINÁMICO (public.businesses)
-- ------------------------------------------------------------------------------
ALTER TABLE public.businesses
ADD COLUMN IF NOT EXISTS modules_enabled JSONB NOT NULL DEFAULT '{"multi_staff": false, "walk_ins": false, "retail_pos": false, "commissions": false, "tech_notes": true}'::jsonb,
ADD COLUMN IF NOT EXISTS ui_labels JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Respetar C3.6 (column-level SELECT grants en public.businesses)
GRANT SELECT (modules_enabled, ui_labels) ON public.businesses TO anon, authenticated;

-- Configuración automática para tenants con type = 'barberia'
-- (Dary Lashes con type = 'lashes' conserva estrictamente los defaults seguros)
UPDATE public.businesses
SET
  modules_enabled = '{"multi_staff": true, "walk_ins": true, "retail_pos": true, "commissions": true, "tech_notes": false}'::jsonb,
  ui_labels = '{"staff_singular": "Barbero", "staff_plural": "Barberos", "service_action": "Corte"}'::jsonb
WHERE type = 'barberia';

-- ------------------------------------------------------------------------------
-- BLOQUE 2 — CONSOLIDACIÓN MULTI-STAFF Y CONCURRENCIA POR SILLA
-- ------------------------------------------------------------------------------
ALTER TABLE public.staff_specialists
ADD COLUMN IF NOT EXISTS schedule_config JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Respetar C3.6 (column-level SELECT grants en public.staff_specialists)
GRANT SELECT (schedule_config) ON public.staff_specialists TO anon, authenticated;

-- Reafirmar RLS y blindar mutaciones en public.staff_specialists
ALTER TABLE public.staff_specialists ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.staff_specialists FROM anon;
DROP POLICY IF EXISTS "staff_owner_manage" ON public.staff_specialists;
CREATE POLICY "staff_owner_manage"
ON public.staff_specialists
FOR ALL
TO authenticated
USING (public.is_business_member(business_id))
WITH CHECK (public.is_business_member(business_id));

-- Índice único anticolisión por silla (evita doble reserva simultánea por barbero)
CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_chair_collision_prevention
ON public.appointments (business_id, specialist_id, appointment_date, time_slot)
WHERE status NOT IN ('cancelada', 'no_show');

-- Actualización de RPC get_busy_slots con soporte multi-silla / concurrencia total
CREATE OR REPLACE FUNCTION public.get_busy_slots(
    p_business_id uuid,
    p_date date,
    p_specialist_id uuid DEFAULT NULL::uuid
)
RETURNS TABLE(
    time_slot text,
    specialist_id uuid,
    duration_minutes integer,
    buffer_minutes integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_multi_staff BOOLEAN := FALSE;
    v_active_staff_count INTEGER := 1;
BEGIN
    SELECT COALESCE((b.modules_enabled->>'multi_staff')::boolean, FALSE)
    INTO v_multi_staff
    FROM public.businesses b
    WHERE b.id = p_business_id;

    v_multi_staff := COALESCE(v_multi_staff, FALSE);

    -- Caso A: especialista específico seleccionado
    IF p_specialist_id IS NOT NULL THEN
        RETURN QUERY
        SELECT
            a.time_slot,
            a.specialist_id,
            COALESCE(s.duration_minutes, 45) AS duration_minutes,
            COALESCE(s.buffer_minutes, 15) AS buffer_minutes
        FROM public.appointments a
        LEFT JOIN public.services s ON s.id = a.service_id
        WHERE a.business_id = p_business_id
          AND a.appointment_date = p_date
          AND a.status NOT IN ('cancelada', 'no_show')
          AND (
              a.payment_status <> 'pending_spei'
              OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
          )
          AND a.specialist_id = p_specialist_id;
        RETURN;
    END IF;

    -- Caso B: "Cualquier barbero disponible" en negocio multi_staff = true
    IF v_multi_staff THEN
        SELECT GREATEST(1, COUNT(*)::int)
        INTO v_active_staff_count
        FROM public.staff_specialists ss
        WHERE ss.business_id = p_business_id
          AND COALESCE(ss.is_active, TRUE) = TRUE
          AND ss.status <> 'descanso';

        RETURN QUERY
        WITH active_appts AS (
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
        slots AS (
            SELECT generate_series(0, 1410, 30) AS slot_min
        )
        SELECT
            to_char(make_time(sl.slot_min / 60, sl.slot_min % 60, 0), 'HH24:MI') AS time_slot,
            NULL::uuid AS specialist_id,
            30 AS duration_minutes,
            0 AS buffer_minutes
        FROM slots sl
        JOIN active_appts aa
          ON sl.slot_min >= aa.start_m
         AND sl.slot_min < aa.end_m
        GROUP BY sl.slot_min
        HAVING COUNT(DISTINCT COALESCE(aa.specialist_id, aa.id)) >= v_active_staff_count
        ORDER BY sl.slot_min;
        RETURN;
    END IF;

    -- Caso C: comportamiento original para estudios individuales (Dary Lashes)
    RETURN QUERY
    SELECT
        a.time_slot,
        a.specialist_id,
        COALESCE(s.duration_minutes, 45) AS duration_minutes,
        COALESCE(s.buffer_minutes, 15) AS buffer_minutes
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.business_id = p_business_id
      AND a.appointment_date = p_date
      AND a.status NOT IN ('cancelada', 'no_show')
      AND (
          a.payment_status <> 'pending_spei'
          OR (a.spei_hold_expires_at IS NOT NULL AND a.spei_hold_expires_at > NOW())
      );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_busy_slots(uuid, date, uuid) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- BLOQUE 3 — FLUJO WALK-IN / TURNO EXPRESS (public.appointments)
-- ------------------------------------------------------------------------------
ALTER TABLE public.appointments
ADD COLUMN IF NOT EXISTS is_walk_in BOOLEAN NOT NULL DEFAULT false;

-- Extensión aditiva y no destructiva de payment_method para cobro presencial
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_payment_method_check;
ALTER TABLE public.appointments
ADD CONSTRAINT appointments_payment_method_check
CHECK (payment_method IN ('card', 'spei_direct', 'credit', 'venue', 'cash'));

-- ------------------------------------------------------------------------------
-- BLOQUE 4 — BASE DEL MOTOR DE COMISIONES (public.staff_commission_rules)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_commission_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    specialist_id UUID NOT NULL REFERENCES public.staff_specialists(id) ON DELETE CASCADE,
    service_commission_pct NUMERIC(5,2) NOT NULL DEFAULT 50.00 CHECK (service_commission_pct >= 0 AND service_commission_pct <= 100),
    product_commission_pct NUMERIC(5,2) NOT NULL DEFAULT 10.00 CHECK (product_commission_pct >= 0 AND product_commission_pct <= 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_business_specialist_commission UNIQUE (business_id, specialist_id)
);

CREATE INDEX IF NOT EXISTS idx_staff_commission_rules_business_id
ON public.staff_commission_rules(business_id);

CREATE INDEX IF NOT EXISTS idx_staff_commission_rules_specialist_id
ON public.staff_commission_rules(specialist_id);

ALTER TABLE public.staff_commission_rules ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.staff_commission_rules FROM anon, public;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.staff_commission_rules TO authenticated, service_role;

DROP POLICY IF EXISTS "Acceso exclusivo para administradores de la sede" ON public.staff_commission_rules;
CREATE POLICY "Acceso exclusivo para administradores de la sede"
ON public.staff_commission_rules
FOR ALL
TO authenticated
USING (public.is_business_member(business_id))
WITH CHECK (public.is_business_member(business_id));
