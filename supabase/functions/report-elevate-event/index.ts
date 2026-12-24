import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { deliverWebPush } from '../_shared/webpush.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALLOWED_EVENT_TYPES = new Set(['support_request', 'pilot_request', 'new_partner_draft', 'client_error'])
const ALLOWED_SEVERITIES = new Set(['info', 'warning', 'error', 'critical'])
const ALLOWED_SOURCES = new Set(['b2b', 'b2c', 'dashboard', 'system'])

const EVENT_PREFIX: Record<string, string> = {
  support_request: '[SOPORTE]',
  pilot_request: '[PILOTO ASISTIDO]',
  new_partner_draft: '[NUEVO BORRADOR]',
  client_error: '[ERROR APP]',
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const resendApiKey = Deno.env.get('RESEND_API_KEY') ?? ''

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey)

    const authHeader = req.headers.get('authorization') ?? ''
    let authUser: { id: string; email?: string } | null = null
    if (authHeader.startsWith('Bearer ') && supabaseAnonKey) {
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      })
      const { data: userData } = await userClient.auth.getUser()
      if (userData?.user?.id) {
        authUser = { id: userData.user.id, email: userData.user.email }
      }
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return new Response(JSON.stringify({ ok: false, error: 'JSON inválido' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    const eventType = String(body.eventType || '').trim()

    // Special CEO Push self-test action
    if (eventType === 'ceo_test_push') {
      if (!authUser) {
        return new Response(JSON.stringify({ ok: false, error: 'Sesión CEO requerida.' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 401,
        })
      }
      const { data: adminRows } = await supabaseAdmin
        .from('platform_admins')
        .select('user_id, email')
        .or(`user_id.eq.${authUser.id}${authUser.email ? `,email.ilike.${authUser.email}` : ''}`)
        .limit(1)
      if (!adminRows || adminRows.length === 0) {
        return new Response(JSON.stringify({ ok: false, error: 'No autorizado (solo CEO).' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 403,
        })
      }
      const pushRes = await deliverWebPush(supabaseAdmin, {
        recipientRole: 'ceo',
        type: 'ceo_alert',
        title: 'Push CEO Elevate Node activo',
        body: 'Recibirás aquí alertas de soporte, altas en borrador, pilotos y errores.',
        actionUrl: '/#elevate-overview',
      })
      return new Response(JSON.stringify({ ok: true, ...pushRes }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (!ALLOWED_EVENT_TYPES.has(eventType)) {
      return new Response(JSON.stringify({ ok: false, error: 'eventType inválido' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    const existingEventId = typeof body.existingEventId === 'string' && UUID_REGEX.test(body.existingEventId)
      ? body.existingEventId
      : null

    let eventRow: any = null

    if (existingEventId) {
      const { data: existing } = await supabaseAdmin
        .from('elevate_support_events')
        .select('*')
        .eq('id', existingEventId)
        .single()
      if (!existing) {
        return new Response(JSON.stringify({ ok: false, error: 'Evento no encontrado' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 404,
        })
      }
      if (existing.email_dispatched && existing.push_dispatched) {
        return new Response(JSON.stringify({ ok: true, skipped: true, eventId: existing.id }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        })
      }
      eventRow = existing
    } else {
      const subject = String(body.subject || 'Notificación Elevate Node').trim().slice(0, 160)
      const message = String(body.message || 'Sin detalle adicional.').trim().slice(0, 2500)
      const severity = ALLOWED_SEVERITIES.has(String(body.severity))
        ? String(body.severity)
        : (eventType === 'client_error' ? 'error' : eventType === 'support_request' ? 'warning' : 'info')
      const sourceApp = ALLOWED_SOURCES.has(String(body.sourceApp)) ? String(body.sourceApp) : 'b2b'
      const businessId = typeof body.businessId === 'string' && UUID_REGEX.test(body.businessId) ? body.businessId : null
      const businessFolio = body.businessFolio ? String(body.businessFolio).trim().slice(0, 32) : null
      const businessName = body.businessName ? String(body.businessName).trim().slice(0, 120) : null
      const verticalKey = body.verticalKey ? String(body.verticalKey).trim().slice(0, 40) : null
      const reporterEmail = (authUser?.email || (body.reporterEmail ? String(body.reporterEmail).trim() : '') || null)?.slice(0, 160) || null
      const reporterPhone = body.reporterPhone ? String(body.reporterPhone).trim().slice(0, 40) : null
      const section = body.section ? String(body.section).trim().slice(0, 60) : null
      const metadata = body.metadata && typeof body.metadata === 'object' ? body.metadata : {}

      if (eventType === 'client_error') {
        const cutoff = new Date(Date.now() - 60 * 1000).toISOString()
        const { data: dupes } = await supabaseAdmin
          .from('elevate_support_events')
          .select('id')
          .eq('event_type', 'client_error')
          .eq('subject', subject)
          .gte('created_at', cutoff)
          .limit(1)
        if (dupes && dupes.length > 0) {
          return new Response(JSON.stringify({ ok: true, deduplicated: true, eventId: dupes[0].id }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 200,
          })
        }
      }

      const { data: inserted, error: insertErr } = await supabaseAdmin
        .from('elevate_support_events')
        .insert({
          event_type: eventType,
          severity,
          source_app: sourceApp,
          business_id: businessId,
          business_folio: businessFolio,
          business_name: businessName,
          vertical_key: verticalKey,
          reporter_user_id: authUser?.id || null,
          reporter_email: reporterEmail,
          reporter_phone: reporterPhone,
          section,
          subject,
          message,
          metadata,
        })
        .select('*')
        .single()

      if (insertErr || !inserted) {
        return new Response(JSON.stringify({ ok: false, error: insertErr?.message || 'Error guardando evento' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 500,
        })
      }
      eventRow = inserted
    }

    // Resolve CEO emails
    const { data: admins } = await supabaseAdmin.from('platform_admins').select('email')
    const ceoEmails = Array.from(
      new Set(
        (admins || [])
          .map((r: any) => (typeof r?.email === 'string' ? r.email.trim().toLowerCase() : ''))
          .filter((e: string) => e.includes('@'))
      )
    )
    if (ceoEmails.length === 0) ceoEmails.push('xavieraivillanueva@gmail.com')

    const prefix = EVENT_PREFIX[eventRow.event_type] || '[EVENTO]'
    const emailSubject = `${prefix} ${eventRow.subject}`.slice(0, 180)
    const dashboardUrl = 'https://purereserve-dashboard.vercel.app/#elevate-overview'

    let emailSent = Boolean(eventRow.email_dispatched)
    if (!emailSent && resendApiKey) {
      const textBody = [
        `${prefix} ${eventRow.subject}`,
        `Negocio: ${eventRow.business_name || 'N/A'} (${eventRow.business_folio || 'Sin folio'})`,
        `Giro: ${eventRow.vertical_key || 'N/A'} | App: ${eventRow.source_app} | Sección: ${eventRow.section || 'N/A'}`,
        `Remitente: ${eventRow.reporter_email || 'Anónimo'} ${eventRow.reporter_phone ? `| Tel: ${eventRow.reporter_phone}` : ''}`,
        '',
        eventRow.message,
        '',
        `Abrir Dashboard Maestro: ${dashboardUrl}`,
      ].join('\n')

      const htmlBody = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #0B0C10; color: #F1F5F9; border: 1px solid #222631; border-radius: 12px; overflow: hidden;">
          <div style="padding: 16px 20px; background: #12141A; border-bottom: 1px solid #D8B25A40;">
            <strong style="color: #D8B25A; font-size: 13px; letter-spacing: 0.05em;">${escapeHtml(prefix)} ELEVATE NODE</strong>
            <h2 style="margin: 6px 0 0; font-size: 18px; color: #FFFFFF;">${escapeHtml(eventRow.subject)}</h2>
          </div>
          <div style="padding: 18px 20px; font-size: 13px; line-height: 1.55;">
            <p style="margin: 0 0 8px; color: #9AA3B8;">
              <strong style="color:#fff;">Negocio:</strong> ${escapeHtml(eventRow.business_name || 'N/A')} (${escapeHtml(eventRow.business_folio || 'Sin folio')})<br/>
              <strong style="color:#fff;">Giro / App:</strong> ${escapeHtml(eventRow.vertical_key || 'N/A')} · ${escapeHtml(eventRow.source_app)} · ${escapeHtml(eventRow.section || 'N/A')}<br/>
              <strong style="color:#fff;">Remitente:</strong> ${escapeHtml(eventRow.reporter_email || 'Anónimo')}${eventRow.reporter_phone ? ` · Tel: ${escapeHtml(eventRow.reporter_phone)}` : ''}
            </p>
            <div style="margin: 14px 0; padding: 12px 14px; background: #161922; border-radius: 8px; border: 1px solid #252A36; white-space: pre-wrap;">${escapeHtml(eventRow.message)}</div>
            <a href="${dashboardUrl}" style="display: inline-block; margin-top: 8px; padding: 10px 16px; background: #D8B25A; color: #0B0C10; font-weight: 700; text-decoration: none; border-radius: 8px; font-size: 13px;">Abrir Dashboard Maestro</a>
          </div>
        </div>
      `

      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: 'Elevate Node Alertas <noreply@elevatenode.com>',
            to: ceoEmails,
            subject: emailSubject,
            text: textBody,
            html: htmlBody,
          }),
        })
        if (res.ok) emailSent = true
        else console.warn('[REPORT-EVENT-RESEND]', res.status, await res.text())
      } catch (err) {
        console.warn('[REPORT-EVENT-RESEND-ERR]', err)
      }
    }

    let pushSent = 0
    let subscriptionsFound = 0
    if (!eventRow.push_dispatched) {
      const pushTitle = `${prefix} ${eventRow.business_name || eventRow.subject}`.slice(0, 80)
      const pushBody = eventRow.message.slice(0, 140)
      const pushRes = await deliverWebPush(supabaseAdmin, {
        recipientRole: 'ceo',
        type: 'ceo_alert',
        title: pushTitle,
        body: pushBody,
        actionUrl: '/#elevate-overview',
      })
      pushSent = pushRes.pushSent
      subscriptionsFound = pushRes.subscriptionsFound
    }

    await supabaseAdmin
      .from('elevate_support_events')
      .update({
        email_dispatched: emailSent,
        push_dispatched: Boolean(eventRow.push_dispatched) || pushSent > 0,
      })
      .eq('id', eventRow.id)

    return new Response(
      JSON.stringify({
        ok: true,
        eventId: eventRow.id,
        emailSent,
        pushSent,
        subscriptionsFound,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  } catch (err: any) {
    console.error('[REPORT-EVENT-ERR]', err?.message || err)
    return new Response(
      JSON.stringify({ ok: false, error: err?.message || 'Error interno en report-elevate-event' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
