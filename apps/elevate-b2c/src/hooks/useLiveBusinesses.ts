import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import type { Business, VerticalKey } from '../types'

export function useLiveBusinesses() {
  const [businesses, setBusinesses] = useState<Business[]>([])
  const [loading, setLoading] = useState(true)

  const fetchBusinesses = async () => {
    try {
      const { data, error } = await supabase
        .from('businesses')
        .select(`
          id,
          name,
          slug,
          type,
          subtitle,
          address,
          city,
          latitude,
          longitude,
          maps_url,
          location_verified,
          enabled_modules,
          schedule,
          is_open,
          theme_config,
          services (
            id,
            category,
            name,
            price,
            duration_minutes,
            description,
            is_active
          ),
          staff_specialists (
            id,
            name,
            role,
            avatar_url,
            status,
            is_active
          )
        `)
        .eq('is_open', true)
        .is('archived_at', null)
        .order('name', { ascending: true })

      if (error || !data) {
        setBusinesses([])
        setLoading(false)
        return
      }

      const mapped: Business[] = data.map((b: any) => {
        const theme = b.theme_config || {}
        const services = (b.services || [])
          .filter((s: any) => s.is_active !== false)
          .map((s: any) => ({
            id: s.id,
            businessId: b.id,
            category: s.category || 'General',
            name: s.name,
            price: Number(s.price),
            durationMinutes: s.duration_minutes || 45,
            description: s.description || '',
          }))

        const staff = (b.staff_specialists || [])
          .filter((st: any) => st.is_active !== false)
          .map((st: any) => ({
            id: st.id,
            businessId: b.id,
            name: st.name,
            role: st.role,
            status: st.status as any,
            avatarUrl: st.avatar_url || '',
            scheduleBlocks: [],
          }))

        const banners = Array.isArray(theme.banners) ? theme.banners : []
        const verticalKey = (theme.vertical_key || b.type || 'general') as VerticalKey

        return {
          id: b.id,
          name: b.name,
          category: (b.type as any) || 'general',
          verticalKey,
          slug: b.slug,
          logoUrl: theme.logo_url || undefined,
          bannerUrl: theme.banner_url || undefined,
          bannerMediaType: theme.banner_media_type || 'image',
          address: b.address || 'Ubicación por confirmar',
          city: b.city || theme.city || '',
          latitude: b.latitude !== null && b.latitude !== undefined ? Number(b.latitude) : null,
          longitude: b.longitude !== null && b.longitude !== undefined ? Number(b.longitude) : null,
          mapsUrl: b.maps_url || theme.maps_url || null,
          locationVerified: Boolean(b.location_verified),
          enabledModules: b.enabled_modules && typeof b.enabled_modules === 'object' ? b.enabled_modules : {},
          schedule: b.schedule || 'Lun a Sáb: 10:00 – 20:00',
          isOpen: Boolean(b.is_open),
          rating: Number(theme.rating || 5.0),
          reviewCount: Number(theme.review_count || 0),
          primaryColor: theme.primary_color || '#0A1628',
          accentColor: theme.accent_color || '#D8B25A',
          ctaText: (theme.cta_text || 'Agendar cita').replace(/^✦\s*/, ''),
          banners,
          services,
          staff,
        }
      })

      mapped.sort((a, b) =>
        (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' })
      )

      setBusinesses(mapped)
    } catch {
      setBusinesses([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchBusinesses()

    const channel = supabase
      .channel('public:businesses-lobby')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'businesses' },
        () => {
          fetchBusinesses()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  return { businesses, loading, refetch: fetchBusinesses }
}
