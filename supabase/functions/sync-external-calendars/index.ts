import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
}

const MAX_BODY_BYTES = 3 * 1024 * 1024 // 3 MB
const MAX_INTERVALS_PER_STAFF = 300
const FETCH_TIMEOUT_MS = 12_000
const WINDOW_PAST_DAYS = 1
const WINDOW_FUTURE_DAYS = 45
const DEFAULT_TZ = "America/Mexico_City"

const WINDOWS_TZ_MAP: Record<string, string> = {
  "central standard time (mexico)": "America/Mexico_City",
  "central standard time": "America/Chicago",
  "pacific standard time (mexico)": "America/Tijuana",
  "pacific standard time": "America/Los_Angeles",
  "mountain standard time (mexico)": "America/Mazatlan",
  "mountain standard time": "America/Denver",
  "eastern standard time": "America/New_York",
  "eastern standard time (mexico)": "America/Cancun",
  "utc": "UTC",
  "greenwich standard time": "UTC",
  "gmt": "UTC",
}

const DAY_MAP: Record<string, number> = {
  SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6,
}

interface ParsedInterval {
  startMs: number
  endMs: number
  uid: string
}

interface RawEvent {
  uid: string
  dtStartRaw: string
  dtStartParams: Record<string, string>
  dtEndRaw?: string
  dtEndParams: Record<string, string>
  durationRaw?: string
  rruleRaw?: string
  exdatesMs: number[]
  status?: string
  transp?: string
}

function normalizeAndValidateUrl(raw: string): string | null {
  let u = raw.trim()
  if (/^webcals?:\/\//i.test(u)) {
    u = u.replace(/^webcals?:\/\//i, "https://")
  }
  let parsed: URL
  try {
    parsed = new URL(u)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:") return null
  if (parsed.username || parsed.password) return null

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (
    !host ||
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "metadata.google.internal" ||
    /\.(local|internal|localhost)$/.test(host) ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
    /^0\./.test(host) ||
    host.includes(":")
  ) {
    return null
  }
  return parsed.toString()
}

function resolveTzId(tzid?: string): string {
  if (!tzid) return DEFAULT_TZ
  const cleaned = tzid.trim().replace(/^"+|"+$/g, "")
  const mapped = WINDOWS_TZ_MAP[cleaned.toLowerCase()]
  if (mapped) return mapped
  try {
    Intl.DateTimeFormat("en-US", { timeZone: cleaned })
    return cleaned
  } catch {
    return DEFAULT_TZ
  }
}

/**
 * Converts a local calendar wall-clock time (y, m 1-12, d, h, min, s) in an IANA tz
 * into a UTC epoch millisecond timestamp.
 */
function zonedWallTimeToUtcMs(
  y: number,
  m: number,
  d: number,
  h: number,
  min: number,
  s: number,
  timeZone: string
): number {
  const approxUtc = Date.UTC(y, m - 1, d, h, min, s)
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
  const getParts = (ms: number) => {
    const parts = fmt.formatToParts(new Date(ms))
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || "0")
    let hr = get("hour")
    if (hr === 24) hr = 0
    return {
      y: get("year"),
      m: get("month"),
      d: get("day"),
      h: hr,
      min: get("minute"),
      s: get("second"),
    }
  }
  const p1 = getParts(approxUtc)
  const asUtc1 = Date.UTC(p1.y, p1.m - 1, p1.d, p1.h, p1.min, p1.s)
  const offset1 = asUtc1 - approxUtc
  const candidate = approxUtc - offset1
  // Second pass handles DST boundaries accurately
  const p2 = getParts(candidate)
  const asUtc2 = Date.UTC(p2.y, p2.m - 1, p2.d, p2.h, p2.min, p2.s)
  const offset2 = asUtc2 - candidate
  return approxUtc - offset2
}

function parseIcsDateTime(
  raw: string,
  params: Record<string, string>
): { ms: number; isAllDay: boolean; tz: string } | null {
  const v = raw.trim()
  const isDateOnly = params.VALUE?.toUpperCase() === "DATE" || /^\d{8}$/.test(v)
  if (isDateOnly) {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})$/)
    if (!m) return null
    const tz = resolveTzId(params.TZID || DEFAULT_TZ)
    return {
      ms: zonedWallTimeToUtcMs(Number(m[1]), Number(m[2]), Number(m[3]), 0, 0, 0, tz),
      isAllDay: true,
      tz,
    }
  }

  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i)
  if (!m) return null
  const [, yy, mo, dd, hh, mi, ss, z] = m
  if (z) {
    return {
      ms: Date.UTC(Number(yy), Number(mo) - 1, Number(dd), Number(hh), Number(mi), Number(ss)),
      isAllDay: false,
      tz: "UTC",
    }
  }
  const tz = resolveTzId(params.TZID)
  return {
    ms: zonedWallTimeToUtcMs(Number(yy), Number(mo) - 1, Number(dd), Number(hh), Number(mi), Number(ss), tz),
    isAllDay: false,
    tz,
  }
}

