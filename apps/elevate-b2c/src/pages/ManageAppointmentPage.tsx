import React, { useState, useEffect, useMemo } from 'react'
import {
  Calendar, Clock, MapPin, User, CheckCircle2, XCircle,
  Loader2, MessageCircle, ArrowLeft, RefreshCw, AlertTriangle, Wallet, CreditCard, Upload
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ElevateLogo } from '../components/ElevateLogo'
import { useAvailability, getDaySchedule } from '../hooks/useAvailability'
import { translateUserError } from '../lib/uiUtils'
import type { WorkingHours } from '../types'

interface ManagedAppointment {
  id: string
  business_id: string
  service_id: string | null
  specialist_id: string | null
  client_name: string
  client_phone: string
  appointment_date: string
  time_slot: string
  total_price: number
  deposit_paid_amount: number
  service_fee_amount?: number
  remaining_balance: number
  payment_status: string
  payment_method?: string
  payment_capture_mode?: string
  spei_receipt_url?: string | null
  spei_hold_expires_at?: string | null
  credit_applied_amount?: number
  status: 'confirmada' | 'en_curso' | 'completada' | 'cancelada' | 'no_show'
  manage_token: string
  cancellation_reason?: string | null
  business_name: string
  business_slug: string
  business_address: string
  working_hours?: WorkingHours
  cancellation_window_hours: number
  business_whatsapp?: string | null
  service_name: string
  duration_minutes: number
  buffer_minutes: number
  specialist_name: string
  can_reschedule?: boolean
  can_cancel?: boolean
  can_cancel_with_credit?: boolean
  can_cancel_with_refund?: boolean
  deposit_forfeited_on_late_cancel?: boolean
  can_self_manage: boolean
}

interface ManageAppointmentPageProps {
  token: string
  onBack?: () => void
}

function buildDateOptions(workingHours?: WorkingHours) {
  const daysShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
  const today = new Date()
  const out = []
  for (let i = 0; i < 45; i++) {
    const d = new Date(today)
    d.setDate(today.getDate() + i)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const fullDateStr = `${yyyy}-${mm}-${dd}`
    const sched = getDaySchedule(fullDateStr, workingHours)
    out.push({
      dayNumber: d.getDate(),
      dayName: i === 0 ? 'Hoy' : i === 1 ? 'Mañ' : daysShort[d.getDay()],
      monthName: months[d.getMonth()],
      fullDateStr,
      isAvailable: sched.active,
    })
  }
  return out
}

const APPT_STATUS_LABELS: Record<string, string> = {
  confirmada: 'Confirmada',
  en_curso: 'En atención',
  completada: 'Completada',
  cancelada: 'Cancelada',
  no_show: 'Inasistencia',
}

const PAY_STATUS_LABELS: Record<string, string> = {
  authorized: 'Respaldo con tarjeta',
  captured: 'Anticipo pagado',
  pagado: 'Anticipo pagado',
  pending_spei: 'Transferencia en validación',
  spei_confirmed: 'Transferencia confirmada',
  refunded: 'Anticipo reembolsado',
  credit_issued: 'Guardado como saldo a favor',
  cancelled_hold: 'Retención liberada',
  en_local: 'Pago al asistir',
}

