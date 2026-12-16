-- ==============================================================================
-- ORDEN EJECUTIVA C1.3 (BLOQUE 5) — ALTA EN PRODUCCIÓN PILOTO REAL: DARY LASHES
-- Especialista: Nallely Cantú | Catálogo Jerárquico (7 Base + 6 Retoques)
-- Motor Financiero: $215 B2C -> $160 netos Etapa 1 -> $185 netos Etapa 2
-- ==============================================================================

DO $BODY$
DECLARE
    v_biz_id        UUID := 'd1a2b3c4-5678-4abc-9def-100000000001';
    v_staff_id      UUID := 'd1a2b3c4-5678-4abc-9def-200000000001';
    v_beauty_id     UUID := 'd1a2b3c4-5678-4abc-9def-300000000001';
    v_deluxe_id     UUID := 'd1a2b3c4-5678-4abc-9def-300000000002';
    v_glam_id       UUID := 'd1a2b3c4-5678-4abc-9def-300000000003';
    v_ceja_hd_id    UUID := 'd1a2b3c4-5678-4abc-9def-300000000004';
    v_laminado_id   UUID := 'd1a2b3c4-5678-4abc-9def-300000000005';
    v_color_id      UUID := 'd1a2b3c4-5678-4abc-9def-300000000006';
    v_lifting_id    UUID := 'd1a2b3c4-5678-4abc-9def-300000000007';
    v_working_hours JSONB := '{
        "mon": {"active": true,  "start": "10:00", "end": "19:00"},
        "tue": {"active": true,  "start": "10:00", "end": "19:00"},
        "wed": {"active": true,  "start": "10:00", "end": "19:00"},
        "thu": {"active": true,  "start": "10:00", "end": "19:00"},
        "fri": {"active": true,  "start": "10:00", "end": "19:00"},
        "sat": {"active": true,  "start": "10:00", "end": "19:00"},
        "sun": {"active": false, "start": "10:00", "end": "15:00"}
    }'::jsonb;
    v_theme_config  JSONB := '{
        "primary_color": "#2C1338",
        "accent_color": "#E5A93C",
        "cta_text": "✦ AGENDAR EN DARY LASHES",
        "city": "Monterrey, N.L.",
        "whatsapp_phone": "5218182608821",
        "banners": [
            {
                "id": "dary-banner-1",
                "title": "DISEÑO DE MIRADA DE AUTOR",
                "subtitle": "Extensiones Beauty, Deluxe y Glam con máxima retención",
                "tag": "Dary Lashes · MTY",
                "bgStyle": "navy"
            },
            {
                "id": "dary-banner-2",
                "title": "CEJAS HD, LAMINADO & LIFTING",
                "subtitle": "Reserva en línea con $200 MXN de anticipo abonables a tu cita",
                "tag": "Agenda 24/7",
                "bgStyle": "gold"
            }
        ]
    }'::jsonb;
