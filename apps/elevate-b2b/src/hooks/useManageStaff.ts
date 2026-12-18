import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { DEMO_STAFF } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
}

function mapStaffRow(st: any): StaffSpecialist {
  return {
    id: st.id,
    businessId: st.business_id,
    name: st.name,
    role: st.role,
    status: st.status,
    avatarUrl: st.avatar_url || '',
    retentionRate: Number(st.retention_rate || 0),
    avgDurationMinutes: st.avg_duration_minutes || 45,
    pin: st.pin || '1234',
    qrPairingToken: st.qr_pairing_token || null,
    qrClaimed: Boolean(st.qr_claimed),
    isOnline: Boolean(st.is_online),
    isActive: st.is_active !== false,
    lastSeenAt: st.last_seen_at || null,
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
      const { data, error: sbError } = await supabase
        .from('staff_specialists')
        .select('*')
        .eq('business_id', businessId)
        .neq('is_active', false)
        .order('created_at', { ascending: true })

      if (sbError) throw sbError
      if (data) {
        setStaff(data.map(mapStaffRow))
      }
    } catch (err: any) {
      setError(translateUserError(err?.message))
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchStaff()
  }, [fetchStaff])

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
      const { data, error: insertError } = await supabase
        .from('staff_specialists')
        .insert({
          business_id: member.businessId,
          name: member.name.trim(),
          role: member.role.trim(),
          avatar_url: member.avatarUrl || null,
          avg_duration_minutes: member.avgDurationMinutes || 45,
          pin: cleanPin.length === 4 ? cleanPin : '1234',
          status: 'disponible',
          is_active: true,
        })
        .select()
        .single()

      if (insertError) throw insertError
      if (data) {
        setStaff(prev => [...prev, mapStaffRow(data)])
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

      const { data, error: updateError } = await supabase
        .from('staff_specialists')
        .update(patch)
        .eq('id', staffId)
        .select()
        .single()

      if (updateError) throw updateError
      if (data) {
        setStaff(prev => prev.map(s => (s.id === staffId ? mapStaffRow(data) : s)))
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

  return {
    staff,
    loading,
    saving,
    error,
    toggleStaffStatus,
    updateStaffAvatar,
    addStaffMember,
    updateStaffMember,
    deactivateStaffMember,
    regenerateStaffQr,
    endStaffShiftByManager,
    refetch: fetchStaff,
  }
}
