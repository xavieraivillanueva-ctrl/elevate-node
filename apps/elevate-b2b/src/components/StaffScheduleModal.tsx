import React, { useState, useEffect } from 'react'
import { CalendarClock, Check, Copy, Loader2, Plus, Trash2, X, AlertTriangle } from 'lucide-react'
import type { DayOfWeekIndex, DayScheduleConfig, StaffScheduleConfig, TimeBreak } from '../types'
import type { StaffSpecialist } from '../hooks/useManageStaff'

interface StaffScheduleModalProps {
  staffMember: StaffSpecialist
  saving: boolean
  onClose: () => void
  onSave: (staffId: string, scheduleConfig: StaffScheduleConfig) => Promise<boolean>
}

const ORDERED_DAYS: Array<{ key: DayOfWeekIndex; label: string; short: string }> = [
  { key: '1', label: 'Lunes', short: 'Lun' },
  { key: '2', label: 'Martes', short: 'Mar' },
  { key: '3', label: 'Miércoles', short: 'Mié' },
  { key: '4', label: 'Jueves', short: 'Jue' },
  { key: '5', label: 'Viernes', short: 'Vie' },
  { key: '6', label: 'Sábado', short: 'Sáb' },
  { key: '0', label: 'Domingo', short: 'Dom' },
]

function defaultDay(enabled: boolean): DayScheduleConfig {
  return { enabled, start: '09:00', end: '20:00', breaks: [] }
}

function buildInitialSchedule(raw?: StaffScheduleConfig): Record<DayOfWeekIndex, DayScheduleConfig> {
  const result = {} as Record<DayOfWeekIndex, DayScheduleConfig>
  for (const d of ORDERED_DAYS) {
    const existing = raw?.[d.key]
    if (existing && typeof existing === 'object') {
      result[d.key] = {
        enabled: Boolean(existing.enabled),
        start: existing.start || '09:00',
        end: existing.end || '20:00',
        breaks: Array.isArray(existing.breaks)
          ? existing.breaks.map(b => ({ start: b.start || '14:00', end: b.end || '15:00' }))
          : [],
      }
    } else {
      result[d.key] = defaultDay(d.key !== '0')
    }
  }
  return result
}

function toMinutes(hhmm: string): number {
  const [h, m] = String(hhmm || '').split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return NaN
  return h * 60 + m
}

function validateDay(cfg: DayScheduleConfig, label: string): string | null {
  if (!cfg.enabled) return null
  const startM = toMinutes(cfg.start)
  const endM = toMinutes(cfg.end)
  if (!Number.isFinite(startM) || !Number.isFinite(endM)) {
    return `${label}: especifica hora de inicio y salida válidas.`
  }
  if (startM >= endM) {
    return `${label}: la hora de inicio (${cfg.start}) debe ser menor que la de salida (${cfg.end}).`
  }

  const parsedBreaks = cfg.breaks.map((b, idx) => ({
    idx,
    raw: b,
    startM: toMinutes(b.start),
    endM: toMinutes(b.end),
  }))

  for (const b of parsedBreaks) {
    if (!Number.isFinite(b.startM) || !Number.isFinite(b.endM)) {
      return `${label}: pausa #${b.idx + 1} con horario inválido.`
    }
    if (b.startM >= b.endM) {
      return `${label}: pausa #${b.idx + 1} (${b.raw.start}–${b.raw.end}) debe tener inicio menor que fin.`
    }
    if (b.startM < startM || b.endM > endM) {
      return `${label}: pausa #${b.idx + 1} (${b.raw.start}–${b.raw.end}) debe estar dentro del turno (${cfg.start}–${cfg.end}).`
    }
  }

  const sorted = [...parsedBreaks].sort((a, b) => a.startM - b.startM)
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].startM < sorted[i - 1].endM) {
      return `${label}: la pausa ${sorted[i].raw.start}–${sorted[i].raw.end} se traslapa con ${sorted[i - 1].raw.start}–${sorted[i - 1].raw.end}.`
    }
  }
  return null
}

