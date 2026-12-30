import { supabase, supabaseAnonKey, supabaseUrl } from './supabase'
import { isChunkLoadError, triggerStaleChunkReload } from './chunkRecovery'

export type ElevateEventType =
  | 'support_request'
  | 'pilot_request'
  | 'new_partner_draft'
  | 'client_error'
  | 'payment_error'
  | 'perf_warning'

export type ElevateEventSeverity = 'info' | 'warning' | 'error' | 'critical'

export type BreadcrumbCategory = 'click' | 'nav' | 'network' | 'console' | 'payment'

export interface TelemetryBreadcrumb {
  ts: string
  category: BreadcrumbCategory
  message: string
  data?: Record<string, unknown>
}

export interface ReportElevateEventPayload {
  eventType: ElevateEventType
  severity?: ElevateEventSeverity
  sourceApp?: 'b2b' | 'b2c' | 'dashboard' | 'system'
  existingEventId?: string | null
  businessId?: string | null
  businessFolio?: string | null
  businessName?: string | null
  verticalKey?: string | null
  reporterEmail?: string | null
  reporterPhone?: string | null
  section?: string | null
  subject: string
  message: string
  fingerprint?: string | null
  appRelease?: string | null
  metadata?: Record<string, unknown>
}

const MAX_BREADCRUMBS = 25
const breadcrumbs: TelemetryBreadcrumb[] = []
const lastSentMap = new Map<string, number>()

function getAppRelease(): string {
  try {
    const envRel = (import.meta as any)?.env?.VITE_APP_RELEASE
    if (envRel) return String(envRel).slice(0, 48)
    const src = document.querySelector('script[type="module"]')?.getAttribute('src') || ''
    if (src) return src.split('/').pop()?.slice(-24) || 'web'
  } catch {
    // ignore
  }
  return 'web'
}

function getTelemetryContext(): Record<string, unknown> {
  if (typeof window === 'undefined') return {}
  return {
    appRelease: getAppRelease(),
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    breadcrumbs: breadcrumbs.slice(-MAX_BREADCRUMBS),
  }
}

export function addBreadcrumb(
  category: BreadcrumbCategory,
  message: string,
  data?: Record<string, unknown>
): void {
  const cleanMsg = String(message || '').trim().slice(0, 140)
  if (!cleanMsg) return
  breadcrumbs.push({
    ts: new Date().toISOString(),
    category,
    message: cleanMsg,
    ...(data ? { data } : {}),
  })
  if (breadcrumbs.length > MAX_BREADCRUMBS) {
    breadcrumbs.splice(0, breadcrumbs.length - MAX_BREADCRUMBS)
  }
}

function shouldThrottle(key: string, windowMs = 60_000): boolean {
  const now = Date.now()
  const prev = lastSentMap.get(key) || 0
  if (now - prev < windowMs) return true
  lastSentMap.set(key, now)
  return false
}

export async function reportElevateEvent(
  payload: ReportElevateEventPayload
): Promise<{ ok: boolean; eventId?: string; grouped?: boolean; error?: string }> {
  try {
    let bearer = supabaseAnonKey
    let sessionEmail: string | null = null
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.access_token) bearer = session.access_token
      if (session?.user?.email) sessionEmail = session.user.email
    } catch {
      // fallback to anon key
    }

    const isErrorEvent =
      payload.eventType === 'client_error' ||
      payload.eventType === 'payment_error' ||
      payload.eventType === 'perf_warning'
    const appRelease = payload.appRelease || getAppRelease()
    const mergedMeta = isErrorEvent
      ? { ...getTelemetryContext(), ...(payload.metadata || {}) }
      : (payload.metadata || {})

    const res = await fetch(`${supabaseUrl}/functions/v1/report-elevate-event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        sourceApp: 'b2b',
        ...payload,
        appRelease,
        reporterEmail: payload.reporterEmail || sessionEmail || null,
        metadata: mergedMeta,
      }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}` }
    }
    return { ok: true, eventId: json?.eventId, grouped: Boolean(json?.grouped) }
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Error de conexión' }
  }
}

export function reportPaymentError(params: {
  stage: string
  paymentMethod: string
  amount?: number
  businessId?: string | null
  businessName?: string | null
  appointmentId?: string | null
  errorMessage: string
  errorCode?: string | null
  extra?: Record<string, unknown>
}): void {
  const cleanMsg = String(params.errorMessage || 'Error de pago').trim().slice(0, 400)
  const code = params.errorCode ? String(params.errorCode).slice(0, 64) : null
  addBreadcrumb('payment', `Fallo ${params.paymentMethod} (${params.stage}): ${cleanMsg}`, {
    amount: params.amount,
    errorCode: code,
  })
  const fp = `b2b:payment:${params.stage}:${params.paymentMethod}:${code || cleanMsg.slice(0, 60)}`
  if (shouldThrottle(fp, 20_000)) return

  void reportElevateEvent({
    eventType: 'payment_error',
    severity: 'critical',
    sourceApp: 'b2b',
    businessId: params.businessId || null,
    businessName: params.businessName || null,
    section: typeof window !== 'undefined' ? window.location.pathname + window.location.search : '',
    subject: `[${params.paymentMethod}] ${params.stage}: ${cleanMsg}`.slice(0, 150),
    message: `Fallo en flujo de pago (${params.stage}).\nMétodo: ${params.paymentMethod}${
      params.amount != null ? `\nMonto: $${params.amount} MXN` : ''
    }${code ? `\nCódigo: ${code}` : ''}${
      params.appointmentId ? `\nCita ID: ${params.appointmentId}` : ''
    }\nDetalle: ${cleanMsg}`,
    fingerprint: fp,
    metadata: {
      payment: {
        stage: params.stage,
        paymentMethod: params.paymentMethod,
        amount: params.amount ?? null,
        errorCode: code,
        appointmentId: params.appointmentId || null,
      },
      ...(params.extra || {}),
    },
  })
}