function parseDurationMs(raw?: string): number | null {
  if (!raw) return null
  const m = raw.trim().match(/^(-)?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i)
  if (!m) return null
  const sign = m[1] ? -1 : 1
  const weeks = Number(m[2] || 0)
  const days = Number(m[3] || 0)
  const hours = Number(m[4] || 0)
  const mins = Number(m[5] || 0)
  const secs = Number(m[6] || 0)
  const total = (((weeks * 7 + days) * 24 + hours) * 60 + mins) * 60 + secs
  return total > 0 ? sign * total * 1000 : null
}

function parseContentLine(line: string): { key: string; params: Record<string, string>; value: string } | null {
  const colonIdx = line.indexOf(":")
  if (colonIdx === -1) return null
  const left = line.slice(0, colonIdx)
  const value = line.slice(colonIdx + 1)
  const segments = left.split(";")
  const key = segments[0].trim().toUpperCase()
  const params: Record<string, string> = {}
  for (let i = 1; i < segments.length; i++) {
    const eq = segments[i].indexOf("=")
    if (eq !== -1) {
      const pk = segments[i].slice(0, eq).trim().toUpperCase()
      const pv = segments[i].slice(eq + 1).trim().replace(/^"+|"+$/g, "")
      params[pk] = pv
    }
  }
  return { key, params, value }
}

function parseRRule(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=")
    if (eq !== -1) {
      out[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim().toUpperCase()
    }
  }
  return out
}

function getLocalParts(ms: number, tz: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
  const parts = fmt.formatToParts(new Date(ms))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || "0")
  let hr = get("hour")
  if (hr === 24) hr = 0
  return { y: get("year"), m: get("month"), d: get("day"), h: hr, min: get("minute"), s: get("second") }
}