export const StaffScheduleModal: React.FC<StaffScheduleModalProps> = ({
  staffMember,
  saving,
  onClose,
  onSave,
}) => {
  const [schedule, setSchedule] = useState<Record<DayOfWeekIndex, DayScheduleConfig>>(() =>
    buildInitialSchedule(staffMember.schedule_config)
  )
  const [validationErrors, setValidationErrors] = useState<Partial<Record<DayOfWeekIndex, string>>>({})
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null)

  useEffect(() => {
    setSchedule(buildInitialSchedule(staffMember.schedule_config))
    setValidationErrors({})
  }, [staffMember.id, staffMember.schedule_config])

  const updateDay = (key: DayOfWeekIndex, patch: Partial<DayScheduleConfig>) => {
    setSchedule(prev => ({
      ...prev,
      [key]: { ...prev[key], ...patch },
    }))
    setValidationErrors(prev => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const addBreak = (key: DayOfWeekIndex) => {
    const day = schedule[key]
    const nextBreak: TimeBreak = { start: '14:00', end: '15:00' }
    updateDay(key, { breaks: [...day.breaks, nextBreak] })
  }

  const updateBreak = (key: DayOfWeekIndex, index: number, patch: Partial<TimeBreak>) => {
    const day = schedule[key]
    const nextBreaks = day.breaks.map((b, idx) => (idx === index ? { ...b, ...patch } : b))
    updateDay(key, { breaks: nextBreaks })
  }

  const removeBreak = (key: DayOfWeekIndex, index: number) => {
    const day = schedule[key]
    updateDay(key, { breaks: day.breaks.filter((_, idx) => idx !== index) })
  }

  const copyMondayToWeekdays = () => {
    const mon = schedule['1']
    setSchedule(prev => ({
      ...prev,
      '2': { ...mon, breaks: mon.breaks.map(b => ({ ...b })) },
      '3': { ...mon, breaks: mon.breaks.map(b => ({ ...b })) },
      '4': { ...mon, breaks: mon.breaks.map(b => ({ ...b })) },
      '5': { ...mon, breaks: mon.breaks.map(b => ({ ...b })) },
    }))
    setValidationErrors({})
    setCopiedMsg('Horario de lunes copiado a mar–vie.')
    window.setTimeout(() => setCopiedMsg(null), 2500)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: Partial<Record<DayOfWeekIndex, string>> = {}
    for (const d of ORDERED_DAYS) {
      const msg = validateDay(schedule[d.key], d.label)
      if (msg) errs[d.key] = msg
    }
    if (Object.keys(errs).length > 0) {
      setValidationErrors(errs)
      return
    }
    const ok = await onSave(staffMember.id, schedule)
    if (ok) onClose()
  }

  const activeDaysCount = ORDERED_DAYS.filter(d => schedule[d.key].enabled).length

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSave}
        onClick={e => e.stopPropagation()}
        className="w-full max-w-2xl glass-card-gold rounded-3xl p-4 sm:p-6 space-y-4 shadow-2xl max-h-[90vh] flex flex-col"
      >
        <div className="flex items-start justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <CalendarClock className="w-5 h-5 text-[#D8B25A]" />
              <span>Turnos y descansos · {staffMember.name}</span>
            </h3>
            <p className="text-xs text-[#9AA3B8] mt-0.5">
              Configura los días laborables ({activeDaysCount}/7 activos) y pausas de comida. Claves DOW 0–6 sincronizadas con el motor de citas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg bg-white/[0.06] text-[#9AA3B8] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={copyMondayToWeekdays}
            className="px-3 py-1.5 rounded-xl btn-glass text-[#E8C875] text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copiar lunes a mar–vie</span>
          </button>
          {copiedMsg && (
            <span className="text-[11px] text-emerald-300 font-medium">{copiedMsg}</span>
          )}
        </div>

        <div className="overflow-y-auto pr-1 space-y-2.5 flex-1">
          {ORDERED_DAYS.map(d => {
            const cfg = schedule[d.key]
            const err = validationErrors[d.key]
            return (
              <div
                key={d.key}
                className={`rounded-2xl p-3.5 border transition ${
                  err
                    ? 'bg-rose-500/8 border-rose-500/40'
                    : cfg.enabled
                      ? 'bg-white/[0.04] border-white/[0.1]'
                      : 'bg-white/[0.02] border-white/[0.06] opacity-75'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={cfg.enabled}
                      onChange={e => updateDay(d.key, { enabled: e.target.checked })}
                      className="w-4 h-4 rounded accent-[#D8B25A] cursor-pointer"
                    />
                    <span className="text-sm font-bold text-white w-20">{d.label}</span>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                      cfg.enabled
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-white/[0.05] text-[#8B93A7] border-white/10'
                    }`}>
                      {cfg.enabled ? 'Labora' : 'Descanso'}
                    </span>
                  </label>

                  {cfg.enabled && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 text-[11px] text-[#9AA3B8]">
                        <span>Entrada</span>
                        <input
                          type="time"
                          value={cfg.start}
                          onChange={e => updateDay(d.key, { start: e.target.value })}
                          className="glass-input rounded-lg px-2 py-1 text-xs text-white tabular-nums"
                        />
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#9AA3B8]">
                        <span>Salida</span>
                        <input
                          type="time"
                          value={cfg.end}
                          onChange={e => updateDay(d.key, { end: e.target.value })}
                          className="glass-input rounded-lg px-2 py-1 text-xs text-white tabular-nums"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => addBreak(d.key)}
                        className="px-2.5 py-1 rounded-lg bg-[#D8B25A]/15 hover:bg-[#D8B25A]/25 border border-[#D8B25A]/35 text-[#F4D584] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Pausa</span>
                      </button>
                    </div>
                  )}
                </div>

                {cfg.enabled && cfg.breaks.length > 0 && (
                  <div className="mt-2.5 pt-2.5 border-t border-white/[0.07] space-y-1.5">
                    {cfg.breaks.map((br, idx) => (
                      <div key={idx} className="flex items-center gap-2 flex-wrap text-[11px] text-[#9AA3B8]">
                        <span className="text-[#D8B25A] font-semibold w-16">Pausa {idx + 1}</span>
                        <input
                          type="time"
                          value={br.start}
                          onChange={e => updateBreak(d.key, idx, { start: e.target.value })}
                          className="glass-input rounded-lg px-2 py-1 text-xs text-white tabular-nums"
                        />
                        <span>a</span>
                        <input
                          type="time"
                          value={br.end}
                          onChange={e => updateBreak(d.key, idx, { end: e.target.value })}
                          className="glass-input rounded-lg px-2 py-1 text-xs text-white tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => removeBreak(d.key, idx)}
                          className="p-1.5 rounded-lg bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                          title="Eliminar pausa"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {err && (
                  <p className="mt-2 text-[11px] text-rose-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{err}</span>
                  </p>
                )}
              </div>
            )
          })}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.08] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl btn-glass text-xs text-[#C7CFDF] font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            <span>{saving ? 'Guardando...' : 'Guardar turnos'}</span>
          </button>
        </div>
      </form>
    </div>
  )
}
