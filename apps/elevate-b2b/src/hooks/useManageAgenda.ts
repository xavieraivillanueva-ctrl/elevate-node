import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type {
  BlockedSlot,
  ExtendedPaymentStatus,
  PaymentCaptureMode,
  PaymentMethodType,
  WaitlistEntry,
} from '../types'
import { DEMO_APPOINTMENTS } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type B2BAppointmentStatus = 'confirmada' | 'en_curso' | 'completada' | 'cancelada' | 'no_show'

export interface B2BAppointment {
  id: string
  businessId: string
  serviceId?: string | null
  serviceName: string
  specialistId?: string | null
  specialistName: string
  clientName: string
  clientPhone: string
  clientEmail?: string | null
  appointmentDate: string // YYYY-MM-DD
  timeSlot: string        // HH:mm
  totalPrice: number
  depositPaidAmount: number
  serviceFeeAmount: number
  businessNetDeposit: number
  remainingBalance: number
  manageToken?: string | null
  reminder24hSent: boolean
  reminder2hSent: boolean
  checkedInAt?: string | null
  completedAt?: string | null
  paymentMethod: PaymentMethodType
  paymentCaptureMode: PaymentCaptureMode
  stripePaymentIntentId?: string | null
  speiReceiptUrl?: string | null
  speiHoldExpiresAt?: string | null
  creditAppliedAmount: number
  noshowAutoCapturedAt?: string | null
  paymentStatus: ExtendedPaymentStatus
  status: B2BAppointmentStatus
  createdAt: string
}