function expandEvent(ev: RawEvent, winStartMs: number, winEndMs: number): ParsedInterval[] {
  if (ev.status?.toUpperCase() === "CANCELLED") return []
  if (ev.transp?.toUpperCase() === "TRANSPARENT") return []

  const startInfo = parseIcsDateTime(ev.dtStartRaw, ev.dtStartParams)
  if (!startInfo) return []

  let durationMs = 0
  if (ev.dtEndRaw) {
    const endInfo = parseIcsDateTime(ev.dtEndRaw, ev.dtEndParams)
    if (endInfo && endInfo.ms > startInfo.ms) {
      durationMs = endInfo.ms - startInfo.ms
    }
  }
  if (durationMs <= 0 && ev.durationRaw) {
    const parsedDur = parseDurationMs(ev.durationRaw)
    if (parsedDur && parsedDur > 0) durationMs = parsedDur
  }
  if (durationMs <= 0) {
    durationMs = startInfo.isAllDay ? 24 * 3600_000 : 60 * 60_000
  }

  const out: ParsedInterval[] = []
  const exSet = new Set(ev.exdatesMs.map((t) => Math.floor(t / 60_000)))
  const pushIfValid = (sMs: number) => {
    const eMs = sMs + durationMs
    if (eMs <= winStartMs || sMs >= winEndMs) return
    if (exSet.has(Math.floor(sMs / 60_000))) return
    out.push({ startMs: Math.max(sMs, winStartMs), endMs: Math.min(eMs, winEndMs), uid: ev.uid })
  }

  if (!ev.rruleRaw) {
    pushIfValid(startInfo.ms)
    return out
  }

  const rule = parseRRule(ev.rruleRaw)
  const freq = rule.FREQ
  const interval = Math.max(1, Number(rule.INTERVAL || 1))
  const maxCount = rule.COUNT ? Math.max(1, Math.min(500, Number(rule.COUNT))) : 500
  let untilMs = winEndMs
  if (rule.UNTIL) {
    const uInfo = parseIcsDateTime(rule.UNTIL, {})
    if (uInfo) {
      untilMs = Math.min(untilMs, uInfo.isAllDay ? uInfo.ms + 24 * 3600_000 - 1 : uInfo.ms)
    }
  }

  const baseLocal = getLocalParts(startInfo.ms, startInfo.tz)
  const byDays = rule.BYDAY
    ? rule.BYDAY.split(",")
        .map((token) => token.slice(-2))
        .map((d) => DAY_MAP[d])
        .filter((n) => n !== undefined)
    : null

  let emitted = 0
  if (freq === "DAILY") {
    const maxIters = 400
    for (let i = 0; i < maxIters && emitted < maxCount; i++) {
      const occ = new Date(Date.UTC(baseLocal.y, baseLocal.m - 1, baseLocal.d + i * interval))
      const occMs = zonedWallTimeToUtcMs(
        occ.getUTCFullYear(),
        occ.getUTCMonth() + 1,
        occ.getUTCDate(),
        baseLocal.h,
        baseLocal.min,
        baseLocal.s,
        startInfo.tz
      )
      if (occMs > untilMs || occMs > winEndMs) break
      emitted++
      pushIfValid(occMs)
    }
  } else if (freq === "WEEKLY") {
    const baseUtcDate = new Date(Date.UTC(baseLocal.y, baseLocal.m - 1, baseLocal.d))
    const baseDow = baseUtcDate.getUTCDay()
    const targetDays = byDays && byDays.length > 0 ? Array.from(new Set(byDays)).sort((a, b) => a - b) : [baseDow]
    const weekStart = new Date(Date.UTC(baseLocal.y, baseLocal.m - 1, baseLocal.d - baseDow))
    const maxWeeks = 260
    for (let w = 0; w < maxWeeks && emitted < maxCount; w++) {
      const wOffset = w * interval * 7
      let passedWindow = false
      for (const dow of targetDays) {
        const occ = new Date(weekStart.getTime() + (wOffset + dow) * 86400_000)
        const occMs = zonedWallTimeToUtcMs(
          occ.getUTCFullYear(),
          occ.getUTCMonth() + 1,
          occ.getUTCDate(),
          baseLocal.h,
          baseLocal.min,
          baseLocal.s,
          startInfo.tz
        )
        if (occMs < startInfo.ms) continue
        if (occMs > untilMs || occMs > winEndMs) {
          passedWindow = true
          break
        }
        emitted++
        pushIfValid(occMs)
        if (emitted >= maxCount) break
      }
      if (passedWindow) break
    }
  } else if (freq === "MONTHLY") {
    const maxMonths = 120
    for (let m = 0; m < maxMonths && emitted < maxCount; m++) {
      const totalMonths = baseLocal.m - 1 + m * interval
      const ty = baseLocal.y + Math.floor(totalMonths / 12)
      const tm = (totalMonths % 12) + 1
      const daysInMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate()
      if (baseLocal.d > daysInMonth) continue
      const occMs = zonedWallTimeToUtcMs(ty, tm, baseLocal.d, baseLocal.h, baseLocal.min, baseLocal.s, startInfo.tz)
      if (occMs > untilMs || occMs > winEndMs) break
      emitted++
      pushIfValid(occMs)
    }
  } else {
    pushIfValid(startInfo.ms)
  }

  return out
}

