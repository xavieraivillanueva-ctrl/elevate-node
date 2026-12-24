-- =====================================================================
-- Elevate Node — Alta de negocio: The Men Gallery (Barbería Multi-Staff)
-- Migration: 20261224000003_seed_the_men_gallery_barberia.sql
-- Idempotente y 100% aislado (NO altera Dary Lashes).
-- =====================================================================

-- 1) Negocio principal: The Men Gallery
INSERT INTO public.businesses (
  id,
  name,
  slug,
  type,
  subtitle,
  address,
  city,
  schedule,
  is_open,
  platform_suspended,
  archived_at,
  working_hours,
  enabled_modules,
  modules_enabled,
  ui_labels,
  allow_pay_at_venue,
  spei_enabled,
  card_enabled,
  deposit_type,
  deposit_value,
  cancellation_window_hours,
  booking_fee_amount,
  booking_fee_payer,
  maintenance_plan,
  maintenance_fee_per_booking,
  monthly_fixed_fee,
  setup_total_amount,
  setup_paid_amount,
  setup_installment_per_booking,
  min_advance_booking_hours,
  max_advance_booking_days,
  noshow_grace_minutes,
  spei_hold_minutes,
  theme_config,
  updated_at
)
VALUES (
  'b2a3c4d5-6789-4abc-9def-200000000001',
  'The Men Gallery',
  'the-men-gallery',
  'barberia',
  'Peluquería tradicional para caballeros y niños en Cumbres 1er Sector. Prestamos servicio todos los días.',
  'Plaza Galerías Cumbres, Av. Paseo de los Leones 1613, Cumbres 1° Sector, 64610 Monterrey, N.L.',
  'Monterrey, N.L.',
  'Lun a Dom: 10:00 – 20:00',
  true,
  false,
  NULL,
  jsonb_build_object(
    'mon', jsonb_build_object('active', true, 'start', '10:00', 'end', '20:00'),
    'tue', jsonb_build_object('active', true, 'start', '10:00', 'end', '20:00'),
    'wed', jsonb_build_object('active', true, 'start', '10:00', 'end', '20:00'),
    'thu', jsonb_build_object('active', true, 'start', '10:00', 'end', '20:00'),
    'fri', jsonb_build_object('active', true, 'start', '10:00', 'end', '20:00'),
    'sat', jsonb_build_object('active', true, 'start', '10:00', 'end', '20:00'),
    'sun', jsonb_build_object('active', true, 'start', '10:00', 'end', '20:00')
  ),
  jsonb_build_object(
    'promotions', true,
    'staffPortal', true,
    'inventoryBom', false,
    'clinicalNotes', false,
    'retouchCycles', false
  ),
  jsonb_build_object(
    'multi_staff', true,
    'walk_ins', true,
    'retail_pos', true,
    'commissions', true,
    'tech_notes', false
  ),
  jsonb_build_object(
    'staff_singular', 'Barbero',
    'staff_plural', 'Barberos',
    'service_noun', 'Corte',
    'client_singular', 'Cliente',
    'client_plural', 'Clientes'
  ),
  true,
  true,
  false,
  'none',
  0.00,
  12,
  0.00,
  'business',
  'fixed',
  0.00,
  599.00,
  0.00,
  0.00,
  0.00,
  1,
  30,
  15,
  60,
  jsonb_build_object(
    'vertical_key', 'barberia',
    'city', 'Monterrey, N.L.',
    'primary_color', '#0A1628',
    'accent_color', '#D8B25A',
    'b2b_theme', 'obsidian-gold',
    'cta_text', 'AGENDAR EN THE MEN GALLERY',
    'whatsapp_phone', '5218131199687',
    'rating', 4.9,
    'review_count', 8,
    'logo_url', 'https://ajwzthchhbbznmwbkzqq.supabase.co/storage/v1/object/public/elevate-media/banners/the-men-gallery-logo.png',
    'banner_url', 'https://ajwzthchhbbznmwbkzqq.supabase.co/storage/v1/object/public/elevate-media/banners/the-men-gallery-banner.png',
    'banner_media_type', 'image',
    'banners', jsonb_build_array(
      jsonb_build_object(
        'id', 'tmg-banner-cumple',
        'tag', 'Promoción Especial',
        'title', 'CORTE CUMPLEAÑERO GRATIS',
        'subtitle', 'Agenda previa cita durante la semana de tu cumpleaños (1 visita previa requerida).',
        'price', '$0',
        'bgStyle', 'gold'
      ),
      jsonb_build_object(
        'id', 'tmg-banner-vip',
        'tag', 'The Men Gallery · Cumbres',
        'title', 'CORTE VIP: CABELLO + BARBA',
        'subtitle', 'Incluye perfilado de barba, cejas, mascarilla facial y toalla caliente todos los días.',
        'price', '$199',
        'bgStyle', 'navy'
      )
    )
  ),
  now()
)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  type = EXCLUDED.type,
  subtitle = EXCLUDED.subtitle,
  address = EXCLUDED.address,
  city = EXCLUDED.city,
  schedule = EXCLUDED.schedule,
  is_open = EXCLUDED.is_open,
  platform_suspended = EXCLUDED.platform_suspended,
  archived_at = NULL,
  working_hours = EXCLUDED.working_hours,
  enabled_modules = EXCLUDED.enabled_modules,
  modules_enabled = EXCLUDED.modules_enabled,
  ui_labels = EXCLUDED.ui_labels,
  allow_pay_at_venue = EXCLUDED.allow_pay_at_venue,
  spei_enabled = EXCLUDED.spei_enabled,
  card_enabled = EXCLUDED.card_enabled,
  deposit_type = EXCLUDED.deposit_type,
  deposit_value = EXCLUDED.deposit_value,
  cancellation_window_hours = EXCLUDED.cancellation_window_hours,
  booking_fee_amount = EXCLUDED.booking_fee_amount,
  booking_fee_payer = EXCLUDED.booking_fee_payer,
  maintenance_plan = EXCLUDED.maintenance_plan,
  maintenance_fee_per_booking = EXCLUDED.maintenance_fee_per_booking,
  monthly_fixed_fee = EXCLUDED.monthly_fixed_fee,
  setup_total_amount = EXCLUDED.setup_total_amount,
  setup_paid_amount = EXCLUDED.setup_paid_amount,
  setup_installment_per_booking = EXCLUDED.setup_installment_per_booking,
  min_advance_booking_hours = EXCLUDED.min_advance_booking_hours,
  max_advance_booking_days = EXCLUDED.max_advance_booking_days,
  noshow_grace_minutes = EXCLUDED.noshow_grace_minutes,
  spei_hold_minutes = EXCLUDED.spei_hold_minutes,
  theme_config = EXCLUDED.theme_config,
  updated_at = now();

