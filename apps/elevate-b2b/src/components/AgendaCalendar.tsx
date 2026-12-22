import React, { useMemo, useState, useEffect } from 'react'
import { ChevronLeft, ChevronRight, CalendarDays, LayoutGrid } from 'lucide-react'
import type { B2BAppointment } from '../hooks/useManageAgenda'
import { DEFAULT_WORKING_HOURS, type BlockedSlot, type DayKey, type WorkingHours } from '../types'

const WEEKDAYS_MON = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]
const MONTHS_SHORT_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const DAY_KEYS_ORDER: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

export type CalendarViewMode = 'mes' | 'semana'
export type AgendaDateScope = 'dia' | 'semana' | 'mes' | 'todas'

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseDateStr(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y || 2026, (m || 1) - 1, d || 1)
}

export function getTodayStrLocal(): string {
  return toDateStr(new Date())
}

/** Returns Monday–Sunday bounds (YYYY-MM-DD) for the week containing dateStr. */
export function getWeekBounds(dateStr: string): { start: string; end: string; days: string[] } {
  const d = parseDateStr(dateStr)
  const day = d.getDay() // 0 Sun .. 6 Sat
  const diffToMon = day === 0 ? -6 : 1 - day
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMon)
  const days: string[] = []
  for (let i = 0; i < 7; i++) {
    const cur = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)
    days.push(toDateStr(cur))
  }
  return { start: days[0], end: days[6], days }
}

export function formatReadableDateES(dateStr: string): string {
  const d = parseDateStr(dateStr)
  const weekday = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d.getDay()]
  return `${weekday} ${d.getDate()} de ${MONTHS_SHORT_ES[d.getMonth()]}`
}

export function formatWeekRangeES(dateStr: string): string {
  const { start, end } = getWeekBounds(dateStr)
  const s = parseDateStr(start)
  const e = parseDateStr(end)
  if (s.getMonth() === e.getMonth()) {
    return `Semana del ${s.getDate()} al ${e.getDate()} de ${MONTHS_SHORT_ES[s.getMonth()]}`
  }
  return `Semana del ${s.getDate()} ${MONTHS_SHORT_ES[s.getMonth()]} al ${e.getDate()} ${MONTHS_SHORT_ES[e.getMonth()]}`
}

export function formatMonthTitleES(dateStr: string): string {
  const d = parseDateStr(dateStr)
  return `${MONTHS_ES[d.getMonth()]} ${d.getFullYear()}`
}

function isWorkingDay(dateStr: string, workingHours?: WorkingHours): boolean {
  const hours = workingHours || DEFAULT_WORKING_HOURS
  const key = DAY_KEYS_ORDER[parseDateStr(dateStr).getDay()]
  return (hours[key] || DEFAULT_WORKING_HOURS[key]).active
}

interface DayStats {
  active: B2BAppointment[]
  pendingSpei: number
  hasInProgress: boolean
  hasCompleted: boolean
  hasConfirmed: boolean
  blockedCount: number
}

interface AgendaCalendarProps {
  appointments: B2BAppointment[]
  blockedSlots: BlockedSlot[]
  workingHours?: WorkingHours
  selectedDate: string
  viewMode: CalendarViewMode
  dateScope: AgendaDateScope
  onSelectDate: (dateStr: string) => void
  onViewModeChange: (mode: CalendarViewMode) => void
  onScopeChange: (scope: AgendaDateScope) => void
}

