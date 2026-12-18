/**
 * Generador cliente-side de archivos .ics (RFC 5545) de costo $0.
 * Compatible de forma nativa con Apple Calendar (iPhone / Mac) y Google Calendar.
 * Incluye dos alarmas automáticas: 24 horas antes y 2 horas antes.
 */
export interface CalendarAppointmentParams {
  businessName: string
  serviceName: string
  specialistName?: string
  dateStr: string        // YYYY-MM-DD (hora local Monterrey UTC-6)
  timeSlot: string       // HH:mm
  durationMinutes?: number
  address?: string | null
  city?: string | null
  manageUrl?: string | null
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

function formatUtcIcs(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    date.getUTCFullYear() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    'T' +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z'
  )
}

function slugifyFile(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'cita'
}

export function downloadAppointmentICS(params: CalendarAppointmentParams): void {
  const [y, m, d] = params.dateStr.split('-').map(Number)
  const [hh, mm] = params.timeSlot.slice(0, 5).split(':').map(Number)
  if (!y || !m || !d || !Number.isFinite(hh) || !Number.isFinite(mm)) return

  // America/Monterrey = UTC-6 (sin horario de verano)
  const startMs = Date.UTC(y, m - 1, d, hh + 6, mm, 0)
  const durationMin = Math.max(15, Number(params.durationMinutes || 60))
  const startDate = new Date(startMs)
  const endDate = new Date(startMs + durationMin * 60_000)

  const addrParts = [params.address?.trim(), params.city?.trim()].filter(Boolean) as string[]
  const location =
    addrParts.length === 2 && addrParts[0].toLowerCase().includes(addrParts[1].toLowerCase())
      ? addrParts[0]
      : addrParts.join(', ')

  const descLines = [
    `Servicio: ${params.serviceName}`,
    params.specialistName ? `Atiende: ${params.specialistName}` : null,
    location ? `Dirección: ${location}` : null,
    params.manageUrl ? `Gestionar mi cita: ${params.manageUrl}` : null,
  ].filter(Boolean) as string[]

  const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}@elevatenode`
  const summary = `Cita en ${params.businessName} · ${params.serviceName}`

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Elevate Node//Reservas//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatUtcIcs(new Date())}`,
    `DTSTART:${formatUtcIcs(startDate)}`,
    `DTEND:${formatUtcIcs(endDate)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    location ? `LOCATION:${escapeIcsText(location)}` : null,
    `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
    'STATUS:CONFIRMED',
    // Alarma 1: 24 horas antes (regla de cambios/cancelación)
    'BEGIN:VALARM',
    'TRIGGER:-P1D',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Recordatorio: tu cita en ${params.businessName} es mañana (límite para cambios).`)}`,
    'END:VALARM',
    // Alarma 2: 2 horas antes
    'BEGIN:VALARM',
    'TRIGGER:-PT2H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Tu cita en ${params.businessName} comienza en 2 horas.`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .join('\r\n')

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', `cita-${slugifyFile(params.businessName)}-${params.dateStr}.ics`)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}
