import { useState } from 'react'
import { supabase } from '../lib/supabase'
import type {
  ExtendedPaymentStatus,
  GroupBookingGuestInput,
  GroupBookingResult,
  PaymentCaptureMode,
  PaymentMethodType,
  SpeiPaymentOption,
} from '../types'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface PromoVerificationPayload {
  promotionId?: string | null
  promoLabel: string
  idDocumentPath: string
}

export interface PromoApplicationPayload {
  referralCode?: string | null
  rewardId?: string | null
  promotionId?: string | null
}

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
  promoVerification?: PromoVerificationPayload | null
  promoApplication?: PromoApplicationPayload | null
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
  const [groupResult, setGroupResult] = useState<GroupBookingResult | null>(null)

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
    const finalApptId = (rpcRes.appointment_id as string) || null
    if (finalApptId && payload.promoVerification?.idDocumentPath) {
      await supabase.rpc('attach_appointment_promo_verification', {
        p_appointment_id: finalApptId,
        p_promo_label: payload.promoVerification.promoLabel,
        p_id_document_path: payload.promoVerification.idDocumentPath,
        p_promotion_id: payload.promoVerification.promotionId || null,
      })
    }
    if (
      finalApptId &&
      payload.promoApplication &&
      (payload.promoApplication.referralCode || payload.promoApplication.rewardId || payload.promoApplication.promotionId)
    ) {
      await supabase.rpc('apply_appointment_promo_or_referral', {
        p_appointment_id: finalApptId,
        p_referral_code: payload.promoApplication.referralCode || null,
        p_reward_id: payload.promoApplication.rewardId || null,
        p_promotion_id: payload.promoApplication.promotionId || null,
      })
    }
    setAppointmentId(finalApptId || `cita-${Date.now()}`)
    setManageToken(finalToken)
    setAppointmentFolio((rpcRes.appointment_folio as string) || null)
    setClientFolio((rpcRes.client_folio as string) || null)
    setState('success')
    return finalToken
  }

  const insertGroupAppointment = async (payload: {
    businessId: string
    organizerName: string
    organizerPhone: string
    organizerEmail?: string
    appointmentDate: string
    timeSlot: string
    paymentMode: 'venue' | 'spei_direct'
    guests: GroupBookingGuestInput[]
    speiOption?: SpeiPaymentOption
    speiReceiptUrl?: string | null
    promoVerification?: PromoVerificationPayload | null
    promoApplication?: PromoApplicationPayload | null
  }): Promise<GroupBookingResult | null> => {
    setState('loading')
    setError(null)

    if (!payload.organizerName.trim() || !payload.organizerPhone.trim()) {
      setError('Ingresa tu nombre y teléfono para confirmar la cita de grupo.')
      setState('error')
      return null
    }
    if (!UUID_REGEX.test(payload.businessId)) {
      setError('Negocio no válido.')
      setState('error')
      return null
    }

    const { data: rpcRes, error: sbError } = await supabase.rpc('create_group_booking_spei_or_venue', {
      p_business_id: payload.businessId,
      p_organizer_name: payload.organizerName.trim(),
      p_organizer_phone: payload.organizerPhone.trim(),
      p_organizer_email: payload.organizerEmail?.trim() || null,
      p_appointment_date: payload.appointmentDate,
      p_time_slot: payload.timeSlot,
      p_payment_mode: payload.paymentMode,
      p_guests: payload.guests.map((g, idx) => ({
        guest_name: g.guestName.trim() || (idx === 0 ? payload.organizerName.trim() : `Invitado ${idx + 1}`),
        service_id: g.serviceId,
        specialist_id: g.specialistId && UUID_REGEX.test(g.specialistId) ? g.specialistId : null,
      })),
      p_spei_option: payload.speiOption || 'deposit',
      p_spei_receipt_url: payload.speiReceiptUrl || null,
    })

    if (sbError || !rpcRes?.ok) {
      setError(translateUserError(rpcRes?.error || sbError?.message, 'No pudimos guardar la reserva de grupo. Intenta nuevamente.'))
      setState('error')
      return null
    }

    const mapped: GroupBookingResult = {
      bookingGroupId: String(rpcRes.booking_group_id),
      groupSize: Number(rpcRes.group_size || payload.guests.length),
      schedulingMode: rpcRes.scheduling_mode === 'simultaneous' ? 'simultaneous' : 'consecutive',
      totalPrice: Number(rpcRes.total_price || 0),
      depositPaidAmount: Number(rpcRes.deposit_paid_amount || 0),
      remainingBalance: Number(rpcRes.remaining_balance || 0),
      paymentStatus: (rpcRes.payment_status || 'en_local') as ExtendedPaymentStatus,
      clientFolio: (rpcRes.client_folio as string) || null,
      appointments: Array.isArray(rpcRes.appointments)
        ? rpcRes.appointments.map((a: any) => ({
            appointmentId: String(a.appointment_id),
            manageToken: String(a.manage_token),
            appointmentFolio: a.appointment_folio || null,
            guestName: String(a.guest_name || 'Invitado'),
            serviceName: String(a.service_name || 'Servicio'),
            specialistId: a.specialist_id || null,
            specialistName: String(a.specialist_name || 'Especialista'),
            timeSlot: String(a.time_slot || payload.timeSlot),
            price: Number(a.price || 0),
            depositPaidAmount: Number(a.deposit_paid_amount || 0),
            remainingBalance: Number(a.remaining_balance || 0),
          }))
        : [],
    }

    setGroupResult(mapped)
    setClientFolio(mapped.clientFolio || null)
    if (mapped.appointments[0]) {
      if (payload.promoVerification?.idDocumentPath) {
        await supabase.rpc('attach_appointment_promo_verification', {
          p_appointment_id: mapped.appointments[0].appointmentId,
          p_promo_label: payload.promoVerification.promoLabel,
          p_id_document_path: payload.promoVerification.idDocumentPath,
          p_promotion_id: payload.promoVerification.promotionId || null,
        })
      }
      if (
        payload.promoApplication &&
        (payload.promoApplication.referralCode || payload.promoApplication.rewardId || payload.promoApplication.promotionId)
      ) {
        await supabase.rpc('apply_appointment_promo_or_referral', {
          p_appointment_id: mapped.appointments[0].appointmentId,
          p_referral_code: payload.promoApplication.referralCode || null,
          p_reward_id: payload.promoApplication.rewardId || null,
          p_promotion_id: payload.promoApplication.promotionId || null,
        })
      }
      setAppointmentId(mapped.appointments[0].appointmentId)
      setManageToken(mapped.appointments[0].manageToken)
      setAppointmentFolio(mapped.appointments[0].appointmentFolio || null)
    }
    setState('success')
    return mapped
  }

  const reset = () => {
    setState('idle')
    setError(null)
    setAppointmentId(null)
    setManageToken(null)
    setAppointmentFolio(null)
    setClientFolio(null)
    setGroupResult(null)
  }

  return {
    state,
    error,
    appointmentId,
    manageToken,
    appointmentFolio,
    clientFolio,
    groupResult,
    insertAppointment,
    insertGroupAppointment,
    reset,
  }
}
