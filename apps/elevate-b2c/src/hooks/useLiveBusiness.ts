import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { DEFAULT_WORKING_HOURS, type Business, type Promotion, type Service, type ServiceMediaItem, type StaffMember, type VerticalKey } from '../types'

export function useLiveBusiness(identifier: string = 'dary-lashes') {
  const [business, setBusiness] = useState<Business | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null
    let reloadTimer: number | null = null
    let subscribedBizId: string | null = null

    async function loadData(silent = false) {
      if (!silent) setLoading(true)
      try {
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier)

        const PUBLIC_BUSINESS_COLS =
          'id, name, slug, type, subtitle, address, city, latitude, longitude, maps_url, location_verified, archived_at, ' +
          'enabled_modules, modules_enabled, ui_labels, schedule, is_open, platform_suspended, theme_config, working_hours, ' +
          'allow_pay_at_venue, deposit_type, deposit_value, deposit_new_clients_only, cancellation_window_hours, ' +
          'booking_fee_amount, booking_fee_payer, min_advance_booking_hours, max_advance_booking_days, ' +
          'noshow_grace_minutes, card_enabled, spei_hold_minutes, spei_enabled, ' +
          'spei_bank_name, spei_clabe, spei_beneficiary'

        let query = supabase
          .from('businesses')
          .select(PUBLIC_BUSINESS_COLS)
          .is('archived_at', null)
          .neq('platform_suspended', true)
        if (isUuid) {
          query = query.eq('id', identifier)
        } else {
          query = query.eq('slug', identifier)
        }

        const { data: rawBizData, error: bizError } = await query.maybeSingle()
        const bizData = rawBizData as any

        if (bizError || !bizData) {
          setBusiness(null)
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
            .select('id, business_id, name, role, status, retention_rate, avg_duration_minutes, avatar_url, is_active, created_at')
            .eq('business_id', bizData.id)
            .neq('is_active', false)
            .order('created_at', { ascending: true }),
          supabase
            .from('promotions')
            .select('*')
            .eq('business_id', bizData.id)
            .eq('is_active', true)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: false }),
        ])

        const servicesData = servicesRes.data || []
        const staffData = staffRes.data || []
        const promosData = promosRes.data || []

        const mappedServices: Service[] = servicesData.map((s: any) => {
          const rawGallery = Array.isArray(s.gallery_urls) ? s.gallery_urls : []
          const parsedGallery: ServiceMediaItem[] = rawGallery
            .filter((item: any) => item && typeof item.url === 'string' && item.url.trim().length > 0)
            .map((item: any) => ({
              url: String(item.url).trim(),
              mediaType: (item.mediaType === 'video' || item.media_type === 'video' ? 'video' : 'image') as 'image' | 'video',
              caption: typeof item.caption === 'string' ? item.caption : undefined,
            }))
          const fallbackUrl = typeof s.media_url === 'string' && s.media_url.trim().length > 0 ? s.media_url.trim() : undefined
          const fallbackType = (s.media_type === 'video' ? 'video' : 'image') as 'image' | 'video'
          const galleryUrls: ServiceMediaItem[] = parsedGallery.length > 0
            ? parsedGallery
            : (fallbackUrl ? [{ url: fallbackUrl, mediaType: fallbackType }] : [])

          return {
            id: s.id,
            businessId: s.business_id,
            category: s.category,
            name: s.name,
            price: Number(s.price),
            durationMinutes: s.duration_minutes || 45,
            bufferMinutes: Number(s.buffer_minutes ?? 10),
            isVip: Boolean(s.is_vip),
            description: s.description || '',
            serviceKind: (s.service_kind || 'base') as any,
            parentServiceId: s.parent_service_id || null,
            renewalCycleDays: Number(s.renewal_cycle_days ?? 90),
            mediaUrl: galleryUrls[0]?.url || fallbackUrl,
            mediaType: galleryUrls[0]?.mediaType || fallbackType,
            galleryUrls,
          }
        })

        const mappedStaff: StaffMember[] = staffData.map((st: any) => ({
          id: st.id,
          businessId: st.business_id,
          name: st.name,
          role: st.role,
          status: st.status as any,
          retentionRate: Number(st.retention_rate || 0),
          avgDurationMinutes: st.avg_duration_minutes || 45,
          avatarUrl: st.avatar_url || '',
          scheduleBlocks: [],
        }))

        const mappedPromotions: Promotion[] = promosData.map((p: any) => ({
          id: p.id,
          businessId: p.business_id,
          title: p.title,
          description: p.description || '',
          promoPrice: p.promo_price !== null && p.promo_price !== undefined ? Number(p.promo_price) : null,
          discountLabel: p.discount_label || '',
          mediaUrl: p.media_url || undefined,
          mediaType: (p.media_type || 'image') as 'image' | 'video',
          validUntil: p.valid_until || null,
          requiresIdVerification: Boolean(p.requires_id_verification),
          promoType: (p.promo_type || 'discount') as any,
          rulesConfig: (p.rules_config && typeof p.rules_config === 'object') ? {
            requiredReferrals: p.rules_config.required_referrals ?? p.rules_config.requiredReferrals,
            requiredVisits: p.rules_config.required_visits ?? p.rules_config.requiredVisits,
            rewardType: p.rules_config.reward_type ?? p.rules_config.rewardType,
            rewardValue: p.rules_config.reward_value ?? p.rules_config.rewardValue,
            rewardServiceIds: p.rules_config.reward_service_ids ?? p.rules_config.rewardServiceIds,
            rewardServiceNames: p.rules_config.reward_service_names ?? p.rules_config.rewardServiceNames,
            rewardExpiryDays: p.rules_config.reward_expiry_days ?? p.rules_config.rewardExpiryDays,
            friendBenefitLabel: p.rules_config.friend_benefit_label ?? p.rules_config.friendBenefitLabel,
            discountPercent: p.rules_config.discount_percent ?? p.rules_config.discountPercent,
            discountFixed: p.rules_config.discount_fixed ?? p.rules_config.discountFixed,
          } : {},
          isActive: Boolean(p.is_active),
          sortOrder: Number(p.sort_order ?? 0),
          createdAt: p.created_at,
        }))

        const theme = bizData.theme_config || {}
        const primaryColor = theme.primary_color || theme.primaryColor || '#0A1628'
        const accentColor = theme.accent_color || theme.accentColor || '#D8B25A'
        const rawCta = theme.cta_text || theme.ctaText || 'Agendar cita'
        const ctaText = String(rawCta).replace(/^✦\s*/, '')
        const verticalKey = (theme.vertical_key || bizData.type || 'general') as VerticalKey

        const rawBanners = (Array.isArray(theme.banners) && theme.banners.length > 0)
          ? theme.banners
          : (Array.isArray(theme.promo_banners) && theme.promo_banners.length > 0)
            ? theme.promo_banners
            : []

        const banners = rawBanners.map((b: any, idx: number) => ({
          id: b.id || `promo-${idx}`,
          title: b.title || bizData.name,
          subtitle: b.subtitle || '',
          tag: b.tag || 'Destacado',
          bgStyle: (b.bgStyle || 'gold') as any,
          price: b.price || '',
          imageUrl: b.imageUrl || theme.banner_url,
          mediaType: (b.mediaType || (b.imageUrl ? 'image' : theme.banner_media_type) || 'image') as 'image' | 'video',
          linkedPromotionId: b.linkedPromotionId || b.linked_promotion_id || null,
        }))

        const fullBusiness: Business = {
          id: bizData.id,
          name: bizData.name,
          category: bizData.type as any,
          verticalKey,
          slug: bizData.slug,
          logoUrl: theme.logo_url || undefined,
          bannerUrl: theme.banner_url || undefined,
          bannerMediaType: (theme.banner_media_type || 'image') as 'image' | 'video',
          address: bizData.address || '',
          city: bizData.city || theme.city || '',
          latitude: bizData.latitude !== null && bizData.latitude !== undefined ? Number(bizData.latitude) : null,
          longitude: bizData.longitude !== null && bizData.longitude !== undefined ? Number(bizData.longitude) : null,
          mapsUrl: bizData.maps_url || theme.maps_url || null,
          locationVerified: Boolean(bizData.location_verified),
          archivedAt: bizData.archived_at || null,
          enabledModules: bizData.enabled_modules && typeof bizData.enabled_modules === 'object' ? bizData.enabled_modules : {},
          modules_enabled: {
            multi_staff: Boolean(bizData.modules_enabled?.multi_staff),
            walk_ins: Boolean(bizData.modules_enabled?.walk_ins),
            retail_pos: Boolean(bizData.modules_enabled?.retail_pos),
            commissions: Boolean(bizData.modules_enabled?.commissions),
            tech_notes: bizData.modules_enabled?.tech_notes !== false,
          },
          ui_labels: bizData.ui_labels && typeof bizData.ui_labels === 'object' ? bizData.ui_labels : {},
          schedule: bizData.schedule || 'Lun a Sáb: 10:00 – 20:00',
          isOpen: Boolean(bizData.is_open),
          rating: Number(theme.rating || 5.0),
          reviewCount: Number(theme.review_count || 0),
          primaryColor,
          accentColor,
          ctaText,
          workingHours: bizData.working_hours || DEFAULT_WORKING_HOURS,
          allowPayAtVenue: bizData.allow_pay_at_venue !== false,
          depositType: (bizData.deposit_type || 'none') as 'none' | 'fixed' | 'percent',
          depositValue: Number(bizData.deposit_value || 0),
          depositNewClientsOnly: Boolean(bizData.deposit_new_clients_only),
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
          cardEnabled: bizData.card_enabled !== false,
          speiHoldMinutes: Number(bizData.spei_hold_minutes ?? 60),
          speiEnabled: bizData.spei_enabled !== false,
          speiBankName: bizData.spei_bank_name || null,
          speiClabe: bizData.spei_clabe || null,
          speiBeneficiary: bizData.spei_beneficiary || null,
          platformBalanceDue: Number(bizData.platform_balance_due ?? 0),
          whatsappPhone: theme.whatsapp_phone || undefined,
          banners,
          services: mappedServices,
          staff: mappedStaff,
          promotions: mappedPromotions,
        }

        if (!cancelled) setBusiness(fullBusiness)

        if (!cancelled && !subscribedBizId && bizData.id) {
          subscribedBizId = bizData.id
          const scheduleReload = () => {
            if (reloadTimer !== null) window.clearTimeout(reloadTimer)
            reloadTimer = window.setTimeout(() => {
              if (!cancelled) void loadData(true)
            }, 250)
          }
          channel = supabase
            .channel(`b2c-live-biz-${bizData.id}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'businesses', filter: `id=eq.${bizData.id}` }, scheduleReload)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'services', filter: `business_id=eq.${bizData.id}` }, scheduleReload)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_specialists', filter: `business_id=eq.${bizData.id}` }, scheduleReload)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'promotions', filter: `business_id=eq.${bizData.id}` }, scheduleReload)
            .subscribe()
        }
      } catch {
        if (!silent && !cancelled) setBusiness(null)
      } finally {
        if (!silent && !cancelled) setLoading(false)
      }
    }

    void loadData(false)

    return () => {
      cancelled = true
      if (reloadTimer !== null) window.clearTimeout(reloadTimer)
      if (channel) {
        void supabase.removeChannel(channel)
      }
    }
  }, [identifier])

  return { business, loading }
}
