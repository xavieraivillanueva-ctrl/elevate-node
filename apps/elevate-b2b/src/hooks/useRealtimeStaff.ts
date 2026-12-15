import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import type { StaffMember } from '../types'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function useRealtimeStaff(staticStaff: StaffMember[], businessId?: string) {
  const [staff, setStaff] = useState<StaffMember[]>(staticStaff)
  const [liveCount, setLiveCount] = useState(0)

  // Cargar staff real desde Supabase usando el UUID real del socio autenticado
  useEffect(() => {
    if (!businessId || !UUID_REGEX.test(businessId)) return

    const loadStaff = async () => {
      const { data, error } = await supabase
        .from('staff_specialists')
        .select('id, business_id, name, role, status, avatar_url, retention_rate, avg_duration_minutes')
        .eq('business_id', businessId)
        .order('created_at', { ascending: true })

      if (!error && data && data.length > 0) {
        setStaff(
          data.map((d, idx) => ({
            id: d.id,
            businessId: d.business_id,
            name: d.name,
            role: d.role,
            status: d.status as StaffMember['status'],
            avatarUrl: d.avatar_url || staticStaff[idx % staticStaff.length]?.avatarUrl || '',
            retentionRate: Number(d.retention_rate || 60),
            avgDurationMinutes: d.avg_duration_minutes || 45,
            scheduleBlocks: staticStaff[idx % staticStaff.length]?.scheduleBlocks || [],
          }))
        )
      }
    }
    loadStaff()
  }, [businessId])

  // Suscripción Realtime a nuevas citas del negocio para notificar en vivo
  useEffect(() => {
    if (!businessId || !UUID_REGEX.test(businessId)) return

    const channel = supabase
      .channel(`appointments-realtime-${businessId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'appointments',
          filter: `business_id=eq.${businessId}`,
        },
        () => {
          setLiveCount(c => c + 1)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [businessId])

  return { staff, liveCount }
}
