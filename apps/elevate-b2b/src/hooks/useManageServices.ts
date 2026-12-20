import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import type { MediaType, ServiceKind } from '../types'
import { DEMO_SERVICES } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ServiceItem {
  id: string
  businessId: string
  category: string
  name: string
  price: number
  durationMinutes: number
  bufferMinutes: number
  isVip: boolean
  description: string
  isActive: boolean
  serviceKind: ServiceKind
  parentServiceId?: string | null
  renewalCycleDays: number
  mediaUrl?: string
  mediaType: MediaType
}

export function useManageServices(businessId?: string) {
  const [services, setServices] = useState<ServiceItem[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchServices = async () => {
    if (businessId === 'demo-sandbox') {
      setServices(DEMO_SERVICES)
      setLoading(false)
      return
    }
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setServices([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const { data, error: sbError } = await supabase
        .from('services')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: true })

      if (sbError) throw sbError
      if (data) {
        setServices(
          data.map((s: any) => ({
            id: s.id,
            businessId: s.business_id,
            category: s.category,
            name: s.name,
            price: Number(s.price),
            durationMinutes: s.duration_minutes,
            bufferMinutes: Number(s.buffer_minutes ?? 10),
            isVip: Boolean(s.is_vip),
            description: s.description || '',
            isActive: s.is_active,
            serviceKind: (s.service_kind || 'base') as ServiceKind,
            parentServiceId: s.parent_service_id || null,
            renewalCycleDays: Number(s.renewal_cycle_days ?? 90),
            mediaUrl: s.media_url || undefined,
            mediaType: (s.media_type || 'image') as MediaType,
          }))
        )
      }
    } catch (err: any) {
      setError(translateUserError(err?.message))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchServices()
  }, [businessId])

  const updateServicePrice = async (serviceId: string, newPrice: number) => {
    setSaving(true)
    try {
      const { error: updateError } = await supabase
        .from('services')
        .update({ price: newPrice })
        .eq('id', serviceId)
      if (updateError) throw updateError
      setServices(prev => prev.map(s => s.id === serviceId ? { ...s, price: newPrice } : s))
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateServiceOptions = async (
    serviceId: string,
    opts: {
      category?: string
      bufferMinutes?: number
      isVip?: boolean
      serviceKind?: ServiceKind
      parentServiceId?: string | null
      renewalCycleDays?: number
      mediaUrl?: string
      mediaType?: MediaType
    }
  ) => {
    setSaving(true)
    try {
      const payload: Record<string, any> = {}
      const normalizedCat = opts.category !== undefined ? (opts.category.trim() || 'General') : undefined
      if (normalizedCat !== undefined) payload.category = normalizedCat
      if (opts.bufferMinutes !== undefined) payload.buffer_minutes = opts.bufferMinutes
      if (opts.isVip !== undefined) payload.is_vip = opts.isVip
      if (opts.serviceKind !== undefined) payload.service_kind = opts.serviceKind
      if (opts.parentServiceId !== undefined) payload.parent_service_id = opts.parentServiceId || null
      if (opts.renewalCycleDays !== undefined) payload.renewal_cycle_days = opts.renewalCycleDays
      if (opts.mediaUrl !== undefined) payload.media_url = opts.mediaUrl || null
      if (opts.mediaType !== undefined) payload.media_type = opts.mediaType

      const { error: updateError } = await supabase
        .from('services')
        .update(payload)
        .eq('id', serviceId)
      if (updateError) throw updateError
      setServices(prev => prev.map(s => s.id === serviceId ? { ...s, ...opts, ...(normalizedCat !== undefined ? { category: normalizedCat } : {}) } : s))
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleServiceActive = async (serviceId: string, isActive: boolean) => {
    setSaving(true)
    try {
      const { error: updateError } = await supabase
        .from('services')
        .update({ is_active: isActive })
        .eq('id', serviceId)
      if (updateError) throw updateError
      setServices(prev => prev.map(s => s.id === serviceId ? { ...s, isActive } : s))
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const createService = async (service: {
    businessId: string
    category: string
    name: string
    price: number
    durationMinutes: number
    bufferMinutes?: number
    isVip?: boolean
    description?: string
    serviceKind?: ServiceKind
    parentServiceId?: string | null
    renewalCycleDays?: number
    mediaUrl?: string
    mediaType?: MediaType
  }) => {
    if (!UUID_REGEX.test(service.businessId)) return false
    setSaving(true)
    try {
      const { data, error: insertError } = await supabase
        .from('services')
        .insert({
          business_id: service.businessId,
          category: service.category,
          name: service.name,
          price: service.price,
          duration_minutes: service.durationMinutes,
          buffer_minutes: service.bufferMinutes ?? 10,
          is_vip: Boolean(service.isVip),
          description: service.description || '',
          service_kind: service.serviceKind || 'base',
          parent_service_id: service.parentServiceId || null,
          renewal_cycle_days: service.renewalCycleDays ?? 90,
          media_url: service.mediaUrl || null,
          media_type: service.mediaType || 'image',
          is_active: true,
        })
        .select()
        .single()

      if (insertError) throw insertError
      if (data) {
        setServices(prev => [
          ...prev,
          {
            id: data.id,
            businessId: data.business_id,
            category: data.category,
            name: data.name,
            price: Number(data.price),
            durationMinutes: data.duration_minutes,
            bufferMinutes: Number(data.buffer_minutes ?? 10),
            isVip: Boolean(data.is_vip),
            description: data.description || '',
            isActive: data.is_active,
            serviceKind: (data.service_kind || 'base') as ServiceKind,
            parentServiceId: data.parent_service_id || null,
            renewalCycleDays: Number(data.renewal_cycle_days ?? 90),
            mediaUrl: data.media_url || undefined,
            mediaType: (data.media_type || 'image') as MediaType,
          },
        ])
      }
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    services,
    loading,
    saving,
    error,
    updateServicePrice,
    updateServiceOptions,
    toggleServiceActive,
    createService,
    refetch: fetchServices,
  }
}
