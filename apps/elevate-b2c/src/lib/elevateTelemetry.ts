import { supabase, supabaseAnonKey, supabaseUrl } from './supabase'

export interface ReportElevateEventPayload {
  eventType: 'support_request' | 'pilot_request' | 'new_partner_draft' | 'client_error'
  severity?: 'info' | 'warning' | 'error' | 'critical'
  sourceApp?: 'b2b' | 'b2c' | 'dashboard' | 'system'
  businessId?: string | null
  businessFolio?: string | null
  businessName?: string | null
  section?: string | null
  subject: string
  message: string
  metadata?: Record<string, unknown>
}

export async function reportElevateEvent(payload: ReportElevateEventPayload): Promise<void> {
  try {
    let bearer = supabaseAnonKey
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.access_token) bearer = session.access_token
    } catch {
      // fallback to anon key
    }
    await fetch(`${supabaseUrl}/functions/v1/report-elevate-event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        sourceApp: 'b2c',
        ...payload,
      }),
    })
  } catch {
    // silent fail — telemetry must never block UX
  }
}

const lastSentMap = new Map<string, number>()

export function installGlobalErrorReporter(sourceApp: 'b2c' | 'b2b' = 'b2c') {
  if (typeof window === 'undefined') return
  const key = `__elevateErrorReporter_${sourceApp}`
  if ((window as any)[key]) return
  ;(window as any)[key] = true

  const sendError = (rawMessage: string, stack?: string, extra?: Record<string, unknown>) => {
    const msg = String(rawMessage || '').trim()
    if (!msg) return
    if (/ResizeObserver loop|Script error\.?|Non-Error promise rejection captured/i.test(msg)) return

    const dedupeKey = msg.slice(0, 100)
    const now = Date.now()
    const prev = lastSentMap.get(dedupeKey) || 0
    if (now - prev < 60_000) return
    lastSentMap.set(dedupeKey, now)

    void reportElevateEvent({
      eventType: 'client_error',
      severity: 'error',
      sourceApp,
      section: window.location.pathname + window.location.search,
      subject: msg.slice(0, 150),
      message: `${msg}\n\nURL: ${window.location.href}${stack ? `\n\nStack:\n${stack.slice(0, 1200)}` : ''}`,
      metadata: {
        userAgent: navigator.userAgent,
        ...extra,
      },
    })
  }

  window.addEventListener('error', (event) => {
    sendError(event.message || String(event.error || ''), event.error?.stack, {
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    })
  })

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason
    const message = reason?.message || String(reason || 'Unhandled Promise Rejection')
    sendError(message, reason?.stack, { type: 'unhandledrejection' })
  })
}
