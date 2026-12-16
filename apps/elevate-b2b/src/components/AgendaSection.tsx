import React, { useState, useMemo } from 'react'
import {
  Calendar, Clock, Ban, BellRing, MessageCircle, Check, Play, XCircle,
  Trash2, Plus, RefreshCw, Loader2, User, Copy, CheckCircle2, FileText,
  UserX, CalendarClock, X, Landmark, ExternalLink, Lock
} from 'lucide-react'
import { useManageAgenda, type B2BAppointment } from '../hooks/useManageAgenda'
import type { StaffSpecialist } from '../hooks/useManageStaff'

interface AgendaSectionProps {
  businessId?: string
  businessName: string
  businessSlug: string
  staff: StaffSpecialist[]
  onOpenClient?: (clientPhone: string) => void
}

type AgendaSubTab = 'citas' | 'bloqueos' | 'waitlist'
type DateFilter = 'hoy' | 'semana' | 'todas'

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  confirmada: { label: 'Confirmada',         cls: 'bg-cyan-500/15 text-[#00F0FF] border-cyan-500/30' },
  en_curso:   { label: 'En Sesión',          cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
  completada: { label: 'Completada',         cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  cancelada:  { label: 'Cancelada',          cls: 'bg-red-500/15 text-red-400 border-red-500/30' },
  no_show:    { label: 'No Llegó (No-Show)', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
}

const PAYMENT_BADGE: Record<string, { label: string; cls: string }> = {
  authorized:     { label: 'Fondos congelados',  cls: 'bg-cyan-500/15 text-[#00F0FF] border-cyan-500/30' },
  captured:       { label: 'Anticipo cobrado',   cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  pagado:         { label: 'Anticipo cobrado',   cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  pending_spei:   { label: 'SPEI por validar',   cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  spei_confirmed: { label: 'SPEI confirmado',    cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  refunded:       { label: 'Reembolsado',        cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30' },
  credit_issued:  { label: 'Saldo a Favor',      cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
  cancelled_hold: { label: 'Retención liberada', cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30' },
  en_local:       { label: 'Pago en local',      cls: 'bg-white/10 text-[#9FB0C4] border-white/15' },
}

function getMinutesSinceStart(dateStr: string, timeSlot: string): number {
  const iso = `${dateStr}T${timeSlot || '00:00'}:00`
  const ms = new Date(iso).getTime()
  if (!Number.isFinite(ms)) return -1
  return Math.floor((Date.now() - ms) / 60000)
}

function getTodayStr(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function getPlusDaysStr(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const AgendaSection: React.FC<AgendaSectionProps> = ({
  businessId,
  businessName,
  businessSlug,
  staff,
  onOpenClient,
}) => {
  const {
    appointments,
    blockedSlots,
    waitlist,
    loading,
    saving,
    error,
    refetch,
    updateAppointmentStatus,
    confirmCheckInWithCapture,
    reviewSpeiPayment,
    rescheduleAppointmentB2B,
    createBlockedSlot,
    deleteBlockedSlot,
    markWaitlistNotified,
    markReminderSent,
  } = useManageAgenda(businessId)

  const [subTab, setSubTab] = useState<AgendaSubTab>('citas')
  const [dateFilter, setDateFilter] = useState<DateFilter>('semana')
  const [specialistFilter, setSpecialistFilter] = useState<string>('all')
  const [copiedLink, setCopiedLink] = useState(false)

  // Modal rápido de Reagendado B2B
  const [rescheduleTarget, setRescheduleTarget] = useState<B2BAppointment | null>(null)
  const [reschedDate, setReschedDate] = useState<string>(getTodayStr())
  const [reschedTime, setReschedTime] = useState<string>('12:00')

  // Form bloqueo personalizado
  const [blockDate, setBlockDate] = useState<string>(getTodayStr())
  const [blockStart, setBlockStart] = useState<string>('14:00')
  const [blockEnd, setBlockEnd] = useState<string>('15:00')
  const [blockReason, setBlockReason] = useState<string>('Hora de comida')
  const [blockSpecialistId, setBlockSpecialistId] = useState<string>('')
  const [blockSavedMsg, setBlockSavedMsg] = useState<string | null>(null)

  const todayStr = getTodayStr()
  const weekEndStr = getPlusDaysStr(7)

  const filteredAppointments = useMemo(() => {
    return appointments.filter(a => {
      if (dateFilter === 'hoy' && a.appointmentDate !== todayStr) return false
      if (dateFilter === 'semana' && (a.appointmentDate < todayStr || a.appointmentDate > weekEndStr)) return false
      if (specialistFilter !== 'all' && a.specialistId !== specialistFilter) return false
      return true
    })
  }, [appointments, dateFilter, specialistFilter, todayStr, weekEndStr])

  const pendingWaitlistCount = waitlist.filter(w => !w.notified).length
  const directBookingUrl = `https://elevate-b2c.vercel.app/?b=${encodeURIComponent(businessSlug || 'dary-lashes')}`

  const handleCopyBookingLink = async () => {
    try {
      await navigator.clipboard.writeText(directBookingUrl)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 2500)
    } catch {
      window.prompt('Copia tu enlace directo de agenda:', directBookingUrl)
    }
  }

  const handleConfirmRescheduleB2B = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rescheduleTarget) return
    const ok = await rescheduleAppointmentB2B(rescheduleTarget.id, reschedDate, reschedTime)
    if (ok) {
      setRescheduleTarget(null)
    }
  }

  const handleQuickBlock = async (preset: 'comida' | 'descanso' | 'dia') => {
    const now = new Date()
    let start: Date
    let end: Date
    let reason: string

    if (preset === 'comida') {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 0, 0)
      end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 15, 0, 0)
      reason = '🍽️ Hora de comida'
    } else if (preset === 'descanso') {
      start = new Date(now.getTime())
      end = new Date(now.getTime() + 2 * 60 * 60 * 1000)
      reason = '☕ Descanso rápido (2h)'
    } else {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0)
      end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 0)
      reason = '🚫 Día completo bloqueado'
    }

    const ok = await createBlockedSlot({
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      reason,
      specialistId: blockSpecialistId || null,
    })
    if (ok) {
      setBlockSavedMsg(`Bloqueo aplicado: ${reason}`)
      setTimeout(() => setBlockSavedMsg(null), 3000)
    }
  }

  const handleCustomBlock = async (e: React.FormEvent) => {
    e.preventDefault()
    const startIso = new Date(`${blockDate}T${blockStart}:00`).toISOString()
    const endIso = new Date(`${blockDate}T${blockEnd}:00`).toISOString()
    if (new Date(endIso) <= new Date(startIso)) {
      setBlockSavedMsg('La hora de fin debe ser mayor a la hora de inicio.')
      return
    }
    const ok = await createBlockedSlot({
      startAt: startIso,
      endAt: endIso,
      reason: blockReason || 'Bloqueo de agenda',
      specialistId: blockSpecialistId || null,
    })
    if (ok) {
      setBlockSavedMsg('Horario bloqueado correctamente en tiempo real.')
      setTimeout(() => setBlockSavedMsg(null), 3000)
    }
  }

  const openClientWhatsApp = (phone: string, text: string) => {
    const clean = phone.replace(/\D/g, '')
    const withCountry = clean.length === 10 ? `52${clean}` : clean
    window.open(`https://wa.me/${withCountry}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="space-y-5">
      <div className="glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <Calendar className="w-5 h-5 text-[#00F0FF]" />
            <span>Agenda, Check-In & Lista de Espera</span>
          </h2>
          <p className="text-xs text-[#7D90A8] mt-0.5">
            Confirma llegadas, finaliza sesiones, marca inasistencias (No-Show) o reagenda al instante.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleCopyBookingLink}
            className="px-3.5 py-2 rounded-xl bg-[#00F0FF]/15 hover:bg-[#00F0FF]/25 border border-[#00F0FF]/40 text-[#00F0FF] text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
          >
            {copiedLink ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copiedLink ? '¡Enlace copiado!' : 'Copiar enlace directo'}</span>
          </button>
          <button
            type="button"
            onClick={refetch}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[#9FB0C4] transition cursor-pointer"
            title="Actualizar agenda"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="grid grid-cols-3 gap-2">
        <button
          onClick={() => setSubTab('citas')}
          className={`py-2.5 px-3 rounded-xl text-xs font-black border flex items-center justify-center gap-1.5 transition cursor-pointer ${
            subTab === 'citas'
              ? 'bg-[#00F0FF] text-[#070E1A] border-[#00F0FF]'
              : 'bg-[#0D1829] text-[#9FB0C4] border-white/10 hover:border-white/25'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Citas ({appointments.filter(a => a.status !== 'cancelada' && a.status !== 'no_show').length})</span>
        </button>

        <button
          onClick={() => setSubTab('bloqueos')}
          className={`py-2.5 px-3 rounded-xl text-xs font-black border flex items-center justify-center gap-1.5 transition cursor-pointer ${
            subTab === 'bloqueos'
              ? 'bg-[#00F0FF] text-[#070E1A] border-[#00F0FF]'
              : 'bg-[#0D1829] text-[#9FB0C4] border-white/10 hover:border-white/25'
          }`}
        >
          <Ban className="w-3.5 h-3.5" />
          <span>Bloqueos ({blockedSlots.length})</span>
        </button>

        <button
          onClick={() => setSubTab('waitlist')}
          className={`py-2.5 px-3 rounded-xl text-xs font-black border flex items-center justify-center gap-1.5 transition cursor-pointer ${
            subTab === 'waitlist'
              ? 'bg-amber-400 text-[#070E1A] border-amber-400'
              : 'bg-[#0D1829] text-[#9FB0C4] border-white/10 hover:border-white/25'
          }`}
        >
          <BellRing className="w-3.5 h-3.5" />
          <span>Espera ({pendingWaitlistCount})</span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300 font-bold">
          ⚠️ {error}
        </div>
      )}

      {/* Modal rápido Reagendar B2B */}
      {rescheduleTarget && (
        <form onSubmit={handleConfirmRescheduleB2B} className="bg-[#0D1B2E] border-2 border-[#00F0FF]/50 rounded-2xl p-4 space-y-3 shadow-xl">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[10px] font-black text-[#00F0FF] uppercase tracking-wider">Reagendar Cita (Modo Socio)</p>
              <p className="text-sm font-black text-white">{rescheduleTarget.clientName} · {rescheduleTarget.serviceName}</p>
            </div>
            <button type="button" onClick={() => setRescheduleTarget(null)} className="p-1.5 rounded-lg bg-[#111D35] text-[#8CA4C0] hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Nueva Fecha</label>
              <input
                type="date"
                value={reschedDate}
                onChange={e => setReschedDate(e.target.value)}
                required
                className="w-full bg-[#070E1A] border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Nueva Hora (HH:mm)</label>
              <input
                type="time"
                value={reschedTime}
                onChange={e => setReschedTime(e.target.value)}
                required
                className="w-full bg-[#070E1A] border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Moviendo...' : 'Confirmar Nuevo Horario'}
            </button>
            <button
              type="button"
              onClick={() => setRescheduleTarget(null)}
              className="px-4 py-2 rounded-xl border border-[#1C2F4A] text-[#8CA4C0] text-xs font-bold cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {/* SUBTAB 1: CITAS */}
      {subTab === 'citas' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['hoy', 'semana', 'todas'] as const).map(f => (
              <button
                key={f}
                onClick={() => setDateFilter(f)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                  dateFilter === f
                    ? 'bg-white/15 text-white border-[#00F0FF]/50'
                    : 'bg-[#0D1829] text-[#7D90A8] border-white/10'
                }`}
              >
                {f === 'hoy' ? 'Hoy' : f === 'semana' ? 'Próximos 7 días' : 'Todas'}
              </button>
            ))}

            <select
              value={specialistFilter}
              onChange={e => setSpecialistFilter(e.target.value)}
              className="ml-auto bg-[#0D1829] border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white outline-none"
            >
              <option value="all">Todos los especialistas</option>
              {staff.map(sp => (
                <option key={sp.id} value={sp.id}>{sp.name}</option>
              ))}
            </select>
          </div>

          {loading ? (
            <div className="glass-card rounded-2xl p-10 flex flex-col items-center justify-center text-[#7D90A8]">
              <Loader2 className="w-6 h-6 animate-spin text-[#00F0FF] mb-2" />
              <span className="text-xs">Sincronizando citas en vivo...</span>
            </div>
          ) : filteredAppointments.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-2">
              <Calendar className="w-8 h-8 text-[#3A4F6A] mx-auto" />
              <p className="text-sm font-bold text-white">Sin citas para este filtro</p>
              <p className="text-xs text-[#7D90A8]">
                Comparte tu enlace directo en WhatsApp Business para recibir reservas automáticas.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAppointments.map(appt => {
                const badge = STATUS_BADGE[appt.status] || STATUS_BADGE.confirmada
                const payBadge = PAYMENT_BADGE[appt.paymentStatus] || PAYMENT_BADGE.en_local
                const minsPastStart = appt.status === 'confirmada' ? getMinutesSinceStart(appt.appointmentDate, appt.timeSlot) : -1
                return (
                  <div key={appt.id} className="glass-card rounded-2xl p-4 space-y-3 border border-white/10">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-black text-white">{appt.clientName}</span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border flex items-center gap-1 ${payBadge.cls}`}>
                            {appt.paymentStatus === 'authorized' && <Lock className="w-2.5 h-2.5" />}
                            <span>{payBadge.label}</span>
                          </span>
                          {minsPastStart >= 0 && minsPastStart <= 30 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40">
                              ⏱ Tolerancia 20 min ({minsPastStart}m)
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#00F0FF] font-semibold mt-0.5">
                          {appt.serviceName} · ${appt.totalPrice.toLocaleString()} MXN
                          <span className="text-[#7D90A8] font-normal">
                            {' '}({appt.paymentStatus === 'pagado' || appt.paymentStatus === 'captured' || appt.paymentStatus === 'authorized'
                              ? (appt.remainingBalance > 0
                                  ? `Anticipo $${appt.depositPaidAmount.toLocaleString()} (Neto $${(appt.businessNetDeposit || appt.depositPaidAmount).toLocaleString()}) · Resta $${appt.remainingBalance.toLocaleString()}`
                                  : 'Pagado Stripe')
                              : appt.paymentStatus === 'spei_confirmed'
                                ? 'SPEI directo liquidado'
                                : appt.paymentStatus === 'pending_spei'
                                  ? 'Pendiente validar comprobante SPEI'
                                  : 'Pago en local'})
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                        {onOpenClient && appt.clientPhone && (
                          <button
                            type="button"
                            onClick={() => onOpenClient(appt.clientPhone)}
                            className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-[#9FB0C4] hover:text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            title="Abrir ficha técnica CRM"
                          >
                            <FileText className="w-3.5 h-3.5 text-[#00F0FF]" />
                            <span>Ficha CRM</span>
                          </button>
                        )}
                        {appt.status === 'confirmada' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={async () => {
                              await markReminderSent(appt.id)
                              const manageLink = appt.manageToken
                                ? `https://elevate-b2c.vercel.app/?manage=${appt.manageToken}`
                                : directBookingUrl
                              openClientWhatsApp(
                                appt.clientPhone,
                                `¡Hola ${appt.clientName}! ✨ Recordatorio de tu cita en ${businessName} para ${appt.serviceName} el ${appt.appointmentDate} a las ${appt.timeSlot} hrs. Si necesitas confirmar o reprogramar, entra aquí: ${manageLink}`
                              )
                            }}
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 border transition cursor-pointer ${
                              appt.reminder24hSent
                                ? 'bg-cyan-500/15 border-cyan-500/30 text-[#00F0FF]'
                                : 'bg-amber-400/20 hover:bg-amber-400/30 border-amber-400/40 text-amber-300'
                            }`}
                          >
                            <BellRing className="w-3.5 h-3.5" />
                            <span>{appt.reminder24hSent ? 'Recordado ✓' : 'Recordar'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openClientWhatsApp(
                            appt.clientPhone,
                            `Hola ${appt.clientName}, te escribimos de ${businessName} respecto a tu cita de ${appt.serviceName} el ${appt.appointmentDate} a las ${appt.timeSlot} hrs.`
                          )}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>WhatsApp</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-[#9FB0C4]">
                      <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5 text-[#00F0FF]" /> {appt.appointmentDate}</span>
                      <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-[#00F0FF]" /> {appt.timeSlot} hrs</span>
                      <span className="flex items-center gap-1"><User className="w-3.5 h-3.5 text-[#00F0FF]" /> {appt.specialistName}</span>
                      <span className="text-[#7D90A8]">📱 {appt.clientPhone}</span>
                    </div>

                    {/* Validación SPEI Directa */}
                    {appt.paymentStatus === 'pending_spei' && appt.status === 'confirmada' && (
                      <div className="rounded-xl bg-amber-500/10 border border-amber-500/40 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Landmark className="w-5 h-5 text-amber-300 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-black text-amber-200">
                              Transferencia SPEI Directa · ${appt.totalPrice.toLocaleString()} MXN
                            </p>
                            {appt.speiReceiptUrl ? (
                              <a
                                href={appt.speiReceiptUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] font-bold text-[#00F0FF] underline flex items-center gap-1 mt-0.5"
                              >
                                <ExternalLink className="w-3 h-3" /> Ver comprobante subido
                              </a>
                            ) : (
                              <p className="text-[11px] text-amber-200/80">
                                Apartado temporal activo {appt.speiHoldExpiresAt ? `hasta ${new Date(appt.speiHoldExpiresAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : '(30 min)'}.
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => reviewSpeiPayment(appt.id, true)}
                            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-black cursor-pointer"
                          >
                            Confirmar depósito SPEI
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => reviewSpeiPayment(appt.id, false)}
                            className="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-300 text-[11px] font-bold cursor-pointer"
                          >
                            Rechazar comprobante
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Controles de Check-In y Ciclo de Cita */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                      {appt.status === 'confirmada' && (
                        <button
                          disabled={saving}
                          onClick={() => confirmCheckInWithCapture(appt)}
                          className="px-3.5 py-2 rounded-xl bg-[#00F0FF] hover:brightness-110 text-[#070E1A] text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-sm"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>
                            {appt.paymentStatus === 'authorized'
                              ? 'Confirmar llegada / Cobrar anticipo'
                              : 'Confirmar llegada / Iniciar sesión'}
                          </span>
                        </button>
                      )}

                      {appt.status === 'en_curso' && (
                        <button
                          disabled={saving}
                          onClick={() => updateAppointmentStatus(appt.id, 'completada')}
                          className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-sm"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Finalizar sesión</span>
                        </button>
                      )}

                      {(appt.status === 'confirmada' || appt.status === 'cancelada') && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setRescheduleTarget(appt)
                            setReschedDate(appt.appointmentDate)
                            setReschedTime(appt.timeSlot)
                          }}
                          className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <CalendarClock className="w-3.5 h-3.5 text-[#00F0FF]" />
                          <span>Reagendar</span>
                        </button>
                      )}

                      {(appt.status === 'confirmada' || appt.status === 'en_curso') && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => updateAppointmentStatus(appt.id, 'no_show', 'No llegó a su cita (No-Show)')}
                          className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>No llegó (No-Show)</span>
                        </button>
                      )}

                      {appt.status !== 'cancelada' && appt.status !== 'completada' && appt.status !== 'no_show' && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => updateAppointmentStatus(appt.id, 'cancelada', 'Cancelada por el estudio')}
                          className="px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-300 text-[11px] font-bold flex items-center gap-1 ml-auto cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancelar</span>
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: BLOQUEOS */}
      {subTab === 'bloqueos' && (
        <div className="space-y-4">
          <div className="glass-card rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-black text-[#00F0FF] uppercase tracking-wider">Bloqueo Rápido (Hoy)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleQuickBlock('comida')}
                className="p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-left transition cursor-pointer"
              >
                <p className="text-xs font-black text-white">🍽️ Hora de comida</p>
                <p className="text-[11px] text-[#7D90A8] mt-0.5">Bloquea hoy 14:00 – 15:00</p>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleQuickBlock('descanso')}
                className="p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-left transition cursor-pointer"
              >
                <p className="text-xs font-black text-white">☕ Descanso 2 horas</p>
                <p className="text-[11px] text-[#7D90A8] mt-0.5">Desde este momento</p>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleQuickBlock('dia')}
                className="p-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-left transition cursor-pointer"
              >
                <p className="text-xs font-black text-red-300">🚫 Bloquear día completo</p>
                <p className="text-[11px] text-red-200/70 mt-0.5">Cierra agenda de hoy</p>
              </button>
            </div>
            {blockSavedMsg && (
              <p className="text-xs font-bold text-emerald-400">✓ {blockSavedMsg}</p>
            )}
          </div>

          <form onSubmit={handleCustomBlock} className="glass-card rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-[#00F0FF]" /> Programar Bloqueo Personalizado
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[10px] font-bold text-[#7D90A8] uppercase block mb-1">Fecha</label>
                <input
                  type="date"
                  value={blockDate}
                  onChange={e => setBlockDate(e.target.value)}
                  required
                  className="w-full bg-[#070E1A] border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-[#7D90A8] uppercase block mb-1">Inicio</label>
                <input
                  type="time"
                  value={blockStart}
                  onChange={e => setBlockStart(e.target.value)}
                  required
                  className="w-full bg-[#070E1A] border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-[#7D90A8] uppercase block mb-1">Fin</label>
                <input
                  type="time"
                  value={blockEnd}
                  onChange={e => setBlockEnd(e.target.value)}
                  required
                  className="w-full bg-[#070E1A] border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Motivo (ej. Comida, Curso, Vacaciones)"
                value={blockReason}
                onChange={e => setBlockReason(e.target.value)}
                className="w-full bg-[#070E1A] border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
              />
              <select
                value={blockSpecialistId}
                onChange={e => setBlockSpecialistId(e.target.value)}
                className="w-full bg-[#070E1A] border border-white/15 rounded-xl px-3 py-2 text-xs text-white outline-none"
              >
                <option value="">Todo el negocio</option>
                {staff.map(sp => (
                  <option key={sp.id} value={sp.id}>Solo {sp.name}</option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2.5 rounded-xl bg-[#00F0FF] text-[#070E1A] font-black text-xs hover:brightness-110 transition cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Guardando...' : 'Bloquear Horario'}
            </button>
          </form>

          <div className="space-y-2">
            <h3 className="text-xs font-black text-[#7D90A8] uppercase tracking-wider">Bloqueos Activos</h3>
            {blockedSlots.length === 0 ? (
              <div className="glass-card rounded-2xl p-6 text-center text-xs text-[#7D90A8]">
                No tienes horarios bloqueados actualmente.
              </div>
            ) : (
              blockedSlots.map(b => (
                <div key={b.id} className="glass-card rounded-xl p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-black text-white">{b.reason || 'Bloqueo manual'}</p>
                    <p className="text-[11px] text-[#9FB0C4] mt-0.5">
                      {new Date(b.startAt).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                      {' → '}
                      {new Date(b.endAt).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => deleteBlockedSlot(b.id)}
                    className="px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Desbloquear
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 3: WAITLIST */}
      {subTab === 'waitlist' && (
        <div className="space-y-3">
          {waitlist.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-2">
              <BellRing className="w-8 h-8 text-[#3A4F6A] mx-auto" />
              <p className="text-sm font-bold text-white">Sin clientas en Lista de Espera</p>
              <p className="text-xs text-[#7D90A8]">
                Cuando una fecha se llene al 100%, las clientas podrán anotarse aquí automáticamente.
              </p>
            </div>
          ) : (
            waitlist.map(w => (
              <div key={w.id} className="glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-white">{w.clientName}</span>
                    {w.notified ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        Avisada ✓
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Pendiente
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#9FB0C4] mt-1">
                    Fecha deseada: <strong className="text-white">{w.desiredDate}</strong> · {w.serviceName}
                  </p>
                  <p className="text-[11px] text-[#7D90A8]">📱 {w.clientPhone}</p>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    await markWaitlistNotified(w.id)
                    openClientWhatsApp(
                      w.clientPhone,
                      `¡Hola ${w.clientName}! Te escribimos de ${businessName} ✨ Se acaba de liberar un espacio para el ${w.desiredDate}. Puedes apartarlo directo aquí: ${directBookingUrl}`
                    )
                  }}
                  className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-black flex items-center justify-center gap-1.5 shrink-0 transition cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Avisar espacio disponible</span>
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
