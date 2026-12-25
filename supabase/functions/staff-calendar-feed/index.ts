import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0"

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function escapeIcs(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n")
}

function foldIcsLine(line: string): string {
  if (line.length <= 74) return line
  const chunks: string[] = []
  let rest = line
  while (rest.length > 74) {
    chunks.push(rest.slice(0, 74))
    rest = " " + rest.slice(74)
  }
  chunks.push(rest)
  return chunks.join("\r\n")
}

function formatUtcIcs(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return (
    date.getUTCFullYear() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    "T" +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z"
  )
}

function dateOffsetStr(daysOffset: number): string {
  const d = new Date(Date.now() + daysOffset * 86400_000)
  return d.toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" })
}

function paymentStatusLabel(status?: string | null): string {
  switch (status) {
    case "spei_confirmed":
    case "pagado":
    case "captured":
      return "Pagado / Anticipo confirmado"
    case "pending_spei":
      return "SPEI por validar"
    case "en_local":
      return "Pago en local"
    case "authorized":
      return "Tarjeta autorizada"
    case "credit_issued":
      return "Crédito aplicado"
    default:
      return status || "Pendiente"
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      },
    })
  }

  const url = new URL(req.url)
  const token = (url.searchParams.get("token") ?? "").trim()
  if (!UUID_REGEX.test(token)) {
    return new Response("Not Found", { status: 404 })
  }

  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  )

  const { data: staff, error: staffErr } = await supabaseAdmin
    .from("staff_specialists")
    .select("id, business_id, name, businesses ( name, address, city )")
    .eq("ical_feed_token", token)
    .eq("is_active", true)
    .maybeSingle()

  if (staffErr || !staff) {
    return new Response("Not Found", { status: 404 })
  }

  const fromDate = dateOffsetStr(-7)
  const toDate = dateOffsetStr(90)

  const { data: appointments, error: apptErr } = await supabaseAdmin
    .from("appointments")
    .select(`
      id, folio_number, appointment_date, time_slot, status,
      client_name, client_phone, payment_status, remaining_balance,
      is_walk_in, services ( name, duration_minutes )
    `)
    .eq("business_id", staff.business_id)
    .eq("specialist_id", staff.id)
    .in("status", ["confirmada", "en_curso", "completada"])
    .gte("appointment_date", fromDate)
    .lte("appointment_date", toDate)
    .order("appointment_date", { ascending: true })
    .order("time_slot", { ascending: true })

  if (apptErr) {
    return new Response("Calendar error", { status: 500 })
  }

  const biz = (staff as any).businesses || {}
  const bizName = String(biz.name || "Elevate Node")
  const addrParts = [biz.address?.trim?.(), biz.city?.trim?.()].filter(Boolean) as string[]
  const location =
    addrParts.length === 2 && addrParts[0].toLowerCase().includes(addrParts[1].toLowerCase())
      ? addrParts[0]
      : addrParts.join(", ")

  const nowStamp = formatUtcIcs(new Date())
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Elevate Node//Staff Feed//ES",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    foldIcsLine(`X-WR-CALNAME:${escapeIcs(`Elevate Node · ${staff.name} (${bizName})`)}`),
    "X-WR-TIMEZONE:America/Mexico_City",
    "REFRESH-INTERVAL;VALUE=DURATION:PT15M",
    "X-PUBLISHED-TTL:PT15M",
  ]

  for (const a of appointments || []) {
    if (!a.appointment_date || !a.time_slot || !/^\d{2}:\d{2}$/.test(a.time_slot)) continue
    const [y, m, d] = String(a.appointment_date).split("-").map(Number)
    const [hh, mm] = String(a.time_slot).slice(0, 5).split(":").map(Number)
    if (!y || !m || !d || !Number.isFinite(hh) || !Number.isFinite(mm)) continue

    // America/Mexico_City / Monterrey = UTC-6 (no DST)
    const startMs = Date.UTC(y, m - 1, d, hh + 6, mm, 0)
    const durMin = Math.max(15, Number((a as any).services?.duration_minutes || 45))
    const startDate = new Date(startMs)
    const endDate = new Date(startMs + durMin * 60_000)

    const folio = a.folio_number != null ? `RES-${a.folio_number} ` : ""
    const serviceName = String((a as any).services?.name || "Servicio")
    const clientName = String(a.client_name || "Cliente")
    const remaining = Number(a.remaining_balance || 0)

    const descParts = [
      a.folio_number != null ? `Folio: RES-${a.folio_number}` : null,
      `Servicio: ${serviceName}`,
      `Cliente: ${clientName}`,
      a.client_phone ? `Teléfono: ${a.client_phone}` : null,
      `Estado: ${a.status}${a.is_walk_in ? " (Walk-in)" : ""}`,
      `Pago: ${paymentStatusLabel(a.payment_status)}`,
      remaining > 0 ? `Saldo pendiente: $${remaining.toFixed(2)} MXN` : null,
    ].filter(Boolean) as string[]

    lines.push("BEGIN:VEVENT")
    lines.push(`UID:appt-${a.id}@elevatenode`)
    lines.push(`DTSTAMP:${nowStamp}`)
    lines.push(`DTSTART:${formatUtcIcs(startDate)}`)
    lines.push(`DTEND:${formatUtcIcs(endDate)}`)
    lines.push(foldIcsLine(`SUMMARY:${escapeIcs(`${folio}${serviceName} — ${clientName}`)}`))
    lines.push(foldIcsLine(`DESCRIPTION:${escapeIcs(descParts.join("\n"))}`))
    if (location) {
      lines.push(foldIcsLine(`LOCATION:${escapeIcs(location)}`))
    }
    lines.push("STATUS:CONFIRMED")
    lines.push("END:VEVENT")
  }

  lines.push("END:VCALENDAR")
  const icsBody = lines.join("\r\n") + "\r\n"

  return new Response(icsBody, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="elevate-agenda.ics"',
      "Cache-Control": "no-cache, no-store, must-revalidate",
    },
  })
})
