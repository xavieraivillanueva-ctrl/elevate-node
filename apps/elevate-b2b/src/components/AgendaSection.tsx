import React, { useState, useMemo, useEffect } from 'react'
import {
  Calendar, Clock, BellRing, Check, Play, XCircle,
  Loader2, User, Copy, CheckCircle2, FileText,
  UserX, CalendarClock, X, Landmark, ExternalLink, Lock, Phone, AlertTriangle,
  Banknote, Send, ChevronLeft, ChevronRight, Unlock, Zap, ShieldAlert, Users,
  Gift, ShieldCheck, Trash2
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useManageAgenda, type B2BAppointment } from '../hooks/useManageAgenda'
import type { ServiceItem } from '../hooks/useManageServices'
import { WalkInModal } from './WalkInModal'
import { ContingencyModal } from './ContingencyModal'
import {
  AgendaCalendar,
  MiniMonthPickerB2B,
  formatMonthTitleES,
  formatReadableDateES,
  formatWeekRangeES,
  getWeekBounds,
  type AgendaDateScope,
  type CalendarViewMode,
} from './AgendaCalendar'
import { DayHoursBlockGrid } from './DayHoursBlockGrid'
import { MultiDayBlockCalendar } from './MultiDayBlockCalendar'
import type { StaffSpecialist } from '../hooks/useManageStaff'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import { DEFAULT_WORKING_HOURS, type DayKey, type WorkingHours } from '../types'

interface AgendaSectionProps {
  businessId?: string
  businessName: string
  businessSlug: string
  staff: StaffSpecialist[]
  services?: ServiceItem[]
  walkInsEnabled?: boolean
  massContingencyEnabled?: boolean
  personality: VerticalPersonality
  workingHours?: WorkingHours
  maxAdvanceBookingDays?: number
  isDemoMode?: boolean
  onOpenClient?: (clientPhone: string) => void
}

type AgendaSubTab = 'citas' | 'horarios' | 'calendario' | 'waitlist'

