-- ==============================================================================
-- ORDEN EJECUTIVA C1.1 — ELEVATE NODE
-- HARDENING SQL, RLS MULTI-TENANT Y MOTOR DE AGENDA REAL
-- ==============================================================================

-- ==============================================================================
-- 1. CIERRE DE FUGA MULTI-TENANT (RLS)
-- ==============================================================================

-- 1.1 Eliminar políticas permisivas legacy (USING true) de migraciones iniciales
DROP POLICY IF EXISTS "Acceso público lectura negocios" ON public.businesses;
DROP POLICY IF EXISTS "Acceso público lectura staff" ON public.staff_specialists;
DROP POLICY IF EXISTS "Acceso público lectura servicios" ON public.services;
DROP POLICY IF EXISTS "Clientes pueden crear citas" ON public.appointments;
DROP POLICY IF EXISTS "Clientes pueden ver sus citas creadas" ON public.appointments;
DROP POLICY IF EXISTS "B2B puede leer todas las citas" ON public.appointments;

-- 1.2 Reafirmar políticas estrictas en appointments
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "appointments_b2c_insert" ON public.appointments;
CREATE POLICY "appointments_b2c_insert" ON public.appointments
    FOR INSERT
    WITH CHECK (
        client_name IS NOT NULL
        AND length(trim(client_name)) > 0
        AND client_phone IS NOT NULL
        AND length(trim(client_phone)) > 0
    );

DROP POLICY IF EXISTS "appointments_b2c_select" ON public.appointments;
CREATE POLICY "appointments_b2c_select" ON public.appointments
    FOR SELECT
    USING (auth.uid() IS NOT NULL AND auth.uid() = user_id);

DROP POLICY IF EXISTS "appointments_owner_manage" ON public.appointments;
CREATE POLICY "appointments_owner_manage" ON public.appointments
    FOR ALL
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

-- 1.3 Habilitar RLS y políticas multi-tenant estrictas en inventory_stock y daily_metrics
ALTER TABLE public.inventory_stock ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "inventory_owner_manage" ON public.inventory_stock;
CREATE POLICY "inventory_owner_manage" ON public.inventory_stock
    FOR ALL
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

ALTER TABLE public.daily_metrics ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "daily_metrics_owner_manage" ON public.daily_metrics;
CREATE POLICY "daily_metrics_owner_manage" ON public.daily_metrics
    FOR ALL
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

-- ==============================================================================
-- 2. CORRECCIÓN DE ESQUEMA Y TRIGGERS
-- ==============================================================================

-- 2.1 Ampliar CHECK constraint de businesses.type a los 6 giros reales + general
ALTER TABLE public.businesses DROP CONSTRAINT IF EXISTS businesses_type_check;
ALTER TABLE public.businesses
    ADD CONSTRAINT businesses_type_check
    CHECK (type IN ('barberia', 'lashes', 'nails', 'estetica', 'spa', 'salon', 'general'));

-- 2.2 Eliminar trigger mark_specialist_busy() que marcaba ocupado al agendar citas futuras
DROP TRIGGER IF EXISTS on_appointment_created ON public.appointments;
DROP FUNCTION IF EXISTS public.mark_specialist_busy();

-- 2.3 Constraint UNIQUE en appointments.stripe_session_id (permitiendo NULL para pagos en local)
CREATE UNIQUE INDEX IF NOT EXISTS appointments_stripe_session_id_unique
    ON public.appointments (stripe_session_id)
    WHERE stripe_session_id IS NOT NULL;

-- 2.4 Permitir user_id NULL (Guest Checkout desde WhatsApp) exigiendo client_name y client_phone NOT NULL
ALTER TABLE public.appointments ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.appointments ALTER COLUMN client_name SET NOT NULL;
ALTER TABLE public.appointments ALTER COLUMN client_phone SET NOT NULL;

-- ==============================================================================
-- 3. TABLAS Y CAMPOS DEL MOTOR DE DISPONIBILIDAD REAL
-- ==============================================================================

