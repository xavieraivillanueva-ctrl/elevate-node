import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { DEFAULT_WORKING_HOURS, type DayKey, type WorkingHours } from '../types'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY_INDEX_TO_KEY: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

export interface TimeSlotOption {
  time: string // 'HH:mm'
  available: boolean
  reason?: 'ocupado' | 'bloqueado' | 'sin_tiempo' | 'pasado'
  isExtra?: boolean
  isRecommended?: boolean
  recommendReason?: 'ajuste_exacto' | 'hueco_ideal' | 'mejor_horario'
}

function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0)
}

function formatMinutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function intervalsOverlap(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && startB < endA
}

export function getDaySchedule(dateStr: string, workingHours?: WorkingHours) {
  const hours = workingHours || DEFAULT_WORKING_HOURS
  const [y, m, d] = dateStr.split('-').map(Number)
  const dateObj = new Date(y, (m || 1) - 1, d || 1)
  const key = DAY_INDEX_TO_KEY[dateObj.getDay()]
  return hours[key] || DEFAULT_WORKING_HOURS[key]
}

interface UseAvailabilityParams {
  businessId?: string
  dateStr?: string
  specialistId?: string
  isMultiStaff?: boolean
  workingHours?: WorkingHours
  durationMinutes?: number
  bufferMinutes?: number
  minAdvanceHours?: number
  groupSize?: number
  groupTotalDurationMinutes?: number
}