BEGIN
    -- 1. Negocio piloto Dary Lashes (preserva Urban Barbería intacta)
    INSERT INTO public.businesses (
        id, name, slug, type, subtitle, address, schedule, is_open,
        theme_config, working_hours, allow_pay_at_venue,
        deposit_type, deposit_value, cancellation_window_hours,
        booking_fee_amount, booking_fee_payer,
        maintenance_plan, maintenance_fee_per_booking, monthly_fixed_fee,
        setup_total_amount, setup_paid_amount, setup_installment_per_booking
    )
    VALUES (
        v_biz_id,
        'Dary Lashes',
        'dary-lashes',
        'lashes',
        'Estudio especializado en extensiones de pestañas, cejas HD y lifting',
        'Océano Ártico #204, Col. Loma Linda, Monterrey, N.L.',
        'Lun a Sáb: 10:00 – 19:00 · Dom: Cerrado',
        TRUE,
        v_theme_config,
        v_working_hours,
        FALSE,
        'fixed',
        200.00,
        24,
        15.00,
        'client',
        'flexible',
        15.00,
        0.00,
        2500.00,
        0.00,
        25.00
    )
    ON CONFLICT (slug) DO UPDATE SET
        name = EXCLUDED.name,
        type = EXCLUDED.type,
        subtitle = EXCLUDED.subtitle,
        address = EXCLUDED.address,
        schedule = EXCLUDED.schedule,
        is_open = EXCLUDED.is_open,
        theme_config = EXCLUDED.theme_config,
        working_hours = EXCLUDED.working_hours,
        allow_pay_at_venue = EXCLUDED.allow_pay_at_venue,
        deposit_type = EXCLUDED.deposit_type,
        deposit_value = EXCLUDED.deposit_value,
        cancellation_window_hours = EXCLUDED.cancellation_window_hours,
        booking_fee_amount = EXCLUDED.booking_fee_amount,
        booking_fee_payer = EXCLUDED.booking_fee_payer,
        maintenance_plan = EXCLUDED.maintenance_plan,
        maintenance_fee_per_booking = EXCLUDED.maintenance_fee_per_booking,
        monthly_fixed_fee = EXCLUDED.monthly_fixed_fee,
        setup_total_amount = EXCLUDED.setup_total_amount,
        setup_installment_per_booking = EXCLUDED.setup_installment_per_booking,
        updated_at = NOW()
    RETURNING id INTO v_biz_id;

    -- 2. Especialista: Nallely Cantú
    INSERT INTO public.staff_specialists (
        id, business_id, name, role, status, avatar_url, retention_rate, avg_duration_minutes
    )
    VALUES (
        v_staff_id,
        v_biz_id,
        'Nallely Cantú',
        'Lash & Brow Artist',
        'disponible',
        'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=200&auto=format&fit=crop&q=80',
        94.0,
        90
    )
    ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        role = EXCLUDED.role,
        status = EXCLUDED.status;

    -- 3. Catálogo Jerárquico: 7 Servicios Base
    INSERT INTO public.services (
        id, business_id, category, name, price, duration_minutes, buffer_minutes,
        is_vip, description, is_active, service_kind, parent_service_id, renewal_cycle_days
    )
    VALUES
        (v_beauty_id,   v_biz_id, 'Extensiones de Pestañas', 'Beauty',              600.00,  90, 10, FALSE, 'Set clásico natural diseñado a la forma de tu ojo.', TRUE, 'base', NULL, 90),
        (v_deluxe_id,   v_biz_id, 'Extensiones de Pestañas', 'Deluxe',              800.00, 120, 10, FALSE, 'Set híbrido / volumen medio equilibrado y ligero.', TRUE, 'base', NULL, 90),
        (v_glam_id,     v_biz_id, 'Extensiones de Pestañas', 'Glam',               1000.00, 150, 10, TRUE,  'Volumen completo de alto impacto y máxima definición.', TRUE, 'base', NULL, 90),
        (v_ceja_hd_id,  v_biz_id, 'Cejas',                   'Ceja HD',             350.00,  90, 10, FALSE, 'Diseño de ceja de alta definición según tu visagismo.', TRUE, 'base', NULL, 90),
        (v_laminado_id, v_biz_id, 'Cejas',                   'Laminado de Ceja',    200.00,  60, 10, FALSE, 'Alisado y peinado semipermanente para cejas definidas.', TRUE, 'base', NULL, 90),
        (v_color_id,    v_biz_id, 'Cejas',                   'Color en Ceja',       150.00,  30, 10, FALSE, 'Tinte especializado para realzar tono y densidad.', TRUE, 'base', NULL, 90),
        (v_lifting_id,  v_biz_id, 'Pestañas Naturales',      'Lifting de Pestañas', 300.00,  90, 10, FALSE, 'Elevación y curvatura natural de tu propia pestaña.', TRUE, 'base', NULL, 90)
    ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        category = EXCLUDED.category,
        price = EXCLUDED.price,
        duration_minutes = EXCLUDED.duration_minutes,
        buffer_minutes = EXCLUDED.buffer_minutes,
        is_vip = EXCLUDED.is_vip,
        description = EXCLUDED.description,
        is_active = TRUE,
        service_kind = EXCLUDED.service_kind,
        parent_service_id = EXCLUDED.parent_service_id,
        renewal_cycle_days = EXCLUDED.renewal_cycle_days;

    -- 4. Catálogo Jerárquico: 6 Retoques Vinculados (2 semanas y 3 semanas)
    INSERT INTO public.services (
        id, business_id, category, name, price, duration_minutes, buffer_minutes,
        is_vip, description, is_active, service_kind, parent_service_id, renewal_cycle_days
    )
    VALUES
        ('d1a2b3c4-5678-4abc-9def-300000000101', v_biz_id, 'Extensiones de Pestañas', 'Beauty · Retoque 2 semanas', 250.00,  60, 10, FALSE, 'Mantenimiento y reposición a los 14 días.', TRUE, 'retouch_2w', v_beauty_id, 90),
        ('d1a2b3c4-5678-4abc-9def-300000000102', v_biz_id, 'Extensiones de Pestañas', 'Beauty · Retoque 3 semanas', 350.00,  60, 10, FALSE, 'Mantenimiento y reposición a los 21 días.', TRUE, 'retouch_3w', v_beauty_id, 90),
        ('d1a2b3c4-5678-4abc-9def-300000000201', v_biz_id, 'Extensiones de Pestañas', 'Deluxe · Retoque 2 semanas', 350.00,  60, 10, FALSE, 'Mantenimiento y reposición a los 14 días.', TRUE, 'retouch_2w', v_deluxe_id, 90),
        ('d1a2b3c4-5678-4abc-9def-300000000202', v_biz_id, 'Extensiones de Pestañas', 'Deluxe · Retoque 3 semanas', 450.00,  60, 10, FALSE, 'Mantenimiento y reposición a los 21 días.', TRUE, 'retouch_3w', v_deluxe_id, 90),
        ('d1a2b3c4-5678-4abc-9def-300000000301', v_biz_id, 'Extensiones de Pestañas', 'Glam · Retoque 2 semanas',   450.00,  90, 10, FALSE, 'Mantenimiento y reposición a los 14 días.', TRUE, 'retouch_2w', v_glam_id,   90),
        ('d1a2b3c4-5678-4abc-9def-300000000302', v_biz_id, 'Extensiones de Pestañas', 'Glam · Retoque 3 semanas',   550.00, 120, 10, FALSE, 'Mantenimiento y reposición a los 21 días.', TRUE, 'retouch_3w', v_glam_id,   90)
    ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        category = EXCLUDED.category,
        price = EXCLUDED.price,
        duration_minutes = EXCLUDED.duration_minutes,
        buffer_minutes = EXCLUDED.buffer_minutes,
        description = EXCLUDED.description,
        is_active = TRUE,
        service_kind = EXCLUDED.service_kind,
        parent_service_id = EXCLUDED.parent_service_id,
        renewal_cycle_days = EXCLUDED.renewal_cycle_days;
END $BODY$;