-- 3.1 Columnas de horario laboral y pago en local en businesses
ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS working_hours JSONB DEFAULT '{
        "mon": {"active": true,  "start": "09:00", "end": "19:00"},
        "tue": {"active": true,  "start": "09:00", "end": "19:00"},
        "wed": {"active": true,  "start": "09:00", "end": "19:00"},
        "thu": {"active": true,  "start": "09:00", "end": "19:00"},
        "fri": {"active": true,  "start": "09:00", "end": "19:00"},
        "sat": {"active": true,  "start": "09:00", "end": "18:00"},
        "sun": {"active": false, "start": "10:00", "end": "15:00"}
    }'::jsonb;

ALTER TABLE public.businesses
    ADD COLUMN IF NOT EXISTS allow_pay_at_venue BOOLEAN DEFAULT true;

-- 3.2 Columnas de buffer entre citas y servicio VIP en services
ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS buffer_minutes INTEGER DEFAULT 15;

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS is_vip BOOLEAN DEFAULT false;

-- 3.3 Tabla de bloqueos rápidos de horario (blocked_slots)
CREATE TABLE IF NOT EXISTS public.blocked_slots (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    specialist_id UUID REFERENCES public.staff_specialists(id) ON DELETE CASCADE,
    start_at TIMESTAMPTZ NOT NULL,
    end_at TIMESTAMPTZ NOT NULL,
    reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CHECK (end_at > start_at)
);

CREATE INDEX IF NOT EXISTS idx_blocked_slots_business_range
    ON public.blocked_slots (business_id, start_at, end_at);

ALTER TABLE public.blocked_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "blocked_slots_public_select" ON public.blocked_slots;
CREATE POLICY "blocked_slots_public_select" ON public.blocked_slots
    FOR SELECT USING (true);

DROP POLICY IF EXISTS "blocked_slots_owner_manage" ON public.blocked_slots;
CREATE POLICY "blocked_slots_owner_manage" ON public.blocked_slots
    FOR ALL
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

-- 3.4 Tabla de lista de espera (waitlist)
CREATE TABLE IF NOT EXISTS public.waitlist (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    service_id UUID REFERENCES public.services(id) ON DELETE SET NULL,
    client_name TEXT NOT NULL,
    client_phone TEXT NOT NULL,
    desired_date DATE NOT NULL,
    notified BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_waitlist_business_date
    ON public.waitlist (business_id, desired_date);

ALTER TABLE public.waitlist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "waitlist_public_insert" ON public.waitlist;
CREATE POLICY "waitlist_public_insert" ON public.waitlist
    FOR INSERT
    WITH CHECK (
        client_name IS NOT NULL
        AND length(trim(client_name)) > 0
        AND client_phone IS NOT NULL
        AND length(trim(client_phone)) > 0
    );

DROP POLICY IF EXISTS "waitlist_owner_manage" ON public.waitlist;
CREATE POLICY "waitlist_owner_manage" ON public.waitlist
    FOR ALL
    USING (public.is_business_member(business_id))
    WITH CHECK (public.is_business_member(business_id));

-- 3.5 RPC segura (sin exponer PII) para calcular horarios ocupados en B2C
CREATE OR REPLACE FUNCTION public.get_busy_slots(
    p_business_id UUID,
    p_date DATE,
    p_specialist_id UUID DEFAULT NULL
)
RETURNS TABLE (
    time_slot TEXT,
    specialist_id UUID,
    duration_minutes INT,
    buffer_minutes INT
)
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
    SELECT
        a.time_slot,
        a.specialist_id,
        COALESCE(s.duration_minutes, 45) AS duration_minutes,
        COALESCE(s.buffer_minutes, 15) AS buffer_minutes
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    WHERE a.business_id = p_business_id
      AND a.appointment_date = p_date
      AND a.status <> 'cancelada'
      AND (p_specialist_id IS NULL OR a.specialist_id = p_specialist_id OR a.specialist_id IS NULL);
$$;

GRANT EXECUTE ON FUNCTION public.get_busy_slots(UUID, DATE, UUID) TO anon, authenticated;

-- 3.6 Habilitar Realtime en blocked_slots, waitlist y businesses (idempotente)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'blocked_slots'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.blocked_slots;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'waitlist'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.waitlist;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'businesses'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.businesses;
    END IF;
END $$;