export function useManageAgenda(businessId?: string) {
  const [appointments, setAppointments] = useState<B2BAppointment[]>([])
  const [blockedSlots, setBlockedSlots] = useState<BlockedSlot[]>([])
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchAll = useCallback(async () => {
    if (businessId === 'demo-sandbox') {
      setAppointments(DEMO_APPOINTMENTS)
      setBlockedSlots([])
      setWaitlist([])
      setLoading(false)
      return
    }
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [apptsRes, blocksRes, wlRes] = await Promise.all([
        supabase
          .from('appointments')
          .select(`
            id, business_id, service_id, specialist_id,
            client_name, client_phone, client_email,
            appointment_date, time_slot, total_price,
            deposit_paid_amount, service_fee_amount, business_net_deposit,
            remaining_balance, manage_token,
            reminder_24h_sent, reminder_2h_sent,
            checked_in_at, completed_at,
            payment_method, payment_capture_mode, stripe_payment_intent_id,
            spei_receipt_url, spei_hold_expires_at, credit_applied_amount,
            noshow_auto_captured_at,
            payment_status, status, created_at,
            services ( name ),
            staff_specialists ( name )
          `)
          .eq('business_id', businessId)
          .order('appointment_date', { ascending: true })
          .order('time_slot', { ascending: true }),
        supabase
          .from('blocked_slots')
          .select('*')
          .eq('business_id', businessId)
          .order('start_at', { ascending: true }),
        supabase
          .from('waitlist')
          .select(`
            id, business_id, service_id, client_name, client_phone,
            desired_date, notified, created_at,
            services ( name )
          `)
          .eq('business_id', businessId)
          .order('desired_date', { ascending: true })
          .order('created_at', { ascending: false }),
      ])

      if (apptsRes.error) throw apptsRes.error
      if (blocksRes.error) throw blocksRes.error
      if (wlRes.error) throw wlRes.error

      setAppointments(
        (apptsRes.data || []).map((a: any) => ({
          id: a.id,
          businessId: a.business_id,
          serviceId: a.service_id,
          serviceName: a.services?.name || 'Servicio',
          specialistId: a.specialist_id,
          specialistName: a.staff_specialists?.name || 'Sin asignar',
          clientName: a.client_name,
          clientPhone: a.client_phone,
          clientEmail: a.client_email,
          appointmentDate: a.appointment_date,
          timeSlot: a.time_slot,
          totalPrice: Number(a.total_price || 0),
          depositPaidAmount: Number(a.deposit_paid_amount || 0),
          serviceFeeAmount: Number(a.service_fee_amount || 0),
          businessNetDeposit: Number(a.business_net_deposit || 0),
          remainingBalance: Number(a.remaining_balance || 0),
          manageToken: a.manage_token || null,
          reminder24hSent: Boolean(a.reminder_24h_sent),
          reminder2hSent: Boolean(a.reminder_2h_sent),
          checkedInAt: a.checked_in_at || null,
          completedAt: a.completed_at || null,
          paymentMethod: (a.payment_method || 'card') as PaymentMethodType,
          paymentCaptureMode: (a.payment_capture_mode || 'automatic') as PaymentCaptureMode,
          stripePaymentIntentId: a.stripe_payment_intent_id || null,
          speiReceiptUrl: a.spei_receipt_url || null,
          speiHoldExpiresAt: a.spei_hold_expires_at || null,
          creditAppliedAmount: Number(a.credit_applied_amount || 0),
          noshowAutoCapturedAt: a.noshow_auto_captured_at || null,
          paymentStatus: (a.payment_status || 'pendiente') as ExtendedPaymentStatus,
          status: (a.status || 'confirmada') as B2BAppointmentStatus,
          createdAt: a.created_at,
        }))
      )

      setBlockedSlots(
        (blocksRes.data || []).map((b: any) => ({
          id: b.id,
          businessId: b.business_id,
          specialistId: b.specialist_id,
          startAt: b.start_at,
          endAt: b.end_at,
          reason: b.reason,
          createdAt: b.created_at,
        }))
      )

      setWaitlist(
        (wlRes.data || []).map((w: any) => ({
          id: w.id,
          businessId: w.business_id,
          serviceId: w.service_id,
          serviceName: w.services?.name || 'Cualquier servicio',
          clientName: w.client_name,
          clientPhone: w.client_phone,
          desiredDate: w.desired_date,
          notified: Boolean(w.notified),
          createdAt: w.created_at,
        }))
      )
    } catch (err: any) {
      setError(translateUserError(err?.message, 'Error al cargar la agenda'))
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchAll()

    if (!businessId || !UUID_REGEX.test(businessId)) return

    const channel = supabase
      .channel(`b2b-agenda-${businessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments', filter: `business_id=eq.${businessId}` }, () => fetchAll())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'blocked_slots', filter: `business_id=eq.${businessId}` }, () => fetchAll())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'waitlist', filter: `business_id=eq.${businessId}` }, () => fetchAll())
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [businessId, fetchAll])

  const updateAppointmentStatus = async (
    appointmentId: string,
    status: B2BAppointmentStatus,
    reason?: string
  ) => {
    setSaving(true)
    setError(null)
    try {
      const nowIso = new Date().toISOString()
      const patch: Record<string, any> = { status }
      if (status === 'en_curso') patch.checked_in_at = nowIso
      if (status === 'completada') patch.completed_at = nowIso
      if (status === 'no_show') patch.cancellation_reason = reason?.trim() || 'Inasistencia'
      if (status === 'cancelada' && reason?.trim()) patch.cancellation_reason = reason.trim()

      const { error: err } = await supabase
        .from('appointments')
        .update(patch)
        .eq('id', appointmentId)
      if (err) throw err
      setAppointments(prev =>
        prev.map(a =>
          a.id === appointmentId
            ? {
                ...a,
                status,
                ...(status === 'en_curso' ? { checkedInAt: nowIso } : {}),
                ...(status === 'completada' ? { completedAt: nowIso } : {}),
              }
            : a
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

  const confirmCheckInWithCapture = async (appt: B2BAppointment) => {
    setSaving(true)
    setError(null)
    try {
      if (appt.paymentStatus === 'authorized') {
        const { data: { session } } = await supabase.auth.getSession()
        const token = session?.access_token
        if (token) {
          const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/capture-or-refund-payment`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': import.meta.env.VITE_SUPABASE_ANON_KEY,
              'Authorization': `Bearer ${token}`,
            },
            body: JSON.stringify({
              action: 'capture',
              appointmentId: appt.id,
            }),
          })
          const json = await res.json()
          if (!res.ok || !json?.ok) {
            throw new Error(json?.error || 'No se pudo confirmar el cobro en línea')
          }
          await fetchAll()
          return true
        }
      }
      return await updateAppointmentStatus(appt.id, 'en_curso')
    } catch (err: any) {
      setError(err?.message || 'Error al confirmar llegada y capturar pago')
      return false
    } finally {
      setSaving(false)
    }
  }

  const reviewSpeiPayment = async (appointmentId: string, approve: boolean) => {
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('confirm_spei_appointment', {
        p_appointment_id: appointmentId,
        p_approve: approve,
      })
      if (rpcErr) throw rpcErr
      if (!data?.ok) {
        throw new Error(data?.error || 'No se pudo validar la transferencia')
      }
      await fetchAll()
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'Error al validar la transferencia'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const rescheduleAppointmentB2B = async (
    appointmentId: string,
    newDate: string,
    newTime: string
  ) => {
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('b2b_reschedule_appointment', {
        p_appointment_id: appointmentId,
        p_new_date: newDate,
        p_new_time: newTime,
      })
      if (rpcErr) throw rpcErr
      if (!data?.ok) {
        const msg =
          data?.error === 'slot_unavailable'
            ? 'Ese horario choca con otra cita o bloqueo activo.'
            : 'No se pudo reagendar la cita.'
        setError(msg)
        return false
      }
      await fetchAll()
      return true
    } catch (err: any) {
      setError(err.message || 'Error al reagendar cita')
      return false
    } finally {
      setSaving(false)
    }
  }

  const createBlockedSlot = async (payload: {
    startAt: string
    endAt: string
    reason: string
    specialistId?: string | null
  }) => {
    if (!businessId || !UUID_REGEX.test(businessId)) return false
    setSaving(true)
    try {
      const { data, error: err } = await supabase
        .from('blocked_slots')
        .insert({
          business_id: businessId,
          specialist_id: payload.specialistId && UUID_REGEX.test(payload.specialistId) ? payload.specialistId : null,
          start_at: payload.startAt,
          end_at: payload.endAt,
          reason: payload.reason.trim() || 'Bloqueo manual',
        })
        .select('*')
        .single()
      if (err) throw err
      if (data) {
        setBlockedSlots(prev => [
          ...prev,
          {
            id: data.id,
            businessId: data.business_id,
            specialistId: data.specialist_id,
            startAt: data.start_at,
            endAt: data.end_at,
            reason: data.reason,
            createdAt: data.created_at,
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

  const deleteBlockedSlot = async (blockId: string) => {
    setSaving(true)
    try {
      const { error: err } = await supabase
        .from('blocked_slots')
        .delete()
        .eq('id', blockId)
      if (err) throw err
      setBlockedSlots(prev => prev.filter(b => b.id !== blockId))
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const markWaitlistNotified = async (waitlistId: string) => {
    setSaving(true)
    try {
      const { error: err } = await supabase
        .from('waitlist')
        .update({ notified: true })
        .eq('id', waitlistId)
      if (err) throw err
      setWaitlist(prev => prev.map(w => w.id === waitlistId ? { ...w, notified: true } : w))
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const markReminderSent = async (appointmentId: string) => {
    setSaving(true)
    try {
      const { error: err } = await supabase
        .from('appointments')
        .update({ reminder_24h_sent: true })
        .eq('id', appointmentId)
      if (err) throw err
      setAppointments(prev =>
        prev.map(a => a.id === appointmentId ? { ...a, reminder24hSent: true } : a)
      )
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    appointments,
    blockedSlots,
    waitlist,
    loading,
    saving,
    error,
    refetch: fetchAll,
    updateAppointmentStatus,
    confirmCheckInWithCapture,
    reviewSpeiPayment,
    rescheduleAppointmentB2B,
    createBlockedSlot,
    deleteBlockedSlot,
    markWaitlistNotified,
    markReminderSent,
  }
}
