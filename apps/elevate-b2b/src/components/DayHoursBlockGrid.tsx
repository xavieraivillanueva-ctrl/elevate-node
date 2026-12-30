import React, { useEffect, useMemo, useState } from 'react'
import { Ban, Check, Clock, Loader2, Plus, Unlock, User, X } from 'lucide-react'
import type { B2BAppointment } from '../hooks/useManageAgenda'
import type { StaffSpecialist } from '../hooks/useManageStaff'
import { DEFAULT_WORKING_HOURS, type BlockedSlot, type DayKey, type ExtraOpenSlot, type WorkingHours } from '../types'
import { formatReadableDateES } from './AgendaCalendar'

const DAY_KEYS_ORDER: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const REASON_CHIPS = ['No disponible', 'Comida', 'Personal', 'Cita externa', 'Descanso']

function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

function formatHHMM(totalMin: number): string {
  if (totalMin >= 1440) return '23:59'
  const clamped = Math.max(0, Math.floor(totalMin))
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function formatDurationES(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

function getDaySchedule(dateStr: string, workingHours?: WorkingHours) {
  const hours = workingHours || DEFAULT_WORKING_HOURS
  const [y, m, d] = dateStr.split('-').map(Number)
  const key = DAY_KEYS_ORDER[new Date(y || 2026, (m || 1) - 1, d || 1).getDay()]
  return hours[key] || DEFAULT_WORKING_HOURS[key]
}

function formatTimeMX(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('es-MX', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'America/Mexico_City',
    })
  } catch {
    return iso.slice(11, 16)
  }
}

interface MergedRange {
  startMin: number
  endMin: number
  startHHMM: string
  endHHMM: string
  durationMin: number
  times: string[]
}

function mergeContiguousSlots(times: string[]): MergedRange[] {
  if (times.length === 0) return []
  const mins = Array.from(new Set(times.map(parseHHMM))).sort((a, b) => a - b)
  const groups: Array<{ startMin: number; endMin: number; times: string[] }> = []
  for (const m of mins) {
    const label = formatHHMM(m)
    const prev = groups[groups.length - 1]
    if (prev && m === prev.endMin) {
      prev.endMin = m + 30
      prev.times.push(label)
    } else {
      groups.push({ startMin: m, endMin: m + 30, times: [label] })
    }
  }
  return groups.map(g => ({
    startMin: g.startMin,
    endMin: g.endMin,
    startHHMM: formatHHMM(g.startMin),
    endHHMM: g.endMin >= 1440 ? '23:59' : formatHHMM(g.endMin),
    durationMin: g.endMin - g.startMin,
    times: g.times,
  }))
}

interface DayHoursBlockGridProps {
  dateStr: string
  workingHours?: WorkingHours
  appointments: B2BAppointment[]
  blockedSlots: BlockedSlot[]
  extraOpenSlots?: ExtraOpenSlot[]
  staff: StaffSpecialist[]
  selectedSpecialistId: string // 'all' or '' = whole business; UUID = specific specialist
  venueNoun: string
  saving: boolean
  onBlockRanges: (payload: {
    ranges: Array<{ startHHMM: string; endHHMM: string }>
    reason: string
    specialistId: string | null
  }) => Promise<boolean>
  onBlockFullDay: (dateStr: string, specialistId: string | null) => Promise<boolean>
  onDeleteBlock: (blockId: string) => Promise<boolean>
  onCreateExtraOpenSlot?: (payload: {
    slotDate: string
    startTime: string
    endTime: string
    specialistId: string | null
    note?: string
  }) => Promise<boolean>
  onDeleteExtraOpenSlot?: (slotId: string) => Promise<boolean>
  onOpenAllBlocksTab?: () => void
}

type SlotStatus = 'free' | 'booked' | 'blocked'

interface DaySlotItem {
  time: string
  startMin: number
  endMin: number
  status: SlotStatus
  isExtra?: boolean
  appointment?: B2BAppointment
  block?: BlockedSlot
}

