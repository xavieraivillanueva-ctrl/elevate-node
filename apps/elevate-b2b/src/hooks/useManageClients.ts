import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type { ClientProfile } from '../types'
import { DEMO_CLIENTS } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function normalizePhone10(raw?: string | null): string {
  const d = String(raw || '').replace(/\D/g, '')
  return d.length >= 10 ? d.slice(-10) : d
}

export interface ClientVisitItem {
  id: string
  folioNumber?: number
  appointmentFolio?: string
  appointmentDate: string
  timeSlot: string
  serviceName: string
  specialistName: string
  totalPrice: number
  status: string
}

export function isClientDueForRetouch(client: ClientProfile): boolean {
  if (!client.lastVisitAt) return false
  const lastMs = new Date(client.lastVisitAt).getTime()
  if (!Number.isFinite(lastMs)) return false
  const daysSince = (Date.now() - lastMs) / (1000 * 60 * 60 * 24)
  return daysSince >= (client.retouchCycleDays || 21)
}

export function getDaysSinceLastVisit(lastVisitAt?: string | null): number | null {
  if (!lastVisitAt) return null
  const ms = new Date(lastVisitAt).getTime()
  if (!Number.isFinite(ms)) return null
  return Math.max(0, Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24)))
}

export function useManageClients(businessId?: string) {
  const [clients, setClients] = useState<ClientProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchClients = useCallback(async () => {
    if (businessId === 'demo-sandbox') {
      setClients(DEMO_CLIENTS)
      setLoading(false)
      return
    }
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setClients([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const { data, error: sbError } = await supabase
        .from('client_profiles')
        .select('*')
        .eq('business_id', businessId)
        .order('updated_at', { ascending: false })

      if (sbError) throw sbError
      setClients(
        (data || []).map((c: any) => ({
          id: c.id,
          userId: c.user_id || null,
          clientNumber: c.client_number !== null && c.client_number !== undefined ? Number(c.client_number) : undefined,
          clientFolio: c.client_number !== null && c.client_number !== undefined ? `CLI-${c.client_number}` : undefined,
          businessId: c.business_id,
          clientPhone: c.client_phone,
          clientName: c.client_name,
          clientEmail: c.client_email,
          technicalNotes: c.technical_notes || '',
          retouchCycleDays: Number(c.retouch_cycle_days || 21),
          lastVisitAt: c.last_visit_at,
          lastFullSetAt: c.last_full_set_at || null,
          lastBaseServiceId: c.last_base_service_id || null,
          isExistingClient: Boolean(c.is_existing_client),
          totalVisits: Number(c.total_visits || 0),
          createdAt: c.created_at,
          updatedAt: c.updated_at,
        }))
      )
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos cargar los clientes.'))
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchClients()

    if (!businessId || !UUID_REGEX.test(businessId)) return
    const channel = supabase
      .channel(`b2b-clients-${businessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'client_profiles', filter: `business_id=eq.${businessId}` }, () => fetchClients())
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [businessId, fetchClients])

  const upsertClient = async (payload: {
    clientPhone: string
    clientName: string
    clientEmail?: string
    technicalNotes?: string
    retouchCycleDays?: number
    isExistingClient?: boolean
  }) => {
    if (!businessId || !UUID_REGEX.test(businessId)) return false
    const cleanPhone = normalizePhone10(payload.clientPhone)
    if (cleanPhone.length !== 10) {
      setError('Ingresa un teléfono celular válido de 10 dígitos.')
      return false
    }
    setSaving(true)
    setError(null)
    try {
      const { data, error: err } = await supabase
        .from('client_profiles')
        .upsert(
          {
            business_id: businessId,
            client_phone: cleanPhone,
            client_name: payload.clientName.trim(),
            client_email: payload.clientEmail?.trim() || null,
            technical_notes: payload.technicalNotes ?? '',
            retouch_cycle_days: Math.max(1, Number(payload.retouchCycleDays || 21)),
            ...(payload.isExistingClient !== undefined ? { is_existing_client: payload.isExistingClient } : {}),
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'business_id,client_phone' }
        )
        .select('*')
        .single()

      if (err) throw err
      if (data) {
        await fetchClients()
      }
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateClientNotes = async (
    clientId: string,
    updates: { technicalNotes: string; retouchCycleDays: number; clientName?: string; isExistingClient?: boolean }
  ) => {
    setSaving(true)
    setError(null)
    try {
      const payload: Record<string, any> = {
        technical_notes: updates.technicalNotes,
        retouch_cycle_days: Math.max(1, Number(updates.retouchCycleDays || 21)),
        updated_at: new Date().toISOString(),
      }
      if (updates.clientName?.trim()) payload.client_name = updates.clientName.trim()
      if (updates.isExistingClient !== undefined) payload.is_existing_client = updates.isExistingClient

      const { error: err } = await supabase
        .from('client_profiles')
        .update(payload)
        .eq('id', clientId)

      if (err) throw err
      setClients(prev =>
        prev.map(c =>
          c.id === clientId
            ? {
                ...c,
                technicalNotes: updates.technicalNotes,
                retouchCycleDays: Math.max(1, Number(updates.retouchCycleDays || 21)),
                clientName: updates.clientName?.trim() || c.clientName,
                isExistingClient: updates.isExistingClient !== undefined ? updates.isExistingClient : c.isExistingClient,
              }
            : c
        )
      )
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleFrequentClient = async (clientId: string, isFrequent: boolean) => {
    setSaving(true)
    setError(null)
    try {
      const { error: err } = await supabase
        .from('client_profiles')
        .update({ is_existing_client: isFrequent, updated_at: new Date().toISOString() })
        .eq('id', clientId)
      if (err) throw err
      setClients(prev => prev.map(c => (c.id === clientId ? { ...c, isExistingClient: isFrequent } : c)))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos actualizar el estatus de la clienta.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const fetchClientHistory = async (clientPhone: string, clientUserId?: string | null): Promise<ClientVisitItem[]> => {
    if (!businessId || !UUID_REGEX.test(businessId)) return []
    const isPlaceholder = clientPhone.startsWith('cuenta:')
    let q = supabase
      .from('appointments')
      .select('id, folio_number, appointment_date, time_slot, total_price, status, services(name), staff_specialists(name)')
      .eq('business_id', businessId)
    if (isPlaceholder) {
      if (!clientUserId) return []
      q = q.eq('user_id', clientUserId)
    } else {
      q = q.eq('client_phone', normalizePhone10(clientPhone))
    }
    const { data, error: err } = await q.order('appointment_date', { ascending: false }).limit(20)

    if (err || !data) return []
    return data.map((a: any) => ({
      id: a.id,
      folioNumber: a.folio_number !== null && a.folio_number !== undefined ? Number(a.folio_number) : undefined,
      appointmentFolio: a.folio_number !== null && a.folio_number !== undefined ? `RES-${a.folio_number}` : undefined,
      appointmentDate: a.appointment_date,
      timeSlot: a.time_slot,
      serviceName: a.services?.name || 'Servicio',
      specialistName: a.staff_specialists?.name || 'Especialista',
      totalPrice: Number(a.total_price || 0),
      status: a.status,
    }))
  }

  return {
    clients,
    loading,
    saving,
    error,
    refetch: fetchClients,
    upsertClient,
    updateClientNotes,
    toggleFrequentClient,
    fetchClientHistory,
  }
}
