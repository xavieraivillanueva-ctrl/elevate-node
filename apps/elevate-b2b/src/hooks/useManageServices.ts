import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import type { MediaType, ServiceKind, ServiceMediaItem } from '../types'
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
  returnReminderDays?: number | null
  mediaUrl?: string
  mediaType: MediaType
  galleryUrls?: ServiceMediaItem[]
}

function normalizeServiceGallery(raw: unknown, fallbackUrl?: string | null, fallbackType?: string | null): ServiceMediaItem[] {
  const list = Array.isArray(raw) ? raw : []
  const parsed: ServiceMediaItem[] = list
    .filter((item: any) => item && typeof item.url === 'string' && item.url.trim().length > 0)
    .map((item: any) => ({
      url: String(item.url).trim(),
      mediaType: (item.mediaType === 'video' || item.media_type === 'video' ? 'video' : 'image') as MediaType,
      caption: typeof item.caption === 'string' ? item.caption : undefined,
    }))
  if (parsed.length > 0) return parsed
  if (fallbackUrl && fallbackUrl.trim().length > 0) {
    return [{ url: fallbackUrl.trim(), mediaType: fallbackType === 'video' ? 'video' : 'image' }]
  }
  return []
}

export function useManageServices(businessId?: string) {
  const [services, setServices] = useState<ServiceItem[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchServices = async () => {
    if (businessId === 'demo-sandbox') {
      setServices(DEMO_SERVICES.map(s => ({
        ...s,
        galleryUrls: normalizeServiceGallery((s as any).galleryUrls, s.mediaUrl, s.mediaType),
      })))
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
          data.map((s: any) => {
            const galleryUrls = normalizeServiceGallery(s.gallery_urls, s.media_url, s.media_type)
            return {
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
              returnReminderDays: s.return_reminder_days !== null && s.return_reminder_days !== undefined ? Number(s.return_reminder_days) : null,
              mediaUrl: galleryUrls[0]?.url || s.media_url || undefined,
              mediaType: galleryUrls[0]?.mediaType || ((s.media_type || 'image') as MediaType),
              galleryUrls,
            }
          })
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
      name?: string
      description?: string
      price?: number
      durationMinutes?: number
      category?: string
      bufferMinutes?: number
      isVip?: boolean
      serviceKind?: ServiceKind
      parentServiceId?: string | null
      renewalCycleDays?: number
      returnReminderDays?: number | null
      mediaUrl?: string
      mediaType?: MediaType
      galleryUrls?: ServiceMediaItem[]
    }
  ) => {
    const cleanName = opts.name !== undefined ? opts.name.trim() : undefined
    if (cleanName !== undefined && !cleanName) {
      setError('El nombre del servicio no puede quedar vacío.')
      return false
    }
    setSaving(true)
    setError(null)
    try {
      const payload: Record<string, any> = {}
      const normalizedCat = opts.category !== undefined ? (opts.category.trim() || 'General') : undefined
      const normalizedGallery = opts.galleryUrls !== undefined
        ? normalizeServiceGallery(opts.galleryUrls)
        : undefined
      if (cleanName !== undefined) payload.name = cleanName
      if (opts.description !== undefined) payload.description = opts.description.trim()
      if (opts.price !== undefined) payload.price = Math.max(0, Number(opts.price) || 0)
      if (opts.durationMinutes !== undefined) payload.duration_minutes = Math.max(5, Math.round(Number(opts.durationMinutes) || 30))
      if (normalizedCat !== undefined) payload.category = normalizedCat
      if (opts.bufferMinutes !== undefined) payload.buffer_minutes = Math.max(0, Math.round(Number(opts.bufferMinutes) || 0))
      if (opts.isVip !== undefined) payload.is_vip = opts.isVip
      if (opts.serviceKind !== undefined) payload.service_kind = opts.serviceKind
      if (opts.parentServiceId !== undefined) payload.parent_service_id = opts.parentServiceId || null
      if (opts.renewalCycleDays !== undefined) payload.renewal_cycle_days = opts.renewalCycleDays
      if (opts.returnReminderDays !== undefined) {
        payload.return_reminder_days = opts.returnReminderDays === null
          ? null
          : Math.max(0, Math.round(Number(opts.returnReminderDays) || 0))
      }
      if (normalizedGallery !== undefined) {
        payload.gallery_urls = normalizedGallery
        payload.media_url = normalizedGallery[0]?.url || null
        payload.media_type = normalizedGallery[0]?.mediaType || 'image'
      } else {
        if (opts.mediaUrl !== undefined) payload.media_url = opts.mediaUrl || null
        if (opts.mediaType !== undefined) payload.media_type = opts.mediaType
      }

      const { error: updateError } = await supabase
        .from('services')
        .update(payload)
        .eq('id', serviceId)
      if (updateError) throw updateError
      setServices(prev =>
        prev.map(s =>
          s.id === serviceId
            ? {
                ...s,
                ...opts,
                ...(cleanName !== undefined ? { name: cleanName } : {}),
                ...(opts.description !== undefined ? { description: opts.description.trim() } : {}),
                ...(opts.price !== undefined ? { price: payload.price } : {}),
                ...(opts.durationMinutes !== undefined ? { durationMinutes: payload.duration_minutes } : {}),
                ...(opts.bufferMinutes !== undefined ? { bufferMinutes: payload.buffer_minutes } : {}),
                ...(opts.returnReminderDays !== undefined ? { returnReminderDays: payload.return_reminder_days } : {}),
                ...(normalizedCat !== undefined ? { category: normalizedCat } : {}),
                ...(normalizedGallery !== undefined
                  ? {
                      galleryUrls: normalizedGallery,
                      mediaUrl: normalizedGallery[0]?.url,
                      mediaType: normalizedGallery[0]?.mediaType || 'image',
                    }
                  : {}),
              }
            : s
        )
      )
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos actualizar el servicio.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const deleteService = async (
    serviceId: string
  ): Promise<{ ok: boolean; mode: 'deleted' | 'deactivated' | 'error'; message?: string }> => {
    setSaving(true)
    setError(null)
    try {
      const { error: delError } = await supabase
        .from('services')
        .delete()
        .eq('id', serviceId)
      if (!delError) {
        setServices(prev => prev.filter(s => s.id !== serviceId))
        return { ok: true, mode: 'deleted' }
      }
      const msg = String(delError.message || '').toLowerCase()
      const isFkViolation = delError.code === '23503' || msg.includes('foreign key') || msg.includes('appointments_service_id_fkey')
      if (isFkViolation) {
        const { error: updErr } = await supabase
          .from('services')
          .update({ is_active: false })
          .eq('id', serviceId)
        if (updErr) throw updErr
        setServices(prev => prev.map(s => s.id === serviceId ? { ...s, isActive: false } : s))
        return {
          ok: true,
          mode: 'deactivated',
          message: 'Este servicio tiene citas en el historial; se pausó y ocultó para conservar tu contabilidad.',
        }
      }
      throw delError
    } catch (err: any) {
      const friendly = translateUserError(err?.message, 'No pudimos eliminar el servicio.')
      setError(friendly)
      return { ok: false, mode: 'error', message: friendly }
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
    returnReminderDays?: number | null
    mediaUrl?: string
    mediaType?: MediaType
    galleryUrls?: ServiceMediaItem[]
  }) => {
    if (!UUID_REGEX.test(service.businessId)) return false
    setSaving(true)
    try {
      const normalizedGallery = normalizeServiceGallery(
        service.galleryUrls,
        service.mediaUrl,
        service.mediaType
      )
      const coverUrl = normalizedGallery[0]?.url || null
      const coverType: MediaType = normalizedGallery[0]?.mediaType || service.mediaType || 'image'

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
          return_reminder_days: service.returnReminderDays !== undefined && service.returnReminderDays !== null
            ? Math.max(0, Math.round(Number(service.returnReminderDays) || 0))
            : null,
          media_url: coverUrl,
          media_type: coverType,
          gallery_urls: normalizedGallery,
          is_active: true,
        })
        .select()
        .single()

      if (insertError) throw insertError
      if (data) {
        const savedGallery = normalizeServiceGallery(data.gallery_urls, data.media_url, data.media_type)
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
            returnReminderDays: data.return_reminder_days !== null && data.return_reminder_days !== undefined ? Number(data.return_reminder_days) : null,
            mediaUrl: savedGallery[0]?.url || undefined,
            mediaType: savedGallery[0]?.mediaType || 'image',
            galleryUrls: savedGallery,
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
    deleteService,
    refetch: fetchServices,
  }
}
