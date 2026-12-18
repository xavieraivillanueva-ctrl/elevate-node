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

    // Modo demo local si el negocio no es UUID de Supabase
    if (!UUID_REGEX.test(payload.businessId)) {
      setAppointmentId(`demo-${Date.now()}`)
      setManageToken(token)
      setState('success')
      return token
    }

    const validUserId = payload.clientId && UUID_REGEX.test(payload.clientId) ? payload.clientId : null
    const validSpecialistId = payload.specialistId && UUID_REGEX.test(payload.specialistId) ? payload.specialistId : null
    const validServiceId = payload.serviceId && UUID_REGEX.test(payload.serviceId) ? payload.serviceId : null

    const depositPaid = Number(payload.depositPaidAmount ?? 0)
    const serviceFee = Number(payload.serviceFeeAmount ?? 0)
    const remaining = Number(
      payload.remainingBalance !== undefined
        ? payload.remainingBalance
        : Math.max(0, payload.totalPrice - depositPaid)
    )

    // No usamos .select() porque clientas invitadas (user_id = NULL) no tienen permiso SELECT por RLS estricto
    const { error: sbError } = await supabase
      .from('appointments')
      .insert({
        business_id:              payload.businessId,
        service_id:               validServiceId,
        specialist_id:            validSpecialistId,
        user_id:                  validUserId,
        client_name:              payload.clientName.trim(),
        client_phone:             payload.clientPhone.trim(),
        client_email:             payload.clientEmail?.trim() || null,
        appointment_date:         payload.appointmentDate,
        time_slot:                payload.timeSlot,
        total_price:              payload.totalPrice,
        deposit_paid_amount:      depositPaid,
        service_fee_amount:       serviceFee,
        remaining_balance:        remaining,
        payment_method:           payload.paymentMethod || 'card',
        payment_capture_mode:     payload.paymentCaptureMode || 'automatic',
        spei_payment_option:      payload.speiPaymentOption || 'deposit',
        payment_status:           payload.paymentStatus || 'en_local',
        stripe_payment_intent_id: payload.stripePaymentIntentId || payload.stripeSessionId || null,
        spei_receipt_url:         payload.speiReceiptUrl || null,
        spei_hold_expires_at:     payload.speiHoldExpiresAt || null,
        credit_applied_amount:    Number(payload.creditAppliedAmount ?? 0),
        status:                   'confirmada',
        stripe_session_id:        payload.stripeSessionId || payload.stripePaymentIntentId || null,
        manage_token:             token,
      })

    // Si el stripe-webhook ya insertó la cita (código 23505 en stripe_session_id), es éxito idempotente
    if (sbError && sbError.code !== '23505') {
      setError(translateUserError(sbError.message, 'No pudimos guardar tu reserva. Intenta nuevamente.'))
      setState('error')
      return null
    }

    setAppointmentId(payload.stripeSessionId || `cita-${Date.now()}`)
    setManageToken(token)
    setState('success')
    return token
  }

  const reset = () => {
    setState('idle')
    setError(null)
    setAppointmentId(null)
    setManageToken(null)
  }

  return { state, error, appointmentId, manageToken, insertAppointment, reset }
}
