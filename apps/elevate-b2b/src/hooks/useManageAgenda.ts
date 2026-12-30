import { useState, useEffect, useCallback } from 'react'
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase'
import type {
  BlockedSlot,
  ExtendedPaymentStatus,
  ExtraOpenSlot,
  FinalPaymentMethod,
  FinalPaymentStatus,
  PaymentCaptureMode,
  PaymentMethodType,
  SpeiPaymentOption,
  WaitlistEntry,
} from '../types'
import { DEMO_APPOINTMENTS } from '../data/demoSandbox'
import { reportPaymentError } from '../lib/elevateTelemetry'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type B2BAppointmentStatus = 'confirmada' | 'en_curso' | 'completada' | 'cancelada' | 'no_show'

export interface B2BAppointment {
  id: string
  folioNumber?: number
  appointmentFolio?: string
  businessId: string
  serviceId?: string | null
  serviceName: string
  serviceDurationMinutes?: number
  serviceBufferMinutes?: number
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
  bookingGroupId?: string | null
  groupSize?: number
  guestName?: string | null
  reminder24hSent: boolean
  reminder2hSent: boolean
  checkedInAt?: string | null
  completedAt?: string | null
  paymentMethod: PaymentMethodType
  paymentCaptureMode: PaymentCaptureMode
  speiPaymentOption: SpeiPaymentOption
  stripePaymentIntentId?: string | null
  speiReceiptUrl?: string | null
  speiHoldExpiresAt?: string | null
  creditAppliedAmount: number
  finalPaymentStatus: FinalPaymentStatus
  finalPaymentMethod?: FinalPaymentMethod | null
  finalSpeiReceiptUrl?: string | null
  finalAmountPaid: number
  noshowAutoCapturedAt?: string | null
  isWalkIn?: boolean
  promotionId?: string | null
  promoLabel?: string | null
  promoIdDocumentPath?: string | null
  promoVerificationStatus: 'none' | 'pending' | 'verified' | 'rejected'
  promoVerifiedAt?: string | null
  promoDiscountAmount?: number
  referralCodeUsed?: string | null
  paymentStatus: ExtendedPaymentStatus
  status: B2BAppointmentStatus
  createdAt: string
}