function parseIcsToIntervals(icsText: string, winStartMs: number, winEndMs: number): ParsedInterval[] {
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "")
  const lines = unfolded.split(/\r?\n/)

  const events: RawEvent[] = []
  let current: RawEvent | null = null

  for (const line of lines) {
    const upper = line.trim().toUpperCase()
    if (upper === "BEGIN:VEVENT") {
      current = { uid: "", dtStartRaw: "", dtStartParams: {}, dtEndParams: {}, exdatesMs: [] }
      continue
    }
    if (upper === "END:VEVENT") {
      if (current && current.dtStartRaw) events.push(current)
      current = null
      continue
    }
    if (!current) continue

    const parsed = parseContentLine(line)
    if (!parsed) continue
    switch (parsed.key) {
      case "UID":
        current.uid = parsed.value.trim().slice(0, 180)
        break
      case "DTSTART":
        current.dtStartRaw = parsed.value
        current.dtStartParams = parsed.params
        break
      case "DTEND":
        current.dtEndRaw = parsed.value
        current.dtEndParams = parsed.params
        break
      case "DURATION":
        current.durationRaw = parsed.value
        break
      case "RRULE":
        current.rruleRaw = parsed.value
        break
      case "EXDATE":
        for (const piece of parsed.value.split(",")) {
          const ex = parseIcsDateTime(piece, parsed.params)
          if (ex) current.exdatesMs.push(ex.ms)
        }
        break
      case "STATUS":
        current.status = parsed.value.trim()
        break
      case "TRANSP":
        current.transp = parsed.value.trim()
        break
    }
  }

  const all: ParsedInterval[] = []
  for (const ev of events) {
    all.push(...expandEvent(ev, winStartMs, winEndMs))
  }

  // Sort and merge overlapping / adjacent intervals to keep blocked_slots compact
  all.sort((a, b) => a.startMs - b.startMs)
  const merged: ParsedInterval[] = []
  for (const iv of all) {
    if (iv.endMs <= iv.startMs) continue
    const last = merged[merged.length - 1]
    if (last && iv.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, iv.endMs)
    } else {
      merged.push({ ...iv })
    }
    if (merged.length >= MAX_INTERVALS_PER_STAFF) break
  }
  return merged
}

