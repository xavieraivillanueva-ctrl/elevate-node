import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { BUSINESSES as fallbackBusinesses } from '../data/businesses'
import { DEFAULT_WORKING_HOURS, type Business, type Promotion, type Service, type StaffMember } from '../types'

export function useLiveBusiness(identifier: string = 'urban-barberia') {
  const [business, setBusiness] = useState<Business | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function loadData() {
      setLoading(true)
      try {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier)

        let query = supabase.from('businesses').select('*')
        if (isUuid) {
          query = query.eq('id', identifier)
        } else {
          query = query.eq('slug', identifier)
        }

        const { data: bizData, error: bizError } = await query.single()

        if (bizError || !bizData) {
          console.warn('Usando fallback local para negocio:', bizError)
          const fallback = fallbackBusinesses.find(b => b.id === identifier || b.slug === identifier) || fallbackBusinesses[0]
          setBusiness(fallback)
          setLoading(false)
          return
        }

        const [servicesRes, staffRes, promosRes] = await Promise.all([
          supabase
            .from('services')
            .select('*')
            .eq('business_id', bizData.id)
            .eq('is_active', true)
            .order('is_vip', { ascending: false })
            .order('created_at', { ascending: true }),
          supabase
            .from('staff_specialists')
            .select('*')
            .eq('business_id', bizData.id)
            .order('created_at', { ascending: true }),
          supabase
            .from('promotions')
            .select('*')
            .eq('business_id', bizData.id)
            .eq('is_active', true)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: false }),
        ])

        const servicesData = servicesRes.data
        const staffData = staffRes.data
        const promosData = promosRes.data
        const localMock = fallbackBusinesses.find(b => b.slug === bizData.slug || b.id === bizData.id) || fallbackBusinesses[0]

        const mappedServices: Service[] = (servicesData && servicesData.length > 0)
          ? servicesData.map((s: any) => ({
              id: s.id,
              businessId: s.business_id,
              category: s.category,
              name: s.name,
              price: Number(s.price),
              durationMinutes: s.duration_minutes || 45,
              bufferMinutes: Number(s.buffer_minutes ?? 15),
              isVip: Boolean(s.is_vip),
              description: s.description || '',
              serviceKind: (s.service_kind || 'base') as any,
              parentServiceId: s.parent_service_id || null,
              renewalCycleDays: Number(s.renewal_cycle_days ?? 90),
              mediaUrl: s.media_url || undefined,
              mediaType: (s.media_type || 'image') as 'image' | 'video',
              icon: s.is_vip ? '👑' :
                    s.category?.toLowerCase().includes('barba') ? '🪒' :
                    s.category?.toLowerCase().includes('ceja') ? '✨' :
                    s.category?.toLowerCase().includes('pestañ') || s.category?.toLowerCase().includes('lash') ? '👁️' :
                    s.category?.toLowerCase().includes('uñ') ? '💅' :
                    s.category?.toLowerCase().includes('combo') ? '⭐' :
                    s.category?.toLowerCase().includes('spa') ? '💆' : '✨',
            }))
          : localMock.services

        const mappedStaff: StaffMember[] = (staffData && staffData.length > 0)
          ? staffData.map((st: any) => ({
              id: st.id,
              businessId: st.business_id,
              name: st.name,
              role: st.role,
              status: st.status as any,
              retentionRate: Number(st.retention_rate || 60),
              avgDurationMinutes: st.avg_duration_minutes || 35,
              avatarUrl: st.avatar_url || localMock.staff[0]?.avatarUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
              scheduleBlocks: localMock.staff[0]?.scheduleBlocks || [],
            }))
          : localMock.staff

        const mappedPromotions: Promotion[] = (promosData || []).map((p: any) => ({
          id: p.id,
          businessId: p.business_id,
          title: p.title,
          description: p.description || '',
          promoPrice: p.promo_price !== null && p.promo_price !== undefined ? Number(p.promo_price) : null,
          discountLabel: p.discount_label || '',
          mediaUrl: p.media_url || undefined,
          mediaType: (p.media_type || 'image') as 'image' | 'video',
          validUntil: p.valid_until || null,
          isActive: Boolean(p.is_active),
          sortOrder: Number(p.sort_order ?? 0),
          createdAt: p.created_at,
        }))

        const theme = bizData.theme_config || {}
        const primaryColor = theme.primary_color || theme.primaryColor || '#0A1628'
        const accentColor = theme.accent_color || theme.accentColor || '#D4A017'
        const ctaText = theme.cta_text || theme.ctaText || (bizData.type === 'spa' ? '✦ RESERVAR SESIÓN DE SPA' : '✦ AGENDAR CITA AHORA')

        const rawBanners = (Array.isArray(theme.banners) && theme.banners.length > 0)
          ? theme.banners
          : (Array.isArray(theme.promo_banners) && theme.promo_banners.length > 0)
            ? theme.promo_banners
            : null

        const banners = rawBanners
          ? rawBanners.map((b: any, idx: number) => ({
              id: b.id || `promo-${idx}`,
              title: b.title || bizData.name,
              subtitle: b.subtitle || 'Experiencia exclusiva y personalizada',
              tag: b.tag || 'DESTACADO',
              bgStyle: (b.bgStyle || 'gold') as any,
              price: b.price || '',
              imageUrl: b.imageUrl || theme.banner_url,
              mediaType: (b.mediaType || (b.imageUrl ? 'image' : theme.banner_media_type) || 'image') as 'image' | 'video',
            }))
          : localMock.banners

        const fullBusiness: Business = {
          id: bizData.id,
          name: bizData.name,
          category: bizData.type as any,
          slug: bizData.slug,
          logoUrl: theme.logo_url || undefined,
          bannerUrl: theme.banner_url || undefined,
          bannerMediaType: (theme.banner_media_type || 'image') as 'image' | 'video',
          address: bizData.address,
          city: theme.city || 'Monterrey, N.L.',
          schedule: bizData.schedule,
          isOpen: bizData.is_open,
          rating: 4.9,
          reviewCount: 312,
          primaryColor,
          accentColor,
          ctaText,
          workingHours: bizData.working_hours || DEFAULT_WORKING_HOURS,
          allowPayAtVenue: bizData.allow_pay_at_venue !== false,
          depositType: (bizData.deposit_type || 'none') as 'none' | 'fixed' | 'percent',
          depositValue: Number(bizData.deposit_value || 0),
          cancellationWindowHours: Number(bizData.cancellation_window_hours ?? 24),
          bookingFeeAmount: Number(bizData.booking_fee_amount ?? 0),
          bookingFeePayer: (bizData.booking_fee_payer || 'client') as 'client' | 'business',
          maintenancePlan: (bizData.maintenance_plan || 'flexible') as 'flexible' | 'fixed',
          maintenanceFeePerBooking: Number(bizData.maintenance_fee_per_booking ?? 0),
          monthlyFixedFee: Number(bizData.monthly_fixed_fee ?? 0),
          setupTotalAmount: Number(bizData.setup_total_amount ?? 2500),
          setupPaidAmount: Number(bizData.setup_paid_amount ?? 0),
          setupInstallmentPerBooking: Number(bizData.setup_installment_per_booking ?? 25),
          minAdvanceBookingHours: Number(bizData.min_advance_booking_hours ?? 2),
          maxAdvanceBookingDays: Number(bizData.max_advance_booking_days ?? 45),
          noshowGraceMinutes: Number(bizData.noshow_grace_minutes ?? 20),
          speiEnabled: bizData.spei_enabled !== false,
          speiBankName: bizData.spei_bank_name || null,
          speiClabe: bizData.spei_clabe || bizData.clabe_payout || null,
          speiBeneficiary: bizData.spei_beneficiary || null,
          platformBalanceDue: Number(bizData.platform_balance_due ?? 0),
          whatsappPhone: theme.whatsapp_phone || undefined,
          banners,
          services: mappedServices,
          staff: mappedStaff,
          promotions: mappedPromotions,
        }

        setBusiness(fullBusiness)
      } catch (err) {
        console.error('Error al cargar datos de Supabase:', err)
        const fallback = fallbackBusinesses.find(b => b.id === identifier || b.slug === identifier) || fallbackBusinesses[0]
        setBusiness(fallback)
      } finally {
        setLoading(false)
      }
    }

    loadData()
  }, [identifier])

  return { business, loading }
}