export function useManageAgenda(businessId?: string) {
  const [appointments, setAppointments] = useState<B2BAppointment[]>([])
  const [blockedSlots, setBlockedSlots] = useState<BlockedSlot[]>([])
  const [extraOpenSlots, setExtraOpenSlots] = useState<ExtraOpenSlot[]>([])
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchAll = useCallback(async () => {
    if (businessId === 'demo-sandbox') {
      setAppointments(DEMO_APPOINTMENTS)
      setBlockedSlots([])
      setExtraOpenSlots([])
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
      const [apptsRes, blocksRes, extraRes, wlRes] = await Promise.all([
        supabase
          .from('appointments')
          .select(`
            id, folio_number, business_id, service_id, specialist_id,
            client_name, client_phone, client_email,
            appointment_date, time_slot, total_price,
            deposit_paid_amount, service_fee_amount, business_net_deposit,
            remaining_balance, manage_token,
            booking_group_id, group_size, guest_name,
            reminder_24h_sent, reminder_2h_sent,
            checked_in_at, completed_at,
            payment_method, payment_capture_mode, spei_payment_option, stripe_payment_intent_id,
            spei_receipt_url, spei_hold_expires_at, credit_applied_amount,
            final_payment_status, final_payment_method, final_spei_receipt_url, final_amount_paid,
            noshow_auto_captured_at, is_walk_in,
            promotion_id, promo_label, promo_id_document_path, promo_verification_status, promo_verified_at,
            promo_discount_amount, referral_code_used,
            payment_status, status, created_at,
            services ( name, duration_minutes, buffer_minutes ),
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
          .from('extra_open_slots')
          .select('*')
          .eq('business_id', businessId)
          .order('slot_date', { ascending: true })
          .order('start_time', { ascending: true }),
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
          folioNumber: a.folio_number !== null && a.folio_number !== undefined ? Number(a.folio_number) : undefined,
          appointmentFolio: a.folio_number !== null && a.folio_number !== undefined ? `RES-${a.folio_number}` : undefined,
          businessId: a.business_id,
          serviceId: a.service_id,
          serviceName: a.services?.name || 'Servicio',
          serviceDurationMinutes: Number(a.services?.duration_minutes ?? 45),
          serviceBufferMinutes: Number(a.services?.buffer_minutes ?? 10),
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
          bookingGroupId: a.booking_group_id || null,
          groupSize: Number(a.group_size || 1),
          guestName: a.guest_name || null,
          reminder24hSent: Boolean(a.reminder_24h_sent),
          reminder2hSent: Boolean(a.reminder_2h_sent),
          checkedInAt: a.checked_in_at || null,
          completedAt: a.completed_at || null,
          paymentMethod: (a.payment_method || 'card') as PaymentMethodType,
          paymentCaptureMode: (a.payment_capture_mode || 'automatic') as PaymentCaptureMode,
          speiPaymentOption: (a.spei_payment_option || 'deposit') as SpeiPaymentOption,
          stripePaymentIntentId: a.stripe_payment_intent_id || null,
          speiReceiptUrl: a.spei_receipt_url || null,
          speiHoldExpiresAt: a.spei_hold_expires_at || null,
          creditAppliedAmount: Number(a.credit_applied_amount || 0),
          finalPaymentStatus: (a.final_payment_status || 'none') as FinalPaymentStatus,
          finalPaymentMethod: (a.final_payment_method || null) as FinalPaymentMethod | null,
          finalSpeiReceiptUrl: a.final_spei_receipt_url || null,
          finalAmountPaid: Number(a.final_amount_paid || 0),
          noshowAutoCapturedAt: a.noshow_auto_captured_at || null,
          isWalkIn: Boolean(a.is_walk_in),
          promotionId: a.promotion_id || null,
          promoLabel: a.promo_label || null,
          promoIdDocumentPath: a.promo_id_document_path || null,
          promoVerificationStatus: (a.promo_verification_status || 'none') as 'none' | 'pending' | 'verified' | 'rejected',
          promoVerifiedAt: a.promo_verified_at || null,
          promoDiscountAmount: Number(a.promo_discount_amount || 0),
          referralCodeUsed: a.referral_code_used || null,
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
          source: b.source === 'ical_sync' ? 'ical_sync' : 'manual',
          createdAt: b.created_at,
        }))
      )

      if (!extraRes.error) {
        setExtraOpenSlots(
          (extraRes.data || []).map((ex: any) => ({
            id: ex.id,
            businessId: ex.business_id,
            specialistId: ex.specialist_id || null,
            slotDate: ex.slot_date,
            startTime: String(ex.start_time || '').slice(0, 5),
            endTime: String(ex.end_time || '').slice(0, 5),
            note: ex.note || null,
            createdAt: ex.created_at,
          }))
        )
      }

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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'extra_open_slots', filter: `business_id=eq.${businessId}` }, () => fetchAll())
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
          const res = await fetch(`${supabaseUrl}/functions/v1/capture-or-refund-payment`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': supabaseAnonKey,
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
      reportPaymentError({
        stage: 'b2b_checkin_capture',
        paymentMethod: appt.paymentMethod || 'card',
        amount: appt.depositPaidAmount,
        businessId: appt.businessId,
        appointmentId: appt.id,
        errorMessage: err?.message || 'Error al confirmar llegada y capturar pago',
      })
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
      reportPaymentError({
        stage: approve ? 'b2b_spei_approve' : 'b2b_spei_reject',
        paymentMethod: 'spei_direct',
        businessId: businessId || null,
        appointmentId,
        errorMessage: err?.message || 'Error al validar transferencia SPEI',
      })
      setError(translateUserError(err?.message, 'Error al validar la transferencia'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const requestFinalPayment = async (appointmentId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('request_final_payment', {
        p_appointment_id: appointmentId,
      })
      if (rpcErr) throw rpcErr
      if (!data?.ok) {
        throw new Error(data?.error || 'No se pudo enviar la solicitud de cobro restante')
      }
      await fetchAll()
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'Error al solicitar cobro restante'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const confirmFinalPaymentAndComplete = async (
    appointmentId: string,
    method?: 'cash' | 'spei_direct'
  ) => {
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('confirm_final_payment_and_complete', {
        p_appointment_id: appointmentId,
        p_method: method ?? null,
      })
      if (rpcErr) throw rpcErr
      if (!data?.ok) {
        throw new Error(data?.error || 'No se pudo confirmar la liquidación final')
      }
      await fetchAll()
      return true
    } catch (err: any) {
      reportPaymentError({
        stage: 'b2b_final_payment_complete',
        paymentMethod: method || 'cash',
        businessId: businessId || null,
        appointmentId,
        errorMessage: err?.message || 'Error al confirmar liquidación final',
      })
      setError(translateUserError(err?.message, 'Error al confirmar liquidación final'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const rejectFinalSpeiReceipt = async (appointmentId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('reject_final_spei_receipt', {
        p_appointment_id: appointmentId,
      })
      if (rpcErr) throw rpcErr
      if (!data?.ok) {
        throw new Error(data?.error || 'No se pudo rechazar el comprobante final')
      }
      await fetchAll()
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'Error al rechazar comprobante final'))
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

  const createBlockedSlotsBatch = async (
    items: Array<{
      startAt: string
      endAt: string
      reason: string
      specialistId?: string | null
    }>
  ) => {
    if (!businessId || !UUID_REGEX.test(businessId) || items.length === 0) return false
    setSaving(true)
    setError(null)
    try {
      const rows = items.map(payload => ({
        business_id: businessId,
        specialist_id: payload.specialistId && UUID_REGEX.test(payload.specialistId) ? payload.specialistId : null,
        start_at: payload.startAt,
        end_at: payload.endAt,
        reason: payload.reason.trim() || 'Bloqueo manual',
      }))
      const { data, error: err } = await supabase
        .from('blocked_slots')
        .insert(rows)
        .select('*')
      if (err) throw err
      if (Array.isArray(data) && data.length > 0) {
        const mapped: BlockedSlot[] = data.map((row: any) => ({
          id: row.id,
          businessId: row.business_id,
          specialistId: row.specialist_id,
          startAt: row.start_at,
          endAt: row.end_at,
          reason: row.reason,
          createdAt: row.created_at,
        }))
        setBlockedSlots(prev =>
          [...prev, ...mapped].sort((a, b) => a.startAt.localeCompare(b.startAt))
        )
      }
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'Error al bloquear los horarios seleccionados'))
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

  const createWalkInAppointment = async (payload: {
    clientName: string
    clientPhone?: string
    serviceId: string
    specialistId: string
    price: number
    paymentMethod: 'cash' | 'venue'
    markPaidNow: boolean
  }) => {
    if (!businessId || businessId === 'demo-sandbox' || !UUID_REGEX.test(businessId)) {
      setError('Esta acción requiere sesión real en tu negocio.')
      return false
    }
    setSaving(true)
    setError(null)
    try {
      const now = new Date()
      const mxDate = now.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
      const mxTime = now.toLocaleTimeString('en-GB', {
        timeZone: 'America/Mexico_City',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).slice(0, 5)
      const nowIso = now.toISOString()
      const cleanPrice = Math.max(0, Number(payload.price || 0))
      const cleanPhone = (payload.clientPhone || '').replace(/\D/g, '')
      const insertPayload: Record<string, any> = {
        business_id: businessId,
        service_id: payload.serviceId,
        specialist_id: payload.specialistId,
        client_name: payload.clientName.trim() || 'Cliente Walk-in',
        client_phone: cleanPhone.length >= 10 ? cleanPhone : '0000000000',
        appointment_date: mxDate,
        time_slot: mxTime,
        total_price: cleanPrice,
        deposit_paid_amount: 0,
        service_fee_amount: 0,
        remaining_balance: payload.markPaidNow ? 0 : cleanPrice,
        payment_method: payload.paymentMethod,
        payment_capture_mode: 'none',
        is_walk_in: true,
        payment_status: payload.markPaidNow ? 'pagado' : 'en_local',
        final_payment_status: payload.markPaidNow ? 'paid' : 'none',
        final_payment_method: payload.markPaidNow ? 'cash' : null,
        final_amount_paid: payload.markPaidNow ? cleanPrice : 0,
        status: payload.markPaidNow ? 'completada' : 'en_curso',
        checked_in_at: nowIso,
        completed_at: payload.markPaidNow ? nowIso : null,
      }

      const { error: insertErr } = await supabase.from('appointments').insert(insertPayload)
      if (insertErr) throw insertErr
      await fetchAll()
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No se pudo registrar el turno express.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const markAttendanceOutcome = async (appt: B2BAppointment, attended: boolean) => {
    setSaving(true)
    setError(null)
    try {
      if (!attended) {
        const { error: err } = await supabase
          .from('appointments')
          .update({
            status: 'no_show',
            completed_at: null,
            cancellation_reason: 'Inasistencia',
          })
          .eq('id', appt.id)
        if (err) throw err
        await fetchAll()
        return true
      }

      const nowIso = new Date().toISOString()
      const patch: Record<string, any> = {
        status: 'completada',
        checked_in_at: appt.checkedInAt || nowIso,
        completed_at: nowIso,
        cancellation_reason: null,
        noshow_auto_captured_at: null,
        remaining_balance: 0,
        final_payment_status: 'paid',
        final_payment_method: appt.finalPaymentMethod || (appt.paymentMethod === 'spei_direct' ? 'spei_direct' : 'cash'),
        final_amount_paid: appt.remainingBalance > 0 ? appt.remainingBalance : (appt.finalAmountPaid || appt.totalPrice),
        final_payment_confirmed_at: nowIso,
      }
      if (appt.paymentStatus === 'en_local' || appt.paymentStatus === 'pendiente') {
        patch.payment_status = 'pagado'
      }

      const { error: err } = await supabase
        .from('appointments')
        .update(patch)
        .eq('id', appt.id)
      if (err) throw err
      await fetchAll()
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No se pudo actualizar la asistencia de la cita.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const reviewPromoVerification = async (
    appointmentId: string,
    approved: boolean,
    deletePhotoAfter = false
  ) => {
    setSaving(true)
    setError(null)
    try {
      const target = appointments.find(a => a.id === appointmentId)
      if (deletePhotoAfter && target?.promoIdDocumentPath) {
        await supabase.storage.from('id-verifications').remove([target.promoIdDocumentPath])
      }
      const { data, error: rpcErr } = await supabase.rpc('review_appointment_promo_verification', {
        p_appointment_id: appointmentId,
        p_approved: approved,
        p_clear_document_path: deletePhotoAfter,
      })
      if (rpcErr || !data?.ok) {
        throw new Error(data?.error || rpcErr?.message || 'No se pudo validar la promoción.')
      }
      const nextStatus = (approved ? 'verified' : 'rejected') as 'verified' | 'rejected'
      setAppointments(prev =>
        prev.map(a =>
          a.id === appointmentId
            ? {
                ...a,
                promoVerificationStatus: nextStatus,
                promoVerifiedAt: new Date().toISOString(),
                promoIdDocumentPath: deletePhotoAfter ? null : a.promoIdDocumentPath,
              }
            : a
        )
      )
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No se pudo actualizar la verificación de la promoción.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const createExtraOpenSlot = async (payload: {
    slotDate: string
    startTime: string
    endTime: string
    specialistId?: string | null
    note?: string
  }) => {
    if (!businessId || !UUID_REGEX.test(businessId)) return false
    setSaving(true)
    setError(null)
    try {
      const { data, error: insErr } = await supabase
        .from('extra_open_slots')
        .insert({
          business_id: businessId,
          specialist_id: payload.specialistId && UUID_REGEX.test(payload.specialistId) ? payload.specialistId : null,
          slot_date: payload.slotDate,
          start_time: payload.startTime.slice(0, 5),
          end_time: payload.endTime.slice(0, 5),
          note: payload.note?.trim() || null,
        })
        .select('*')
        .single()
      if (insErr) throw insErr
      if (data) {
        setExtraOpenSlots(prev => [
          ...prev,
          {
            id: data.id,
            businessId: data.business_id,
            specialistId: data.specialist_id || null,
            slotDate: data.slot_date,
            startTime: String(data.start_time || '').slice(0, 5),
            endTime: String(data.end_time || '').slice(0, 5),
            note: data.note || null,
            createdAt: data.created_at,
          },
        ])
      }
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos guardar el horario extra.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const deleteExtraOpenSlot = async (slotId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { error: delErr } = await supabase
        .from('extra_open_slots')
        .delete()
        .eq('id', slotId)
      if (delErr) throw delErr
      setExtraOpenSlots(prev => prev.filter(e => e.id !== slotId))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos eliminar el horario extra.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    appointments,
    blockedSlots,
    extraOpenSlots,
    waitlist,
    loading,
    saving,
    error,
    refetch: fetchAll,
    updateAppointmentStatus,
    markAttendanceOutcome,
    confirmCheckInWithCapture,
    reviewSpeiPayment,
    reviewPromoVerification,
    requestFinalPayment,
    confirmFinalPaymentAndComplete,
    rejectFinalSpeiReceipt,
    rescheduleAppointmentB2B,
    createWalkInAppointment,
    createBlockedSlot,
    createBlockedSlotsBatch,
    deleteBlockedSlot,
    createExtraOpenSlot,
    deleteExtraOpenSlot,
    markWaitlistNotified,
    markReminderSent,
  }
}
