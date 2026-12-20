import React, { useMemo, useState, useEffect } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { getDaySchedule } from '../hooks/useAvailability'

const WEEKDAYS_MON = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]
const MONTHS_SHORT_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseDateStr(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Date(y || 2026, (m || 1) - 1, d || 1)
}

function formatSelectedLabel(dateStr: string): string {
  const d = parseDateStr(dateStr)
  const dayName = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d.getDay()]
  return `${dayName} ${d.getDate()} de ${MONTHS_SHORT_ES[d.getMonth()]}`
}

interface BookingCalendarProps {
  selectedDateStr: string
  onSelectDate: (dateStr: string) => void
  workingHours?: any
  maxAdvanceBookingDays?: number
  primaryCol?: string
  primaryTextCol?: string
  accentCol?: string
}

export const BookingCalendar: React.FC<BookingCalendarProps> = ({
  selectedDateStr,
  onSelectDate,
  workingHours,
  maxAdvanceBookingDays = 45,
  primaryCol = '#0A1628',
  primaryTextCol = '#FFFFFF',
  accentCol = '#D8B25A',
}) => {
  const todayStr = useMemo(() => toDateStr(new Date()), [])
  const maxDateStr = useMemo(() => {
    const d = new Date()
    d.setDate(d.getDate() + Math.max(1, Math.min(90, maxAdvanceBookingDays || 45)))
    return toDateStr(d)
  }, [maxAdvanceBookingDays])

  const todayDate = parseDateStr(todayStr)
  const maxDate = parseDateStr(maxDateStr)

  const [cursor, setCursor] = useState<{ year: number; month: number }>(() => {
    const d = selectedDateStr ? parseDateStr(selectedDateStr) : todayDate
    return { year: d.getFullYear(), month: d.getMonth() }
  })

  useEffect(() => {
    if (!selectedDateStr) return
    const d = parseDateStr(selectedDateStr)
    setCursor(prev =>
      prev.year === d.getFullYear() && prev.month === d.getMonth()
        ? prev
        : { year: d.getFullYear(), month: d.getMonth() }
    )
  }, [selectedDateStr])

  const canPrev =
    cursor.year > todayDate.getFullYear() ||
    (cursor.year === todayDate.getFullYear() && cursor.month > todayDate.getMonth())
  const canNext =
    cursor.year < maxDate.getFullYear() ||
    (cursor.year === maxDate.getFullYear() && cursor.month < maxDate.getMonth())
  const isCurrentMonth =
    cursor.year === todayDate.getFullYear() && cursor.month === todayDate.getMonth()

  const cells = useMemo(() => {
    const first = new Date(cursor.year, cursor.month, 1)
    const dow = first.getDay()
    const offset = dow === 0 ? 6 : dow - 1
    const start = new Date(cursor.year, cursor.month, 1 - offset)
    const out: Array<{ dateStr: string; day: number; inMonth: boolean }> = []
    for (let i = 0; i < 42; i++) {
      const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
      out.push({
        dateStr: toDateStr(cur),
        day: cur.getDate(),
        inMonth: cur.getMonth() === cursor.month,
      })
    }
    return out.slice(0, out.slice(35).every(c => !c.inMonth) ? 35 : 42)
  }, [cursor])

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!canPrev}
            onClick={() => {
              const d = new Date(cursor.year, cursor.month - 1, 1)
              setCursor({ year: d.getFullYear(), month: d.getMonth() })
            }}
            className="w-8 h-8 rounded-xl border border-[#0A1628]/12 bg-white/80 hover:bg-white text-[#0A1628] flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition"
            aria-label="Mes anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <p className="text-sm font-bold text-[#0A1628] min-w-[138px] text-center capitalize">
            {MONTHS_ES[cursor.month]} {cursor.year}
          </p>
          <button
            type="button"
            disabled={!canNext}
            onClick={() => {
              const d = new Date(cursor.year, cursor.month + 1, 1)
              setCursor({ year: d.getFullYear(), month: d.getMonth() })
            }}
            className="w-8 h-8 rounded-xl border border-[#0A1628]/12 bg-white/80 hover:bg-white text-[#0A1628] flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition"
            aria-label="Mes siguiente"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {!isCurrentMonth && (
          <button
            type="button"
            onClick={() => setCursor({ year: todayDate.getFullYear(), month: todayDate.getMonth() })}
            className="px-2.5 py-1 rounded-lg bg-[#0A1628]/[0.06] hover:bg-[#0A1628]/[0.12] text-[11px] font-bold text-[#0A1628] cursor-pointer"
          >
            Hoy
          </button>
        )}
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS_MON.map(w => (
          <span key={w} className="text-[10px] font-bold uppercase tracking-wider text-[#5C6D85] py-0.5">
            {w}
          </span>
        ))}
      </div>

      {/* Days grid */}
      <div className="grid grid-cols-7 gap-1.5">
        {cells.map(cell => {
          const isOutOfRange = cell.dateStr < todayStr || cell.dateStr > maxDateStr
          const isSelected = selectedDateStr === cell.dateStr
          const isToday = cell.dateStr === todayStr
          const sched = getDaySchedule(cell.dateStr, workingHours)
          const isOpen = sched.active

          if (!cell.inMonth && isOutOfRange) {
            return <div key={cell.dateStr} className="min-h-[44px]" />
          }

          return (
            <button
              key={cell.dateStr}
              type="button"
              disabled={isOutOfRange}
              onClick={() => onSelectDate(cell.dateStr)}
              style={
                isSelected
                  ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol }
                  : isToday && !isOutOfRange
                    ? { borderColor: accentCol }
                    : undefined
              }
              className={`min-h-[44px] rounded-xl border flex flex-col items-center justify-center gap-0.5 transition tabular-nums ${
                isOutOfRange
                  ? 'opacity-25 border-transparent bg-transparent text-[#5C6D85] cursor-not-allowed'
                  : isSelected
                    ? 'shadow-md cursor-pointer font-bold'
                    : isOpen
                      ? `${cell.inMonth ? 'bg-white/90 text-[#0A1628]' : 'bg-white/50 text-[#5C6D85]'} border-[#0A1628]/10 hover:border-[#0A1628]/35 cursor-pointer`
                      : 'bg-slate-100/80 text-slate-400 border-slate-200/70 cursor-pointer'
              }`}
            >
              <span className="text-sm font-bold leading-none">{cell.day}</span>
              {!isOutOfRange && (
                isToday ? (
                  <span className={`text-[8px] font-bold uppercase leading-none ${isSelected ? 'opacity-90' : 'text-[#9E7312]'}`}>
                    Hoy
                  </span>
                ) : isOpen ? (
                  <span
                    className="w-1 h-1 rounded-full"
                    style={{ backgroundColor: isSelected ? primaryTextCol : accentCol }}
                  />
                ) : (
                  <span className="text-[7px] font-semibold leading-none opacity-75">Cerr.</span>
                )
              )}
            </button>
          )
        })}
      </div>

      {/* Footer summary + legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#0A1628]/8 text-[11px]">
        <span className="font-bold text-[#0A1628]">
          {selectedDateStr ? formatSelectedLabel(selectedDateStr) : 'Selecciona un día'}
        </span>
        <div className="flex items-center gap-2.5 text-[10px] text-[#5C6D85]">
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: accentCol }} />
            Disponible
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded bg-slate-200 inline-block" />
            Cerrado
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded inline-block" style={{ backgroundColor: primaryCol }} />
            Elegido
          </span>
        </div>
      </div>
    </div>
  )
}