const EXTRA_PRESETS = [
  { label: 'Temprano (08:00–10:00)', start: '08:00', end: '10:00' },
  { label: 'Noche (19:00–21:00)', start: '19:00', end: '21:00' },
  { label: 'Especial (10:00–14:00)', start: '10:00', end: '14:00' },
]

export const DayHoursBlockGrid: React.FC<DayHoursBlockGridProps> = ({
  dateStr,
  workingHours,
  appointments,
  blockedSlots,
  extraOpenSlots = [],
  staff,
  selectedSpecialistId,
  venueNoun,
  saving,
  onBlockRanges,
  onBlockFullDay,
  onDeleteBlock,
  onCreateExtraOpenSlot,
  onDeleteExtraOpenSlot,
  onOpenAllBlocksTab,
}) => {
  const normalizedSpecFilter =
    selectedSpecialistId && selectedSpecialistId !== 'all' ? selectedSpecialistId : ''

  const [selectedTimes, setSelectedTimes] = useState<string[]>([])
  const [reason, setReason] = useState<string>('No disponible')
  const [showExtraForm, setShowExtraForm] = useState(false)
  const [extraStart, setExtraStart] = useState('19:00')
  const [extraEnd, setExtraEnd] = useState('21:00')
  const [extraNote, setExtraNote] = useState('')
  const [extraError, setExtraError] = useState<string | null>(null)

  const dayExtraSlots = useMemo(() => {
    return extraOpenSlots.filter(e => {
      if (e.slotDate !== dateStr) return false
      if (normalizedSpecFilter && e.specialistId && e.specialistId !== normalizedSpecFilter) return false
      return true
    })
  }, [extraOpenSlots, dateStr, normalizedSpecFilter])

  const handleSaveExtraSlot = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!onCreateExtraOpenSlot) return
    if (!extraStart || !extraEnd || extraEnd <= extraStart) {
      setExtraError('La hora de término debe ser posterior a la de inicio.')
      return
    }
    setExtraError(null)
    const ok = await onCreateExtraOpenSlot({
      slotDate: dateStr,
      startTime: extraStart,
      endTime: extraEnd,
      specialistId: normalizedSpecFilter || null,
      note: extraNote.trim() || undefined,
    })
    if (ok) {
      setExtraNote('')
      setShowExtraForm(false)
    }
  }

  useEffect(() => {
    setSelectedTimes([])
  }, [dateStr, normalizedSpecFilter])

  const sched = useMemo(() => getDaySchedule(dateStr, workingHours), [dateStr, workingHours])

  const dayBounds = useMemo(() => {
    const startMs = new Date(`${dateStr}T00:00:00-06:00`).getTime()
    const endMs = new Date(`${dateStr}T23:59:59.999-06:00`).getTime()
    return { startMs, endMs }
  }, [dateStr])

  const dayBlocks = useMemo(() => {
    return blockedSlots.filter(b => {
      if (normalizedSpecFilter && b.specialistId && b.specialistId !== normalizedSpecFilter) {
        return false
      }
      const bStart = new Date(b.startAt).getTime()
      const bEnd = new Date(b.endAt).getTime()
      return Number.isFinite(bStart) && Number.isFinite(bEnd) && bEnd > dayBounds.startMs && bStart < dayBounds.endMs
    })
  }, [blockedSlots, normalizedSpecFilter, dayBounds])

  const fullDayBlock = useMemo(() => {
    const workStartMin = parseHHMM(sched.start)
    const workEndMin = parseHHMM(sched.end)
    return dayBlocks.find(b => {
      const bStart = new Date(b.startAt).getTime()
      const bEnd = new Date(b.endAt).getTime()
      const relStart = Math.max(0, Math.floor((Math.max(bStart, dayBounds.startMs) - dayBounds.startMs) / 60000))
      const relEnd = Math.min(1440, Math.ceil((Math.min(bEnd, dayBounds.endMs) - dayBounds.startMs) / 60000))
      return (relStart === 0 && relEnd >= 1439) || (sched.active && relStart <= workStartMin && relEnd >= workEndMin)
    }) || null
  }, [dayBlocks, dayBounds, sched])

  const dayAppointments = useMemo(() => {
    return appointments.filter(a => {
      if (a.appointmentDate !== dateStr) return false
      if (a.status === 'cancelada' || a.status === 'no_show') return false
      if (normalizedSpecFilter && a.specialistId && a.specialistId !== normalizedSpecFilter) {
        return false
      }
      return true
    })
  }, [appointments, dateStr, normalizedSpecFilter])

  const slots = useMemo<DaySlotItem[]>(() => {
    if (!sched.active) return []
    const startMin = parseHHMM(sched.start)
    const endMin = parseHHMM(sched.end)

    const blockIntervals = dayBlocks.map(b => {
      const bStart = new Date(b.startAt).getTime()
      const bEnd = new Date(b.endAt).getTime()
      const relStart = Math.max(0, Math.floor((Math.max(bStart, dayBounds.startMs) - dayBounds.startMs) / 60000))
      const relEnd = Math.min(1440, Math.ceil((Math.min(bEnd, dayBounds.endMs) - dayBounds.startMs) / 60000))
      return { start: relStart, end: relEnd, block: b }
    })

    const apptIntervals = dayAppointments.map(a => {
      const sMin = parseHHMM(String(a.timeSlot || '00:00').slice(0, 5))
      const duration = Math.max(15, Number(a.serviceDurationMinutes ?? 45))
      const buffer = Math.max(0, Number(a.serviceBufferMinutes ?? 10))
      return { start: sMin, end: sMin + duration + buffer, appointment: a }
    })

    const out: DaySlotItem[] = []
    for (let t = startMin; t + 30 <= endMin; t += 30) {
      const slotEnd = t + 30
      const apptMatch = apptIntervals.find(iv => t < iv.end && iv.start < slotEnd)
      if (apptMatch) {
        out.push({
          time: formatHHMM(t),
          startMin: t,
          endMin: slotEnd,
          status: 'booked',
          appointment: apptMatch.appointment,
        })
        continue
      }
      const blockMatch = blockIntervals.find(iv => t < iv.end && iv.start < slotEnd)
      if (blockMatch) {
        out.push({
          time: formatHHMM(t),
          startMin: t,
          endMin: slotEnd,
          status: 'blocked',
          block: blockMatch.block,
        })
        continue
      }
      out.push({
        time: formatHHMM(t),
        startMin: t,
        endMin: slotEnd,
        status: 'free',
      })
    }
    return out
  }, [sched, dayBlocks, dayAppointments, dayBounds])

  const selectedSet = useMemo(() => new Set(selectedTimes), [selectedTimes])
  const mergedRanges = useMemo(() => mergeContiguousSlots(selectedTimes), [selectedTimes])
  const rangeByStartTime = useMemo(() => {
    const map = new Map<string, MergedRange>()
    for (const r of mergedRanges) {
      map.set(r.startHHMM, r)
    }
    return map
  }, [mergedRanges])

  const totalSelectedMinutes = useMemo(
    () => mergedRanges.reduce((acc, r) => acc + r.durationMin, 0),
    [mergedRanges]
  )

  const specialistNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const sp of staff) map.set(sp.id, sp.name)
    return map
  }, [staff])

  const resolveScopeLabel = (specId?: string | null) => {
    if (!specId) return `Todo el ${venueNoun}`
    return specialistNameById.get(specId) || 'Especialista asignado'
  }

  const toggleFreeSlot = (time: string) => {
    setSelectedTimes(prev =>
      prev.includes(time) ? prev.filter(t => t !== time) : [...prev, time]
    )
  }

  const clearRange = (timesToRemove: string[]) => {
    const removeSet = new Set(timesToRemove)
    setSelectedTimes(prev => prev.filter(t => !removeSet.has(t)))
  }

  const extendDown = (nextTime: string) => {
    setSelectedTimes(prev => (prev.includes(nextTime) ? prev : [...prev, nextTime]))
  }

  const handleConfirmBlock = async () => {
    if (mergedRanges.length === 0) return
    const ok = await onBlockRanges({
      ranges: mergedRanges.map(r => ({ startHHMM: r.startHHMM, endHHMM: r.endHHMM })),
      reason: reason.trim() || 'No disponible',
      specialistId: normalizedSpecFilter || null,
    })
    if (ok) {
      setSelectedTimes([])
      setReason('No disponible')
    }
  }

  const handleToggleFullDay = async () => {
    if (fullDayBlock) {
      await onDeleteBlock(fullDayBlock.id)
    } else {
      setSelectedTimes([])
      await onBlockFullDay(dateStr, normalizedSpecFilter || null)
    }
  }

  const getSlotGroupKey = (slot?: DaySlotItem): string | null => {
    if (!slot) return null
    if (slot.status === 'booked' && slot.appointment) return `booked:${slot.appointment.id}`
    if (slot.status === 'blocked' && slot.block) return `blocked:${slot.block.id}`
    if (slot.status === 'free' && selectedSet.has(slot.time)) return 'selected'
    return null
  }

  return (
    <div className="space-y-3">
      <div className="glass-card rounded-2xl p-3.5 sm:p-5 space-y-3.5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-[#D8B25A] shrink-0" />
                <span>{formatReadableDateES(dateStr)}</span>
              </h3>
              {sched.active ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/[0.06] text-[#C7CFDF] border border-white/10 tabular-nums">
                  {sched.start} – {sched.end}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/[0.06] text-[#9AA3B8] border border-white/10">
                  Día cerrado
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#8B93A7]">
              Toca las horas en las que no atenderás · estilo Google Calendar.
            </p>
            <p className="text-[10px] text-[#7D93B2]">
              Al bloquear una franja, también se ocultan inicios previos donde un servicio largo no alcance a terminar antes del bloqueo.
            </p>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {fullDayBlock ? (
              <button
                type="button"
                disabled={saving}
                onClick={handleToggleFullDay}
                data-preserve-dark
                className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>Día cerrado · Abrir</span>
              </button>
            ) : sched.active ? (
              <button
                type="button"
                disabled={saving}
                onClick={handleToggleFullDay}
                className="px-3 py-1.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 border border-rose-400/35 text-rose-300 text-[11px] font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Cerrar todo el día</span>
              </button>
            ) : null}

            {onOpenAllBlocksTab && (
              <button
                type="button"
                onClick={onOpenAllBlocksTab}
                className="px-2.5 py-1.5 rounded-xl btn-glass text-[#E8C875] text-[11px] font-semibold cursor-pointer"
              >
                Días / Bloqueos
              </button>
            )}
          </div>
        </div>

        {/* Closed-Day Notice */}
        {!sched.active ? (
          <div className="space-y-2.5">
            <div className="glass-subcard rounded-xl p-5 text-center space-y-1">
              <p className="text-xs font-bold text-white">Día cerrado según horario laboral</p>
              <p className="text-[11px] text-[#8B93A7]">
                No se muestran horas al público en esta fecha.
              </p>
            </div>
            {dayBlocks.length > 0 && (
              <div className="space-y-2">
                {dayBlocks.map(b => (
                  <div
                    key={b.id}
                    className="rounded-xl bg-rose-500/12 border-l-[3px] border-l-rose-500 border-y border-r border-rose-400/35 p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-rose-200 truncate">
                        {b.reason || 'No disponible'}
                      </p>
                      <p className="text-[11px] text-rose-200/80 tabular-nums">
                        {formatTimeMX(b.startAt)} – {formatTimeMX(b.endAt)} · {resolveScopeLabel(b.specialistId)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => onDeleteBlock(b.id)}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <Unlock className="w-3 h-3" />
                      <span>Liberar</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* Google Calendar Vertical Touch Timeline */
          <div className="pt-1">
            {slots.map((slot, idx) => {
              const isHourMark = slot.time.endsWith(':00')
              const groupKey = getSlotGroupKey(slot)
              const prevKey = getSlotGroupKey(slots[idx - 1])
              const nextKey = getSlotGroupKey(slots[idx + 1])
              const isGroupStart = groupKey !== null && groupKey !== prevKey
              const isGroupEnd = groupKey !== null && groupKey !== nextKey

              const nextSlot = slots[idx + 1]
              const canExtendDown = Boolean(
                isGroupEnd &&
                groupKey === 'selected' &&
                nextSlot &&
                nextSlot.status === 'free' &&
                !selectedSet.has(nextSlot.time)
              )

              const cardRoundClass =
                isGroupStart && isGroupEnd
                  ? 'rounded-xl'
                  : isGroupStart
                    ? 'rounded-t-xl border-b-0'
                    : isGroupEnd
                      ? 'rounded-b-xl border-t-0'
                      : 'rounded-none border-t-0 border-b-0'

              const dividerClass = isHourMark
                ? 'border-t border-white/[0.08]'
                : 'border-t border-dashed border-white/[0.06]'

              return (
                <div key={slot.time} className="flex items-stretch min-h-[48px]">
                  {/* Left Time Gutter */}
                  <div className="w-14 sm:w-16 shrink-0 pr-2.5 text-right select-none flex flex-col justify-start pt-0.5">
                    {isHourMark ? (
                      <span className="text-[11px] font-bold tabular-nums text-[#C7CFDF] -mt-2 leading-none">
                        {slot.time}
                      </span>
                    ) : (
                      <span className="text-[10px] tabular-nums text-[#667085] -mt-1.5 leading-none">
                        :30
                      </span>
                    )}
                  </div>

                  {/* Right Interactive Lane */}
                  <div className={`flex-1 min-w-0 relative ${groupKey === null || isGroupStart ? dividerClass : ''} py-0.5`}>
                    {slot.status === 'booked' && slot.appointment && (
                      <div
                        title={`${slot.appointment.clientName} · ${slot.appointment.serviceName}`}
                        className={`h-full min-h-[44px] w-full bg-[#D8B25A]/15 border-l-[3px] border-l-[#D8B25A] border-y border-r border-[#D8B25A]/35 px-3 flex items-center justify-between gap-2 ${cardRoundClass}`}
                      >
                        {isGroupStart ? (
                          <>
                            <div className="min-w-0 py-1">
                              <p className="text-xs font-bold text-[#F4D584] truncate leading-tight">
                                {slot.appointment.clientName}
                              </p>
                              <p className="text-[11px] text-[#C7CFDF] truncate leading-tight mt-0.5">
                                {slot.appointment.serviceName}
                              </p>
                            </div>
                            <span className="text-[10px] font-bold text-[#E8C875] tabular-nums shrink-0 px-2 py-0.5 rounded-full bg-[#D8B25A]/15 border border-[#D8B25A]/30">
                              {slot.appointment.timeSlot.slice(0, 5)}
                            </span>
                          </>
                        ) : (
                          <span className="text-[10px] text-[#D8B25A]/70 font-medium truncate">
                            Cita en curso
                          </span>
                        )}
                      </div>
                    )}

                    {slot.status === 'blocked' && slot.block && (
                      <div
                        className={`h-full min-h-[44px] w-full bg-rose-500/15 border-l-[3px] border-l-rose-500 border-y border-r border-rose-400/35 px-3 flex items-center justify-between gap-2 ${cardRoundClass}`}
                      >
                        {isGroupStart ? (
                          <>
                            <div className="min-w-0 py-1">
                              <p className="text-xs font-bold text-rose-200 flex items-center gap-1.5 truncate leading-tight">
                                <Ban className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                <span className="truncate">{slot.block.reason || 'No disponible'}</span>
                              </p>
                              <p className="text-[11px] text-rose-200/80 tabular-nums mt-0.5 flex items-center gap-2 flex-wrap">
                                <span>
                                  {formatTimeMX(slot.block.startAt)} – {formatTimeMX(slot.block.endAt)}
                                </span>
                                {staff.length > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] opacity-90">
                                    <User className="w-2.5 h-2.5" />
                                    {resolveScopeLabel(slot.block.specialistId)}
                                  </span>
                                )}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => onDeleteBlock(slot.block!.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 text-[11px] font-bold flex items-center gap-1 shrink-0 transition cursor-pointer disabled:opacity-50"
                            >
                              <Unlock className="w-3 h-3" />
                              <span>Liberar</span>
                            </button>
                          </>
                        ) : (
                          <span className="text-[10px] text-rose-300/70 font-medium truncate">
                            Bloqueado
                          </span>
                        )}
                      </div>
                    )}

                    {slot.status === 'free' && selectedSet.has(slot.time) && (
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => toggleFreeSlot(slot.time)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            toggleFreeSlot(slot.time)
                          }
                        }}
                        className={`relative h-full min-h-[44px] w-full bg-rose-500/22 border-l-[3px] border-l-rose-400 border-y border-r border-rose-400/45 px-3 flex items-center justify-between gap-2 transition cursor-pointer select-none ${cardRoundClass}`}
                      >
                        {isGroupStart ? (() => {
                          const rng = rangeByStartTime.get(slot.time)
                          return (
                            <>
                              <div className="min-w-0 py-1">
                                <p className="text-xs font-bold text-rose-100 tabular-nums leading-tight">
                                  {rng ? `${rng.startHHMM} – ${rng.endHHMM}` : slot.time}
                                </p>
                                <p className="text-[10px] font-semibold text-rose-200/85 mt-0.5">
                                  {rng ? formatDurationES(rng.durationMin) : '30 min'} · Por bloquear
                                </p>
                              </div>
                              <button
                                type="button"
                                aria-label="Quitar rango"
                                onClick={e => {
                                  e.stopPropagation()
                                  if (rng) clearRange(rng.times)
                                }}
                                className="w-7 h-7 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 text-rose-100 flex items-center justify-center shrink-0 cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )
                        })() : (
                          <span className="text-[10px] text-rose-200/75 font-medium">
                            Toca para quitar {slot.time}
                          </span>
                        )}

                        {canExtendDown && nextSlot && (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation()
                              extendDown(nextSlot.time)
                            }}
                            data-preserve-dark
                            className="absolute -bottom-3 right-2.5 z-10 px-2.5 py-0.5 rounded-full bg-rose-500 hover:bg-rose-600 text-white text-[10px] font-bold shadow-md flex items-center gap-0.5 cursor-pointer"
                          >
                            <Plus className="w-2.5 h-2.5" />
                            <span>30 min</span>
                          </button>
                        )}
                      </div>
                    )}

                    {slot.status === 'free' && !selectedSet.has(slot.time) && (
                      <button
                        type="button"
                        onClick={() => toggleFreeSlot(slot.time)}
                        aria-label={`Bloquear ${slot.time}`}
                        className="h-full min-h-[44px] w-full rounded-xl px-3 flex items-center justify-end hover:bg-white/[0.04] active:bg-rose-500/12 transition cursor-pointer"
                      >
                        {isHourMark && (
                          <span className="text-[10px] font-medium text-[#667085] select-none">
                            Disponible
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Horarios extra / fuera de lo establecido */}
      {onCreateExtraOpenSlot && (
        <div className="glass-card rounded-2xl p-3.5 sm:p-4 space-y-3 border border-emerald-400/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-emerald-300 shrink-0" />
                <span>Horarios fuera de lo establecido</span>
              </h4>
              <p className="text-[11px] text-[#9AA3B8] mt-0.5">
                Abre una franja especial en esta fecha (incluso en días cerrados) para que tus clientas puedan agendar.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowExtraForm(v => !v)
                setExtraError(null)
              }}
              className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showExtraForm ? 'Cerrar' : 'Abrir horario extra'}</span>
            </button>
          </div>

          {dayExtraSlots.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {dayExtraSlots.map(slot => (
                <div
                  key={slot.id}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-[11px] text-emerald-100 tabular-nums"
                >
                  <span className="font-bold">{slot.startTime} – {slot.endTime}</span>
                  <span className="text-emerald-200/80 text-[10px]">
                    · {resolveScopeLabel(slot.specialistId)}
                    {slot.note ? ` · ${slot.note}` : ''}
                  </span>
                  {onDeleteExtraOpenSlot && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => onDeleteExtraOpenSlot(slot.id)}
                      className="p-0.5 rounded-md hover:bg-rose-500/25 text-emerald-200 hover:text-rose-200 cursor-pointer"
                      aria-label={`Quitar horario extra ${slot.startTime} a ${slot.endTime}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {showExtraForm && (
            <form onSubmit={handleSaveExtraSlot} className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {EXTRA_PRESETS.map(p => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setExtraStart(p.start)
                      setExtraEnd(p.end)
                      setExtraError(null)
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-emerald-500/15 border border-white/10 text-[10px] font-semibold text-[#C7CFDF] hover:text-emerald-200 cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="text-[10px] text-[#9AA3B8] block mb-1">Inicio</label>
                  <input
                    type="time"
                    value={extraStart}
                    onChange={e => setExtraStart(e.target.value)}
                    className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#9AA3B8] block mb-1">Fin</label>
                  <input
                    type="time"
                    value={extraEnd}
                    onChange={e => setExtraEnd(e.target.value)}
                    className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>
                <div className="col-span-2">
                  <label className="text-[10px] text-[#9AA3B8] block mb-1">Nota (opcional)</label>
                  <input
                    type="text"
                    value={extraNote}
                    onChange={e => setExtraNote(e.target.value)}
                    placeholder="Ej. Apertura especial / VIP"
                    className="w-full glass-input rounded-lg px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
              {extraError && <p className="text-[11px] text-rose-300 font-medium">{extraError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowExtraForm(false)}
                  className="px-3 py-1.5 rounded-lg btn-glass text-[11px] font-semibold text-[#9AA3B8] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Guardar horario extra'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Sticky Bottom Confirmation Bar */}
      {selectedTimes.length > 0 && (
        <div className="sticky bottom-20 md:bottom-4 z-30 glass-card-gold border-rose-400/45 rounded-2xl p-3.5 shadow-2xl space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {mergedRanges.map(r => (
                  <span
                    key={`${r.startHHMM}-${r.endHHMM}`}
                    className="px-2 py-0.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-rose-200 text-[11px] font-bold tabular-nums"
                  >
                    {r.startHHMM} – {r.endHHMM}
                  </span>
                ))}
                <span className="text-[11px] font-semibold text-[#C7CFDF]">
                  · {formatDurationES(totalSelectedMinutes)}
                </span>
              </div>
              <p className="text-[10px] text-[#8B93A7] mt-1">
                {staff.length > 0 ? `Alcance: ${resolveScopeLabel(normalizedSpecFilter || null)}` : 'Se ocultará de tu agenda pública'}
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => setSelectedTimes([])}
              className="text-[11px] font-semibold text-[#9AA3B8] hover:text-white shrink-0 cursor-pointer px-1.5 py-0.5"
            >
              Limpiar
            </button>
          </div>

          <div className="scrollbar-none flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {REASON_CHIPS.map(chip => {
              const active = reason === chip
              return (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setReason(chip)}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 transition cursor-pointer ${
                    active
                      ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A]'
                      : 'bg-white/[0.04] text-[#C7CFDF] border-white/10 hover:border-[#D8B25A]/50'
                  }`}
                >
                  {chip}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleConfirmBlock}
            data-preserve-dark
            className="w-full py-3 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-lg transition cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            <span>
              {saving
                ? 'Bloqueando...'
                : mergedRanges.length === 1
                  ? `Bloquear ${mergedRanges[0].startHHMM} – ${mergedRanges[0].endHHMM}`
                  : `Bloquear ${mergedRanges.length} rangos (${formatDurationES(totalSelectedMinutes)})`}
            </span>
          </button>
        </div>
      )}
    </div>
  )
}