export function installGlobalErrorReporter(sourceApp: 'b2b' | 'b2c') {
  if (typeof window === 'undefined') return
  const key = `__elevateErrorReporter_${sourceApp}`
  if ((window as any)[key]) return
  ;(window as any)[key] = true

  addBreadcrumb('nav', `Inicio ${window.location.pathname}${window.location.search}`)

  const sendError = (rawMessage: string, stack?: string, extra?: Record<string, unknown>) => {
    const msg = String(rawMessage || '').trim()
    if (!msg) return
    if (/ResizeObserver loop|Script error\.?|Non-Error promise rejection captured/i.test(msg)) return

    if (isChunkLoadError(msg) && triggerStaleChunkReload()) {
      return
    }

    const fp = `${sourceApp}:client_error:${msg.slice(0, 100)}`
    if (shouldThrottle(fp, 60_000)) return

    void reportElevateEvent({
      eventType: 'client_error',
      severity: 'error',
      sourceApp,
      section: window.location.pathname + window.location.search,
      subject: msg.slice(0, 150),
      message: `${msg}\n\nURL: ${window.location.href}${stack ? `\n\nStack:\n${stack.slice(0, 1200)}` : ''}`,
      fingerprint: fp,
      metadata: extra,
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

  // Safe click breadcrumbs (never read input values or PII)
  document.addEventListener(
    'click',
    (event) => {
      const target = (event.target as HTMLElement | null)?.closest?.('button, a, [role="button"]') as HTMLElement | null
      if (!target) return
      const label = (
        target.getAttribute('aria-label') ||
        target.getAttribute('title') ||
        target.textContent ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60)
      if (!label) return
      addBreadcrumb('click', `${target.tagName.toLowerCase()}: ${label}`)
    },
    { capture: true, passive: true }
  )

  // Navigation breadcrumbs
  window.addEventListener('popstate', () => {
    addBreadcrumb('nav', `Ruta ${window.location.pathname}${window.location.search}`)
  })
  window.addEventListener('hashchange', () => {
    addBreadcrumb('nav', `Hash ${window.location.hash.slice(0, 60)}`)
  })

  // Safe console.error breadcrumb capture
  const origConsoleError = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    try {
      const summary = args
        .map(a => (a instanceof Error ? a.message : typeof a === 'string' ? a : ''))
        .filter(Boolean)
        .join(' ')
        .slice(0, 120)
      if (summary) addBreadcrumb('console', summary)
    } catch {
      // ignore
    }
    origConsoleError(...args)
  }

  // Safe fetch wrapper: record slow/failed network breadcrumbs & throttled perf_warning (>5s)
  if (typeof window.fetch === 'function' && !(window as any).__elevateFetchWrapped) {
    ;(window as any).__elevateFetchWrapped = true
    const origFetch = window.fetch.bind(window)
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!rawUrl || rawUrl.includes('report-elevate-event')) {
        return origFetch(input, init)
      }
      const method = (init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET') || 'GET').toUpperCase()
      let safePath = rawUrl.slice(0, 100)
      try {
        const u = new URL(rawUrl, window.location.origin)
        safePath = `${u.pathname}`.slice(0, 90)
      } catch {
        // ignore
      }
      const t0 = performance.now()
      try {
        const res = await origFetch(input, init)
        const ms = Math.round(performance.now() - t0)
        if (res.status >= 400 || ms > 3000) {
          addBreadcrumb('network', `${method} ${safePath} → ${res.status} (${ms}ms)`, { status: res.status, ms })
        }
        if (ms > 5000 && !shouldThrottle(`perf:${method}:${safePath}`, 120_000)) {
          void reportElevateEvent({
            eventType: 'perf_warning',
            severity: 'warning',
            sourceApp,
            section: window.location.pathname + window.location.search,
            subject: `Red lenta (${ms}ms): ${method} ${safePath}`.slice(0, 150),
            message: `La petición ${method} ${safePath} tardó ${ms}ms (HTTP ${res.status}).`,
            fingerprint: `${sourceApp}:perf:${method}:${safePath}`,
            metadata: { durationMs: ms, status: res.status, method, path: safePath },
          })
        }
        return res
      } catch (err: any) {
        const ms = Math.round(performance.now() - t0)
        addBreadcrumb('network', `${method} ${safePath} → ERROR (${ms}ms)`, { ms })
        throw err
      }
    }
  }
}