async function fetchIcsSafely(rawUrl: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const safeUrl = normalizeAndValidateUrl(rawUrl)
  if (!safeUrl) {
    return { ok: false, error: "URL de calendario inválida o no permitida por seguridad." }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(safeUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "ElevateNodeCalendarSync/1.0",
        Accept: "text/calendar, text/plain;q=0.9, */*;q=0.5",
      },
    })

    // Re-validate final URL after any redirects against SSRF
    if (res.url && !normalizeAndValidateUrl(res.url)) {
      return { ok: false, error: "La redirección del calendario apunta a un destino no permitido." }
    }

    if (!res.ok) {
      return { ok: false, error: `El calendario respondió HTTP ${res.status}. Verifica que el enlace privado siga activo.` }
    }

    const contentLength = Number(res.headers.get("content-length") || 0)
    if (contentLength > MAX_BODY_BYTES) {
      return { ok: false, error: "El archivo iCal excede el límite máximo permitido (3 MB)." }
    }

    const buf = await res.arrayBuffer()
    if (buf.byteLength > MAX_BODY_BYTES) {
      return { ok: false, error: "El archivo iCal excede el límite máximo permitido (3 MB)." }
    }
    const text = new TextDecoder("utf-8").decode(buf)
    if (!text.toUpperCase().includes("BEGIN:VCALENDAR")) {
      return { ok: false, error: "El enlace no devolvió un calendario iCal (.ics) válido." }
    }
    return { ok: true, text }
  } catch (err: any) {
    const msg = err?.name === "AbortError" ? "Tiempo de espera agotado al descargar el calendario." : (err?.message || "No se pudo descargar el calendario.")
    return { ok: false, error: msg.slice(0, 220) }
  } finally {
    clearTimeout(timer)
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? ""
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  const cronSecret = Deno.env.get("CRON_SECRET") ?? ""

  const authHeader = req.headers.get("authorization") ?? ""
  const reqCronSecret = req.headers.get("x-cron-secret") ?? ""

  const isCronAuth =
    Boolean(serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`) ||
    Boolean(cronSecret && reqCronSecret === cronSecret)

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey)

  let targetStaffId: string | null = null

  if (!isCronAuth) {
    // Manual sync from authenticated B2B owner/member
    const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : ""
    if (!jwt) {
      return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(jwt)
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    let body: any = {}
    try {
      body = await req.json()
    } catch {
      body = {}
    }

    targetStaffId = typeof body?.staffId === "string" ? body.staffId.trim() : null
    if (!targetStaffId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetStaffId)) {
      return new Response(JSON.stringify({ ok: false, error: "staffId válido requerido." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    const { data: staffCheck } = await supabaseAdmin
      .from("staff_specialists")
      .select("id, business_id")
      .eq("id", targetStaffId)
      .maybeSingle()

    if (!staffCheck) {
      return new Response(JSON.stringify({ ok: false, error: "Especialista no encontrado." }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    const [{ data: ownerRow }, { data: adminRow }] = await Promise.all([
      supabaseAdmin
        .from("business_owners")
        .select("user_id")
        .eq("business_id", staffCheck.business_id)
        .eq("user_id", userData.user.id)
        .maybeSingle(),
      supabaseAdmin
        .from("platform_admins")
        .select("user_id")
        .eq("user_id", userData.user.id)
        .maybeSingle(),
    ])

    if (!ownerRow && !adminRow) {
      return new Response(JSON.stringify({ ok: false, error: "Forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }
  }

  try {
    let query = supabaseAdmin
      .from("staff_specialists")
      .select("id, business_id, name, external_ical_url, ical_sync_enabled")
      .eq("is_active", true)
      .eq("ical_sync_enabled", true)
      .not("external_ical_url", "is", null)

    if (targetStaffId) {
      query = query.eq("id", targetStaffId)
    }

    const { data: staffList, error: listErr } = await query
    if (listErr) throw new Error(listErr.message)

    const nowMs = Date.now()
    const winStartMs = nowMs - WINDOW_PAST_DAYS * 86400_000
    const winEndMs = nowMs + WINDOW_FUTURE_DAYS * 86400_000

    const results: Array<{ staffId: string; ok: boolean; syncedCount?: number; error?: string }> = []

    for (const st of staffList || []) {
      const fetchRes = await fetchIcsSafely(String(st.external_ical_url || ""))
      const nowIso = new Date().toISOString()

      if (!fetchRes.ok) {
        // Keep previously valid synced blocks intact on transient fetch errors
        await supabaseAdmin
          .from("staff_specialists")
          .update({
            ical_last_synced_at: nowIso,
            ical_last_sync_status: "error",
            ical_last_sync_error: fetchRes.error,
          })
          .eq("id", st.id)
        results.push({ staffId: st.id, ok: false, error: fetchRes.error })
        continue
      }

      const intervals = parseIcsToIntervals(fetchRes.text, winStartMs, winEndMs)

      // Replace synced blocks atomically for this specialist (manual blocks are untouched)
      const { error: delErr } = await supabaseAdmin
        .from("blocked_slots")
        .delete()
        .eq("specialist_id", st.id)
        .eq("source", "ical_sync")

      if (delErr) {
        await supabaseAdmin
          .from("staff_specialists")
          .update({
            ical_last_synced_at: nowIso,
            ical_last_sync_status: "error",
            ical_last_sync_error: delErr.message.slice(0, 220),
          })
          .eq("id", st.id)
        results.push({ staffId: st.id, ok: false, error: delErr.message })
        continue
      }

      if (intervals.length > 0) {
        const rows = intervals.map((iv) => ({
          business_id: st.business_id,
          specialist_id: st.id,
          start_at: new Date(iv.startMs).toISOString(),
          end_at: new Date(iv.endMs).toISOString(),
          // Privacy by design: never store personal/corporate meeting titles
          reason: "Calendario externo (Ocupado)",
          source: "ical_sync",
          external_uid: iv.uid || null,
        }))

        const { error: insErr } = await supabaseAdmin.from("blocked_slots").insert(rows)
        if (insErr) {
          await supabaseAdmin
            .from("staff_specialists")
            .update({
              ical_last_synced_at: nowIso,
              ical_last_sync_status: "error",
              ical_last_sync_error: insErr.message.slice(0, 220),
            })
            .eq("id", st.id)
          results.push({ staffId: st.id, ok: false, error: insErr.message })
          continue
        }
      }

      await supabaseAdmin
        .from("staff_specialists")
        .update({
          ical_last_synced_at: nowIso,
          ical_last_sync_status: "ok",
          ical_last_sync_error: null,
          ical_synced_events_count: intervals.length,
        })
        .eq("id", st.id)

      results.push({ staffId: st.id, ok: true, syncedCount: intervals.length })
    }

    if (targetStaffId) {
      const single = results[0]
      if (!single) {
        return new Response(
          JSON.stringify({ ok: false, error: "Activa la sincronización y guarda una URL válida primero." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        )
      }
      return new Response(JSON.stringify(single), {
        status: single.ok ? 200 : 422,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      })
    }

    return new Response(
      JSON.stringify({ ok: true, processed: results.length, results }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    )
  } catch (err: any) {
    return new Response(
      JSON.stringify({ ok: false, error: err?.message || "Error interno de sincronización" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    )
  }
})