-- 2) Servicios (precios neuroventas -$1 + Promo Cumpleaños)
INSERT INTO public.services (
  id,
  business_id,
  category,
  name,
  price,
  duration_minutes,
  buffer_minutes,
  is_vip,
  description,
  is_active,
  service_kind
)
VALUES
  (
    'b2a3c4d5-6789-4abc-9def-200000000101',
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'Cortes VIP',
    'Corte VIP (Cabello + Barba)',
    199.00,
    50,
    10,
    true,
    'Incluye corte de cabello, perfilado de barba, cejas, mascarilla facial y toalla caliente.',
    true,
    'base'
  ),
  (
    'b2a3c4d5-6789-4abc-9def-200000000102',
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'Cortes',
    'Corte Cabello Adulto',
    149.00,
    35,
    10,
    false,
    'Corte clásico o moderno a tijera y máquina con terminado profesional.',
    true,
    'base'
  ),
  (
    'b2a3c4d5-6789-4abc-9def-200000000103',
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'Cortes',
    'Corte Infantil (14 años o menos)',
    99.00,
    30,
    10,
    false,
    'Corte tradicional para niños en un ambiente cómodo y familiar.',
    true,
    'base'
  ),
  (
    'b2a3c4d5-6789-4abc-9def-200000000104',
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'Barba',
    'Corte y Delineado de Barba',
    99.00,
    30,
    10,
    false,
    'Perfilado y delineado de barba con mascarilla facial y toalla caliente.',
    true,
    'base'
  ),
  (
    'b2a3c4d5-6789-4abc-9def-200000000105',
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'Promociones',
    'Corte Cumpleañero',
    0.00,
    35,
    10,
    false,
    'Corte GRATIS previa cita durante la semana de tu cumpleaños (requiere 1 visita previa).',
    true,
    'base'
  )
