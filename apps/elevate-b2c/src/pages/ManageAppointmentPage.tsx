import React, { useState, useEffect, useMemo } from 'react'
import {
  Calendar, Clock, MapPin, User, CheckCircle2, XCircle,
  Loader2, MessageCircle, ArrowLeft, RefreshCw, AlertTriangle
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ElevateLogo } from '../components/ElevateLogo'
import { useAvailability, getDaySchedule } from '../hooks/useAvailability'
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
  for (let i = 0; i < 14; i++) {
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

export const ManageAppointmentPage: React.FC<ManageAppointmentPageProps> = ({ token, onBack }) => {
  const [appt, setAppt] = useState<ManagedAppointment | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Reprogramación
  const [showReschedule, setShowReschedule] = useState(false)
  const [newDateStr, setNewDateStr] = useState<string>(() => {
    const opts = buildDateOptions()
    return (opts.find(o => o.isAvailable) || opts[0]).fullDateStr
  })
  const [newTime, setNewTime] = useState<string | null>(null)

  // Cancelación
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [cancelReason, setCancelReason] = useState('')

  const loadAppointment = async () => {
    setLoading(true)
    setErrorMsg(null)
    const { data, error } = await supabase.rpc('get_appointment_by_token', { p_token: token })
    if (error) {
      setErrorMsg('No se pudo consultar la cita. Verifica el enlace.')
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

  const buildStudioWhatsAppUrl = () => {
    const clean = (appt?.business_whatsapp || '').replace(/\D/g, '')
    const base = clean ? `https://wa.me/${clean}` : 'https://wa.me/'
    const text = `Hola ${appt?.business_name || ''}, necesito ayuda con mi cita de ${appt?.service_name || ''} el ${appt?.appointment_date || ''} a las ${appt?.time_slot || ''} hrs (Folio: ${token.slice(0, 8)}).`
    return `${base}?text=${encodeURIComponent(text)}`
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
        setErrorMsg(`Faltan menos de ${appt?.cancellation_window_hours || 24} horas; ya no es posible reagendar. Puedes cancelar para liberar el espacio o escribir al estudio por WhatsApp.`)
      } else if (errCode === 'slot_unavailable') {
        setErrorMsg('Ese horario acaba de ser ocupado. Elige otro horario disponible.')
      } else {
        setErrorMsg('No se pudo reprogramar la cita. Intenta otro horario.')
      }
      return
    }

    setActionMsg(`✅ Tu cita fue reprogramada para el ${newDateStr} a las ${newTime} hrs (anticipo conservado).`)
    setShowReschedule(false)
    setNewTime(null)
    await loadAppointment()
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
        setErrorMsg('La hora de inicio de la cita ya pasó. Contacta al estudio por WhatsApp.')
      } else {
        setErrorMsg('No fue posible cancelar la cita.')
      }
      return
    }

    if (data.late_cancel) {
      setActionMsg('Tu cita fue cancelada y el espacio se liberó. Por política de < 24h, el anticipo no es reembolsable.')
    } else {
      setActionMsg('Tu cita ha sido cancelada correctamente y el espacio quedó libre.')
    }
    setShowCancelConfirm(false)
    await loadAppointment()
  }

  const canReschedule = appt ? (appt.can_reschedule !== undefined ? appt.can_reschedule : appt.can_self_manage) : false
  const canCancel = appt ? (appt.can_cancel !== undefined ? appt.can_cancel : appt.can_self_manage) : false
  const isLateWindow = Boolean(appt?.deposit_forfeited_on_late_cancel || (canCancel && !canReschedule))

  return (
    <div className="min-h-screen bg-[#F0F2F5] flex flex-col pb-12">
      <header className="bg-white border-b border-[#E2E6EC] px-5 py-4 sticky top-0 z-30 shadow-sm">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {onBack && (
              <button onClick={onBack} className="p-2 rounded-xl hover:bg-[#F0F2F5] transition">
                <ArrowLeft className="w-5 h-5 text-[#0A1628]" />
              </button>
            )}
            <ElevateLogo variant="light" size="sm" showTagline tagline="AUTOGESTIÓN DE CITA" />
          </div>
          <button onClick={loadAppointment} className="p-2 rounded-xl hover:bg-[#F0F2F5] text-[#6B7B8F]" title="Actualizar">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-xl mx-auto w-full px-5 py-6 space-y-5">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center text-[#6B7B8F]">
            <Loader2 className="w-8 h-8 animate-spin text-[#0A1628] mb-3" />
            <p className="text-xs font-bold">Cargando detalles de tu cita...</p>
          </div>
        ) : !appt ? (
          <div className="bg-white rounded-3xl border border-[#E2E6EC] p-8 text-center space-y-3">
            <XCircle className="w-10 h-10 text-red-500 mx-auto" />
            <h2 className="text-base font-black text-[#0A1628]">Enlace no disponible</h2>
            <p className="text-xs text-[#6B7B8F]">{errorMsg || 'No encontramos una cita asociada a este enlace.'}</p>
            <a
              href="/"
              className="inline-block btn-cta px-6 py-3 rounded-xl text-xs"
            >
              Ir al inicio
            </a>
          </div>
        ) : (
          <>
            {actionMsg && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">
                {actionMsg}
              </div>
            )}

            {errorMsg && (
              <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-600 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Tarjeta de detalle */}
            <div className="bg-white rounded-3xl border border-[#E2E6EC] p-5 shadow-sm space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-black text-[#6B7B8F] uppercase tracking-wider">Estudio</p>
                  <h1 className="text-lg font-black text-[#0A1628]">{appt.business_name}</h1>
                  <p className="text-xs font-bold text-[#D4A017] mt-0.5">{appt.service_name}</p>
                </div>
                <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                  appt.status === 'confirmada'
                    ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                    : appt.status === 'cancelada' || appt.status === 'no_show'
                      ? 'bg-red-50 text-red-600 border-red-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}>
                  {appt.status === 'no_show' ? 'No Asistió' : appt.status}
                </span>
              </div>

              <div className="h-px bg-[#E2E6EC]" />

              <div className="grid grid-cols-2 gap-3 text-xs text-[#1A2B45]">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#D4A017]" />
                  <span className="font-bold">{appt.appointment_date}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#D4A017]" />
                  <span className="font-bold">{appt.time_slot} hrs</span>
                </div>
                <div className="flex items-center gap-2 col-span-2">
                  <User className="w-4 h-4 text-[#D4A017]" />
                  <span>Especialista: <strong>{appt.specialist_name}</strong></span>
                </div>
                <div className="flex items-center gap-2 col-span-2">
                  <MapPin className="w-4 h-4 text-[#D4A017]" />
                  <span>{appt.business_address}</span>
                </div>
              </div>

              <div className="bg-[#F8F9FB] rounded-2xl p-3.5 space-y-1.5 text-xs border border-[#E2E6EC]">
                <div className="flex justify-between">
                  <span className="text-[#6B7B8F]">Precio del servicio</span>
                  <span className="font-black text-[#0A1628]">${Number(appt.total_price).toLocaleString()} MXN</span>
                </div>
                {Number(appt.deposit_paid_amount) > 0 && (
                  <>
                    <div className="flex justify-between text-emerald-700">
                      <span>Anticipo pagado (abono a cita)</span>
                      <span className="font-black">${Number(appt.deposit_paid_amount).toLocaleString()} MXN</span>
                    </div>
                    {Number(appt.service_fee_amount || 0) > 0 && (
                      <div className="flex justify-between text-[#6B7B8F]">
                        <span>Tarifa de reservación digital</span>
                        <span className="font-bold">${Number(appt.service_fee_amount).toLocaleString()} MXN</span>
                      </div>
                    )}
                    <div className="flex justify-between text-[#0A1628] pt-1 border-t border-[#E2E6EC]">
                      <span>Saldo restante en estudio</span>
                      <span className="font-black">${Number(appt.remaining_balance).toLocaleString()} MXN</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Acciones según regla inteligente de 24h */}
            {appt.status === 'confirmada' && (
              canReschedule ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => { setShowReschedule(v => !v); setShowCancelConfirm(false) }}
                      className="btn-cta py-3.5 rounded-xl text-xs flex items-center justify-center gap-2"
                    >
                      <Calendar className="w-4 h-4" />
                      <span>Reagendar cita</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowCancelConfirm(v => !v); setShowReschedule(false) }}
                      className="py-3.5 rounded-xl border border-red-200 bg-red-50 text-red-600 font-black text-xs hover:bg-red-100 transition flex items-center justify-center gap-2"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Cancelar cita</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-center text-[#6B7B8F]">
                    Puedes reagendar sin costo hasta {appt.cancellation_window_hours} horas antes (conservando tu anticipo).
                  </p>
                </div>
              ) : canCancel ? (
                <div className="space-y-3">
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2 text-center">
                    <p className="text-xs font-black text-amber-900 flex items-center justify-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Faltan menos de {appt.cancellation_window_hours} horas; ya no es posible reagendar</span>
                    </p>
                    <p className="text-[11px] text-amber-800">
                      Si no podrás asistir, puedes cancelar para liberar el espacio. Por política de última hora, el anticipo no es reembolsable.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled
                      className="py-3.5 rounded-xl border border-gray-200 bg-gray-100 text-gray-400 font-black text-xs flex items-center justify-center gap-2 cursor-not-allowed"
                    >
                      <Calendar className="w-4 h-4" />
                      <span>Reagendar (Bloqueado &lt;{appt.cancellation_window_hours}h)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowCancelConfirm(v => !v); setShowReschedule(false) }}
                      className="py-3.5 rounded-xl border border-red-200 bg-red-50 text-red-600 font-black text-xs hover:bg-red-100 transition flex items-center justify-center gap-2"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Cancelar cita</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-3 text-center">
                  <p className="text-xs font-bold text-amber-800">
                    La hora programada de esta cita ya pasó. Escríbenos directo por WhatsApp para ayudarte.
                  </p>
                  <a
                    href={buildStudioWhatsAppUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 transition"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Contactar al estudio por WhatsApp</span>
                  </a>
                </div>
              )
            )}

            {/* Panel Reprogramar */}
            {showReschedule && canReschedule && (
              <div className="bg-white rounded-3xl border border-[#E2E6EC] p-5 space-y-4 shadow-sm">
                <h3 className="text-sm font-black text-[#0A1628]">Elige nueva fecha y hora</h3>
                <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none">
                  {dateOptions.map(slot => (
                    <button
                      key={slot.fullDateStr}
                      onClick={() => { setNewDateStr(slot.fullDateStr); setNewTime(null) }}
                      className={`shrink-0 w-16 py-2.5 rounded-2xl border text-center flex flex-col items-center ${
                        newDateStr === slot.fullDateStr
                          ? 'bg-[#0A1628] text-white border-[#0A1628]'
                          : slot.isAvailable
                            ? 'bg-[#F8F9FB] text-[#0A1628] border-[#E2E6EC]'
                            : 'bg-gray-100 text-gray-400 border-gray-200 opacity-60'
                      }`}
                    >
                      <span className="text-[10px] font-black uppercase">{slot.dayName}</span>
                      <span className="text-sm font-black">{slot.dayNumber}</span>
                      <span className="text-[9px]">{slot.monthName}</span>
                    </button>
                  ))}
                </div>

                {availLoading ? (
                  <div className="py-6 flex justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[#0A1628]" />
                  </div>
                ) : isClosedDay || availableCount === 0 ? (
                  <p className="text-xs text-center text-[#6B7B8F] py-3">
                    No hay espacios disponibles en esta fecha. Prueba otro día.
                  </p>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {timeSlots.map(s => (
                      <button
                        key={s.time}
                        disabled={!s.available}
                        onClick={() => s.available && setNewTime(s.time)}
                        className={`py-2 rounded-xl text-xs font-bold border ${
                          !s.available
                            ? 'bg-gray-100 text-gray-300 border-transparent line-through cursor-not-allowed'
                            : newTime === s.time
                              ? 'bg-[#0A1628] text-white border-[#0A1628]'
                              : 'bg-[#F0F2F5] text-[#0A1628] border-transparent'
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
                  className="btn-cta w-full py-3.5 rounded-xl text-xs flex items-center justify-center gap-2 disabled:opacity-40"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  <span>Confirmar nuevo horario</span>
                </button>
              </div>
            )}

            {/* Panel Cancelación */}
            {showCancelConfirm && canCancel && (
              <div className="bg-white rounded-3xl border border-red-200 p-5 space-y-3 shadow-sm">
                <h3 className="text-sm font-black text-red-600">¿Confirmas cancelar tu cita?</h3>
                {isLateWindow && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3 font-semibold">
                    ⚠️ Faltan menos de {appt.cancellation_window_hours}h para tu cita. Al confirmar se liberará tu lugar en la agenda, pero el anticipo no es reembolsable.
                  </p>
                )}
                <input
                  type="text"
                  placeholder="Motivo (opcional)"
                  value={cancelReason}
                  onChange={e => setCancelReason(e.target.value)}
                  className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-3.5 py-2.5 text-xs text-[#0A1628] outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCancel}
                    className="flex-1 py-3 rounded-xl bg-red-600 text-white text-xs font-black hover:bg-red-700 transition"
                  >
                    {submitting ? 'Cancelando...' : 'Sí, cancelar cita'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCancelConfirm(false)}
                    className="px-4 py-3 rounded-xl bg-[#F0F2F5] text-[#0A1628] text-xs font-bold"
                  >
                    Volver
                  </button>
                </div>
              </div>
            )}

            {/* Link rápido a WhatsApp del negocio */}
            <a
              href={buildStudioWhatsAppUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-3 rounded-2xl border border-[#E2E6EC] bg-white text-[#0A1628] text-xs font-bold flex items-center justify-center gap-2 hover:bg-[#F8F9FB] transition"
            >
              <MessageCircle className="w-4 h-4 text-emerald-600" />
              <span>Escribir a {appt.business_name} por WhatsApp</span>
            </a>
          </>
        )}
      </main>
    </div>
  )
}