type PendingAgendaAction = {
  kind: 'cancel' | 'no_show' | 'complete' | 'reject_spei' | 'reject_final_spei' | 'reject_promo'
  appt: B2BAppointment
  title: string
  description: string
  confirmLabel: string
  tone: 'danger' | 'emerald'
  allowReason?: boolean
  defaultReason?: string
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  confirmada: { label: 'Confirmada',   cls: 'bg-[#D8B25A]/15 text-[#E8C875] border-[#D8B25A]/35' },
  en_curso:   { label: 'En atención',  cls: 'bg-sky-500/15 text-sky-300 border-sky-400/35' },
  completada: { label: 'Completada',   cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35' },
  cancelada:  { label: 'Cancelada',    cls: 'bg-rose-500/15 text-rose-300 border-rose-400/35' },
  no_show:    { label: 'Inasistencia', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
}

const PAYMENT_BADGE: Record<string, { label: string; cls: string }> = {
  authorized:     { label: 'Garantía con tarjeta', cls: 'bg-sky-500/15 text-sky-300 border-sky-400/30' },
  captured:       { label: 'Anticipo pagado',      cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' },
  pagado:         { label: 'Anticipo pagado',      cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' },
  pending_spei:   { label: 'Transferencia por validar', cls: 'bg-amber-500/15 text-amber-300 border-amber-400/35' },
  spei_confirmed: { label: 'Transferencia confirmada',  cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30' },
  refunded:       { label: 'Reembolsado',          cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30' },
  credit_issued:  { label: 'Saldo a favor',        cls: 'bg-violet-500/15 text-violet-300 border-violet-400/30' },
  cancelled_hold: { label: 'Garantía liberada',    cls: 'bg-slate-500/15 text-slate-300 border-slate-500/30' },
  en_local:       { label: 'Pago en sucursal',     cls: 'bg-white/[0.06] text-[#C7CFDF] border-white/15' },
}

function isImageReceipt(url?: string | null): boolean {
  return Boolean(url && !url.toLowerCase().includes('.pdf'))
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

const UUID_REGEX_AGENDA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY_KEYS_ORDER: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

function formatHHMM(totalMin: number): string {
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function getDaySchedB2B(dateStr: string, workingHours?: WorkingHours) {
  const hours = workingHours || DEFAULT_WORKING_HOURS
  const [y, m, d] = dateStr.split('-').map(Number)
  const key = DAY_KEYS_ORDER[new Date(y, (m || 1) - 1, d || 1).getDay()]
  return hours[key] || DEFAULT_WORKING_HOURS[key]
}

function pickNextOpenDateB2B(startDateStr: string, workingHours?: WorkingHours): string {
  const today = getTodayStr()
  const baseStr = startDateStr && startDateStr >= today ? startDateStr : today
  const [y, m, d] = baseStr.split('-').map(Number)
  const cursor = new Date(y, (m || 1) - 1, d || 1)
  for (let i = 0; i < 14; i++) {
    const candidate = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`
    if (getDaySchedB2B(candidate, workingHours).active) return candidate
    cursor.setDate(cursor.getDate() + 1)
  }
  return baseStr
}

export const AgendaSection: React.FC<AgendaSectionProps> = ({
  businessId,
  businessName,
  businessSlug,
  staff,
  services = [],
  walkInsEnabled = false,
  massContingencyEnabled = false,
  personality,
  workingHours,
  maxAdvanceBookingDays = 30,
  isDemoMode = false,
  onOpenClient,
}) => {
  const clientLabelLower = personality.clientSingular.toLowerCase()
  const clientArticle = clientLabelLower === 'clienta' ? 'la clienta' : `el ${clientLabelLower}`
  const clientArticleCap = clientArticle.charAt(0).toUpperCase() + clientArticle.slice(1)
  const {
    appointments,
    blockedSlots,
    extraOpenSlots,
    waitlist,
    loading,
    saving,
    error,
    refetch,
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
  } = useManageAgenda(businessId)

  const [subTab, setSubTab] = useState<AgendaSubTab>('citas')
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayStr())
  const [calendarViewMode, setCalendarViewMode] = useState<CalendarViewMode>('mes')
  const [dateScope, setDateScope] = useState<AgendaDateScope>('semana')
  const [specialistFilter, setSpecialistFilter] = useState<string>('all')
  const [showWalkInModal, setShowWalkInModal] = useState(false)
  const [showContingencyModal, setShowContingencyModal] = useState(false)
  const [demoNotice, setDemoNotice] = useState<string | null>(null)
  const hiddenApptsStorageKey = `elevate_b2b_hidden_appts_${businessId || 'demo'}`
  const [hiddenApptIds, setHiddenApptIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(hiddenApptsStorageKey)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    try {
      const raw = localStorage.getItem(hiddenApptsStorageKey)
      const parsed = raw ? JSON.parse(raw) : []
      setHiddenApptIds(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [])
    } catch {
      setHiddenApptIds([])
    }
  }, [hiddenApptsStorageKey])

  const hideAppointmentCard = (apptId: string) => {
    setHiddenApptIds(prev => {
      const next = Array.from(new Set([...prev, apptId])).slice(-200)
      try {
        localStorage.setItem(hiddenApptsStorageKey, JSON.stringify(next))
      } catch {
        // ignore storage quota errors
      }
      return next
    })
  }

  const restoreHiddenAppointments = () => {
    setHiddenApptIds([])
    try {
      localStorage.removeItem(hiddenApptsStorageKey)
    } catch {
      // ignore storage errors
    }
  }

  const [rescheduleTarget, setRescheduleTarget] = useState<B2BAppointment | null>(null)
  const [reschedDate, setReschedDate] = useState<string>(getTodayStr())
  const [reschedTime, setReschedTime] = useState<string>('')
  const [allowOutOfHoursResched, setAllowOutOfHoursResched] = useState(false)
  const [reschedSlotsLoading, setReschedSlotsLoading] = useState(false)
  const [reschedBusyIntervals, setReschedBusyIntervals] = useState<Array<{ start: number; end: number }>>([])
  const [receiptPreview, setReceiptPreview] = useState<{ url: string; title: string; subtitle?: string } | null>(null)
  const [openingIdApptId, setOpeningIdApptId] = useState<string | null>(null)
  const [promoNotice, setPromoNotice] = useState<string | null>(null)

  const openPrivateIdPreview = async (appt: B2BAppointment) => {
    if (!appt.promoIdDocumentPath) return
    setOpeningIdApptId(appt.id)
    setPromoNotice(null)
    try {
      const { data, error: signErr } = await supabase.storage
        .from('id-verifications')
        .createSignedUrl(appt.promoIdDocumentPath, 300)
      if (signErr || !data?.signedUrl) {
        setPromoNotice('No pudimos abrir la identificación privada. Verifica tu sesión e intenta de nuevo.')
        return
      }
      setReceiptPreview({
        url: data.signedUrl,
        title: `Identificación oficial · ${appt.clientName}`,
        subtitle: `${appt.promoLabel || 'Promoción de cumpleaños'} · Enlace privado temporal (5 min)`,
      })
    } finally {
      setOpeningIdApptId(null)
    }
  }
  const [rescheduleSuccess, setRescheduleSuccess] = useState<{
    clientName: string
    clientPhone: string
    newDate: string
    newTime: string
    manageToken?: string | null
  } | null>(null)
  const [pendingAction, setPendingAction] = useState<PendingAgendaAction | null>(null)
  const [pendingReason, setPendingReason] = useState('')

  const executePendingAction = async () => {
    if (!pendingAction) return
    const { kind, appt, defaultReason } = pendingAction
    if (kind === 'cancel') {
      await updateAppointmentStatus(
        appt.id,
        'cancelada',
        pendingReason.trim() || defaultReason || `Cancelada por el ${personality.venueNoun}`
      )
    } else if (kind === 'no_show') {
      await markAttendanceOutcome(appt, false)
    } else if (kind === 'complete') {
      await markAttendanceOutcome(appt, true)
    } else if (kind === 'reject_spei') {
      await reviewSpeiPayment(appt.id, false)
    } else if (kind === 'reject_final_spei') {
      await rejectFinalSpeiReceipt(appt.id)
    } else if (kind === 'reject_promo') {
      await reviewPromoVerification(appt.id, false, false)
    }
    setPendingAction(null)
    setPendingReason('')
  }

  useEffect(() => {
    if (!receiptPreview && !rescheduleTarget && !pendingAction) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingAction) {
          if (!saving) {
            setPendingAction(null)
            setPendingReason('')
          }
        } else if (receiptPreview) setReceiptPreview(null)
        else if (rescheduleTarget) setRescheduleTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [receiptPreview, rescheduleTarget, pendingAction, saving])

  useEffect(() => {
    if (!rescheduleTarget || !reschedDate) {
      setReschedBusyIntervals([])
      return
    }
    if (!businessId || !UUID_REGEX_AGENDA.test(businessId)) {
      setReschedBusyIntervals([])
      return
    }
    let cancelled = false
    setReschedSlotsLoading(true)
    const specId = rescheduleTarget.specialistId && UUID_REGEX_AGENDA.test(rescheduleTarget.specialistId)
      ? rescheduleTarget.specialistId
      : null
    supabase
      .rpc('get_busy_slots', {
        p_business_id: businessId,
        p_date: reschedDate,
        p_specialist_id: specId,
      })
      .then(({ data, error: rpcErr }) => {
        if (cancelled) return
        const intervals: Array<{ start: number; end: number }> = []
        if (!rpcErr && Array.isArray(data)) {
          for (const row of data) {
            const slotStr = String(row.time_slot || '').slice(0, 5)
            if (!slotStr) continue
            if (
              reschedDate === rescheduleTarget.appointmentDate &&
              slotStr === rescheduleTarget.timeSlot.slice(0, 5)
            ) {
              continue
            }
            const sMin = parseHHMM(slotStr)
            const dur = Number(row.duration_minutes ?? 45)
            const buf = Number(row.buffer_minutes ?? 15)
            intervals.push({ start: sMin, end: sMin + dur + buf })
          }
        }
        setReschedBusyIntervals(intervals)
        setReschedSlotsLoading(false)
      })
    return () => { cancelled = true }
  }, [rescheduleTarget, reschedDate, businessId])

  const reschedTimeOptions = useMemo(() => {
    if (!rescheduleTarget || !reschedDate) return []
    const sched = getDaySchedB2B(reschedDate, workingHours)
    const specId = rescheduleTarget.specialistId || null
    const extraForDay = extraOpenSlots.filter(
      ex => ex.slotDate === reschedDate && (!ex.specialistId || !specId || ex.specialistId === specId)
    )

    const rawWindows: Array<{ start: number; end: number }> = []
    if (allowOutOfHoursResched) {
      rawWindows.push({ start: 6 * 60, end: 23 * 60 + 30 })
    } else {
      if (sched.active) rawWindows.push({ start: parseHHMM(sched.start), end: parseHHMM(sched.end) })
      for (const ex of extraForDay) {
        const s = parseHHMM(ex.startTime)
        const e = parseHHMM(ex.endTime)
        if (e > s) rawWindows.push({ start: s, end: e })
      }
    }
    if (rawWindows.length === 0) return []
    rawWindows.sort((a, b) => a.start - b.start)
    const mergedWindows: Array<{ start: number; end: number }> = []
    for (const w of rawWindows) {
      const prev = mergedWindows[mergedWindows.length - 1]
      if (prev && w.start <= prev.end) prev.end = Math.max(prev.end, w.end)
      else mergedWindows.push({ ...w })
    }

    const dayStartMs = new Date(`${reschedDate}T00:00:00-06:00`).getTime()
    const dayEndMs = new Date(`${reschedDate}T23:59:59.999-06:00`).getTime()

    const blockIntervals: Array<{ start: number; end: number }> = []
    for (const b of blockedSlots) {
      if (b.specialistId && specId && b.specialistId !== specId) continue
      const bStart = new Date(b.startAt).getTime()
      const bEnd = new Date(b.endAt).getTime()
      if (bEnd <= dayStartMs || bStart >= dayEndMs) continue
      const relStart = Math.max(0, Math.floor((bStart - dayStartMs) / 60000))
      const relEnd = Math.min(24 * 60, Math.ceil((bEnd - dayStartMs) / 60000))
      blockIntervals.push({ start: relStart, end: relEnd })
    }

    const dur = Math.max(15, Number(rescheduleTarget.serviceDurationMinutes ?? 45))
    const buf = Math.max(0, Number(rescheduleTarget.serviceBufferMinutes ?? 10))
    const totalBlock = dur + buf
    const now = new Date()
    const isToday = reschedDate === getTodayStr()
    const nowMin = now.getHours() * 60 + now.getMinutes()
    const out: Array<{ time: string; available: boolean; reason?: string }> = []
    const seen = new Set<string>()
    for (const win of mergedWindows) {
      for (let t = win.start; t + (allowOutOfHoursResched ? 0 : dur) <= win.end; t += 30) {
        const timeStr = formatHHMM(t)
        if (seen.has(timeStr)) continue
        seen.add(timeStr)
        const isCurrent = reschedDate === rescheduleTarget.appointmentDate && timeStr === rescheduleTarget.timeSlot.slice(0, 5)
        const overlapsBusy = reschedBusyIntervals.some(iv => t < iv.end && iv.start < t + totalBlock)
        const overlapsBlock = blockIntervals.some(iv => t < iv.end && iv.start < t + dur)
        const isPast = isToday && t <= nowMin
        if (isCurrent) {
          out.push({ time: timeStr, available: true, reason: 'Actual' })
        } else if (overlapsBusy) {
          out.push({ time: timeStr, available: false, reason: 'Ocupado' })
        } else if (!allowOutOfHoursResched && overlapsBlock) {
          out.push({ time: timeStr, available: false, reason: 'Bloqueado' })
        } else if (isPast) {
          out.push({ time: timeStr, available: false, reason: 'Pasado' })
        } else {
          out.push({ time: timeStr, available: true })
        }
      }
    }
    return out
  }, [rescheduleTarget, reschedDate, workingHours, reschedBusyIntervals, blockedSlots, extraOpenSlots, allowOutOfHoursResched])

  const [blockDate, setBlockDate] = useState<string>(getTodayStr())
  const [showMultiDayBlock, setShowMultiDayBlock] = useState<boolean>(false)
  const [showMonthJumper, setShowMonthJumper] = useState<boolean>(false)
  const [blockSpecialistId, setBlockSpecialistId] = useState<string>('')
  const [blockSavedMsg, setBlockSavedMsg] = useState<string | null>(null)

  const specialistAppointments = useMemo(() => {
    if (specialistFilter === 'all') return appointments
    return appointments.filter(a => a.specialistId === specialistFilter)
  }, [appointments, specialistFilter])

  const filteredBlockedSlots = useMemo(() => {
    if (specialistFilter === 'all') return blockedSlots
    return blockedSlots.filter(b => !b.specialistId || b.specialistId === specialistFilter)
  }, [blockedSlots, specialistFilter])

  const filteredAppointments = useMemo(() => {
    const { start: wkStart, end: wkEnd } = getWeekBounds(selectedDate)
    const monthPrefix = selectedDate.slice(0, 7)
    return specialistAppointments.filter(a => {
      if (dateScope === 'dia') return a.appointmentDate === selectedDate
      if (dateScope === 'semana') return a.appointmentDate >= wkStart && a.appointmentDate <= wkEnd
      if (dateScope === 'mes') return a.appointmentDate.startsWith(monthPrefix)
      return true
    })
  }, [specialistAppointments, dateScope, selectedDate])

  const activeRangeLabel = useMemo(() => {
    if (dateScope === 'dia') return formatReadableDateES(selectedDate)
    if (dateScope === 'semana') return formatWeekRangeES(selectedDate)
    if (dateScope === 'mes') return formatMonthTitleES(selectedDate)
    return 'Todas las citas'
  }, [dateScope, selectedDate])

  const hiddenApptSet = useMemo(() => new Set(hiddenApptIds), [hiddenApptIds])
  const visibleAppointments = useMemo(
    () => filteredAppointments.filter(a => !hiddenApptSet.has(a.id)),
    [filteredAppointments, hiddenApptSet]
  )
  const hiddenCount = useMemo(
    () => appointments.filter(a => hiddenApptSet.has(a.id)).length,
    [appointments, hiddenApptSet]
  )
  const visibleActiveCount = useMemo(
    () => appointments.filter(a => a.status !== 'cancelada' && a.status !== 'no_show' && !hiddenApptSet.has(a.id)).length,
    [appointments, hiddenApptSet]
  )

  const pendingWaitlistCount = waitlist.filter(w => !w.notified).length

  const guardDemo = () => {
    if (!isDemoMode) return false
    setDemoNotice('Estás explorando una demostración. Inicia sesión con tu cuenta para modificar citas o bloqueos.')
    setTimeout(() => setDemoNotice(null), 4000)
    return true
  }

  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo() || !rescheduleTarget) return
    const target = rescheduleTarget
    const nextDate = reschedDate
    const nextTime = reschedTime
    const ok = await rescheduleAppointmentB2B(target.id, nextDate, nextTime)
    if (ok) {
      setRescheduleTarget(null)
      setRescheduleSuccess({
        clientName: target.clientName,
        clientPhone: target.clientPhone,
        newDate: nextDate,
        newTime: nextTime,
        manageToken: target.manageToken || null,
      })
    }
  }

  const toMexicoIso = (dateStr: string, hhmm: string, sec = '00') =>
    new Date(`${dateStr}T${hhmm}:${sec}-06:00`).toISOString()

  const specialistNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const sp of staff) map.set(sp.id, sp.name)
    return map
  }, [staff])

  const handleBlockHourRanges = async (
    dateStr: string,
    payload: {
      ranges: Array<{ startHHMM: string; endHHMM: string }>
      reason: string
      specialistId: string | null
    }
  ): Promise<boolean> => {
    if (guardDemo()) return false
    const items = payload.ranges.map(r => ({
      startAt: toMexicoIso(dateStr, r.startHHMM, '00'),
      endAt: toMexicoIso(dateStr, r.endHHMM, r.endHHMM === '23:59' ? '59' : '00'),
      reason: payload.reason || 'Bloqueo manual',
      specialistId: payload.specialistId || null,
    }))
    const ok = await createBlockedSlotsBatch(items)
    if (ok) {
      setBlockSavedMsg(
        items.length === 1
          ? `Horario bloqueado: ${payload.ranges[0].startHHMM} – ${payload.ranges[0].endHHMM}`
          : `${items.length} rangos bloqueados correctamente.`
      )
      setTimeout(() => setBlockSavedMsg(null), 3500)
    }
    return ok
  }

  const handleBlockFullDay = async (dateStr: string, specialistId: string | null): Promise<boolean> => {
    if (guardDemo()) return false
    const ok = await createBlockedSlot({
      startAt: toMexicoIso(dateStr, '00:00', '00'),
      endAt: toMexicoIso(dateStr, '23:59', '59'),
      reason: 'Día completo bloqueado',
      specialistId: specialistId || null,
    })
    if (ok) {
      setBlockSavedMsg(`Día completo bloqueado: ${formatReadableDateES(dateStr)}`)
      setTimeout(() => setBlockSavedMsg(null), 3500)
    }
    return ok
  }

  const handleBlockMultipleDays = async (payload: {
    dates: string[]
    reason: string
    specialistId: string | null
  }): Promise<boolean> => {
    if (guardDemo() || payload.dates.length === 0) return false
    const items = payload.dates.map(ds => ({
      startAt: toMexicoIso(ds, '00:00', '00'),
      endAt: toMexicoIso(ds, '23:59', '59'),
      reason: payload.reason || 'Día libre',
      specialistId: payload.specialistId || null,
    }))
    const ok = await createBlockedSlotsBatch(items)
    if (ok) {
      setBlockSavedMsg(
        items.length === 1
          ? `Día cerrado: ${formatReadableDateES(payload.dates[0])}`
          : `${items.length} días cerrados correctamente.`
      )
      setTimeout(() => setBlockSavedMsg(null), 3500)
    }
    return ok
  }

  const shiftBlockWeek = (delta: number) => {
    const [y, m, d] = blockDate.split('-').map(Number)
    const next = new Date(y || 2026, (m || 1) - 1, (d || 1) + delta * 7)
    setBlockDate(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`)
  }

  const blockWeekMeta = useMemo(() => {
    const { days } = getWeekBounds(blockDate)
    const weekdayShort = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
    const scopedBlocks = blockSpecialistId
      ? blockedSlots.filter(b => !b.specialistId || b.specialistId === blockSpecialistId)
      : blockedSlots
    const scopedAppts = blockSpecialistId
      ? appointments.filter(a => a.specialistId === blockSpecialistId)
      : appointments

    return days.map((ds, idx) => {
      const [y, m, d] = ds.split('-').map(Number)
      const dayStartMs = new Date(`${ds}T00:00:00-06:00`).getTime()
      const dayEndMs = new Date(`${ds}T23:59:59.999-06:00`).getTime()
      const hasBlock = scopedBlocks.some(b => {
        const bS = new Date(b.startAt).getTime()
        const bE = new Date(b.endAt).getTime()
        return Number.isFinite(bS) && Number.isFinite(bE) && bE > dayStartMs && bS < dayEndMs
      })
      const hasAppt = scopedAppts.some(
        a => a.appointmentDate === ds && a.status !== 'cancelada' && a.status !== 'no_show'
      )
      const isOpen = getDaySchedB2B(ds, workingHours).active
      return {
        dateStr: ds,
        label: weekdayShort[idx],
        dayNum: d || new Date(y, (m || 1) - 1, 1).getDate(),
        hasBlock,
        hasAppt,
        isOpen,
        isToday: ds === getTodayStr(),
      }
    })
  }, [blockDate, blockSpecialistId, blockedSlots, appointments, workingHours])

  const sendInAppNotification = async (params: {
    type: 'reminder_24h' | 'waitlist_open' | 'retouch_invite'
    title: string
    body: string
    phone: string
    appointmentId?: string | null
    actionUrl?: string
  }) => {
    if (isDemoMode || !businessId) {
      window.alert('Notificación dentro de la app simulada en modo demostración.')
      return true
    }
    const { data, error } = await supabase.rpc('send_business_notification_to_client', {
      p_business_id: businessId,
      p_type: params.type,
      p_title: params.title,
      p_body: params.body,
      p_client_phone: params.phone,
      p_client_user_id: null,
      p_appointment_id: params.appointmentId || null,
      p_action_url: params.actionUrl || '/?tab=citas',
    })
    if (error || !data?.ok) {
      window.alert(data?.error || error?.message || 'No se pudo enviar el aviso en la app.')
      return false
    }
    return true
  }

  const copyPaymentLink = async (manageToken?: string | null) => {
    if (!manageToken) return
    const url = `https://elevate-b2c.vercel.app/?manage=${manageToken}`
    try {
      await navigator.clipboard.writeText(url)
      window.alert('Enlace de cobro copiado al portapapeles.')
    } catch {
      window.prompt('Copia este enlace de cobro:', url)
    }
  }

  return (
    <div className="space-y-5">
      <div className="glass-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Calendar className="w-5 h-5 text-[#D8B25A]" />
            <span>Agenda</span>
          </h2>
          <p className="text-xs text-[#8B93A7] mt-0.5">
            Gestiona tus citas, bloquea horarios y revisa tu calendario.
          </p>
        </div>

        {(massContingencyEnabled || walkInsEnabled) && (
          <div className="flex items-center gap-2 flex-wrap">
            {massContingencyEnabled && (
              <button
                type="button"
                onClick={() => {
                  if (isDemoMode) {
                    setDemoNotice('Estás en la vista de demostración. Inicia sesión para emitir alertas masivas.')
                    return
                  }
                  setShowContingencyModal(true)
                }}
                className="px-3.5 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldAlert className="w-4 h-4" />
                <span>Contingencia</span>
              </button>
            )}
            {walkInsEnabled && (
              <button
                type="button"
                onClick={() => {
                  if (isDemoMode) {
                    setDemoNotice('Estás en la vista de demostración. Inicia sesión para registrar turnos express.')
                    return
                  }
                  setShowWalkInModal(true)
                }}
                className="px-3.5 py-2 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Zap className="w-4 h-4" />
                <span>+ Walk-in</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Sub-tabs (4 clean tabs, FX-08 Sliding Pill) */}
      {(() => {
        const subTabs = [
          {
            id: 'citas' as const,
            label: visibleActiveCount > 0 ? `Citas (${visibleActiveCount})` : 'Citas',
            icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
          },
          {
            id: 'horarios' as const,
            label: 'Horarios',
            icon: <Clock className="w-3.5 h-3.5 shrink-0" />,
          },
          {
            id: 'calendario' as const,
            label: 'Calendario',
            icon: <Calendar className="w-3.5 h-3.5 shrink-0" />,
          },
          {
            id: 'waitlist' as const,
            label: pendingWaitlistCount > 0 ? `Espera (${pendingWaitlistCount})` : 'Espera',
            icon: <BellRing className="w-3.5 h-3.5 shrink-0" />,
          },
        ]
        const activeIdx = Math.max(0, subTabs.findIndex(t => t.id === subTab))
        return (
          <div className="relative grid grid-cols-4 gap-1 p-1 rounded-2xl glass-subcard">
            <div
              aria-hidden="true"
              className="absolute top-1 bottom-1 left-1 rounded-xl bg-[#D8B25A] shadow-sm transition-transform duration-300"
              style={{
                width: 'calc((100% - 16px) / 4)',
                transform: `translateX(calc(${activeIdx * 100}% + ${activeIdx * 4}px))`,
                transitionTimingFunction: 'cubic-bezier(0.34, 1.35, 0.64, 1)',
              }}
            />
            {subTabs.map(t => {
              const isAct = subTab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`relative z-10 py-2 px-1 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                    isAct ? 'text-[#0B0C10]' : 'text-[#C7CFDF] hover:text-white'
                  }`}
                >
                  {t.icon}
                  <span className="truncate">{t.label}</span>
                </button>
              )
            })}
          </div>
        )
      })()}

      {(error || demoNotice) && (
        <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{demoNotice || error}</span>
        </div>
      )}

      {rescheduleSuccess && (() => {
        const cleanDigits = (rescheduleSuccess.clientPhone || '').replace(/\D/g, '')
        const waPhone = cleanDigits.length === 10 ? `52${cleanDigits}` : cleanDigits
        const manageUrl = rescheduleSuccess.manageToken
          ? `https://elevate-b2c.vercel.app/?manage=${rescheduleSuccess.manageToken}`
          : ''
        const waText = [
          `Hola ${rescheduleSuccess.clientName}, te escribimos de ${businessName} para confirmarte que reprogramamos tu cita para el ${rescheduleSuccess.newDate} a las ${rescheduleSuccess.newTime} hrs.`,
          manageUrl ? `Puedes revisar los detalles o ajustar tu horario aquí: ${manageUrl}` : '',
        ].filter(Boolean).join(' ')
        return (
          <div className="p-3.5 rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-xs text-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                Cita de <strong className="text-white">{rescheduleSuccess.clientName}</strong> reprogramada al{' '}
                <strong className="text-white">{rescheduleSuccess.newDate} · {rescheduleSuccess.newTime} hrs</strong> · Aviso enviado en la app.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {waPhone.length >= 10 && (
                <a
                  href={`https://wa.me/${waPhone}?text=${encodeURIComponent(waText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Avisar por WhatsApp</span>
                </a>
              )}
              <button
                type="button"
                aria-label="Cerrar aviso"
                onClick={() => setRescheduleSuccess(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-emerald-200/80 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )
      })()}

      {/* Modal visual Ver calendario / Reagendar */}
      {rescheduleTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setRescheduleTarget(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Reprogramar cita"
        >
          <form
            onSubmit={handleConfirmReschedule}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto glass-card-gold rounded-t-3xl sm:rounded-2xl p-4 sm:p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold text-[#D8B25A] uppercase tracking-wider flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Ver calendario · Reprogramar cita</span>
                </p>
                <p className="text-sm font-bold text-white mt-0.5">
                  {rescheduleTarget.clientName} · {rescheduleTarget.serviceName}
                </p>
                <p className="text-[11px] text-[#9AA3B8] mt-0.5">
                  Horario actual: <strong className="text-white">{rescheduleTarget.appointmentDate} · {rescheduleTarget.timeSlot.slice(0, 5)} hrs</strong> · El cliente recibirá aviso en tiempo real en la app.
                </p>
              </div>
              <button type="button" onClick={() => setRescheduleTarget(null)} aria-label="Cerrar" className="p-1.5 rounded-lg btn-glass text-[#8B93A7] hover:text-white cursor-pointer shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>

            {rescheduleTarget.paymentStatus === 'pending_spei' && (
              <div className="rounded-xl bg-amber-500/12 border border-amber-400/35 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Esta cita tiene transferencia SPEI pendiente por validar. Al reprogramarla conservará ese estado y {clientArticle} recibirá aviso del nuevo horario.
                </span>
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 px-3 py-2 text-[11px] text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-2">
              <label className="text-[11px] font-semibold text-[#C7CFDF] block">1. Toca la nueva fecha en el calendario</label>
              <MiniMonthPickerB2B
                selectedDate={reschedDate}
                onSelectDate={(ds) => { setReschedDate(ds); setReschedTime('') }}
                workingHours={workingHours}
                maxAdvanceBookingDays={maxAdvanceBookingDays}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-[11px] font-semibold text-[#C7CFDF]">2. Toca la nueva hora disponible</label>
                {reschedSlotsLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D8B25A]" />}
              </div>
              <label className="flex items-center gap-2 text-[11px] text-emerald-200 bg-emerald-500/10 border border-emerald-400/25 rounded-xl px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowOutOfHoursResched}
                  onChange={e => setAllowOutOfHoursResched(e.target.checked)}
                  className="w-3.5 h-3.5 accent-emerald-400 shrink-0"
                />
                <span>Permitir horario fuera de lo establecido (cualquier hora o día)</span>
              </label>
              {allowOutOfHoursResched && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#9AA3B8]">Hora exacta:</span>
                  <input
                    type="time"
                    value={reschedTime}
                    onChange={e => setReschedTime(e.target.value)}
                    className="glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>
              )}
              {reschedTimeOptions.length === 0 ? (
                <p className="text-xs text-[#9AA3B8] py-3 text-center glass-subcard rounded-xl">
                  Día cerrado según tu horario laboral. Elige otra fecha arriba.
                </p>
              ) : (
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 max-h-48 overflow-y-auto pr-1">
                  {reschedTimeOptions.map(s => (
                    <button
                      key={s.time}
                      type="button"
                      disabled={!s.available}
                      onClick={() => s.available && setReschedTime(s.time)}
                      title={s.reason || 'Disponible'}
                      className={`py-2 px-1 rounded-xl text-xs font-semibold border transition tabular-nums ${
                        !s.available
                          ? 'bg-white/[0.03] text-[#555E70] border-white/5 line-through cursor-not-allowed'
                          : reschedTime === s.time
                            ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-sm cursor-pointer'
                            : 'glass-subcard text-white border-white/10 hover:border-[#D8B25A]/50 cursor-pointer'
                      }`}
                    >
                      {s.time}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={!reschedDate || !reschedTime || saving}
                className="px-4 py-2.5 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>
                  {saving
                    ? 'Actualizando...'
                    : reschedTime
                      ? `Confirmar: ${reschedDate} · ${reschedTime} hrs`
                      : 'Selecciona una hora'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="px-4 py-2.5 rounded-xl btn-glass text-[#C7CFDF] text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUBTAB 1: CITAS (Sin calendario ni grilla encima — cero scroll) */}
      {subTab === 'citas' && (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { label: 'Hoy', active: dateScope === 'dia' && selectedDate === getTodayStr(), onClick: () => { setSelectedDate(getTodayStr()); setDateScope('dia') } },
                { label: 'Semana', active: dateScope === 'semana', onClick: () => setDateScope('semana') },
                { label: 'Todas', active: dateScope === 'todas', onClick: () => setDateScope('todas') },
              ].map(pill => (
                <button
                  key={pill.label}
                  type="button"
                  onClick={pill.onClick}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                    pill.active
                      ? 'bg-[#D8B25A]/20 text-[#F4D584] border-[#D8B25A]/55'
                      : 'bg-white/[0.04] text-[#C7CFDF] border-white/10 hover:border-white/25'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
              {dateScope === 'dia' && selectedDate !== getTodayStr() && (
                <span className="px-3 py-1.5 rounded-full text-[11px] font-semibold bg-[#D8B25A]/20 text-[#F4D584] border border-[#D8B25A]/55 inline-flex items-center gap-1.5">
                  <span>{formatReadableDateES(selectedDate)}</span>
                  <button
                    type="button"
                    aria-label="Volver a semana"
                    onClick={() => setDateScope('semana')}
                    className="hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              <span className="text-[11px] font-semibold text-[#8B93A7] pl-1 tabular-nums">
                {activeRangeLabel} · {visibleAppointments.length}
              </span>
            </div>

            {staff.length > 1 && (
              <select
                value={specialistFilter}
                onChange={e => setSpecialistFilter(e.target.value)}
                className="glass-input rounded-xl px-3 py-1.5 text-xs outline-none"
              >
                <option value="all" className="bg-[#12141A]">Todos los {personality.staffPlural.toLowerCase()}</option>
                {staff.map(sp => (
                  <option key={sp.id} value={sp.id} className="bg-[#12141A]">{sp.name}</option>
                ))}
              </select>
            )}
          </div>

          {loading ? (
            <div className="space-y-3" aria-label="Cargando agenda">
              {[0, 1, 2].map(i => (
                <div key={i} className="glass-card rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 flex-1">
                    <div className="fx-skeleton w-10 h-10 rounded-full shrink-0" />
                    <div className="space-y-2 flex-1 max-w-xs">
                      <div className="fx-skeleton h-3.5 rounded-lg w-3/4" />
                      <div className="fx-skeleton h-3 rounded-lg w-1/2" />
                    </div>
                  </div>
                  <div className="fx-skeleton h-8 w-28 rounded-xl shrink-0" />
                </div>
              ))}
            </div>
          ) : visibleAppointments.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-3">
              <Calendar className="w-8 h-8 text-[#506684] mx-auto" />
              <p className="text-sm font-bold text-white">Sin citas visibles en este periodo</p>
              <div className="flex items-center justify-center gap-2 flex-wrap">
                {dateScope !== 'todas' && (
                  <button
                    type="button"
                    onClick={() => setDateScope('todas')}
                    className="px-4 py-2 rounded-xl btn-glass text-[#E8C875] text-xs font-semibold cursor-pointer"
                  >
                    Ver todas las citas
                  </button>
                )}
                {hiddenCount > 0 && (
                  <button
                    type="button"
                    onClick={restoreHiddenAppointments}
                    className="px-4 py-2 rounded-xl btn-glass text-[#C7CFDF] hover:text-white text-xs font-semibold cursor-pointer"
                  >
                    Mostrar {hiddenCount} oculta{hiddenCount === 1 ? '' : 's'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleAppointments.map(appt => {
                const badge = STATUS_BADGE[appt.status] || STATUS_BADGE.confirmada
                const payBadge = PAYMENT_BADGE[appt.paymentStatus] || PAYMENT_BADGE.en_local
                const minsPastStart = appt.status === 'confirmada' ? getMinutesSinceStart(appt.appointmentDate, appt.timeSlot) : -1
                return (
                  <div key={appt.id} className="glass-card rounded-2xl p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-white">{appt.clientName}</span>
                          {appt.appointmentFolio && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-white/[0.06] text-[#C7CFDF] border border-white/15">
                              {appt.appointmentFolio}
                            </span>
                          )}
                          {(appt.groupSize ?? 1) > 1 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/40 flex items-center gap-1">
                              <Users className="w-2.5 h-2.5" />
                              <span>Grupo · {appt.groupSize}</span>
                            </span>
                          )}
                          {appt.guestName && (appt.groupSize ?? 1) > 1 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/[0.06] text-[#E2E8F0] border border-white/10">
                              Invitado: {appt.guestName}
                            </span>
                          )}
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border flex items-center gap-1 ${payBadge.cls}`}>
                            {appt.paymentStatus === 'authorized' && <Lock className="w-2.5 h-2.5" />}
                            <span>{payBadge.label}</span>
                          </span>
                          {appt.isWalkIn && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/40 flex items-center gap-1">
                              <Zap className="w-2.5 h-2.5" />
                              <span>Walk-in</span>
                            </span>
                          )}
                          {minsPastStart >= 0 && minsPastStart <= 30 && (
                            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/18 text-rose-300 border border-rose-400/35 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>Tolerancia ({minsPastStart}m)</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#E8C875] font-semibold mt-1 tabular-nums">
                          {appt.serviceName} · ${appt.totalPrice.toLocaleString('es-MX')} MXN
                          <span className="text-[#8B93A7] font-normal">
                            {' '}({appt.paymentStatus === 'pagado' || appt.paymentStatus === 'captured' || appt.paymentStatus === 'authorized'
                              ? (appt.remainingBalance > 0
                                  ? `Anticipo $${appt.depositPaidAmount.toLocaleString('es-MX')} · Resta $${appt.remainingBalance.toLocaleString('es-MX')}`
                                  : 'Pagado con tarjeta')
                              : appt.paymentStatus === 'spei_confirmed'
                                ? (appt.remainingBalance > 0
                                    ? `Anticipo SPEI $${appt.depositPaidAmount.toLocaleString('es-MX')} · Resta $${appt.remainingBalance.toLocaleString('es-MX')}`
                                    : `Liquidado por SPEI ($${appt.totalPrice.toLocaleString('es-MX')})`)
                                : appt.paymentStatus === 'pending_spei'
                                  ? (appt.remainingBalance > 0
                                      ? `Por validar SPEI $${(appt.depositPaidAmount || appt.totalPrice).toLocaleString('es-MX')} · Resta $${appt.remainingBalance.toLocaleString('es-MX')}`
                                      : `Por validar SPEI total ($${appt.totalPrice.toLocaleString('es-MX')})`)
                                  : 'Pago al asistir'})
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {onOpenClient && appt.clientPhone && (
                          <button
                            type="button"
                            onClick={() => onOpenClient(appt.clientPhone)}
                            className="px-2.5 py-1.5 rounded-xl btn-glass text-[#C8D6E8] hover:text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Abrir historial y notas"
                          >
                            <FileText className="w-3.5 h-3.5 text-[#D8B25A]" />
                            <span className="hidden sm:inline">Ver ficha</span>
                          </button>
                        )}
                        {appt.status === 'confirmada' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={async () => {
                              const ok = await sendInAppNotification({
                                type: 'reminder_24h',
                                title: `Recordatorio de tu cita en ${businessName}`,
                                body: `Te esperamos para ${appt.serviceName} el ${appt.appointmentDate} a las ${appt.timeSlot} hrs.`,
                                phone: appt.clientPhone,
                                appointmentId: appt.id,
                                actionUrl: appt.manageToken ? `/?manage=${appt.manageToken}` : '/?tab=citas',
                              })
                              if (ok && !isDemoMode) await markReminderSent(appt.id)
                            }}
                            title={appt.reminder24hSent ? 'Aviso enviado' : 'Enviar aviso'}
                            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold flex items-center gap-1 border transition cursor-pointer ${
                              appt.reminder24hSent
                                ? 'bg-sky-500/15 border-sky-400/30 text-sky-300'
                                : 'bg-amber-400/15 hover:bg-amber-400/25 border-amber-400/35 text-amber-200'
                            }`}
                          >
                            <BellRing className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">{appt.reminder24hSent ? 'Aviso enviado' : 'Enviar aviso'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => hideAppointmentCard(appt.id)}
                          aria-label="Ocultar tarjeta de cita"
                          title="Ocultar de la vista"
                          className="p-1.5 rounded-xl btn-glass text-[#8B93A7] hover:text-white cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-[#C7CFDF]">
                      <span className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5 text-[#D8B25A]" /> {appt.appointmentDate}</span>
                      <span className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-[#D8B25A]" /> {appt.timeSlot} hrs</span>
                      <span className="flex items-center gap-1.5"><User className="w-3.5 h-3.5 text-[#D8B25A]" /> {appt.specialistName}</span>
                      <span className="flex items-center gap-1.5 text-[#8B93A7]"><Phone className="w-3.5 h-3.5 text-[#8B93A7]" /> {appt.clientPhone}</span>
                    </div>

                    {(appt.referralCodeUsed || Number(appt.promoDiscountAmount || 0) > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {appt.referralCodeUsed && (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-fuchsia-500/15 text-fuchsia-200 border border-fuchsia-400/35 inline-flex items-center gap-1">
                            <Gift className="w-3 h-3" />
                            <span>Referida: {appt.referralCodeUsed}</span>
                          </span>
                        )}
                        {Number(appt.promoDiscountAmount || 0) > 0 && (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-200 border border-emerald-400/35 tabular-nums">
                            Descuento promo: -${Number(appt.promoDiscountAmount).toLocaleString('es-MX')} MXN
                          </span>
                        )}
                      </div>
                    )}

                    {/* Validación de Transferencia Inicial */}
                    {appt.paymentStatus === 'pending_spei' && appt.status === 'confirmada' && (
                      <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          {isImageReceipt(appt.speiReceiptUrl) ? (
                            <button
                              type="button"
                              onClick={() => setReceiptPreview({
                                url: appt.speiReceiptUrl!,
                                title: `Depósito SPEI · ${appt.clientName}`,
                                subtitle: `${appt.appointmentFolio ? `${appt.appointmentFolio} · ` : ''}$${(appt.depositPaidAmount || appt.totalPrice).toLocaleString('es-MX')} MXN`,
                              })}
                              className="w-14 h-14 rounded-lg overflow-hidden border border-amber-400/40 shrink-0 block cursor-pointer hover:border-[#D8B25A] transition"
                              title="Ver captura del depósito"
                            >
                              <img src={appt.speiReceiptUrl!} alt="Comprobante SPEI" className="w-full h-full object-cover" />
                            </button>
                          ) : (
                            <Landmark className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-xs font-bold text-amber-200 tabular-nums">
                                Depósito SPEI por confirmar · ${(appt.depositPaidAmount || appt.totalPrice).toLocaleString('es-MX')} MXN
                              </p>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-400/20 text-amber-200 border border-amber-400/30 tabular-nums">
                                {appt.remainingBalance > 0
                                  ? `Anticipo · Restan $${appt.remainingBalance.toLocaleString('es-MX')}`
                                  : 'Pago completo'}
                              </span>
                            </div>
                            {appt.speiReceiptUrl ? (
                              <button
                                type="button"
                                onClick={() => setReceiptPreview({
                                  url: appt.speiReceiptUrl!,
                                  title: `Depósito SPEI · ${appt.clientName}`,
                                  subtitle: `${appt.appointmentFolio ? `${appt.appointmentFolio} · ` : ''}$${(appt.depositPaidAmount || appt.totalPrice).toLocaleString('es-MX')} MXN`,
                                })}
                                className="mt-1.5 px-3 py-1.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/45 text-[11px] font-bold text-[#FDE68A] inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Ver captura del depósito</span>
                              </button>
                            ) : (
                              <div className="mt-1">
                                <p className="text-[11px] text-amber-200/85 leading-snug">
                                  {clientArticleCap} apartó el espacio temporalmente {appt.speiHoldExpiresAt ? `(hasta ${new Date(appt.speiHoldExpiresAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })})` : '(60 min)'}, pero aún no sube su captura de transferencia.
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 flex-wrap">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => !guardDemo() && reviewSpeiPayment(appt.id, true)}
                            className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Listo · Confirmar depósito</span>
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              if (guardDemo()) return
                              setPendingReason('')
                              setPendingAction({
                                kind: 'reject_spei',
                                appt,
                                title: '¿Rechazar depósito SPEI?',
                                description: `Se rechazará el comprobante por $${(appt.depositPaidAmount || appt.totalPrice).toLocaleString('es-MX')} MXN y se liberará el horario de ${appt.clientName}.`,
                                confirmLabel: 'Sí, rechazar depósito',
                                tone: 'danger',
                              })
                            }}
                            className="px-3 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-rose-300 text-[11px] font-semibold cursor-pointer"
                          >
                            Rechazar
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Validación de Identificación para Promoción (ej. Cumpleaños) */}
                    {appt.promoVerificationStatus && appt.promoVerificationStatus !== 'none' && (
                      <div className={`rounded-xl p-3.5 border space-y-2.5 ${
                        appt.promoVerificationStatus === 'verified'
                          ? 'bg-emerald-500/10 border-emerald-400/30'
                          : appt.promoVerificationStatus === 'rejected'
                            ? 'bg-rose-500/10 border-rose-400/30'
                            : 'bg-fuchsia-500/10 border-fuchsia-400/35'
                      }`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Gift className={`w-4 h-4 shrink-0 ${
                              appt.promoVerificationStatus === 'verified'
                                ? 'text-emerald-300'
                                : appt.promoVerificationStatus === 'rejected'
                                  ? 'text-rose-300'
                                  : 'text-fuchsia-300'
                            }`} />
                            <p className="text-xs font-bold text-white truncate">
                              {appt.promoLabel || 'Promoción de cumpleaños'}
                            </p>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            appt.promoVerificationStatus === 'verified'
                              ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35'
                              : appt.promoVerificationStatus === 'rejected'
                                ? 'bg-rose-500/20 text-rose-200 border-rose-400/35'
                                : 'bg-amber-500/20 text-amber-200 border-amber-400/35'
                          }`}>
                            {appt.promoVerificationStatus === 'verified'
                              ? 'Validada'
                              : appt.promoVerificationStatus === 'rejected'
                                ? 'Rechazada'
                                : 'Por validar'}
                          </span>
                        </div>

                        {promoNotice && (
                          <p className="text-[11px] text-rose-300 font-medium">{promoNotice}</p>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          {appt.promoIdDocumentPath ? (
                            <button
                              type="button"
                              disabled={openingIdApptId === appt.id}
                              onClick={() => openPrivateIdPreview(appt)}
                              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/20 text-[11px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              {openingIdApptId === appt.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <ExternalLink className="w-3.5 h-3.5 text-[#F4D584]" />
                              )}
                              <span>Ver identificación</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#9AA3B8] italic">
                              {appt.promoVerificationStatus === 'verified'
                                ? 'Foto eliminada por privacidad tras validar.'
                                : 'Sin foto adjunta.'}
                            </span>
                          )}

                          {appt.promoVerificationStatus === 'pending' && (
                            <>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => !guardDemo() && reviewPromoVerification(appt.id, true, false)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>Validar cumpleaños</span>
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => !guardDemo() && reviewPromoVerification(appt.id, true, true)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                                title="Valida la promoción y elimina la identificación del almacenamiento por privacidad"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Validar y borrar foto</span>
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => {
                                  if (guardDemo()) return
                                  setPendingReason('')
                                  setPendingAction({
                                    kind: 'reject_promo',
                                    appt,
                                    title: '¿Rechazar promoción de cumpleaños?',
                                    description: `${appt.clientName} recibirá un aviso de que su identificación no pudo validarse para ${appt.promoLabel || 'la promoción'}.`,
                                    confirmLabel: 'Sí, rechazar promoción',
                                    tone: 'danger',
                                  })
                                }}
                                className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-rose-300 text-[11px] font-semibold cursor-pointer"
                              >
                                Rechazar
                              </button>
                            </>
                          )}

                          {appt.promoVerificationStatus === 'verified' && appt.promoIdDocumentPath && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => !guardDemo() && reviewPromoVerification(appt.id, true, true)}
                              className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 border border-white/15 hover:border-rose-400/35 text-[#C7CFDF] hover:text-rose-200 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Borrar foto por privacidad</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Cobro de Saldo Restante al Finalizar Sesión */}
                    {appt.status === 'en_curso' && appt.remainingBalance > 0 && (
                      <div className="rounded-xl bg-sky-500/10 border border-sky-400/35 p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-bold text-sky-200 tabular-nums">
                              Cobro de saldo restante · ${appt.remainingBalance.toLocaleString('es-MX')} MXN
                            </p>
                            <p className="text-[11px] text-[#C7CFDF]">
                              {appt.finalPaymentStatus === 'none' && `Pide a ${appt.clientName} que elija pagar en efectivo o por transferencia SPEI en su app.`}
                              {appt.finalPaymentStatus === 'requested' && 'Aviso enviado. Esperando que elija Efectivo o Transferencia SPEI...'}
                              {appt.finalPaymentStatus === 'cash_selected' && `${appt.clientName} eligió pagar $${appt.remainingBalance.toLocaleString('es-MX')} MXN en efectivo.`}
                              {appt.finalPaymentStatus === 'spei_submitted' && `${appt.clientName} envió comprobante SPEI por $${appt.remainingBalance.toLocaleString('es-MX')} MXN.`}
                            </p>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-400/20 text-sky-200 border border-sky-400/30">
                            {appt.finalPaymentStatus === 'spei_submitted'
                              ? 'Comprobante por validar'
                              : appt.finalPaymentStatus === 'cash_selected'
                                ? 'Efectivo seleccionado'
                                : appt.finalPaymentStatus === 'requested'
                                  ? `Esperando ${clientLabelLower}`
                                  : 'Pendiente de cobro'}
                          </span>
                        </div>

                        {appt.finalPaymentStatus === 'spei_submitted' && appt.finalSpeiReceiptUrl && (
                          <div className="flex items-center gap-3 bg-white/[0.04] rounded-lg p-2.5 border border-white/10">
                            {isImageReceipt(appt.finalSpeiReceiptUrl) && (
                              <button
                                type="button"
                                onClick={() => setReceiptPreview({
                                  url: appt.finalSpeiReceiptUrl!,
                                  title: `Liquidación SPEI · ${appt.clientName}`,
                                  subtitle: `${appt.appointmentFolio ? `${appt.appointmentFolio} · ` : ''}Saldo $${appt.remainingBalance.toLocaleString('es-MX')} MXN`,
                                })}
                                className="w-12 h-12 rounded-lg overflow-hidden border border-white/20 shrink-0 block cursor-pointer hover:border-[#D8B25A] transition"
                              >
                                <img src={appt.finalSpeiReceiptUrl} alt="Comprobante saldo restante" className="w-full h-full object-cover" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setReceiptPreview({
                                url: appt.finalSpeiReceiptUrl!,
                                title: `Liquidación SPEI · ${appt.clientName}`,
                                subtitle: `${appt.appointmentFolio ? `${appt.appointmentFolio} · ` : ''}Saldo $${appt.remainingBalance.toLocaleString('es-MX')} MXN`,
                              })}
                              className="text-xs font-semibold text-[#E8C875] underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5" /> Ver comprobante de liquidación
                            </button>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          {appt.finalPaymentStatus === 'none' && (
                            <>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => !guardDemo() && requestFinalPayment(appt.id)}
                                className="px-3.5 py-2 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>Solicitar pago restante en app (${appt.remainingBalance.toLocaleString('es-MX')})</span>
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => !guardDemo() && confirmFinalPaymentAndComplete(appt.id, 'cash')}
                                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Banknote className="w-3.5 h-3.5" />
                                <span>Cobrado en efectivo · Finalizar</span>
                              </button>
                            </>
                          )}

                          {appt.finalPaymentStatus === 'requested' && (
                            <>
                              {appt.manageToken && (
                                <button
                                  type="button"
                                  onClick={() => void copyPaymentLink(appt.manageToken)}
                                  className="px-3 py-2 rounded-xl btn-glass text-[#E8C875] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copiar enlace de cobro</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => !guardDemo() && confirmFinalPaymentAndComplete(appt.id, 'cash')}
                                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Listo · Recibido en efectivo</span>
                              </button>
                            </>
                          )}

                          {appt.finalPaymentStatus === 'cash_selected' && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => !guardDemo() && confirmFinalPaymentAndComplete(appt.id, 'cash')}
                              className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Listo · Confirmar efectivo y finalizar</span>
                            </button>
                          )}

                          {appt.finalPaymentStatus === 'spei_submitted' && (
                            <>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => !guardDemo() && confirmFinalPaymentAndComplete(appt.id, 'spei_direct')}
                                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Listo · Confirmar SPEI y finalizar</span>
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => {
                                  if (guardDemo()) return
                                  setPendingReason('')
                                  setPendingAction({
                                    kind: 'reject_final_spei',
                                    appt,
                                    title: '¿Rechazar comprobante de saldo?',
                                    description: `Se le pedirá a ${appt.clientName} volver a subir un comprobante válido por $${appt.remainingBalance.toLocaleString('es-MX')} MXN.`,
                                    confirmLabel: 'Sí, rechazar comprobante',
                                    tone: 'danger',
                                  })
                                }}
                                className="px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-rose-300 text-[11px] font-semibold cursor-pointer"
                              >
                                Rechazar comprobante
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Comprobantes SPEI persistentes (disponibles después de validar o finalizar) */}
                    {((appt.speiReceiptUrl && !(appt.paymentStatus === 'pending_spei' && appt.status === 'confirmada')) ||
                      (appt.finalSpeiReceiptUrl && !(appt.status === 'en_curso' && appt.finalPaymentStatus === 'spei_submitted'))) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {appt.speiReceiptUrl && !(appt.paymentStatus === 'pending_spei' && appt.status === 'confirmada') && (
                          <button
                            type="button"
                            onClick={() => setReceiptPreview({
                              url: appt.speiReceiptUrl!,
                              title: `Anticipo SPEI · ${appt.clientName}`,
                              subtitle: `${appt.appointmentFolio ? `${appt.appointmentFolio} · ` : ''}$${(appt.depositPaidAmount || appt.totalPrice).toLocaleString('es-MX')} MXN`,
                            })}
                            className="px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/12 text-[#E8C875] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>Ver captura anticipo SPEI</span>
                          </button>
                        )}
                        {appt.finalSpeiReceiptUrl && !(appt.status === 'en_curso' && appt.finalPaymentStatus === 'spei_submitted') && (
                          <button
                            type="button"
                            onClick={() => setReceiptPreview({
                              url: appt.finalSpeiReceiptUrl!,
                              title: `Saldo SPEI · ${appt.clientName}`,
                              subtitle: `${appt.appointmentFolio ? `${appt.appointmentFolio} · ` : ''}$${(appt.finalAmountPaid || appt.remainingBalance).toLocaleString('es-MX')} MXN`,
                            })}
                            className="px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/12 text-[#E8C875] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>Ver captura saldo SPEI</span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* Controles de Cita */}
                    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/[0.08]">
                      {appt.status === 'confirmada' && (
                        <>
                          <button
                            disabled={saving}
                            onClick={() => !guardDemo() && confirmCheckInWithCapture(appt)}
                            className={`px-3.5 py-2 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer ${
                              appt.paymentStatus === 'pending_spei'
                                ? 'btn-glass text-[#E8C875] border border-amber-400/35'
                                : 'btn-gold'
                            }`}
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>
                              {appt.paymentStatus === 'authorized'
                                ? 'Iniciar y cobrar anticipo'
                                : 'Iniciar atención'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              if (guardDemo()) return
                              setPendingReason('')
                              setPendingAction({
                                kind: 'complete',
                                appt,
                                title: '¿Marcar como completada y cobrada?',
                                description: `Se registrará que ${appt.clientName} asistió y se sumará el cobro total de $${appt.totalPrice.toLocaleString('es-MX')} MXN${appt.remainingBalance > 0 ? ` (resta $${appt.remainingBalance.toLocaleString('es-MX')} MXN)` : ' (100% liquidada)'} a tus métricas e ingresos.`,
                                confirmLabel: 'Sí, completar y cobrar',
                                tone: 'emerald',
                              })
                            }}
                            className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Completar y cobrar</span>
                          </button>
                        </>
                      )}

                      {appt.status === 'en_curso' && appt.remainingBalance <= 0 && (
                        <button
                          disabled={saving}
                          onClick={() => !guardDemo() && updateAppointmentStatus(appt.id, 'completada')}
                          className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Finalizar cita (100% liquidada)</span>
                        </button>
                      )}

                      {appt.status === 'no_show' && (
                        <div className="w-full flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-xl bg-emerald-500/10 border border-emerald-400/30">
                          <p className="text-[11px] text-emerald-200">
                            ¿El cliente sí llegó y cobraste? Puedes marcarla como completada para que sume a tus ingresos y métricas.
                          </p>
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => !guardDemo() && markAttendanceOutcome(appt, true)}
                              className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>¿Sí asistió? Marcar como Asistió y sumar cobro</span>
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setRescheduleTarget(appt)
                                setReschedDate(pickNextOpenDateB2B(appt.appointmentDate, workingHours))
                                setReschedTime('')
                              }}
                              className="px-3 py-2 rounded-xl btn-glass text-white text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                            >
                              <CalendarClock className="w-3.5 h-3.5 text-[#D8B25A]" />
                              <span>Reprogramar</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {appt.status === 'completada' && (
                        <div className="flex items-center gap-2 flex-wrap w-full">
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Asistió · Cobro sumado</span>
                          </span>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              if (guardDemo()) return
                              setPendingReason('')
                              setPendingAction({
                                kind: 'no_show',
                                appt,
                                title: '¿Corregir cita a inasistencia?',
                                description: `Se cambiará la cita de ${appt.clientName} a "No asistió" y dejará de sumar en tus cobros completados.`,
                                confirmLabel: 'Sí, corregir a no asistió',
                                tone: 'danger',
                              })
                            }}
                            className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-rose-500/15 border border-white/10 hover:border-rose-400/30 text-[#8B93A7] hover:text-rose-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer ml-auto"
                          >
                            <UserX className="w-3 h-3" />
                            <span>Corregir a no asistió</span>
                          </button>
                        </div>
                      )}

                      {(appt.status === 'confirmada' || appt.status === 'cancelada') && (
                        <button
                          type="button"
                          disabled={saving}
                          title="Reprogramar cita"
                          onClick={() => {
                            setRescheduleTarget(appt)
                            setReschedDate(pickNextOpenDateB2B(appt.appointmentDate, workingHours))
                            setReschedTime('')
                          }}
                          className="px-3 py-2 rounded-xl btn-glass text-white text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <CalendarClock className="w-3.5 h-3.5 text-[#D8B25A]" />
                          <span>Reprogramar</span>
                        </button>
                      )}

                      {(appt.status === 'confirmada' || appt.status === 'en_curso') && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            if (guardDemo()) return
                            setPendingReason('')
                            setPendingAction({
                              kind: 'no_show',
                              appt,
                              title: '¿Marcar como "No asistió"?',
                              description: `Esta acción registrará inasistencia para ${appt.clientName} y liberará el seguimiento de la cita.${appt.paymentStatus === 'spei_confirmed' || appt.paymentStatus === 'captured' ? ' El anticipo registrado quedará como referencia en la ficha.' : ''}`,
                              confirmLabel: 'Sí, no asistió',
                              tone: 'danger',
                            })
                          }}
                          className="px-3 py-2 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 border border-rose-400/30 text-rose-300 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>No asistió</span>
                        </button>
                      )}

                      {appt.status !== 'cancelada' && appt.status !== 'completada' && appt.status !== 'no_show' && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            if (guardDemo()) return
                            setPendingReason('')
                            const hasConfirmedDeposit =
                              (appt.paymentStatus === 'spei_confirmed' || appt.paymentStatus === 'captured' || appt.paymentStatus === 'pagado') &&
                              Number(appt.depositPaidAmount || 0) > 0
                            setPendingAction({
                              kind: 'cancel',
                              appt,
                              title: '¿Seguro que quieres cancelar esta cita?',
                              description: hasConfirmedDeposit
                                ? `Esta cita ya tiene un anticipo confirmado de $${Number(appt.depositPaidAmount).toLocaleString('es-MX')} MXN. Al cancelar se liberará el horario y se notificará a ${appt.clientName}.`
                                : `Al cancelar se liberará el espacio del calendario y se notificará a ${appt.clientName}.`,
                              confirmLabel: 'Sí, cancelar cita',
                              tone: 'danger',
                              allowReason: true,
                              defaultReason: `Cancelada por el ${personality.venueNoun}`,
                            })
                          }}
                          className="px-3 py-2 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 text-rose-300 text-[11px] font-semibold flex items-center gap-1.5 ml-auto cursor-pointer"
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

          {hiddenCount > 0 && visibleAppointments.length > 0 && (
            <div className="text-center pt-1">
              <button
                type="button"
                onClick={restoreHiddenAppointments}
                className="text-[11px] font-semibold text-[#8B93A7] hover:text-[#E8C875] underline underline-offset-2 cursor-pointer"
              >
                {hiddenCount} cita{hiddenCount === 1 ? '' : 's'} oculta{hiddenCount === 1 ? '' : 's'} · Mostrar todas
              </button>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: HORARIOS (Bloqueo rápido por hora — sin scroll) */}
      {subTab === 'horarios' && (
        <div className="space-y-3.5">
          {staff.length > 1 && (
            <div className="scrollbar-none flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setBlockSpecialistId('')}
                className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 transition cursor-pointer ${
                  blockSpecialistId === ''
                    ? 'bg-[#D8B25A]/20 text-[#F4D584] border-[#D8B25A]/55'
                    : 'bg-white/[0.04] text-[#C7CFDF] border-white/10 hover:border-white/25'
                }`}
              >
                Todo el {personality.venueNoun}
              </button>
              {staff.map(sp => {
                const active = blockSpecialistId === sp.id
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setBlockSpecialistId(sp.id)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 transition cursor-pointer ${
                      active
                        ? 'bg-[#D8B25A]/20 text-[#F4D584] border-[#D8B25A]/55'
                        : 'bg-white/[0.04] text-[#C7CFDF] border-white/10 hover:border-white/25'
                    }`}
                  >
                    Solo {sp.name}
                  </button>
                )
              })}
            </div>
          )}

          {blockSavedMsg && (
            <div className="rounded-xl bg-emerald-500/12 border border-emerald-400/30 px-3.5 py-2.5 text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{blockSavedMsg}</span>
            </div>
          )}

          {/* Google Calendar Mobile Week Strip */}
          <div className="glass-card rounded-2xl p-3 sm:p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={() => shiftBlockWeek(-1)}
                  aria-label="Semana anterior"
                  className="w-8 h-8 rounded-xl btn-glass text-[#C7CFDF] hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowMonthJumper(v => !v)}
                  className="px-2.5 py-1.5 rounded-xl hover:bg-white/[0.06] text-xs sm:text-sm font-bold text-white flex items-center gap-1.5 truncate cursor-pointer"
                >
                  <span className="truncate">{formatMonthTitleES(blockDate)}</span>
                  <Calendar className="w-3.5 h-3.5 text-[#D8B25A] shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => shiftBlockWeek(1)}
                  aria-label="Semana siguiente"
                  className="w-8 h-8 rounded-xl btn-glass text-[#C7CFDF] hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setBlockDate(getTodayStr())
                  setShowMonthJumper(false)
                }}
                className="px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-[#E8C875] shrink-0 cursor-pointer"
              >
                Hoy
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {blockWeekMeta.map(d => {
                const isSelected = blockDate === d.dateStr
                return (
                  <button
                    key={d.dateStr}
                    type="button"
                    onClick={() => {
                      setBlockDate(d.dateStr)
                      setShowMonthJumper(false)
                    }}
                    className={`min-h-[58px] rounded-xl border px-0.5 py-1.5 flex flex-col items-center justify-between transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-md'
                        : d.isToday
                          ? 'bg-white/[0.06] text-white border-[#D8B25A]/65 hover:border-[#D8B25A]'
                          : d.isOpen
                            ? 'bg-white/[0.03] text-white border-white/[0.08] hover:bg-white/[0.06]'
                            : 'bg-white/[0.03] text-[#667085] border-white/[0.06] opacity-60'
                    }`}
                  >
                    <span className={`text-[10px] font-bold uppercase leading-none ${isSelected ? 'text-[#0B0C10]/75' : 'text-[#8B93A7]'}`}>
                      {d.label}
                    </span>
                    <span className={`text-sm font-bold tabular-nums leading-none ${isSelected ? 'text-[#0B0C10]' : d.isToday ? 'text-[#F4D584]' : ''}`}>
                      {d.dayNum}
                    </span>
                    <div className="flex items-center justify-center gap-0.5 h-1.5">
                      {d.hasAppt && (
                        <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-[#0B0C10]' : 'bg-[#D8B25A]'}`} />
                      )}
                      {d.hasBlock && (
                        <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-rose-900' : 'bg-rose-400'}`} />
                      )}
                    </div>
                  </button>
                )
              })}
            </div>

            {showMonthJumper && (
              <div className="pt-1">
                <MiniMonthPickerB2B
                  selectedDate={blockDate}
                  onSelectDate={(ds) => {
                    setBlockDate(ds)
                    setShowMonthJumper(false)
                  }}
                  workingHours={workingHours}
                  maxAdvanceBookingDays={365}
                  allowClosedDays
                />
              </div>
            )}
          </div>

          <DayHoursBlockGrid
            dateStr={blockDate}
            workingHours={workingHours}
            appointments={appointments}
            blockedSlots={blockedSlots}
            extraOpenSlots={extraOpenSlots}
            staff={staff}
            selectedSpecialistId={blockSpecialistId || 'all'}
            venueNoun={personality.venueNoun}
            saving={saving}
            onBlockRanges={payload => handleBlockHourRanges(blockDate, payload)}
            onBlockFullDay={handleBlockFullDay}
            onDeleteBlock={async id => (guardDemo() ? false : deleteBlockedSlot(id))}
            onCreateExtraOpenSlot={async payload => (guardDemo() ? false : createExtraOpenSlot(payload))}
            onDeleteExtraOpenSlot={async id => (guardDemo() ? false : deleteExtraOpenSlot(id))}
            onOpenAllBlocksTab={() => setSubTab('calendario')}
          />
        </div>
      )}

      {/* SUBTAB 3: CALENDARIO (Vista mensual/semanal + bloqueo de varios días + lista activa) */}
      {subTab === 'calendario' && (
        <div className="space-y-3.5">
          <AgendaCalendar
            appointments={specialistAppointments}
            blockedSlots={filteredBlockedSlots}
            workingHours={workingHours}
            selectedDate={selectedDate}
            viewMode={calendarViewMode}
            dateScope={dateScope}
            onSelectDate={(ds) => { setSelectedDate(ds); setBlockDate(ds) }}
            onViewModeChange={setCalendarViewMode}
            onScopeChange={setDateScope}
          />

          <div className="glass-subcard rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-white">
              {formatReadableDateES(selectedDate)}
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => { setBlockDate(selectedDate); setSubTab('horarios') }}
                className="px-3 py-1.5 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Ver horarios de este día</span>
              </button>
              <button
                type="button"
                onClick={() => { setDateScope('dia'); setSubTab('citas') }}
                className="px-3 py-1.5 rounded-xl btn-glass text-[#E8C875] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Ver citas de este día</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMultiDayBlock(v => !v)}
            className="w-full py-2.5 px-4 rounded-xl btn-glass text-xs font-semibold text-[#C7CFDF] hover:text-white flex items-center justify-between cursor-pointer"
          >
            <span>Cerrar varios días (vacaciones o descanso)</span>
            <span className="text-[#D8B25A]">{showMultiDayBlock ? 'Ocultar' : 'Abrir'}</span>
          </button>

          {showMultiDayBlock && (
            <div className="space-y-2.5">
              {staff.length > 1 && (
                <div className="scrollbar-none flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setBlockSpecialistId('')}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 transition cursor-pointer ${
                      blockSpecialistId === ''
                        ? 'bg-[#D8B25A]/20 text-[#F4D584] border-[#D8B25A]/55'
                        : 'bg-white/[0.04] text-[#C7CFDF] border-white/10 hover:border-white/25'
                    }`}
                  >
                    Todo el {personality.venueNoun}
                  </button>
                  {staff.map(sp => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => setBlockSpecialistId(sp.id)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 transition cursor-pointer ${
                        blockSpecialistId === sp.id
                          ? 'bg-[#D8B25A]/20 text-[#F4D584] border-[#D8B25A]/55'
                          : 'bg-white/[0.04] text-[#C7CFDF] border-white/10 hover:border-white/25'
                      }`}
                    >
                      Solo {sp.name}
                    </button>
                  ))}
                </div>
              )}
              <MultiDayBlockCalendar
                workingHours={workingHours}
                appointments={appointments}
                blockedSlots={blockedSlots}
                selectedSpecialistId={blockSpecialistId || 'all'}
                saving={saving}
                onBlockDays={handleBlockMultipleDays}
                onDeleteBlock={async id => (guardDemo() ? false : deleteBlockedSlot(id))}
              />
            </div>
          )}

          {/* Compact Active Blocks List */}
          {blockedSlots.length > 0 && (
            <div className="space-y-2 pt-1">
              <h3 className="text-[11px] font-bold text-[#8B93A7] uppercase tracking-wider px-1">
                Bloqueos activos ({blockedSlots.length})
              </h3>
              <div className="space-y-2">
                {blockedSlots.map(b => (
                  <div
                    key={b.id}
                    className="glass-card rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-xs font-bold text-white truncate">
                          {b.reason || 'No disponible'}
                        </p>
                        {b.source === 'ical_sync' && (
                          <span className="px-1.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/35 text-sky-200 text-[9px] font-bold uppercase tracking-wide shrink-0">
                            Calendario externo
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#C7CFDF] tabular-nums mt-0.5">
                        {new Date(b.startAt).toLocaleString('es-MX', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                          timeZone: 'America/Mexico_City',
                        })}
                        {' → '}
                        {new Date(b.endAt).toLocaleString('es-MX', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                          timeZone: 'America/Mexico_City',
                        })}
                      </p>
                      {staff.length > 0 && (
                        <p className="text-[10px] text-[#8B93A7] mt-0.5 flex items-center gap-1">
                          <User className="w-3 h-3" />
                          <span>
                            {b.specialistId
                              ? specialistNameById.get(b.specialistId) || 'Especialista asignado'
                              : `Todo el ${personality.venueNoun}`}
                          </span>
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => !guardDemo() && deleteBlockedSlot(b.id)}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <Unlock className="w-3 h-3" />
                      <span>Liberar</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 3: WAITLIST */}
      {subTab === 'waitlist' && (
        <div className="space-y-3">
          {waitlist.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-2">
              <BellRing className="w-8 h-8 text-[#506684] mx-auto" />
              <p className="text-sm font-bold text-white">Sin {personality.clientPlural.toLowerCase()} en lista de espera</p>
              <p className="text-xs text-[#8B93A7]">
                Cuando una fecha esté completa, tus {personality.clientPlural.toLowerCase()} podrán anotarse aquí automáticamente.
              </p>
            </div>
          ) : (
            waitlist.map(w => (
              <div key={w.id} className="glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-white">{w.clientName}</span>
                    {w.notified ? (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                        Notificado
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/30">
                        Pendiente
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#C7CFDF] mt-1">
                    Fecha deseada: <strong className="text-white">{w.desiredDate}</strong> · {w.serviceName}
                  </p>
                  <p className="text-[11px] text-[#8B93A7] flex items-center gap-1 mt-0.5">
                    <Phone className="w-3 h-3" /> {w.clientPhone}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    const ok = await sendInAppNotification({
                      type: 'waitlist_open',
                      title: `¡Se liberó un espacio en ${businessName}!`,
                      body: `Hay disponibilidad para ${w.serviceName || 'tu servicio'} el ${w.desiredDate}. Reserva antes de que se ocupe.`,
                      phone: w.clientPhone,
                      actionUrl: businessSlug ? `/?b=${encodeURIComponent(businessSlug)}` : '/?tab=inicio',
                    })
                    if (ok && !isDemoMode) await markWaitlistNotified(w.id)
                  }}
                  className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 transition cursor-pointer"
                >
                  <BellRing className="w-4 h-4" />
                  <span>Avisar espacio disponible</span>
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {receiptPreview && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setReceiptPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Comprobante de transferencia"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-xl glass-card rounded-2xl p-4 sm:p-5 space-y-3 shadow-2xl border border-white/15"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{receiptPreview.title}</p>
                {receiptPreview.subtitle && (
                  <p className="text-xs text-[#9AA3B8] mt-0.5 tabular-nums">{receiptPreview.subtitle}</p>
                )}
              </div>
              <button
                type="button"
                aria-label="Cerrar comprobante"
                onClick={() => setReceiptPreview(null)}
                className="p-1.5 rounded-lg btn-glass text-[#C7CFDF] hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-black/50 border border-white/10 p-2 flex items-center justify-center min-h-[180px]">
              {isImageReceipt(receiptPreview.url) ? (
                <img
                  src={receiptPreview.url}
                  alt={receiptPreview.title}
                  className="max-h-[75vh] w-auto object-contain rounded-xl"
                />
              ) : (
                <div className="py-8 px-4 text-center space-y-3">
                  <FileText className="w-10 h-10 text-[#D8B25A] mx-auto" />
                  <p className="text-xs text-[#C7CFDF]">
                    Este comprobante está en formato PDF. Ábrelo en una nueva pestaña para revisarlo completo.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
              <a
                href={receiptPreview.url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-xl btn-gold text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Abrir en nueva pestaña</span>
              </a>
              <button
                type="button"
                onClick={() => setReceiptPreview(null)}
                className="px-4 py-2 rounded-xl btn-glass text-[#C7CFDF] hover:text-white text-xs font-semibold cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingAction && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (!saving) {
              setPendingAction(null)
              setPendingReason('')
            }
          }}
          role="dialog"
          aria-modal="true"
          aria-label={pendingAction.title}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#111520] border border-white/15 shadow-2xl p-5 space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                pendingAction.tone === 'emerald'
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-400/35 text-rose-300'
              }`}>
                {pendingAction.tone === 'emerald' ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-bold text-white leading-snug">{pendingAction.title}</h3>
                <p className="text-xs text-[#C7CFDF] mt-1 leading-relaxed">{pendingAction.description}</p>
              </div>
            </div>

            <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3 space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-white truncate">{pendingAction.appt.clientName}</span>
                {pendingAction.appt.appointmentFolio && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-white/10 text-[#E8C875] border border-white/15 shrink-0">
                    {pendingAction.appt.appointmentFolio}
                  </span>
                )}
              </div>
              <p className="text-[#9AA3B8] truncate">{pendingAction.appt.serviceName}</p>
              <p className="text-[#C7CFDF] tabular-nums">
                {pendingAction.appt.appointmentDate} · {pendingAction.appt.timeSlot} hrs
              </p>
            </div>

            {pendingAction.allowReason && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-[#C7CFDF] block">
                  Motivo (opcional)
                </label>
                <input
                  type="text"
                  value={pendingReason}
                  onChange={e => setPendingReason(e.target.value)}
                  placeholder={`Ej. ${personality.clientSingular} pidió reagendar / imprevisto`}
                  className="w-full rounded-xl bg-black/40 border border-white/15 focus:border-[#D8B25A]/60 px-3 py-2 text-xs text-white placeholder-[#6B7488] outline-none"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setPendingAction(null)
                  setPendingReason('')
                }}
                className="w-full py-2.5 px-4 rounded-xl btn-glass text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Volver (no hacer cambios)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => { void executePendingAction() }}
                className={`w-full py-2.5 px-4 rounded-xl text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  pendingAction.tone === 'emerald'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{pendingAction.confirmLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showWalkInModal && walkInsEnabled && (
        <WalkInModal
          services={services}
          staff={staff}
          staffSingular={personality.staffSingular}
          saving={saving}
          onClose={() => setShowWalkInModal(false)}
          onSubmit={createWalkInAppointment}
        />
      )}

      {showContingencyModal && massContingencyEnabled && businessId && (
        <ContingencyModal
          businessId={businessId}
          dateStr={selectedDate || getTodayStr()}
          affectedCount={appointments.filter(
            a => a.appointmentDate === (selectedDate || getTodayStr()) && (a.status === 'confirmada' || a.status === 'en_curso')
          ).length}
          onClose={() => setShowContingencyModal(false)}
          onCompleted={(summary) => {
            setDemoNotice(summary)
            window.setTimeout(() => setDemoNotice(prev => (prev === summary ? null : prev)), 5000)
            void refetch()
          }}
        />
      )}
    </div>
  )
}
