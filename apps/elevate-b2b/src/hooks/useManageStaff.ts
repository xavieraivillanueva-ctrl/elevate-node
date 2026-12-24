import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { DEMO_STAFF } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'
import type { StaffScheduleConfig } from '../types'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PUBLIC_STAFF_COLS =
  'id, business_id, name, role, status, avatar_url, retention_rate, avg_duration_minutes, ' +
  'qr_claimed, is_online, is_active, last_seen_at, schedule_config, created_at'

export interface StaffSpecialist {
  id: string
  businessId: string
  name: string
  role: string
  status: 'disponible' | 'ocupado' | 'descanso'
  avatarUrl: string
  retentionRate: number
  avgDurationMinutes: number
  pin?: string | null
  qrPairingToken?: string | null
  qrClaimed?: boolean
  isOnline?: boolean
  isActive?: boolean
  lastSeenAt?: string | null
  schedule_config?: StaffScheduleConfig
}

function mapStaffRow(st: any, creds?: { pin?: string | null; qr_pairing_token?: string | null }): StaffSpecialist {
  return {
    id: st.id,
    businessId: st.business_id,
    name: st.name,
    role: st.role,
    status: st.status,
    avatarUrl: st.avatar_url || '',
    retentionRate: Number(st.retention_rate || 0),
    avgDurationMinutes: st.avg_duration_minutes || 45,
    pin: creds?.pin ?? st.pin ?? null,
    qrPairingToken: creds?.qr_pairing_token ?? st.qr_pairing_token ?? null,
    qrClaimed: Boolean(st.qr_claimed),
    isOnline: Boolean(st.is_online),
    isActive: st.is_active !== false,
    lastSeenAt: st.last_seen_at || null,
    schedule_config: (st.schedule_config || {}) as StaffScheduleConfig,
  }
}

