import React, { useEffect, useMemo, useState } from 'react'
import { Ban, Check, ChevronLeft, ChevronRight, Loader2, Unlock, X } from 'lucide-react'
import type { B2BAppointment } from '../hooks/useManageAgenda'
import { DEFAULT_WORKING_HOURS, type BlockedSlot, type DayKey, type WorkingHours } from '../types'
import { getTodayStrLocal } from './AgendaCalendar'

const WEEKDAYS_MON = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]
const MONTHS_SHORT_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const DAY_KEYS_ORDER: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DAY_REASON_CHIPS = ['Día libre', 'Vacaciones', 'Día festivo', 'Capacitación', 'Personal']

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseDateStr(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y || 2026, (m || 1) - 1, d || 1)
}

function parseHHMM(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

function getDaySchedule(dateStr: string, workingHours?: WorkingHours) {
  const hours = workingHours || DEFAULT_WORKING_HOURS
  const key = DAY_KEYS_ORDER[parseDateStr(dateStr).getDay()]
  return hours[key] || DEFAULT_WORKING_HOURS[key]
}

function formatShortDayES(dateStr: string): string {
  const d = parseDateStr(dateStr)
  return `${d.getDate()} ${MONTHS_SHORT_ES[d.getMonth()]}`
}

interface MultiDayBlockCalendarProps {
  workingHours?: WorkingHours
  appointments: B2BAppointment[]
  blockedSlots: BlockedSlot[]
  selectedSpecialistId: string // 'all' or '' = whole business; UUID = specific specialist
  saving: boolean
  onBlockDays: (payload: {
    dates: string[]
    reason: string
    specialistId: string | null
  }) => Promise<boolean>
  onDeleteBlock: (blockId: string) => Promise<boolean>
}

export const MultiDayBlockCalendar: React.FC<MultiDayBlockCalendarProps> = ({
  workingHours,
  appointments,
  blockedSlots,
  selectedSpecialistId,
  saving,
  onBlockDays,
  onDeleteBlock,
}) => {
  const todayStr = getTodayStrLocal()
  const normalizedSpecFilter =
    selectedSpecialistId && selectedSpecialistId !== 'all' ? selectedSpecialistId : ''

  const [cursorMonth, setCursorMonth] = useState<{ year: number; month: number }>(() => {
    const d = parseDateStr(todayStr)
    return { year: d.getFullYear(), month: d.getMonth() }
  })
  const [selectedDates, setSelectedDates] = useState<string[]>([])
  const [reason, setReason] = useState<string>('Día libre')
  const [inspectedDay, setInspectedDay] = useState<{ dateStr: string; block: BlockedSlot } | null>(null)

  useEffect(() => {
    setSelectedDates([])
    setInspectedDay(null)
  }, [normalizedSpecFilter])

  const todayD = parseDateStr(todayStr)
  const maxMonthD = useMemo(() => {
    const d = new Date(todayD.getFullYear(), todayD.getMonth() + 12, 1)
    return d
  }, [todayStr])

  const canPrev =
    cursorMonth.year > todayD.getFullYear() ||
    (cursorMonth.year === todayD.getFullYear() && cursorMonth.month > todayD.getMonth())
  const canNext =
    cursorMonth.year < maxMonthD.getFullYear() ||
    (cursorMonth.year === maxMonthD.getFullYear() && cursorMonth.month < maxMonthD.getMonth())

  const weeks = useMemo(() => {
    const first = new Date(cursorMonth.year, cursorMonth.month, 1)
    const dow = first.getDay()
    const offset = dow === 0 ? 6 : dow - 1
    const start = new Date(cursorMonth.year, cursorMonth.month, 1 - offset)
    const out: Array<Array<{ dateStr: string; day: number; inMonth: boolean }>> = []
    for (let w = 0; w < 6; w++) {
      const row: Array<{ dateStr: string; day: number; inMonth: boolean }> = []
      for (let i = 0; i < 7; i++) {
        const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + i)
        row.push({
          dateStr: toDateStr(cur),
          day: cur.getDate(),
          inMonth: cur.getMonth() === cursorMonth.month,
        })
      }
      if (w === 5 && row.every(c => !c.inMonth)) break
      out.push(row)
    }
    return out
  }, [cursorMonth])

  const { apptCountByDate, fullDayBlockByDate, partialBlockByDate } = useMemo(() => {
    const appts = new Map<string, number>()
    for (const a of appointments) {
      if (a.status === 'cancelada' || a.status === 'no_show') continue
      if (normalizedSpecFilter && a.specialistId && a.specialistId !== normalizedSpecFilter) continue
      appts.set(a.appointmentDate, (appts.get(a.appointmentDate) || 0) + 1)
    }

    const full = new Map<string, BlockedSlot>()
    const partial = new Set<string>()
    for (const b of blockedSlots) {
      if (normalizedSpecFilter && b.specialistId && b.specialistId !== normalizedSpecFilter) continue
      const bStart = new Date(b.startAt).getTime()
      const bEnd = new Date(b.endAt).getTime()
      if (!Number.isFinite(bStart) || !Number.isFinite(bEnd)) continue

      const startD = new Date(bStart)
      const endD = new Date(bEnd)
      const cur = new Date(startD.getFullYear(), startD.getMonth(), startD.getDate() - 1)
      const last = new Date(endD.getFullYear(), endD.getMonth(), endD.getDate() + 1)
      let guard = 0
      while (cur <= last && guard < 35) {
        const ds = toDateStr(cur)
        const dayStartMs = new Date(`${ds}T00:00:00-06:00`).getTime()
        const dayEndMs = new Date(`${ds}T23:59:59.999-06:00`).getTime()
        if (bEnd > dayStartMs && bStart < dayEndMs) {
          const sched = getDaySchedule(ds, workingHours)
          const workStart = parseHHMM(sched.start)
          const workEnd = parseHHMM(sched.end)
          const relStart = Math.max(0, Math.floor((Math.max(bStart, dayStartMs) - dayStartMs) / 60000))
          const relEnd = Math.min(1440, Math.ceil((Math.min(bEnd, dayEndMs) - dayStartMs) / 60000))
          const isFull = (relStart === 0 && relEnd >= 1439) || (sched.active && relStart <= workStart && relEnd >= workEnd)
          if (isFull) {
            full.set(ds, b)
          } else {
            partial.add(ds)
          }
        }
        cur.setDate(cur.getDate() + 1)
        guard += 1
      }
    }

    return { apptCountByDate: appts, fullDayBlockByDate: full, partialBlockByDate: partial }
  }, [appointments, blockedSlots, normalizedSpecFilter, workingHours])

  const sortedSelectedDates = useMemo(() => [...selectedDates].sort(), [selectedDates])

  const toggleDate = (dateStr: string) => {
    setInspectedDay(null)
    setSelectedDates(prev =>
      prev.includes(dateStr) ? prev.filter(d => d !== dateStr) : [...prev, dateStr]
    )
  }

  const handleConfirmDays = async () => {
    if (sortedSelectedDates.length === 0) return
    const ok = await onBlockDays({
      dates: sortedSelectedDates,
      reason: reason.trim() || 'Día libre',
      specialistId: normalizedSpecFilter || null,
    })
    if (ok) {
      setSelectedDates([])
      setReason('Día libre')
    }
  }

  const handleOpenInspectedDay = async () => {
    if (!inspectedDay) return
    const ok = await onDeleteBlock(inspectedDay.block.id)
    if (ok) setInspectedDay(null)
  }

  return (
    <div className="space-y-3">
      <div className="glass-card rounded-2xl p-3.5 sm:p-5 space-y-3.5">
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!canPrev}
            onClick={() => {
              const next = new Date(cursorMonth.year, cursorMonth.month - 1, 1)
              setCursorMonth({ year: next.getFullYear(), month: next.getMonth() })
            }}
            aria-label="Mes anterior"
            className="w-9 h-9 rounded-xl btn-glass text-[#C7CFDF] hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="text-center">
            <h3 className="text-sm sm:text-base font-bold text-white">
              {MONTHS_ES[cursorMonth.month]} {cursorMonth.year}
            </h3>
            <p className="text-[11px] text-[#8B93A7]">
              Toca uno o varios días que quieras cerrar.
            </p>
          </div>

          <button
            type="button"
            disabled={!canNext}
            onClick={() => {
              const next = new Date(cursorMonth.year, cursorMonth.month + 1, 1)
              setCursorMonth({ year: next.getFullYear(), month: next.getMonth() })
            }}
            aria-label="Mes siguiente"
            className="w-9 h-9 rounded-xl btn-glass text-[#C7CFDF] hover:text-white flex items-center justify-center cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Weekday labels */}
        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS_MON.map(w => (
            <div key={w} className="text-[10px] font-bold uppercase tracking-wider text-[#7D93B2] py-1">
              {w}
            </div>
          ))}
        </div>

        {/* Calendar Grid */}
        <div className="space-y-1.5">
          {weeks.map((week, wIdx) => (
            <div key={wIdx} className="grid grid-cols-7 gap-1.5">
              {week.map(cell => {
                const isPast = cell.dateStr < todayStr
                const sched = getDaySchedule(cell.dateStr, workingHours)
                const isClosedWeekday = !sched.active
                const fullBlock = fullDayBlockByDate.get(cell.dateStr) || null
                const hasPartial = partialBlockByDate.has(cell.dateStr)
                const apptCount = apptCountByDate.get(cell.dateStr) || 0
                const isSelected = selectedDates.includes(cell.dateStr)
                const isToday = cell.dateStr === todayStr
                const isInspected = inspectedDay?.dateStr === cell.dateStr

                if (isPast || isClosedWeekday) {
                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      disabled
                      className="min-h-[52px] sm:min-h-[58px] rounded-xl border border-white/[0.06] bg-white/[0.03] opacity-40 flex flex-col items-center justify-center gap-0.5 cursor-not-allowed"
                    >
                      <span className="text-xs font-bold tabular-nums text-[#8B93A7]">
                        {cell.day}
                      </span>
                      {!isPast && isClosedWeekday && (
                        <span className="text-[9px] font-semibold text-[#8B93A7]">Cerr.</span>
                      )}
                    </button>
                  )
                }

                if (fullBlock) {
                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      onClick={() => {
                        setSelectedDates([])
                        setInspectedDay(prev =>
                          prev?.dateStr === cell.dateStr ? null : { dateStr: cell.dateStr, block: fullBlock }
                        )
                      }}
                      className={`min-h-[52px] sm:min-h-[58px] rounded-xl border px-1 py-1.5 flex flex-col items-center justify-between transition cursor-pointer ${
                        isInspected
                          ? 'bg-rose-500/30 border-rose-400 ring-1 ring-rose-400'
                          : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-400/40'
                      }`}
                    >
                      <span className="text-xs font-bold tabular-nums text-rose-200 leading-none">
                        {cell.day}
                      </span>
                      <Ban className="w-3.5 h-3.5 text-rose-400" />
                    </button>
                  )
                }

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => toggleDate(cell.dateStr)}
                    data-preserve-dark={isSelected ? true : undefined}
                    className={`min-h-[52px] sm:min-h-[58px] rounded-xl border px-1 py-1.5 flex flex-col items-center justify-between transition cursor-pointer ${
                      isSelected
                        ? 'bg-rose-500 text-white border-rose-400 shadow-md'
                        : isToday
                          ? 'bg-white/[0.06] text-white border-[#D8B25A]/65 hover:border-rose-400/60'
                          : cell.inMonth
                            ? 'bg-white/[0.03] text-white border-white/[0.08] hover:bg-white/[0.06] hover:border-rose-400/50'
                            : 'bg-transparent text-[#667085] border-white/[0.06] hover:bg-white/[0.03]'
                    }`}
                  >
                    <span className={`text-xs font-bold tabular-nums leading-none ${
                      isSelected ? 'text-white' : isToday ? 'text-[#F4D584]' : ''
                    }`}>
                      {cell.day}
                    </span>

                    <div className="flex items-center justify-center gap-1 min-h-[14px]">
                      {apptCount > 0 && (
                        <span
                          className={`px-1 rounded text-[9px] font-bold leading-[14px] tabular-nums ${
                            isSelected
                              ? 'bg-white/25 text-white'
                              : 'bg-[#D8B25A]/20 text-[#F4D584]'
                          }`}
                        >
                          {apptCount}
                        </span>
                      )}
                      {hasPartial && !isSelected && (
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 border-t border-white/[0.07] text-[10px] text-[#8B93A7]">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-sm bg-rose-500" />
            Por cerrar
          </span>
          <span className="flex items-center gap-1">
            <Ban className="w-3 h-3 text-rose-400" />
            Día cerrado (toca para abrir)
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#D8B25A]" />
            Con citas
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-rose-400" />
            Horas bloqueadas
          </span>
        </div>

        {/* Inspected Full-Day Block Bar */}
        {inspectedDay && (
          <div className="rounded-xl bg-rose-500/12 border border-rose-400/35 p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="text-xs font-bold text-rose-200 flex items-center gap-1.5">
                <Ban className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span>{formatShortDayES(inspectedDay.dateStr)} cerrado</span>
              </p>
              <p className="text-[11px] text-[#C7CFDF] mt-0.5 truncate">
                {inspectedDay.block.reason || 'Día completo bloqueado'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleOpenInspectedDay}
                data-preserve-dark
                className="px-3.5 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>Abrir este día</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectedDay(null)}
                aria-label="Cerrar"
                className="p-2 rounded-xl btn-glass text-[#8B93A7] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Sticky Bottom Bar for Multi-Day Selection */}
      {sortedSelectedDates.length > 0 && (
        <div className="sticky bottom-20 md:bottom-4 z-30 glass-card-gold border-rose-400/45 rounded-2xl p-3.5 shadow-2xl space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-bold text-white leading-snug">
              {sortedSelectedDates.length} {sortedSelectedDates.length === 1 ? 'día' : 'días'}:{' '}
              <span className="text-rose-200 font-semibold">
                {sortedSelectedDates.slice(0, 4).map(formatShortDayES).join(', ')}
                {sortedSelectedDates.length > 4 ? ` +${sortedSelectedDates.length - 4}` : ''}
              </span>
            </p>
            <button
              type="button"
              disabled={saving}
              onClick={() => setSelectedDates([])}
              className="text-[11px] font-semibold text-[#9AA3B8] hover:text-white shrink-0 cursor-pointer"
            >
              Limpiar
            </button>
          </div>

          <div className="scrollbar-none flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {DAY_REASON_CHIPS.map(chip => {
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
            onClick={handleConfirmDays}
            data-preserve-dark
            className="w-full py-3 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-lg transition cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            <span>
              {saving
                ? 'Cerrando días...'
                : `Cerrar ${sortedSelectedDates.length} ${sortedSelectedDates.length === 1 ? 'día' : 'días'}`}
            </span>
          </button>
        </div>
      )}
    </div>
  )
}
