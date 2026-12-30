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
