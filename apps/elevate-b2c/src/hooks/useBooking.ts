import { useState } from 'react'
import { supabase } from '../lib/supabase'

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
  paymentStatus?: 'pagado' | 'pendiente' | 'en_local'
  stripeSessionId?: string | null
}

export type BookingState = 'idle' | 'loading' | 'success' | 'error'

export function useBooking() {
  const [state, setState]   = useState<BookingState>('idle')
  const [error, setError]   = useState<string | null>(null)
  const [appointmentId, setAppointmentId] = useState<string | null>(null)

  const insertAppointment = async (payload: BookingPayload) => {
    setState('loading')
    setError(null)

    if (!payload.clientName.trim() || !payload.clientPhone.trim()) {
      setError('Ingresa tu nombre y número de WhatsApp para confirmar la cita.')
      setState('error')
      return false
    }

    // Modo demo local si el negocio no es UUID de Supabase
    if (!UUID_REGEX.test(payload.businessId)) {
      setAppointmentId(`demo-${Date.now()}`)
      setState('success')
      return true
    }

    const validUserId = payload.clientId && UUID_REGEX.test(payload.clientId) ? payload.clientId : null
    const validSpecialistId = payload.specialistId && UUID_REGEX.test(payload.specialistId) ? payload.specialistId : null
    const validServiceId = payload.serviceId && UUID_REGEX.test(payload.serviceId) ? payload.serviceId : null

    // No usamos .select() porque clientas invitadas (user_id = NULL) no tienen permiso SELECT por RLS estricto
    const { error: sbError } = await supabase
      .from('appointments')
      .insert({
        business_id:       payload.businessId,
        service_id:        validServiceId,
        specialist_id:     validSpecialistId,
        user_id:           validUserId,
        client_name:       payload.clientName.trim(),
        client_phone:      payload.clientPhone.trim(),
        client_email:      payload.clientEmail?.trim() || null,
        appointment_date:  payload.appointmentDate,
        time_slot:         payload.timeSlot,
        total_price:       payload.totalPrice,
        payment_status:    payload.paymentStatus || 'en_local',
        status:            'confirmada',
        stripe_session_id: payload.stripeSessionId || null,
      })

    // Si el stripe-webhook ya insertó la cita (código 23505 en stripe_session_id), es éxito idempotente
    if (sbError && sbError.code !== '23505') {
      setError(sbError.message)
      setState('error')
      return false
    }

    setAppointmentId(payload.stripeSessionId || `cita-${Date.now()}`)
    setState('success')
    return true
  }

  const reset = () => { setState('idle'); setError(null); setAppointmentId(null) }

  return { state, error, appointmentId, insertAppointment, reset }
}
