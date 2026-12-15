import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
}

function getMexicoDateStr(offsetDays = 0): string {
  const now = new Date()
  const mxStr = now.toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
  const [y, m, d] = mxStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays))
  return dt.toISOString().split('T')[0]
}

function getHoursUntilAppointment(dateStr: string, timeSlot: string): number {
  const iso = `${dateStr}T${timeSlot}:00-06:00`
  const targetMs = new Date(iso).getTime()
  return (targetMs - Date.now()) / (1000 * 60 * 60)
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const cronSecret = Deno.env.get('CRON_SECRET') ?? ''
  const authHeader = req.headers.get('authorization') ?? ''
  const reqCronSecret = req.headers.get('x-cron-secret') ?? ''

  const authorizedByServiceRole = Boolean(serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`)
  const authorizedByCron = Boolean(cronSecret && reqCronSecret === cronSecret)

  if (!authorizedByServiceRole && !authorizedByCron) {
    return new Response(
      JSON.stringify({ error: 'Unauthorized: valid service_role bearer or x-cron-secret required' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
    )
  }

  try {
    const url = new URL(req.url)
    const dryRunParam = url.searchParams.get('dry_run') === 'true'
    const webhookUrl = Deno.env.get('REMINDER_WEBHOOK_URL') ?? ''
    const resendApiKey = Deno.env.get('RESEND_API_KEY') ?? ''
    const hasExternalChannel = Boolean(webhookUrl || resendApiKey)

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      serviceRoleKey
    )

    const todayStr = getMexicoDateStr(0)
    const tomorrowStr = getMexicoDateStr(1)

    const { data: appts, error } = await supabaseAdmin
      .from('appointments')
      .select(`
        id, business_id, client_name, client_phone, client_email,
        appointment_date, time_slot, manage_token,
        reminder_24h_sent, reminder_2h_sent,
        businesses ( name, slug ),
        services ( name )
      `)
      .eq('status', 'confirmada')
      .gte('appointment_date', todayStr)
      .lte('appointment_date', tomorrowStr)
      .or('reminder_24h_sent.eq.false,reminder_2h_sent.eq.false')

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      })
    }

    const processed: Array<{ id: string; window: '24h' | '2h'; mode: string; sent: boolean }> = []

    for (const appt of appts || []) {
      const hoursLeft = getHoursUntilAppointment(appt.appointment_date, appt.time_slot)
      if (!Number.isFinite(hoursLeft) || hoursLeft < 0) continue

      let windowType: '24h' | '2h' | null = null
      if (hoursLeft <= 2.5 && !appt.reminder_2h_sent) {
        windowType = '2h'
      } else if (hoursLeft <= 24.5 && hoursLeft > 2.5 && !appt.reminder_24h_sent) {
        windowType = '24h'
      }

      if (!windowType) continue

      const bizName = (appt as any).businesses?.name || 'Tu estudio'
      const svcName = (appt as any).services?.name || 'tu servicio'
      const manageUrl = `https://elevate-b2c.vercel.app/?manage=${appt.manage_token}`
      const message = `Hola ${appt.client_name}, recordatorio de tu cita en ${bizName} (${svcName}) el ${appt.appointment_date} a las ${appt.time_slot} hrs. Gestiona o reprograma aquí: ${manageUrl}`

      let dispatched = false
      let mode = 'dry_run_log'

      if (!dryRunParam && webhookUrl) {
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            appointmentId: appt.id,
            window: windowType,
            clientName: appt.client_name,
            clientPhone: appt.client_phone,
            clientEmail: appt.client_email,
            message,
            manageUrl,
          }),
        })
        dispatched = res.ok
        mode = 'webhook'
      } else if (!dryRunParam && resendApiKey && appt.client_email) {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: 'Elevate Node <noreply@elevatenode.com>',
            to: [appt.client_email],
            subject: `Recordatorio de cita (${windowType}) — ${bizName}`,
            text: message,
          }),
        })
        dispatched = res.ok
        mode = 'resend'
      } else {
        console.log(`[REMINDER-${windowType} DRY-RUN/LOG] ${appt.client_name} (${appt.client_phone}): ${message}`)
        dispatched = !dryRunParam
        mode = dryRunParam ? 'explicit_dry_run' : 'dry_run_log'
      }

      if (dispatched && !dryRunParam) {
        const updateField = windowType === '2h'
          ? { reminder_2h_sent: true }
          : { reminder_24h_sent: true }
        await supabaseAdmin.from('appointments').update(updateField).eq('id', appt.id)
      }

      processed.push({ id: appt.id, window: windowType, mode, sent: dispatched })
    }

    return new Response(
      JSON.stringify({
        ok: true,
        hasExternalChannel,
        dryRun: dryRunParam,
        scanned: (appts || []).length,
        processedCount: processed.length,
        processed,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err?.message || 'Error en send-appointment-reminders' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
