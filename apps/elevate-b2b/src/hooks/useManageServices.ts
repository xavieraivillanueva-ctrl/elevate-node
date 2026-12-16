import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'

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
}

export function useManageServices(businessId?: string) {
  const [services, setServices] = useState<ServiceItem[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchServices = async () => {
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
            bufferMinutes: Number(s.buffer_minutes ?? 15),
            isVip: Boolean(s.is_vip),
            description: s.description || '',
            isActive: s.is_active,
          }))
        )
      }
    } catch (err: any) {
      setError(err.message)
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

  const updateServiceOptions = async (serviceId: string, opts: { bufferMinutes?: number; isVip?: boolean }) => {
    setSaving(true)
    try {
      const payload: Record<string, any> = {}
      if (opts.bufferMinutes !== undefined) payload.buffer_minutes = opts.bufferMinutes
      if (opts.isVip !== undefined) payload.is_vip = opts.isVip

      const { error: updateError } = await supabase
        .from('services')
        .update(payload)
        .eq('id', serviceId)
      if (updateError) throw updateError
      setServices(prev => prev.map(s => s.id === serviceId ? {
        ...s,
        ...(opts.bufferMinutes !== undefined ? { bufferMinutes: opts.bufferMinutes } : {}),
        ...(opts.isVip !== undefined ? { isVip: opts.isVip } : {}),
      } : s))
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
  }) => {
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
          buffer_minutes: service.bufferMinutes ?? 15,
          is_vip: Boolean(service.isVip),
          description: service.description || '',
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
            bufferMinutes: Number(data.buffer_minutes ?? 15),
            isVip: Boolean(data.is_vip),
            description: data.description || '',
            isActive: data.is_active,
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
