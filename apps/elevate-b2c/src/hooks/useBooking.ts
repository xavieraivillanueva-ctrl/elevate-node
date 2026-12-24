import { useState } from 'react'
import { supabase } from '../lib/supabase'
import type { ExtendedPaymentStatus, PaymentCaptureMode, PaymentMethodType, SpeiPaymentOption } from '../types'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface BookingPayload {
  businessId: string
  businessSlug: string
  serviceId: string
  specialistId?: string | null
  clientId?: string | null
  clientName: string
  clientPhone: string
  clientEmail?: string
  appointmentDate: string   // 'YYYY-MM-DD'
  timeSlot: string          // 'HH:mm'
  totalPrice: number
  depositPaidAmount?: number
  serviceFeeAmount?: number
  remainingBalance?: number
  paymentMethod?: PaymentMethodType
  paymentCaptureMode?: PaymentCaptureMode
  speiPaymentOption?: SpeiPaymentOption
  paymentStatus?: ExtendedPaymentStatus
  stripePaymentIntentId?: string | null
  speiReceiptUrl?: string | null
  speiHoldExpiresAt?: string | null
  creditAppliedAmount?: number
  stripeSessionId?: string | null
  manageToken?: string
}

export type BookingState = 'idle' | 'loading' | 'success' | 'error'

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export function useBooking() {
  const [state, setState]   = useState<BookingState>('idle')
  const [error, setError]   = useState<string | null>(null)
  const [appointmentId, setAppointmentId] = useState<string | null>(null)
  const [manageToken, setManageToken] = useState<string | null>(null)
  const [appointmentFolio, setAppointmentFolio] = useState<string | null>(null)
  const [clientFolio, setClientFolio] = useState<string | null>(null)

  const insertAppointment = async (payload: BookingPayload) => {
    setState('loading')
    setError(null)

    if (!payload.clientName.trim() || !payload.clientPhone.trim()) {
      setError('Ingresa tu nombre y teléfono para confirmar la cita.')
      setState('error')
      return null
    }

    const token = payload.manageToken && UUID_REGEX.test(payload.manageToken)
      ? payload.manageToken
      : generateUuid()

    if (!UUID_REGEX.test(payload.businessId)) {
      setError('Negocio no válido.')
      setState('error')
      return null
    }

    // Para tarjeta Stripe, el registro autoritativo lo crea stripe-webhook con manage_token
    if (payload.paymentMethod === 'card' && (payload.stripePaymentIntentId || payload.stripeSessionId)) {
      setAppointmentId(payload.stripeSessionId || payload.stripePaymentIntentId || `cita-${Date.now()}`)
      setManageToken(token)
      setState('success')
      return token
    }

    const validSpecialistId = payload.specialistId && UUID_REGEX.test(payload.specialistId) ? payload.specialistId : null
    const validServiceId = payload.serviceId && UUID_REGEX.test(payload.serviceId) ? payload.serviceId : null
    const paymentMode = payload.paymentMethod === 'spei_direct' ? 'spei_direct' : 'venue'

    const { data: rpcRes, error: sbError } = await supabase.rpc('create_booking_spei_or_venue', {
      p_business_id: payload.businessId,
      p_service_id: validServiceId,
      p_specialist_id: validSpecialistId,
      p_client_name: payload.clientName.trim(),
      p_client_phone: payload.clientPhone.trim(),
      p_client_email: payload.clientEmail?.trim() || null,
      p_appointment_date: payload.appointmentDate,
      p_time_slot: payload.timeSlot,
      p_payment_mode: paymentMode,
      p_spei_option: payload.speiPaymentOption || 'deposit',
      p_spei_receipt_url: payload.speiReceiptUrl || null,
      p_manage_token: token,
    })

    if (sbError || !rpcRes?.ok) {
      setError(translateUserError(rpcRes?.error || sbError?.message, 'No pudimos guardar tu reserva. Intenta nuevamente.'))
      setState('error')
      return null
    }

    const finalToken = (rpcRes.manage_token as string) || token
    setAppointmentId((rpcRes.appointment_id as string) || `cita-${Date.now()}`)
    setManageToken(finalToken)
    setAppointmentFolio((rpcRes.appointment_folio as string) || null)
    setClientFolio((rpcRes.client_folio as string) || null)
    setState('success')
    return finalToken
  }

  const reset = () => {
    setState('idle')
    setError(null)
    setAppointmentId(null)
    setManageToken(null)
    setAppointmentFolio(null)
    setClientFolio(null)
  }

  return { state, error, appointmentId, manageToken, appointmentFolio, clientFolio, insertAppointment, reset }
}