export function useAvailability({
  businessId,
  dateStr,
  specialistId,
  isMultiStaff = false,
  workingHours,
  durationMinutes = 45,
  bufferMinutes = 15,
  minAdvanceHours = 2,
  groupSize = 1,
  groupTotalDurationMinutes,
}: UseAvailabilityParams) {
  const [slots, setSlots] = useState<TimeSlotOption[]>([])
  const [loading, setLoading] = useState(false)
  const [isClosedDay, setIsClosedDay] = useState(false)
  const reqIdRef = useRef(0)

  const computeAvailability = useCallback(async (targetDate?: string): Promise<TimeSlotOption[]> => {
    const activeDate = targetDate || dateStr
    if (!activeDate) return []
    const myReqId = ++reqIdRef.current

    const daySchedule = getDaySchedule(activeDate, workingHours)
    const isGroup = groupSize > 1
    const serviceDurationOnly = isGroup && !isMultiStaff && groupTotalDurationMinutes
      ? Math.max(15, groupTotalDurationMinutes)
      : Math.max(15, durationMinutes)
    const effectiveConsecutiveBlock = isGroup && !isMultiStaff && groupTotalDurationMinutes
      ? Math.max(15, groupTotalDurationMinutes)
      : (Math.max(15, durationMinutes) + Math.max(0, bufferMinutes))
    const totalBlock = effectiveConsecutiveBlock

    // 1. Obtener citas ocupadas (RPC segura sin PII), bloqueos y horarios extra en Supabase si businessId es UUID
    const busyIntervals: Array<{ start: number; end: number }> = []
    const blockedIntervals: Array<{ start: number; end: number }> = []
    const extraWindows: Array<{ start: number; end: number }> = []

    if (businessId && UUID_REGEX.test(businessId)) {
      const validSpec = !isGroup && specialistId && UUID_REGEX.test(specialistId) ? specialistId : null

      const [y, m, d] = activeDate.split('-').map(Number)
      const prevDayIso = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) - 1, 0, 0, 0, 0)).toISOString()
      const nextDayIso = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1, 23, 59, 59, 999)).toISOString()

      const busyPromise = isGroup && isMultiStaff
        ? supabase.rpc('get_group_busy_slots', {
            p_business_id: businessId,
            p_date: activeDate,
            p_group_size: groupSize,
            p_total_duration_minutes: Math.max(15, groupTotalDurationMinutes || durationMinutes),
          })
        : supabase.rpc('get_busy_slots', {
            p_business_id: businessId,
            p_date: activeDate,
            p_specialist_id: validSpec,
          })

      const [busyRes, blockRes, extraRes] = await Promise.all([
        busyPromise,
        supabase
          .from('blocked_slots')
          .select('start_at, end_at, specialist_id')
          .eq('business_id', businessId)
          .lt('start_at', nextDayIso)
          .gt('end_at', prevDayIso),
        supabase
          .from('extra_open_slots')
          .select('start_time, end_time, specialist_id')
          .eq('business_id', businessId)
          .eq('slot_date', activeDate),
      ])

      if (!extraRes.error && Array.isArray(extraRes.data)) {
        for (const ex of extraRes.data) {
          if (ex.specialist_id && validSpec && ex.specialist_id !== validSpec) continue
          const s = parseTimeToMinutes(String(ex.start_time || ''))
          const e = parseTimeToMinutes(String(ex.end_time || ''))
          if (e > s) extraWindows.push({ start: s, end: e })
        }
      }

      if (!busyRes.error && Array.isArray(busyRes.data)) {
        for (const row of busyRes.data) {
          if (!row.time_slot) continue
          const sMin = parseTimeToMinutes(String(row.time_slot))
          if (isGroup && isMultiStaff) {
            busyIntervals.push({ start: sMin, end: sMin + 30 })
          } else {
            const dur = Number(row.duration_minutes ?? 45)
            const buf = Number(row.buffer_minutes ?? 15)
            busyIntervals.push({ start: sMin, end: sMin + dur + buf })
          }
        }
      }

      if (!blockRes.error && Array.isArray(blockRes.data)) {
        // Use explicit America/Mexico_City (-06:00) boundaries instead of device local timezone
        const dayStartMs = new Date(`${activeDate}T00:00:00-06:00`).getTime()
        const dayEndMs = new Date(`${activeDate}T23:59:59.999-06:00`).getTime()

        for (const b of blockRes.data) {
          if (b.specialist_id && validSpec && b.specialist_id !== validSpec) continue
          if (!validSpec && isMultiStaff && b.specialist_id) continue
          const bStart = new Date(b.start_at).getTime()
          const bEnd = new Date(b.end_at).getTime()
          if (bEnd <= dayStartMs || bStart >= dayEndMs) continue

          const clampedStartMin = Math.max(0, Math.floor((Math.max(bStart, dayStartMs) - dayStartMs) / 60000))
          const clampedEndMin = Math.min(24 * 60, Math.ceil((Math.min(bEnd, dayEndMs) - dayStartMs) / 60000))
          blockedIntervals.push({ start: clampedStartMin, end: clampedEndMin })
        }
      }
    }

    const regStart = daySchedule.active ? parseTimeToMinutes(daySchedule.start) : -1
    const regEnd = daySchedule.active ? parseTimeToMinutes(daySchedule.end) : -1

    const rawWindows: Array<{ start: number; end: number }> = []
    if (daySchedule.active && regEnd > regStart) {
      rawWindows.push({ start: regStart, end: regEnd })
    }
    for (const ex of extraWindows) {
      rawWindows.push(ex)
    }

    if (rawWindows.length === 0) {
      if (myReqId === reqIdRef.current) {
        setIsClosedDay(true)
        setSlots([])
      }
      return []
    }
    if (myReqId === reqIdRef.current) setIsClosedDay(false)

    // Merge overlapping/contiguous open windows (e.g. 10:00-19:00 + 19:00-21:00 -> 10:00-21:00)
    rawWindows.sort((a, b) => a.start - b.start)
    const mergedWindows: Array<{ start: number; end: number }> = []
    for (const w of rawWindows) {
      const prev = mergedWindows[mergedWindows.length - 1]
      if (prev && w.start <= prev.end) {
        prev.end = Math.max(prev.end, w.end)
      } else {
        mergedWindows.push({ ...w })
      }
    }

    // 2. Anticipación mínima real (minAdvanceHours, default 2h) respecto a fecha/hora exacta en UTC-6
    const minValidTimestamp = Date.now() + Math.max(0, minAdvanceHours) * 3600 * 1000

    // 3. Generar slots cada 30 minutos dentro de ventanas laborales + horarios extra
    const generated: TimeSlotOption[] = []
    const seenTimes = new Set<string>()
    const minWindowForEndCheck = isGroup && !isMultiStaff && groupTotalDurationMinutes
      ? Math.max(durationMinutes, groupTotalDurationMinutes)
      : durationMinutes
    for (const win of mergedWindows) {
      for (let t = win.start; t + minWindowForEndCheck <= win.end; t += 30) {
        const slotEnd = t + totalBlock
        const timeLabel = formatMinutesToTime(t)
        if (seenTimes.has(timeLabel)) continue
        seenTimes.add(timeLabel)
        const isExtra = !daySchedule.active || t < regStart || t + minWindowForEndCheck > regEnd
        const slotTimestamp = new Date(`${activeDate}T${timeLabel}:00-06:00`).getTime()

        if (slotTimestamp <= minValidTimestamp) {
          generated.push({ time: timeLabel, available: false, reason: 'pasado', isExtra })
          continue
        }

        const startsInsideBlock = blockedIntervals.some(iv => t >= iv.start && t < iv.end)
        if (startsInsideBlock) {
          generated.push({ time: timeLabel, available: false, reason: 'bloqueado', isExtra })
          continue
        }

        const overlapsBlock = blockedIntervals.some(iv => intervalsOverlap(t, t + serviceDurationOnly, iv.start, iv.end))
        if (overlapsBlock) {
          generated.push({ time: timeLabel, available: false, reason: 'sin_tiempo', isExtra })
          continue
        }

        const startsInsideBusy = busyIntervals.some(iv => t >= iv.start && t < iv.end)
        if (startsInsideBusy) {
          generated.push({ time: timeLabel, available: false, reason: 'ocupado', isExtra })
          continue
        }

        const overlapsBusy = busyIntervals.some(iv => intervalsOverlap(t, slotEnd, iv.start, iv.end))
        if (overlapsBusy) {
          generated.push({ time: timeLabel, available: false, reason: 'sin_tiempo', isExtra })
          continue
        }

        generated.push({ time: timeLabel, available: true, isExtra })
      }
    }

    // 4. Detectar horarios óptimos ("Ideal" / "Exacto") según duración del servicio y huecos reales
    const availableIndices: number[] = []
    for (let i = 0; i < generated.length; i++) {
      if (generated[i].available) availableIndices.push(i)
    }

    if (availableIndices.length > 0) {
      const maxRec = availableIndices.length <= 2 ? 1 : availableIndices.length <= 5 ? 2 : 3
      const obstacles = [...busyIntervals, ...blockedIntervals].sort((a, b) => a.start - b.start)
      const minSpacing = Math.min(60, totalBlock)

      type Candidate = {
        idx: number
        t: number
        score: number
        reason: 'ajuste_exacto' | 'hueco_ideal' | 'mejor_horario'
      }

      let chosen: Candidate[] = []

      if (obstacles.length > 0) {
        const scored: Candidate[] = []
        for (const idx of availableIndices) {
          const t = parseTimeToMinutes(generated[idx].time)
          const slotEnd = t + totalBlock
          const win = mergedWindows.find(w => t >= w.start && t + minWindowForEndCheck <= w.end)

          let prevObs: { start: number; end: number } | undefined
          let nextObs: { start: number; end: number } | undefined
          for (const obs of obstacles) {
            if (obs.end <= t) prevObs = obs
            if (!nextObs && obs.start >= slotEnd) nextObs = obs
          }

          const gapBeforeObs = prevObs ? t - prevObs.end : Number.POSITIVE_INFINITY
          const gapAfterObs = nextObs ? nextObs.start - slotEnd : Number.POSITIVE_INFINITY
          const gapToClose = win ? win.end - slotEnd : Number.POSITIVE_INFINITY
          const gapFromOpen = win ? t - win.start : Number.POSITIVE_INFINITY

          let score = 0
          let reason: 'ajuste_exacto' | 'hueco_ideal' | 'mejor_horario' = 'mejor_horario'

          if (gapBeforeObs <= 30 && gapAfterObs <= 30) {
            score += 150
            reason = 'ajuste_exacto'
          } else if (gapAfterObs <= 30) {
            score += gapAfterObs <= 15 ? 110 : 95
            reason = 'hueco_ideal'
          } else if (gapBeforeObs <= 30) {
            score += gapBeforeObs <= 15 ? 105 : 90
            reason = 'hueco_ideal'
          }

          if (gapFromOpen === 0) {
            score += 45
          }
          if (gapToClose >= 0 && gapToClose <= 30) {
            score += 55
            if (reason === 'mejor_horario') reason = 'hueco_ideal'
          }

          if (gapAfterObs > 30 && gapAfterObs < Math.min(totalBlock, 60)) {
            score -= 35
          }
          if (gapBeforeObs > 30 && gapBeforeObs < Math.min(totalBlock, 60)) {
            score -= 35
          }

          if (score >= 60) {
            scored.push({ idx, t, score, reason })
          }
        }

        scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.t - b.t))

        for (const cand of scored) {
          if (chosen.length >= maxRec) break
          if (scored.length > maxRec && chosen.some(c => Math.abs(c.t - cand.t) < minSpacing)) continue
          chosen.push(cand)
        }
        if (chosen.length < maxRec) {
          for (const cand of scored) {
            if (chosen.length >= maxRec) break
            if (!chosen.some(c => c.idx === cand.idx)) chosen.push(cand)
          }
        }
      }

      if (chosen.length === 0) {
        const firstIdx = availableIndices[0]
        const firstT = parseTimeToMinutes(generated[firstIdx].time)
        const lastIdx = availableIndices[availableIndices.length - 1]
        const lastT = parseTimeToMinutes(generated[lastIdx].time)
        const stepMins = Math.max(60, Math.ceil(totalBlock / 30) * 30)

        const pickClosest = (targetT: number, exclude: Set<number>): number | null => {
          let bestIdx: number | null = null
          let bestDiff = Number.POSITIVE_INFINITY
          for (const idx of availableIndices) {
            if (exclude.has(idx)) continue
            const diff = Math.abs(parseTimeToMinutes(generated[idx].time) - targetT)
            if (diff < bestDiff) {
              bestDiff = diff
              bestIdx = idx
            }
          }
          return bestIdx
        }

        const picked = new Set<number>([firstIdx])
        chosen.push({ idx: firstIdx, t: firstT, score: 1, reason: 'mejor_horario' })

        if (maxRec >= 2) {
          const midTarget = availableIndices.length > 2
            ? Math.min(lastT - 30, Math.max(firstT + stepMins, Math.round((firstT + lastT) / 2)))
            : lastT
          const midIdx = pickClosest(midTarget, picked)
          if (midIdx !== null) {
            picked.add(midIdx)
            chosen.push({ idx: midIdx, t: parseTimeToMinutes(generated[midIdx].time), score: 1, reason: 'mejor_horario' })
          }
        }

        if (maxRec >= 3 && !picked.has(lastIdx)) {
          picked.add(lastIdx)
          chosen.push({ idx: lastIdx, t: lastT, score: 1, reason: 'mejor_horario' })
        }
      }

      for (const c of chosen) {
        generated[c.idx].isRecommended = true
        generated[c.idx].recommendReason = c.reason
      }
    }

    if (myReqId === reqIdRef.current) {
      setSlots(generated)
    }
    return generated
  }, [businessId, dateStr, specialistId, isMultiStaff, workingHours, durationMinutes, bufferMinutes, minAdvanceHours, groupSize, groupTotalDurationMinutes])

  useEffect(() => {
    let active = true
    setLoading(true)
    computeAvailability().finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [computeAvailability])

  const verifySlotStillAvailable = useCallback(async (timeSlot: string): Promise<boolean> => {
    const fresh = await computeAvailability()
    const found = fresh.find(s => s.time === timeSlot)
    return Boolean(found?.available)
  }, [computeAvailability])

  const availableCount = slots.filter(s => s.available).length

  return {
    slots,
    loading,
    isClosedDay,
    availableCount,
    refetch: computeAvailability,
    verifySlotStillAvailable,
  }
}

export async function registerWaitlist(payload: {
  businessId: string
  serviceId?: string | null
  clientName: string
  clientPhone: string
  desiredDate: string
}) {
  if (!UUID_REGEX.test(payload.businessId)) {
    return { ok: true, error: null }
  }
  const validServiceId = payload.serviceId && UUID_REGEX.test(payload.serviceId) ? payload.serviceId : null
  const { error } = await supabase.from('waitlist').insert({
    business_id: payload.businessId,
    service_id: validServiceId,
    client_name: payload.clientName.trim(),
    client_phone: payload.clientPhone.trim(),
    desired_date: payload.desiredDate,
    notified: false,
  })
  return { ok: !error, error: error?.message || null }
}