export function useManageStaff(businessId?: string) {
  const [staff, setStaff] = useState<StaffSpecialist[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchStaff = useCallback(async () => {
    if (businessId === 'demo-sandbox') {
      setStaff(DEMO_STAFF)
      setLoading(false)
      return
    }
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setStaff([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [staffRes, credsRes] = await Promise.all([
        supabase
          .from('staff_specialists')
          .select(PUBLIC_STAFF_COLS)
          .eq('business_id', businessId)
          .neq('is_active', false)
          .order('created_at', { ascending: true }) as unknown as Promise<{ data: any[] | null; error: any }>,
        supabase.rpc('get_business_staff_credentials', { p_business_id: businessId }),
      ])

      if (staffRes.error) throw staffRes.error
      const credsMap = new Map<string, { pin?: string | null; qr_pairing_token?: string | null }>()
      if (!credsRes.error && Array.isArray(credsRes.data)) {
        for (const c of credsRes.data) {
          credsMap.set(c.id, { pin: c.pin, qr_pairing_token: c.qr_pairing_token })
        }
      }
      if (staffRes.data) {
        setStaff(staffRes.data.map(st => mapStaffRow(st, credsMap.get(st.id))))
      }
    } catch (err: any) {
      setError(translateUserError(err?.message))
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchStaff()

    if (!businessId || businessId === 'demo-sandbox' || !UUID_REGEX.test(businessId)) return
    const channel = supabase
      .channel(`b2b-staff-${businessId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff_specialists', filter: `business_id=eq.${businessId}` },
        () => { void fetchStaff() }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [businessId, fetchStaff])

  const toggleStaffStatus = async (staffId: string, newStatus: 'disponible' | 'ocupado' | 'descanso') => {
    if (businessId === 'demo-sandbox') {
      setStaff(prev => prev.map(s => (s.id === staffId ? { ...s, status: newStatus } : s)))
      return true
    }
    setSaving(true)
    try {
      const { error: updateError } = await supabase
        .from('staff_specialists')
        .update({ status: newStatus })
        .eq('id', staffId)

      if (updateError) throw updateError
      setStaff(prev => prev.map(s => (s.id === staffId ? { ...s, status: newStatus } : s)))
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateStaffAvatar = async (staffId: string, avatarUrl: string) => {
    setSaving(true)
    try {
      const { error: updateError } = await supabase
        .from('staff_specialists')
        .update({ avatar_url: avatarUrl })
        .eq('id', staffId)

      if (updateError) throw updateError
      setStaff(prev => prev.map(s => (s.id === staffId ? { ...s, avatarUrl } : s)))
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const addStaffMember = async (member: {
    businessId: string
    name: string
    role: string
    avatarUrl?: string
    avgDurationMinutes?: number
    pin?: string
  }) => {
    setSaving(true)
    setError(null)
    try {
      const cleanPin = (member.pin || '1234').replace(/\D/g, '').slice(0, 4)
      const assignedPin = cleanPin.length === 4 ? cleanPin : '1234'
      const { data: rawData, error: insertError } = await supabase
        .from('staff_specialists')
        .insert({
          business_id: member.businessId,
          name: member.name.trim(),
          role: member.role.trim(),
          avatar_url: member.avatarUrl || null,
          avg_duration_minutes: member.avgDurationMinutes || 45,
          pin: assignedPin,
          status: 'disponible',
          is_active: true,
        })
        .select(PUBLIC_STAFF_COLS)
        .single()
      const data = rawData as any

      if (insertError) throw insertError
      if (data) {
        const { data: credsData } = await supabase.rpc('get_business_staff_credentials', {
          p_business_id: member.businessId,
        })
        const matched = Array.isArray(credsData) ? credsData.find((c: any) => c.id === data.id) : null
        setStaff(prev => [
          ...prev,
          mapStaffRow(data, { pin: matched?.pin ?? assignedPin, qr_pairing_token: matched?.qr_pairing_token ?? null }),
        ])
      }
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateStaffMember = async (
    staffId: string,
    updates: {
      name?: string
      role?: string
      pin?: string
      avatarUrl?: string | null
      avgDurationMinutes?: number
    }
  ) => {
    setSaving(true)
    setError(null)
    try {
      const patch: Record<string, any> = {}
      if (updates.name !== undefined) patch.name = updates.name.trim()
      if (updates.role !== undefined) patch.role = updates.role.trim()
      if (updates.avatarUrl !== undefined) patch.avatar_url = updates.avatarUrl || null
      if (updates.avgDurationMinutes !== undefined) patch.avg_duration_minutes = updates.avgDurationMinutes
      if (updates.pin !== undefined) {
        const cleanPin = updates.pin.replace(/\D/g, '').slice(0, 4)
        if (cleanPin.length !== 4) {
          setError('El PIN debe tener exactamente 4 dígitos.')
          return false
        }
        patch.pin = cleanPin
      }

      const { data: rawData, error: updateError } = await supabase
        .from('staff_specialists')
        .update(patch)
        .eq('id', staffId)
        .select(PUBLIC_STAFF_COLS)
        .single()
      const data = rawData as any

      if (updateError) throw updateError
      if (data) {
        setStaff(prev =>
          prev.map(s =>
            s.id === staffId
              ? mapStaffRow(data, { pin: patch.pin ?? s.pin ?? null, qr_pairing_token: s.qrPairingToken ?? null })
              : s
          )
        )
      }
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const deactivateStaffMember = async (staffId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { error: updateError } = await supabase
        .from('staff_specialists')
        .update({ is_active: false, is_online: false, device_token: null, qr_claimed: false })
        .eq('id', staffId)

      if (updateError) throw updateError
      setStaff(prev => prev.filter(s => s.id !== staffId))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const regenerateStaffQr = async (staffId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('regenerate_staff_qr', {
        p_staff_id: staffId,
      })
      if (rpcErr || !data?.ok) {
        setError(translateUserError(data?.error || rpcErr?.message, 'No se pudo generar el nuevo QR.'))
        return null
      }
      setStaff(prev =>
        prev.map(s =>
          s.id === staffId
            ? { ...s, qrPairingToken: data.qr_pairing_token, qrClaimed: false, isOnline: false }
            : s
        )
      )
      return data.qr_pairing_token as string
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return null
    } finally {
      setSaving(false)
    }
  }

  const endStaffShiftByManager = async (staffId: string, bizId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('end_staff_shift', {
        p_staff_id: staffId,
        p_business_id: bizId,
        p_ended_by: 'manager',
        p_device_token: null,
      })
      if (rpcErr || !data?.ok) {
        setError(translateUserError(data?.error || rpcErr?.message, 'No se pudo cerrar el turno.'))
        return null
      }
      setStaff(prev =>
        prev.map(s => (s.id === staffId ? { ...s, isOnline: false, qrClaimed: false } : s))
      )
      return data
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return null
    } finally {
      setSaving(false)
    }
  }

  const updateStaffSchedule = async (staffId: string, scheduleConfig: StaffScheduleConfig) => {
    if (businessId === 'demo-sandbox') {
      setStaff(prev => prev.map(s => (s.id === staffId ? { ...s, schedule_config: scheduleConfig } : s)))
      return true
    }
    setSaving(true)
    setError(null)
    try {
      const { error: updateError } = await supabase
        .from('staff_specialists')
        .update({ schedule_config: scheduleConfig })
        .eq('id', staffId)
      if (updateError) throw updateError
      setStaff(prev => prev.map(s => (s.id === staffId ? { ...s, schedule_config: scheduleConfig } : s)))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    staff,
    loading,
    saving,
    error,
    toggleStaffStatus,
    updateStaffAvatar,
    addStaffMember,
    updateStaffMember,
    updateStaffSchedule,
    deactivateStaffMember,
    regenerateStaffQr,
    endStaffShiftByManager,
    refetch: fetchStaff,
  }
}