ON CONFLICT (id) DO UPDATE SET
  business_id = EXCLUDED.business_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  duration_minutes = EXCLUDED.duration_minutes,
  buffer_minutes = EXCLUDED.buffer_minutes,
  is_vip = EXCLUDED.is_vip,
  description = EXCLUDED.description,
  is_active = EXCLUDED.is_active,
  service_kind = EXCLUDED.service_kind;

-- 3) Promoción activa de cumpleaños
INSERT INTO public.promotions (
  id,
  business_id,
  title,
  description,
  promo_price,
  discount_label,
  media_type,
  is_active,
  sort_order
)
VALUES (
  'b2a3c4d5-6789-4abc-9def-200000000201',
  (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
  'Corte Cumpleañero GRATIS',
  'Celebra tu cumpleaños con un corte gratis previa cita durante la semana de tu cumple. Válido con 1 visita previa registrada.',
  0.00,
  'GRATIS CUMPLEAÑOS',
  'image',
  true,
  1
)
ON CONFLICT (id) DO UPDATE SET
  business_id = EXCLUDED.business_id,
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  promo_price = EXCLUDED.promo_price,
  discount_label = EXCLUDED.discount_label,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order;

-- 4) Barberos iniciales editables (3 sillas)
INSERT INTO public.staff_specialists (
  id,
  business_id,
  name,
  role,
  status,
  avg_duration_minutes,
  pin,
  is_active
)
VALUES
  (
    'b2a3c4d5-6789-4abc-9def-200000000301',
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'Barbero 1 (Por asignar)',
    'Master Barber',
    'disponible',
    35,
    '1001',
    true
  ),
  (
    'b2a3c4d5-6789-4abc-9def-200000000302',
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'Barbero 2 (Por asignar)',
    'Barbero Especialista',
    'disponible',
    35,
    '1002',
    true
  ),
  (
    'b2a3c4d5-6789-4abc-9def-200000000303',
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'Barbero 3 (Por asignar)',
    'Barbero Aprendiz',
    'disponible',
    40,
    '1003',
    true
  )
ON CONFLICT (id) DO UPDATE SET
  business_id = EXCLUDED.business_id,
  name = EXCLUDED.name,
  role = EXCLUDED.role,
  status = EXCLUDED.status,
  avg_duration_minutes = EXCLUDED.avg_duration_minutes,
  is_active = EXCLUDED.is_active;

-- 5) Reglas de comisión 50/50 + 10% retail para los 3 barberos
INSERT INTO public.staff_commission_rules (
  business_id,
  specialist_id,
  service_commission_pct,
  product_commission_pct
)
VALUES
  (
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'b2a3c4d5-6789-4abc-9def-200000000301',
    50.00,
    10.00
  ),
  (
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'b2a3c4d5-6789-4abc-9def-200000000302',
    50.00,
    10.00
  ),
  (
    (SELECT id FROM public.businesses WHERE slug = 'the-men-gallery'),
    'b2a3c4d5-6789-4abc-9def-200000000303',
    50.00,
    10.00
  )
ON CONFLICT (business_id, specialist_id) DO UPDATE SET
  service_commission_pct = EXCLUDED.service_commission_pct,
  product_commission_pct = EXCLUDED.product_commission_pct;
