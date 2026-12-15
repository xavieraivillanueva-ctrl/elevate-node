import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { BUSINESSES as fallbackBusinesses } from '../data/businesses'
import { DEFAULT_WORKING_HOURS, type Business, type Service, type StaffMember } from '../types'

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

        const [servicesRes, staffRes] = await Promise.all([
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
        ])

        const servicesData = servicesRes.data
        const staffData = staffRes.data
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
              icon: s.is_vip ? '👑' :
                    s.category?.toLowerCase().includes('barba') ? '🪒' :
                    s.category?.toLowerCase().includes('pestañ') || s.category?.toLowerCase().includes('lash') ? '👁️' :
                    s.category?.toLowerCase().includes('uñ') ? '💅' :
                    s.category?.toLowerCase().includes('combo') ? '⭐' :
                    s.category?.toLowerCase().includes('spa') ? '💆' : '✂️',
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

        const theme = bizData.theme_config || {}
        const primaryColor = theme.primary_color || theme.primaryColor || '#0A1628'
        const accentColor = theme.accent_color || theme.accentColor || '#D4A017'
        const ctaText = theme.cta_text || theme.ctaText || (bizData.type === 'spa' ? '✦ RESERVAR SESIÓN DE SPA' : '✦ AGENDAR CITA AHORA')

        // Homologación C1.1: leer theme.banners primero (guardado por B2B Storefront Studio), con fallback seguro a promo_banners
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
            }))
          : localMock.banners

        const fullBusiness: Business = {
          id: bizData.id,
          name: bizData.name,
          category: bizData.type as any,
          slug: bizData.slug,
          logoUrl: theme.logo_url || undefined,
          address: bizData.address,
          city: 'CDMX',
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
          cancellationWindowHours: Number(bizData.cancellation_window_hours ?? 12),
          whatsappPhone: theme.whatsapp_phone || undefined,
          banners,
          services: mappedServices,
          staff: mappedStaff,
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