export const AgendaCalendar: React.FC<AgendaCalendarProps> = ({
  appointments,
  blockedSlots,
  workingHours,
  selectedDate,
  viewMode,
  dateScope,
  onSelectDate,
  onViewModeChange,
  onScopeChange,
}) => {
  const todayStr = getTodayStrLocal()
  const [cursorMonth, setCursorMonth] = useState<{ year: number; month: number }>(() => {
    const d = parseDateStr(selectedDate)
    return { year: d.getFullYear(), month: d.getMonth() }
  })

  useEffect(() => {
    const d = parseDateStr(selectedDate)
    setCursorMonth(prev =>
      prev.year === d.getFullYear() && prev.month === d.getMonth()
        ? prev
        : { year: d.getFullYear(), month: d.getMonth() }
    )
  }, [selectedDate])

  const dayStatsMap = useMemo(() => {
    const map = new Map<string, DayStats>()
    const ensure = (ds: string): DayStats => {
      let s = map.get(ds)
      if (!s) {
        s = { active: [], pendingSpei: 0, hasInProgress: false, hasCompleted: false, hasConfirmed: false, blockedCount: 0 }
        map.set(ds, s)
      }
      return s
    }

    for (const appt of appointments) {
      if (appt.status === 'cancelada' || appt.status === 'no_show') continue
      const s = ensure(appt.appointmentDate)
      s.active.push(appt)
      if (appt.paymentStatus === 'pending_spei' && appt.status === 'confirmada') s.pendingSpei += 1
      if (appt.status === 'en_curso') s.hasInProgress = true
      else if (appt.status === 'completada') s.hasCompleted = true
      else s.hasConfirmed = true
    }

    for (const blk of blockedSlots) {
      const start = new Date(blk.startAt)
      const end = new Date(blk.endAt)
      if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) continue
      const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate())
      const last = new Date(end.getFullYear(), end.getMonth(), end.getDate())
      let guard = 0
      while (cur <= last && guard < 31) {
        ensure(toDateStr(cur)).blockedCount += 1
        cur.setDate(cur.getDate() + 1)
        guard += 1
      }
    }

    return map
  }, [appointments, blockedSlots])

  const activeWeekBounds = useMemo(() => getWeekBounds(selectedDate), [selectedDate])

  const monthWeeks = useMemo(() => {
    const firstOfMonth = new Date(cursorMonth.year, cursorMonth.month, 1)
    const dow = firstOfMonth.getDay() // 0 Sun..6 Sat
    const offset = dow === 0 ? 6 : dow - 1 // Monday first
    const start = new Date(cursorMonth.year, cursorMonth.month, 1 - offset)
    const weeks: Array<Array<{ dateStr: string; day: number; inMonth: boolean }>> = []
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
      // Skip 6th row if completely in next month
      if (w === 5 && row.every(c => !c.inMonth)) break
      weeks.push(row)
    }
    return weeks
  }, [cursorMonth])

  const shiftMonth = (delta: number) => {
    const next = new Date(cursorMonth.year, cursorMonth.month + delta, 1)
    setCursorMonth({ year: next.getFullYear(), month: next.getMonth() })
    if (dateScope === 'mes') {
      onSelectDate(toDateStr(next))
    }
  }

  const shiftWeek = (delta: number) => {
    const d = parseDateStr(selectedDate)
    d.setDate(d.getDate() + delta * 7)
    onSelectDate(toDateStr(d))
  }

  const goToday = () => {
    const d = parseDateStr(todayStr)
    setCursorMonth({ year: d.getFullYear(), month: d.getMonth() })
    onSelectDate(todayStr)
    onScopeChange('dia')
  }

  return (
    <div className="glass-card rounded-2xl p-3.5 sm:p-5 space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => (viewMode === 'mes' ? shiftMonth(-1) : shiftWeek(-1))}
            className="w-8 h-8 rounded-xl btn-glass text-[#C7CFDF] hover:text-white flex items-center justify-center cursor-pointer"
            aria-label={viewMode === 'mes' ? 'Mes anterior' : 'Semana anterior'}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <h3 className="text-sm sm:text-base font-bold text-white min-w-[140px] sm:min-w-[170px] text-center">
            {viewMode === 'mes'
              ? `${MONTHS_ES[cursorMonth.month]} ${cursorMonth.year}`
              : formatWeekRangeES(selectedDate)}
          </h3>
          <button
            type="button"
            onClick={() => (viewMode === 'mes' ? shiftMonth(1) : shiftWeek(1))}
            className="w-8 h-8 rounded-xl btn-glass text-[#C7CFDF] hover:text-white flex items-center justify-center cursor-pointer"
            aria-label={viewMode === 'mes' ? 'Mes siguiente' : 'Semana siguiente'}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="ml-1 px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-[#E8C875] cursor-pointer"
          >
            Hoy
          </button>
        </div>

        {/* Toggle Mes / Semana */}
        <div className="flex items-center gap-1 p-1 rounded-xl glass-subcard">
          <button
            type="button"
            onClick={() => onViewModeChange('mes')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer ${
              viewMode === 'mes' ? 'bg-[#D8B25A] text-[#0B0C10]' : 'text-[#9AA3B8] hover:text-white'
            }`}
          >
            <LayoutGrid className="w-3 h-3" />
            <span>Mes</span>
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange('semana')}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer ${
              viewMode === 'semana' ? 'bg-[#D8B25A] text-[#0B0C10]' : 'text-[#9AA3B8] hover:text-white'
            }`}
          >
            <CalendarDays className="w-3 h-3" />
            <span>Semana</span>
          </button>
        </div>
      </div>

      {/* Month View */}
      {viewMode === 'mes' ? (
        <div className="space-y-1.5">
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAYS_MON.map(day => (
              <div key={day} className="text-[10px] font-bold uppercase tracking-wider text-[#7D93B2] py-1">
                {day}
              </div>
            ))}
          </div>

          <div className="space-y-1">
            {monthWeeks.map((week, wIdx) => {
              const isWeekHighlighted =
                dateScope === 'semana' && week.some(c => c.dateStr === selectedDate)
              return (
                <div
                  key={wIdx}
                  className={`grid grid-cols-7 gap-1 rounded-xl p-0.5 transition ${
                    isWeekHighlighted ? 'bg-[#D8B25A]/[0.08] ring-1 ring-[#D8B25A]/30' : ''
                  }`}
                >
                  {week.map(cell => {
                    const stats = dayStatsMap.get(cell.dateStr)
                    const count = stats?.active.length || 0
                    const isSelected = dateScope === 'dia' && selectedDate === cell.dateStr
                    const isToday = cell.dateStr === todayStr
                    const isOpen = isWorkingDay(cell.dateStr, workingHours)

                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        onClick={() => {
                          onSelectDate(cell.dateStr)
                          onScopeChange('dia')
                        }}
                        className={`relative min-h-[48px] sm:min-h-[58px] rounded-xl border p-1 sm:p-1.5 flex flex-col items-center justify-between transition cursor-pointer ${
                          isSelected
                            ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-md'
                            : isToday
                              ? 'bg-white/[0.08] text-white border-[#D8B25A]/65 hover:border-[#D8B25A]'
                              : cell.inMonth
                                ? isOpen
                                  ? 'bg-white/[0.03] text-white border-white/[0.07] hover:bg-white/[0.08] hover:border-[#D8B25A]/40'
                                  : 'bg-white/[0.01] text-[#667085] border-white/[0.03] hover:bg-white/[0.05]'
                                : 'bg-transparent text-[#4B5565] border-transparent hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="w-full flex items-center justify-between gap-0.5">
                          <span className={`text-[11px] sm:text-xs font-bold tabular-nums leading-none ${
                            isSelected ? 'text-[#0B0C10]' : isToday ? 'text-[#F4D584]' : ''
                          }`}>
                            {cell.day}
                          </span>
                          {count > 0 && (
                            <span className={`px-1 rounded text-[9px] font-bold leading-[14px] tabular-nums ${
                              isSelected
                                ? 'bg-[#0B0C10]/20 text-[#0B0C10]'
                                : 'bg-[#D8B25A]/20 text-[#F4D584]'
                            }`}>
                              {count}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-center gap-0.5 min-h-[8px]">
                          {stats && stats.pendingSpei > 0 && (
                            <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-orange-900' : 'bg-orange-400'}`} />
                          )}
                          {stats && stats.hasConfirmed && (
                            <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-[#0B0C10]' : 'bg-[#D8B25A]'}`} />
                          )}
                          {stats && stats.hasInProgress && (
                            <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-sky-900' : 'bg-sky-400'}`} />
                          )}
                          {stats && stats.hasCompleted && (
                            <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-emerald-900' : 'bg-emerald-400'}`} />
                          )}
                          {stats && stats.blockedCount > 0 && (
                            <span className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-rose-900' : 'bg-rose-400/80'}`} />
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        /* Week View */
        <div className="grid grid-cols-7 gap-0.5 sm:gap-2">
          {activeWeekBounds.days.map((ds, idx) => {
            const d = parseDateStr(ds)
            const stats = dayStatsMap.get(ds)
            const activeList = (stats?.active || []).slice().sort((a, b) => a.timeSlot.localeCompare(b.timeSlot))
            const isSelected = dateScope === 'dia' && selectedDate === ds
            const isToday = ds === todayStr
            const isOpen = isWorkingDay(ds, workingHours)

            return (
              <button
                key={ds}
                type="button"
                onClick={() => {
                  onSelectDate(ds)
                  onScopeChange('dia')
                }}
                className={`min-h-[96px] sm:min-h-[112px] rounded-xl border p-0.5 sm:p-1.5 flex flex-col justify-between text-left transition cursor-pointer ${
                  isSelected
                    ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-md'
                    : isToday
                      ? 'bg-white/[0.08] text-white border-[#D8B25A]/65 hover:border-[#D8B25A]'
                      : isOpen
                        ? 'bg-white/[0.03] text-white border-white/[0.08] hover:bg-white/[0.07]'
                        : 'bg-white/[0.01] text-[#667085] border-white/[0.04]'
                }`}
              >
                <div className="flex flex-col items-center w-full border-b border-current/10 pb-1">
                  <span className="text-[9px] font-bold uppercase opacity-75">{WEEKDAYS_MON[idx]}</span>
                  <span className="text-sm font-bold tabular-nums leading-tight">{d.getDate()}</span>
                </div>

                <div className="flex-1 w-full flex flex-col gap-0.5 pt-1.5">
                  {activeList.slice(0, 3).map(appt => (
                    <span
                      key={appt.id}
                      className={`block rounded px-0.5 sm:px-1 py-0.5 text-[8.5px] sm:text-[10px] font-bold text-center tabular-nums leading-tight ${
                        isSelected
                          ? appt.paymentStatus === 'pending_spei'
                            ? 'bg-orange-700 text-white'
                            : 'bg-[#0B0C10]/20 text-[#0B0C10]'
                          : appt.paymentStatus === 'pending_spei'
                            ? 'bg-orange-500/25 text-orange-200'
                            : 'bg-[#D8B25A]/20 text-[#F4D584]'
                      }`}
                    >
                      {appt.timeSlot.slice(0, 5)}
                    </span>
                  ))}
                  {activeList.length > 3 && (
                    <span className="text-[9px] font-bold text-center opacity-80">+{activeList.length - 3}</span>
                  )}
                  {activeList.length === 0 && stats && stats.blockedCount > 0 && (
                    <span className="text-[8px] font-semibold text-center text-rose-300/90 mt-auto">Bloq.</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* Scope chips & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
        <div className="flex items-center gap-1.5 flex-wrap">
          {([
            { id: 'dia', label: 'Día' },
            { id: 'semana', label: 'Semana' },
            { id: 'mes', label: 'Mes' },
            { id: 'todas', label: 'Todas' },
          ] as const).map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onScopeChange(opt.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                dateScope === opt.id
                  ? 'bg-[#D8B25A]/20 text-[#F4D584] border-[#D8B25A]/55'
                  : 'bg-white/[0.03] text-[#9AA3B8] border-white/[0.08] hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[10px] text-[#8B93A7]">
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-[#D8B25A]" /> Confirmada</span>
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-orange-400" /> SPEI</span>
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Lista</span>
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-rose-400" /> Bloqueo</span>
        </div>
      </div>
    </div>
  )
}

interface MiniMonthPickerB2BProps {
  selectedDate: string
  onSelectDate: (dateStr: string) => void
  workingHours?: WorkingHours
  maxAdvanceBookingDays?: number
  allowClosedDays?: boolean
}

export const MiniMonthPickerB2B: React.FC<MiniMonthPickerB2BProps> = ({
  selectedDate,
  onSelectDate,
  workingHours,
  maxAdvanceBookingDays = 45,
  allowClosedDays = false,
}) => {
  const todayStr = getTodayStrLocal()
  const maxDateStr = useMemo(() => {
    const d = new Date()
    d.setDate(d.getDate() + Math.max(7, maxAdvanceBookingDays))
    return toDateStr(d)
  }, [maxAdvanceBookingDays])

  const [cursor, setCursor] = useState<{ year: number; month: number }>(() => {
    const d = parseDateStr(selectedDate || todayStr)
    return { year: d.getFullYear(), month: d.getMonth() }
  })

  const cells = useMemo(() => {
    const first = new Date(cursor.year, cursor.month, 1)
    const offset = first.getDay() === 0 ? 6 : first.getDay() - 1
    const start = new Date(cursor.year, cursor.month, 1 - offset)
    const out: Array<{ dateStr: string; day: number; inMonth: boolean }> = []
    for (let i = 0; i < 42; i++) {
      const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
      out.push({ dateStr: toDateStr(cur), day: cur.getDate(), inMonth: cur.getMonth() === cursor.month })
    }
    return out.slice(0, out.slice(35).every(c => !c.inMonth) ? 35 : 42)
  }, [cursor])

  const todayD = parseDateStr(todayStr)
  const maxD = parseDateStr(maxDateStr)
  const canPrev = cursor.year > todayD.getFullYear() || (cursor.year === todayD.getFullYear() && cursor.month > todayD.getMonth())
  const canNext = cursor.year < maxD.getFullYear() || (cursor.year === maxD.getFullYear() && cursor.month < maxD.getMonth())

  return (
    <div className="glass-subcard rounded-2xl p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <button
          type="button"
          disabled={!canPrev}
          onClick={() => {
            const d = new Date(cursor.year, cursor.month - 1, 1)
            setCursor({ year: d.getFullYear(), month: d.getMonth() })
          }}
          aria-label="Mes anterior"
          className="w-7 h-7 rounded-lg btn-glass flex items-center justify-center text-[#C7CFDF] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <p className="text-xs font-bold text-white capitalize">
          {MONTHS_ES[cursor.month]} {cursor.year}
        </p>
        <button
          type="button"
          disabled={!canNext}
          onClick={() => {
            const d = new Date(cursor.year, cursor.month + 1, 1)
            setCursor({ year: d.getFullYear(), month: d.getMonth() })
          }}
          aria-label="Mes siguiente"
          className="w-7 h-7 rounded-lg btn-glass flex items-center justify-center text-[#C7CFDF] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS_MON.map(w => (
          <span key={w} className="text-[10px] font-bold text-[#7D93B2] uppercase">{w}</span>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map(c => {
          const isOpen = isWorkingDay(c.dateStr, workingHours)
          const disabled = allowClosedDays
            ? c.dateStr < todayStr || c.dateStr > maxDateStr
            : c.dateStr < todayStr || c.dateStr > maxDateStr || !isOpen
          const selected = selectedDate === c.dateStr
          const isToday = c.dateStr === todayStr
          return (
            <button
              key={c.dateStr}
              type="button"
              disabled={disabled}
              onClick={() => onSelectDate(c.dateStr)}
              className={`h-9 rounded-xl text-xs font-bold tabular-nums transition border ${
                selected
                  ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A] shadow-sm cursor-pointer'
                  : disabled
                    ? 'border-transparent text-[#4B5565] opacity-40 cursor-not-allowed'
                    : !isOpen && allowClosedDays
                      ? 'border-white/[0.04] text-[#667085] bg-white/[0.015] hover:border-[#D8B25A]/40 cursor-pointer'
                      : isToday
                        ? 'border-[#D8B25A]/60 text-[#F4D584] bg-white/[0.06] cursor-pointer'
                        : c.inMonth
                          ? 'border-white/[0.06] text-white bg-white/[0.03] hover:border-[#D8B25A]/50 cursor-pointer'
                          : 'border-transparent text-[#667085] cursor-pointer'
              }`}
            >
              {c.day}
            </button>
          )
        })}
      </div>
    </div>
  )
}