export const ManageAppointmentPage: React.FC<ManageAppointmentPageProps> = ({ token, onBack }) => {
  const [appt, setAppt] = useState<ManagedAppointment | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [uploadingSpei, setUploadingSpei] = useState(false)

  const [showReschedule, setShowReschedule] = useState(false)
  const [newDateStr, setNewDateStr] = useState<string>(() => {
    const opts = buildDateOptions()
    return (opts.find(o => o.isAvailable) || opts[0]).fullDateStr
  })
  const [newTime, setNewTime] = useState<string | null>(null)

  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [cancelReason, setCancelReason] = useState('')

  const loadAppointment = async () => {
    setLoading(true)
    setErrorMsg(null)
    const { data, error } = await supabase.rpc('get_appointment_by_token', { p_token: token })
    if (error) {
      setErrorMsg('No se pudo consultar la cita. Verifica tu enlace.')
      setAppt(null)
    } else if (!data) {
      setErrorMsg('Cita no encontrada o enlace inválido.')
      setAppt(null)
    } else {
      setAppt(data as ManagedAppointment)
    }
    setLoading(false)
  }

  useEffect(() => {
    loadAppointment()
  }, [token])

  const dateOptions = useMemo(() => buildDateOptions(appt?.working_hours), [appt?.working_hours])

  const { slots: timeSlots, loading: availLoading, isClosedDay, availableCount } = useAvailability({
    businessId: appt?.business_id,
    dateStr: showReschedule ? newDateStr : undefined,
    specialistId: appt?.specialist_id || undefined,
    workingHours: appt?.working_hours,
    durationMinutes: appt?.duration_minutes || 45,
    bufferMinutes: appt?.buffer_minutes ?? 15,
  })

  const buildBusinessWhatsAppUrl = () => {
    const clean = (appt?.business_whatsapp || '').replace(/\D/g, '')
    const base = clean ? `https://wa.me/${clean}` : 'https://wa.me/'
    const text = `Hola ${appt?.business_name || ''}, necesito ayuda con mi cita de ${appt?.service_name || ''} el ${appt?.appointment_date || ''} a las ${appt?.time_slot || ''} hrs (Folio: ${token.slice(0, 8)}).`
    return `${base}?text=${encodeURIComponent(text)}`
  }

  const handleUploadSpeiReceipt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !appt) return
    setUploadingSpei(true)
    setErrorMsg(null)
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
      const path = `spei-receipts/${appt.business_id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error: upErr } = await supabase.storage
        .from('elevate-media')
        .upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false })
      if (upErr) throw upErr
      const { data: pub } = supabase.storage.from('elevate-media').getPublicUrl(path)
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('attach_spei_receipt_by_token', {
        p_token: token,
        p_receipt_url: pub.publicUrl,
      })
      if (rpcErr || !rpcRes?.ok) throw new Error('No se pudo vincular el comprobante a tu cita.')
      setActionMsg('Comprobante enviado correctamente. El negocio lo validará en breve.')
      await loadAppointment()
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message, 'No pudimos subir el comprobante.'))
    } finally {
      setUploadingSpei(false)
    }
  }

  const handleReschedule = async () => {
    if (!newDateStr || !newTime) return
    setSubmitting(true)
    setErrorMsg(null)
    setActionMsg(null)

    const { data, error } = await supabase.rpc('manage_appointment_by_token', {
      p_token: token,
      p_action: 'reschedule',
      p_new_date: newDateStr,
      p_new_time: newTime,
      p_reason: null,
    })

    setSubmitting(false)
    if (error || !data?.ok) {
      const errCode = data?.error || error?.message
      if (errCode === 'reschedule_window_expired' || errCode === 'window_expired') {
        setErrorMsg(`Faltan menos de ${appt?.cancellation_window_hours || 24} horas; ya no es posible cambiar el horario.`)
      } else if (errCode === 'slot_unavailable') {
        setErrorMsg('Ese horario acaba de ser ocupado. Elige otro horario disponible.')
      } else {
        setErrorMsg('No se pudo reprogramar la cita. Intenta otro horario.')
      }
      return
    }

    setActionMsg(`Tu cita se cambió al ${newDateStr} a las ${newTime} hrs conservando tu anticipo.`)
    setShowReschedule(false)
    setNewTime(null)
    await loadAppointment()
  }

  const handleCancelToCredit = async () => {
    setSubmitting(true)
    setErrorMsg(null)
    setActionMsg(null)

    const { data, error } = await supabase.rpc('manage_appointment_by_token', {
      p_token: token,
      p_action: 'cancel_to_credit',
      p_new_date: null,
      p_new_time: null,
      p_reason: cancelReason.trim() || null,
    })

    setSubmitting(false)
    if (error || !data?.ok) {
      setErrorMsg('No se pudo guardar tu anticipo como saldo a favor.')
      return
    }

    const amt = Number(data.credit_amount ?? appt?.deposit_paid_amount ?? 0)
    setActionMsg(`Listo. Guardamos $${amt.toLocaleString()} MXN como saldo a favor por 60 días sin comisiones.`)
    setShowCancelConfirm(false)
    await loadAppointment()
  }

  const handleCancelToRefund = async () => {
    setSubmitting(true)
    setErrorMsg(null)
    setActionMsg(null)
    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/capture-or-refund-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': import.meta.env.VITE_SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({
          action: 'refund_or_release',
          manageToken: token,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json?.ok) {
        throw new Error(translateUserError(json?.error, 'No se pudo procesar la devolución a tu tarjeta.'))
      }
      const amt = Number(appt?.deposit_paid_amount || 0)
      setActionMsg(
        json.releaseMode === 'hold_cancelled'
          ? 'Cita cancelada y retención bancaria liberada al instante sin comisiones.'
          : `Cita cancelada y devolución de $${amt.toLocaleString()} MXN enviada a tu tarjeta (5 a 10 días hábiles).`
      )
      setShowCancelConfirm(false)
      await loadAppointment()
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message, 'No se pudo solicitar la devolución a tarjeta.'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancel = async () => {
    setSubmitting(true)
    setErrorMsg(null)
    setActionMsg(null)

    const { data, error } = await supabase.rpc('manage_appointment_by_token', {
      p_token: token,
      p_action: 'cancel',
      p_new_date: null,
      p_new_time: null,
      p_reason: cancelReason.trim() || null,
    })

    setSubmitting(false)
    if (error || !data?.ok) {
      const errCode = data?.error || error?.message
      if (errCode === 'appointment_already_started') {
        setErrorMsg('La hora programada de la cita ya pasó.')
      } else {
        setErrorMsg('No fue posible cancelar la cita.')
      }
      return
    }

    if (data.late_cancel) {
      setActionMsg(`Tu cita fue cancelada y el espacio se liberó. Por política de menos de ${appt?.cancellation_window_hours || 24}h, el anticipo no es reembolsable.`)
    } else {
      setActionMsg('Tu cita fue cancelada correctamente y el espacio quedó libre.')
    }
    setShowCancelConfirm(false)
    await loadAppointment()
  }

  const canReschedule = appt ? (appt.can_reschedule !== undefined ? appt.can_reschedule : appt.can_self_manage) : false
  const canCancel = appt ? (appt.can_cancel !== undefined ? appt.can_cancel : appt.can_self_manage) : false
  const isLateWindow = Boolean(appt?.deposit_forfeited_on_late_cancel || (canCancel && !canReschedule))
  const depositAmountDisplay = Number(appt?.deposit_paid_amount || 0)

  return (
    <div className="min-h-screen pearl-bg flex flex-col pb-12">
      <header className="glass-header-light px-5 py-4 sticky top-0 z-30">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {onBack && (
              <button onClick={onBack} className="p-2 rounded-xl hover:bg-[#0A1628]/[0.05] transition cursor-pointer">
                <ArrowLeft className="w-5 h-5 text-[#0A1628]" />
              </button>
            )}
            <ElevateLogo variant="light" size="sm" showTagline tagline="TU CITA" />
          </div>
          <button onClick={loadAppointment} className="p-2 rounded-xl hover:bg-[#0A1628]/[0.05] text-[#5C6D85] cursor-pointer" title="Actualizar">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-2xl mx-auto w-full px-5 py-6 space-y-5">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center text-[#5C6D85]">
            <Loader2 className="w-7 h-7 animate-spin text-[#0A1628] mb-3" />
            <p className="text-xs font-semibold">Cargando detalles de tu cita...</p>
          </div>
        ) : !appt ? (
          <div className="glass-card-light rounded-3xl p-8 text-center space-y-3">
            <XCircle className="w-10 h-10 text-rose-500 mx-auto" />
            <h2 className="text-base font-bold text-[#0A1628]">Enlace no disponible</h2>
            <p className="text-xs text-[#5C6D85]">{errorMsg || 'No encontramos una cita asociada a este enlace.'}</p>
            <a href="/" className="inline-block btn-cta px-6 py-3 rounded-xl text-xs">
              Ir al inicio
            </a>
          </div>
        ) : (
          <>
            {actionMsg && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                <span>{actionMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="glass-card-light rounded-3xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold text-[#5C6D85] uppercase tracking-wider">Negocio</p>
                  <h1 className="text-lg font-bold text-[#0A1628]">{appt.business_name}</h1>
                  <p className="text-xs font-semibold text-[#9E7312] mt-0.5">{appt.service_name}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className={`px-3 py-1 rounded-full text-[11px] font-semibold border ${
                    appt.status === 'confirmada'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : appt.status === 'cancelada' || appt.status === 'no_show'
                        ? 'bg-rose-50 text-rose-600 border-rose-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}>
                    {APPT_STATUS_LABELS[appt.status] || appt.status}
                  </span>
                  <span className="text-[11px] font-medium text-[#5C6D85]">
                    {PAY_STATUS_LABELS[appt.payment_status] || 'Confirmado'}
                  </span>
                </div>
              </div>

              <div className="h-px bg-[#0A1628]/8" />

              <div className="grid grid-cols-2 gap-3 text-xs text-[#132238]">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#C89624]" />
                  <span className="font-semibold">{appt.appointment_date}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#C89624]" />
                  <span className="font-semibold">{appt.time_slot} hrs</span>
                </div>
                <div className="flex items-center gap-2 col-span-2">
                  <User className="w-4 h-4 text-[#C89624]" />
                  <span>Atiende: <strong>{appt.specialist_name}</strong></span>
                </div>
                <div className="flex items-center gap-2 col-span-2">
                  <MapPin className="w-4 h-4 text-[#C89624]" />
                  <span>{appt.business_address}</span>
                </div>
              </div>

              {appt.status === 'confirmada' && appt.payment_status === 'pending_spei' && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                  <p className="text-xs font-bold text-amber-900">
                    {appt.spei_receipt_url ? 'Comprobante enviado (en validación)' : 'Sube tu comprobante de transferencia para confirmar tu lugar'}
                  </p>
                  <label className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-white border border-amber-300 text-xs font-semibold text-[#0A1628] cursor-pointer">
                    {uploadingSpei ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4 text-[#C89624]" />}
                    <span>{uploadingSpei ? 'Subiendo...' : (appt.spei_receipt_url ? 'Reemplazar comprobante' : 'Subir comprobante')}</span>
                    <input type="file" accept="image/*,.pdf" onChange={handleUploadSpeiReceipt} className="hidden" />
                  </label>
                </div>
              )}

              <div className="bg-[#0A1628]/[0.03] rounded-2xl p-3.5 space-y-1.5 text-xs border border-[#0A1628]/8 tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#5C6D85]">Precio del servicio</span>
                  <span className="font-bold text-[#0A1628]">${Number(appt.total_price).toLocaleString()} MXN</span>
                </div>
                {depositAmountDisplay > 0 && (
                  <>
                    <div className="flex justify-between text-emerald-700">
                      <span>Anticipo / abono</span>
                      <span className="font-bold">${depositAmountDisplay.toLocaleString()} MXN</span>
                    </div>
                    {Number(appt.service_fee_amount || 0) > 0 && (
                      <div className="flex justify-between text-[#5C6D85]">
                        <span>Tarifa de reservación</span>
                        <span className="font-semibold">${Number(appt.service_fee_amount).toLocaleString()} MXN</span>
                      </div>
                    )}
                    <div className="flex justify-between text-[#0A1628] pt-1 border-t border-[#0A1628]/8">
                      <span>Saldo pendiente al asistir</span>
                      <span className="font-bold">${Number(appt.remaining_balance).toLocaleString()} MXN</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {appt.status === 'confirmada' && (
              canReschedule ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => { setShowReschedule(v => !v); setShowCancelConfirm(false) }}
                      className="btn-cta py-3.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Calendar className="w-4 h-4" />
                      <span>Cambiar horario</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowCancelConfirm(v => !v); setShowReschedule(false) }}
                      className="py-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 font-bold text-xs hover:bg-rose-100 transition flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Cancelar cita</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-center text-[#5C6D85]">
                    Con más de {appt.cancellation_window_hours}h de anticipación puedes cambiar horario, guardar saldo a favor o pedir reembolso.
                  </p>
                </div>
              ) : canCancel ? (
                <div className="space-y-3">
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2 text-center">
                    <p className="text-xs font-bold text-amber-900 flex items-center justify-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Faltan menos de {appt.cancellation_window_hours} horas; ya no es posible reagendar</span>
                    </p>
                    <p className="text-[11px] text-amber-800">
                      Si no podrás asistir, puedes cancelar para liberar el horario. Por política de última hora, el anticipo no es reembolsable.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled
                      className="py-3.5 rounded-xl border border-slate-200 bg-slate-100 text-slate-400 font-bold text-xs flex items-center justify-center gap-2 cursor-not-allowed"
                    >
                      <Calendar className="w-4 h-4" />
                      <span>Cambio bloqueado (&lt;{appt.cancellation_window_hours}h)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowCancelConfirm(v => !v); setShowReschedule(false) }}
                      className="py-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 font-bold text-xs hover:bg-rose-100 transition flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Cancelar cita</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-3 text-center">
                  <p className="text-xs font-semibold text-amber-900">
                    La hora programada de esta cita ya pasó. Escríbenos si necesitas apoyo.
                  </p>
                  <a
                    href={buildBusinessWhatsAppUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Contactar a {appt.business_name}</span>
                  </a>
                </div>
              )
            )}

            {showReschedule && canReschedule && (
              <div className="glass-card-light rounded-3xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-[#0A1628]">Elige nueva fecha y hora</h3>
                <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none">
                  {dateOptions.map(slot => (
                    <button
                      key={slot.fullDateStr}
                      onClick={() => { setNewDateStr(slot.fullDateStr); setNewTime(null) }}
                      className={`shrink-0 w-16 py-2.5 rounded-2xl border text-center flex flex-col items-center cursor-pointer ${
                        newDateStr === slot.fullDateStr
                          ? 'bg-[#0A1628] text-white border-[#0A1628]'
                          : slot.isAvailable
                            ? 'bg-white/70 text-[#0A1628] border-[#0A1628]/10'
                            : 'bg-slate-100 text-slate-400 border-slate-200 opacity-60'
                      }`}
                    >
                      <span className="text-[10px] font-bold uppercase">{slot.dayName}</span>
                      <span className="text-sm font-bold">{slot.dayNumber}</span>
                      <span className="text-[9px]">{slot.monthName}</span>
                    </button>
                  ))}
                </div>

                {availLoading ? (
                  <div className="py-6 flex justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[#0A1628]" />
                  </div>
                ) : isClosedDay || availableCount === 0 ? (
                  <p className="text-xs text-center text-[#5C6D85] py-3">
                    No hay espacios disponibles en esta fecha. Prueba otro día.
                  </p>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {timeSlots.map(s => (
                      <button
                        key={s.time}
                        disabled={!s.available}
                        onClick={() => s.available && setNewTime(s.time)}
                        className={`py-2 rounded-xl text-xs font-semibold border ${
                          !s.available
                            ? 'bg-slate-100 text-slate-300 border-transparent line-through cursor-not-allowed'
                            : newTime === s.time
                              ? 'bg-[#0A1628] text-white border-[#0A1628]'
                              : 'bg-white/80 text-[#0A1628] border-[#0A1628]/10 cursor-pointer'
                        }`}
                      >
                        {s.time}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={!newTime || submitting}
                  onClick={handleReschedule}
                  className="btn-cta w-full py-3.5 rounded-xl text-xs flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  <span>Confirmar nuevo horario</span>
                </button>
              </div>
            )}

            {showCancelConfirm && canCancel && !isLateWindow && (
              <div className="glass-card-light rounded-3xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#0A1628]">¿Qué prefieres hacer con tu anticipo?</h3>
                <p className="text-xs text-[#5C6D85]">
                  Estás dentro de las {appt.cancellation_window_hours}h de anticipación. Elige una opción:
                </p>

                <button
                  type="button"
                  onClick={() => { setShowCancelConfirm(false); setShowReschedule(true) }}
                  className="w-full p-3.5 rounded-2xl bg-[#0A1628] text-white text-left flex items-center gap-3 cursor-pointer"
                >
                  <Calendar className="w-5 h-5 text-[#F4D584] shrink-0" />
                  <div>
                    <p className="text-xs font-bold">1. Cambiar de fecha ahora</p>
                    <p className="text-[11px] opacity-85">
                      {depositAmountDisplay > 0
                        ? `Conserva tu anticipo de $${depositAmountDisplay.toLocaleString()} MXN intacto.`
                        : 'Elige un nuevo horario sin costo.'}
                    </p>
                  </div>
                </button>

                {depositAmountDisplay > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleCancelToCredit}
                      className="w-full p-3.5 rounded-2xl border border-emerald-400 bg-emerald-50 text-[#0A1628] text-left flex items-center gap-3 cursor-pointer hover:bg-emerald-100/70 transition disabled:opacity-50"
                    >
                      <Wallet className="w-5 h-5 text-emerald-700 shrink-0" />
                      <div>
                        <p className="text-xs font-bold text-emerald-950">
                          2. Guardar ${depositAmountDisplay.toLocaleString()} MXN como saldo a favor
                        </p>
                        <p className="text-[11px] text-emerald-800">Disponible de inmediato durante 60 días para tu próxima cita.</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleCancelToRefund}
                      className="w-full p-3.5 rounded-2xl border border-[#0A1628]/12 bg-white/75 text-[#0A1628] text-left flex items-center gap-3 cursor-pointer hover:border-rose-300 transition disabled:opacity-50"
                    >
                      <CreditCard className="w-5 h-5 text-[#5C6D85] shrink-0" />
                      <div>
                        <p className="text-xs font-bold">3. Solicitar devolución a tu tarjeta</p>
                        <p className="text-[11px] text-[#5C6D85]">
                          {appt.payment_status === 'authorized'
                            ? 'Libera la retención bancaria de inmediato.'
                            : `Reembolsa $${depositAmountDisplay.toLocaleString()} MXN a tu tarjeta en 5 a 10 días hábiles.`}
                        </p>
                      </div>
                    </button>
                  </>
                )}

                {depositAmountDisplay === 0 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCancel}
                    className="w-full p-3.5 rounded-2xl border border-rose-200 bg-rose-50 text-rose-700 text-left flex items-center gap-3 cursor-pointer"
                  >
                    <XCircle className="w-5 h-5 shrink-0" />
                    <div>
                      <p className="text-xs font-bold">2. Cancelar cita</p>
                      <p className="text-[11px]">Libera tu espacio en la agenda.</p>
                    </div>
                  </button>
                )}
              </div>
            )}

            {showCancelConfirm && canCancel && isLateWindow && (
              <div className="glass-card-light border-rose-200 rounded-3xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-rose-600">¿Confirmas cancelar tu cita?</h3>
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3 font-medium flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Faltan menos de {appt.cancellation_window_hours}h para tu cita. Al confirmar se liberará tu lugar en la agenda, pero el anticipo no es reembolsable.
                  </span>
                </p>
                <input
                  type="text"
                  placeholder="Motivo (opcional)"
                  value={cancelReason}
                  onChange={e => setCancelReason(e.target.value)}
                  className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-xs text-[#0A1628] outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCancel}
                    className="flex-1 py-3 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 transition cursor-pointer"
                  >
                    {submitting ? 'Cancelando...' : 'Sí, cancelar cita'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCancelConfirm(false)}
                    className="px-4 py-3 rounded-xl bg-[#0A1628]/[0.06] text-[#0A1628] text-xs font-semibold cursor-pointer"
                  >
                    Volver
                  </button>
                </div>
              </div>
            )}

            <a
              href={buildBusinessWhatsAppUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="glass-card-light w-full py-3.5 rounded-2xl text-[#0A1628] text-xs font-bold flex items-center justify-center gap-2 hover:border-[#0A1628]/25 transition"
            >
              <MessageCircle className="w-4 h-4 text-emerald-600" />
              <span>Escribir a {appt.business_name}</span>
            </a>
          </>
        )}
      </main>
    </div>
  )
}
