import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type {
  ExtendedPaymentStatus,
  FinalPaymentMethod,
  FinalPaymentStatus,
  SpeiPaymentOption,
} from '../types'
import { translateUserError } from '../lib/uiUtils'

export interface ClientAppointment {
  id: string
  folioNumber?: number
  appointmentFolio?: string
  businessId: string
  businessSlug?: string | null
  businessName: string
  businessLogoUrl?: string | null
  businessAddress?: string | null
  businessCity?: string | null
  businessLatitude?: number | null
  businessLongitude?: number | null
  businessMapsUrl?: string | null
  serviceId?: string | null
  serviceName: string
  specialistName: string
  appointmentDate: string
  timeSlot: string
  totalPrice: number
  depositPaidAmount: number
  serviceFeeAmount?: number
  remainingBalance: number
  manageToken?: string
  bookingGroupId?: string | null
  groupSize?: number
  guestName?: string | null
  speiPaymentOption?: SpeiPaymentOption
  speiReceiptUrl?: string | null
  finalPaymentStatus?: FinalPaymentStatus
  finalPaymentMethod?: FinalPaymentMethod | null
  finalAmountPaid?: number
  paymentStatus: ExtendedPaymentStatus
  status: 'confirmada' | 'en_curso' | 'completada' | 'cancelada' | 'no_show'
  clientHiddenAt?: string | null
  createdAt: string
}

export function useClientAppointments() {
  const [appointments, setAppointments] = useState<ClientAppointment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchAppointments = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const { data: apptsData, error: apptsError } = await supabase
        .from('appointments')
        .select(`
          id,
          folio_number,
          business_id,
          service_id,
          specialist_id,
          appointment_date,
          time_slot,
          total_price,
          deposit_paid_amount,
          remaining_balance,
          manage_token,
          booking_group_id,
          group_size,
          guest_name,
          spei_payment_option,
          spei_receipt_url,
          final_payment_status,
          final_payment_method,
          final_amount_paid,
          payment_status,
          status,
          client_hidden_at,
          created_at,
          businesses ( name, slug, address, city, latitude, longitude, maps_url, theme_config ),
          services ( name ),
          staff_specialists ( name )
        `)
        .order('appointment_date', { ascending: false })

      if (apptsError) throw apptsError

      if (apptsData) {
        const mapped: ClientAppointment[] = apptsData.map((a: any) => ({
          id: a.id,
          folioNumber: a.folio_number !== null && a.folio_number !== undefined ? Number(a.folio_number) : undefined,
          appointmentFolio: a.folio_number !== null && a.folio_number !== undefined ? `RES-${a.folio_number}` : undefined,
          businessId: a.business_id,
          businessSlug: a.businesses?.slug || null,
          businessName: a.businesses?.name || 'Negocio',
          businessLogoUrl: a.businesses?.theme_config?.logo_url || null,
          businessAddress: a.businesses?.address || null,
          businessCity: a.businesses?.city || null,
          businessLatitude: a.businesses?.latitude !== null && a.businesses?.latitude !== undefined ? Number(a.businesses.latitude) : null,
          businessLongitude: a.businesses?.longitude !== null && a.businesses?.longitude !== undefined ? Number(a.businesses.longitude) : null,
          businessMapsUrl: a.businesses?.maps_url || null,
          serviceId: a.service_id || null,
          serviceName: a.services?.name || 'Servicio',
          specialistName: a.staff_specialists?.name || 'Especialista',
          appointmentDate: a.appointment_date,
          timeSlot: a.time_slot,
          totalPrice: Number(a.total_price || 0),
          depositPaidAmount: Number(a.deposit_paid_amount || 0),
          remainingBalance: Number(a.remaining_balance || 0),
          manageToken: a.manage_token || undefined,
          bookingGroupId: a.booking_group_id || null,
          groupSize: Number(a.group_size || 1),
          guestName: a.guest_name || null,
          speiPaymentOption: (a.spei_payment_option || 'deposit') as SpeiPaymentOption,
          speiReceiptUrl: a.spei_receipt_url || null,
          finalPaymentStatus: (a.final_payment_status || 'none') as FinalPaymentStatus,
          finalPaymentMethod: (a.final_payment_method || null) as FinalPaymentMethod | null,
          finalAmountPaid: Number(a.final_amount_paid || 0),
          paymentStatus: a.payment_status || 'en_local',
          status: a.status || 'confirmada',
          clientHiddenAt: a.client_hidden_at || null,
          createdAt: a.created_at,
        }))
        setAppointments(mapped)
      }
    } catch (err: any) {
      console.error('Error al cargar citas del cliente:', err)
      setError(translateUserError(err?.message, 'No pudimos cargar tus citas.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchAppointments()
    let channel: ReturnType<typeof supabase.channel> | null = null
    let mounted = true

    supabase.auth.getUser().then(({ data }) => {
      const uid = data?.user?.id
      if (!mounted || !uid) return
      channel = supabase
        .channel(`b2c-appts-${uid}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'appointments', filter: `user_id=eq.${uid}` },
          () => fetchAppointments()
        )
        .subscribe()
    })

    return () => {
      mounted = false
      if (channel) supabase.removeChannel(channel)
    }
  }, [fetchAppointments])

  const setAppointmentHidden = useCallback(async (
    appointmentId: string,
    hidden: boolean
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const { data, error: rpcErr } = await supabase.rpc('set_client_appointment_hidden', {
        p_appointment_id: appointmentId,
        p_hidden: hidden,
      })
      if (rpcErr) throw rpcErr
      if (!data?.ok) {
        return { ok: false, error: data?.error || 'No se pudo actualizar la cita.' }
      }
      setAppointments(prev =>
        prev.map(a =>
          a.id === appointmentId
            ? { ...a, clientHiddenAt: hidden ? new Date().toISOString() : null }
            : a
        )
      )
      return { ok: true }
    } catch (err: any) {
      return { ok: false, error: translateUserError(err?.message, 'No se pudo actualizar la cita.') }
    }
  }, [])

  return {
    appointments,
    loading,
    error,
    refetch: fetchAppointments,
    setAppointmentHidden,
  }
}
