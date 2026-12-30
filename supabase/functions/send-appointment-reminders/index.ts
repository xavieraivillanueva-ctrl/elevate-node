import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { notifyAndPush } from '../_shared/webpush.ts'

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

function getMexicoHour(): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Mexico_City',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(new Date())
  const hourVal = Number(parts.find(p => p.type === 'hour')?.value ?? '12')
  return Number.isFinite(hourVal) ? hourVal % 24 : 12
}

function diffCalendarDays(earlierDateStr: string, laterDateStr: string): number {
  const [y1, m1, d1] = earlierDateStr.split('-').map(Number)
  const [y2, m2, d2] = laterDateStr.split('-').map(Number)
  const ms1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1)
  const ms2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1)
  return Math.round((ms2 - ms1) / (1000 * 60 * 60 * 24))
}

function normalizePhone(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '')
  return digits.length > 10 ? digits.slice(-10) : digits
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
    const resendApiKey = Deno.env.get('RESEND_API_KEY') ?? ''

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      serviceRoleKey
    )

    const todayStr = getMexicoDateStr(0)
    const tomorrowStr = getMexicoDateStr(1)
    const mxHour = getMexicoHour()

    // =========================================================================
    // SECTION 1: Upcoming appointment reminders (24h and 2h windows)
    // =========================================================================
    const { data: appts, error } = await supabaseAdmin
      .from('appointments')
      .select(`
        id, business_id, user_id, client_name, client_phone, client_email,
        appointment_date, time_slot, manage_token,
        reminder_24h_sent, reminder_2h_sent,
        businesses ( name, slug ),
        services ( name )
      `)
      .eq('status', 'confirmada')
      .not('payment_status', 'in', '(pending_spei,cancelled_hold,refunded)')
      .gte('appointment_date', todayStr)
      .lte('appointment_date', tomorrowStr)
      .or('reminder_24h_sent.eq.false,reminder_2h_sent.eq.false')

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      })
    }

    const processed: Array<{ id: string; window: '24h' | '2h'; pushSent: number; sent: boolean }> = []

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
      const actionUrl = appt.manage_token ? `/?manage=${appt.manage_token}` : '/?tab=citas'
      const title = windowType === '2h'
        ? `Tu cita en ${bizName} es en 2 horas`
        : `Recordatorio de tu cita mañana en ${bizName}`
      const body = `Hola ${appt.client_name}, te esperamos para ${svcName} el ${appt.appointment_date} a las ${appt.time_slot} hrs.`

      let pushSent = 0
      if (!dryRunParam) {
        const res = await notifyAndPush(supabaseAdmin, {
          recipientRole: 'client',
          recipientUserId: appt.user_id,
          recipientPhone: appt.client_phone,
          businessId: appt.business_id,
          appointmentId: appt.id,
          type: windowType === '2h' ? 'reminder_2h' : 'reminder_24h',
          title,
          body,
          actionUrl,
        })
        pushSent = res.pushSent

        if (resendApiKey && appt.client_email) {
          try {
            const emailRes = await fetch('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${resendApiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                from: 'Elevate Node <noreply@elevatenode.com>',
                to: [appt.client_email],
                subject: title,
                text: `${body} Gestiona tu cita: https://elevate-b2c.vercel.app${actionUrl}`,
              }),
            })
            if (!emailRes.ok) {
              const errText = await emailRes.text().catch(() => '')
              console.warn(`[REMINDER-EMAIL] HTTP ${emailRes.status} para cita ${appt.id}: ${errText.slice(0, 200)}`)
            }
          } catch (emailErr: any) {
            console.warn(`[REMINDER-EMAIL] Error enviando correo para cita ${appt.id}:`, emailErr?.message || emailErr)
          }
        }

        const updateField = windowType === '2h'
          ? { reminder_2h_sent: true }
          : { reminder_24h_sent: true }
        const { error: flagErr } = await supabaseAdmin.from('appointments').update(updateField).eq('id', appt.id)
        if (flagErr) {
          console.error(`[REMINDER-FLAG] Error marcando ${windowType} en cita ${appt.id}:`, flagErr.message)
          continue
        }
      }

      processed.push({ id: appt.id, window: windowType, pushSent, sent: !dryRunParam })
    }

    // =========================================================================
    // SECTION 2: Automatic post-visit return / retouch reminders (10:00–20:00 MX)
    // =========================================================================
    const skippedNightWindow = !dryRunParam && (mxHour < 10 || mxHour >= 20)
    const retouchProcessed: Array<{
      id: string
      businessId: string
      daysSince: number
      effectiveDays: number
      pushSent: number
      sent: boolean
      actionUrl: string
    }> = []
    let retouchScanned = 0

    if (!skippedNightWindow) {
      const lookbackStart = getMexicoDateStr(-120)
      const yesterdayStr = getMexicoDateStr(-1)

      const { data: completedRows, error: retErr } = await supabaseAdmin
        .from('appointments')
        .select(`
          id, business_id, user_id, service_id,
          client_name, client_phone, client_email,
          appointment_date,
          businesses ( name, slug, type, theme_config, auto_return_reminders_enabled, default_return_reminder_days ),
          services ( id, name, service_kind, parent_service_id, return_reminder_days )
        `)
        .eq('status', 'completada')
        .eq('retouch_reminder_sent', false)
        .gte('appointment_date', lookbackStart)
        .lte('appointment_date', yesterdayStr)
        .order('appointment_date', { ascending: false })

      if (retErr) {
        console.error('[RETOUCH-SCAN] Error leyendo citas completadas:', retErr.message)
      } else {
        retouchScanned = (completedRows || []).length

        // Group by (business_id, normalized client phone or user_id), keeping the most recent completed visit
        const groups = new Map<string, { latest: any; olderIds: string[]; cleanPhone: string }>()
        const bizIds = new Set<string>()

        for (const row of completedRows || []) {
          const cleanPhone = normalizePhone(row.client_phone)
          const key = `${row.business_id}::${cleanPhone || row.user_id || row.id}`
          bizIds.add(row.business_id)
          const existing = groups.get(key)
          if (!existing) {
            groups.set(key, { latest: row, olderIds: [], cleanPhone })
          } else {
            existing.olderIds.push(row.id)
          }
        }

        if (groups.size > 0) {
          const bizIdList = Array.from(bizIds)

          // Build skip set for clients who already have an upcoming confirmed or active appointment
          const upcomingKeys = new Set<string>()
          const { data: upcomingRows } = await supabaseAdmin
            .from('appointments')
            .select('business_id, client_phone, user_id')
            .in('business_id', bizIdList)
            .in('status', ['confirmada', 'en_curso'])
            .gte('appointment_date', todayStr)

          for (const up of upcomingRows || []) {
            const p = normalizePhone(up.client_phone)
            if (p) upcomingKeys.add(`${up.business_id}::phone:${p}`)
            if (up.user_id) upcomingKeys.add(`${up.business_id}::user:${up.user_id}`)
          }

          // Load client_profiles to fallback to retouch_cycle_days and respect last_retouch_reminder_at
          const profileMap = new Map<string, { id: string; retouchCycleDays: number | null; lastReminderAt: string | null }>()
          const { data: profiles } = await supabaseAdmin
            .from('client_profiles')
            .select('id, business_id, client_phone, retouch_cycle_days, last_retouch_reminder_at')
            .in('business_id', bizIdList)

          for (const prof of profiles || []) {
            const p = normalizePhone(prof.client_phone)
            if (!p) continue
            profileMap.set(`${prof.business_id}::${p}`, {
              id: prof.id,
              retouchCycleDays: prof.retouch_cycle_days !== null && prof.retouch_cycle_days !== undefined
                ? Number(prof.retouch_cycle_days)
                : null,
              lastReminderAt: prof.last_retouch_reminder_at || null,
            })
          }

          for (const { latest, olderIds, cleanPhone } of groups.values()) {
            const hasUpcoming = (cleanPhone && upcomingKeys.has(`${latest.business_id}::phone:${cleanPhone}`))
              || (latest.user_id && upcomingKeys.has(`${latest.business_id}::user:${latest.user_id}`))

            if (hasUpcoming) {
              // Mark older duplicates/current visit silently when client already rebooked
              if (!dryRunParam && olderIds.length > 0) {
                await supabaseAdmin
                  .from('appointments')
                  .update({ retouch_reminder_sent: true })
                  .in('id', olderIds)
              }
              continue
            }

            const biz = latest.businesses
            const bizAutoEnabled = Boolean(biz?.auto_return_reminders_enabled)
            if (!bizAutoEnabled) continue

            const svc = latest.services
            const svcDaysRaw = svc?.return_reminder_days
            const svcDays = (svcDaysRaw !== null && svcDaysRaw !== undefined) ? Number(svcDaysRaw) : null

            // Explicit 0 disables automatic return reminders for this service
            if (svcDays === 0) continue

            const bizVertical = String(
              biz?.theme_config?.vertical_key || biz?.theme_config?.verticalKey || biz?.type || ''
            ).toLowerCase()
            const bizDefaultDaysRaw = biz?.default_return_reminder_days
            const bizDefaultDays = (bizDefaultDaysRaw !== null && bizDefaultDaysRaw !== undefined && Number(bizDefaultDaysRaw) > 0)
              ? Number(bizDefaultDaysRaw)
              : null
            const verticalFallback = bizVertical.includes('barber')
              ? 15
              : (['lashes', 'nails'].some(k => bizVertical.includes(k)) ? 21 : 30)

            const profile = cleanPhone ? profileMap.get(`${latest.business_id}::${cleanPhone}`) : undefined
            const profileDays = (profile?.retouchCycleDays && profile.retouchCycleDays > 0)
              ? profile.retouchCycleDays
              : null

            const effectiveDays = (svcDays !== null && svcDays > 0)
              ? svcDays
              : (profileDays || bizDefaultDays || verticalFallback)
            if (!effectiveDays || effectiveDays <= 0) continue

            const daysSince = diffCalendarDays(latest.appointment_date, todayStr)
            if (daysSince < effectiveDays || daysSince > effectiveDays + 30) continue

            // Respect cooldown from last return reminder
            if (profile?.lastReminderAt) {
              const daysSinceLastReminder = (Date.now() - new Date(profile.lastReminderAt).getTime()) / (1000 * 60 * 60 * 24)
              const minCooldown = Math.max(7, Math.floor(effectiveDays * 0.7))
              if (Number.isFinite(daysSinceLastReminder) && daysSinceLastReminder < minCooldown) {
                continue
              }
            }

            const bizName = biz?.name || 'Tu estudio'
            const bizSlug = biz?.slug || ''
            const svcKind = String(svc?.service_kind || '').toLowerCase()
            const svcName = svc?.name || 'tu servicio'

            const targetServiceId = (svc?.parent_service_id && (svcKind === 'retouch_2w' || svcKind === 'retouch_3w'))
              ? svc.parent_service_id
              : (latest.service_id || svc?.id || '')

            const actionUrl = bizSlug
              ? `/?b=${encodeURIComponent(bizSlug)}${targetServiceId ? `&repeat_service=${encodeURIComponent(targetServiceId)}` : ''}`
              : '/?tab=citas'

            const isBeautyRetouch = ['lashes', 'nails', 'salon', 'beauty', 'belleza'].some(k => bizVertical.includes(k))
              || svcKind.startsWith('retouch')

            const title = isBeautyRetouch
              ? `¡Ya toca tu retoque en ${bizName}!`
              : `¿Listo para tu próximo ${svcName} en ${bizName}?`
            const body = isBeautyRetouch
              ? `Hola ${latest.client_name}, han pasado ${daysSince} días desde tu ${svcName}. Agenda tu siguiente cita en 1 toque.`
              : `Hola ${latest.client_name}, han pasado ${daysSince} días desde tu última visita. Repite tu servicio en 1 toque.`

            let pushSent = 0
            if (!dryRunParam) {
              const res = await notifyAndPush(supabaseAdmin, {
                recipientRole: 'client',
                recipientUserId: latest.user_id,
                recipientPhone: latest.client_phone,
                businessId: latest.business_id,
                appointmentId: latest.id,
                type: 'retouch_invite',
                title,
                body,
                actionUrl,
              })
              pushSent = res.pushSent

              if (resendApiKey && latest.client_email) {
                try {
                  const emailRes = await fetch('https://api.resend.com/emails', {
                    method: 'POST',
                    headers: {
                      'Authorization': `Bearer ${resendApiKey}`,
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                      from: 'Elevate Node <noreply@elevatenode.com>',
                      to: [latest.client_email],
                      subject: title,
                      text: `${body} Reservar ahora: https://elevate-b2c.vercel.app${actionUrl}`,
                    }),
                  })
                  if (!emailRes.ok) {
                    const errText = await emailRes.text().catch(() => '')
                    console.warn(`[RETOUCH-EMAIL] HTTP ${emailRes.status} para cita ${latest.id}: ${errText.slice(0, 200)}`)
                  }
                } catch (emailErr: any) {
                  console.warn(`[RETOUCH-EMAIL] Error enviando correo para cita ${latest.id}:`, emailErr?.message || emailErr)
                }
              }

              const idsToMark = [latest.id, ...olderIds]
              const { error: markErr } = await supabaseAdmin
                .from('appointments')
                .update({ retouch_reminder_sent: true })
                .in('id', idsToMark)

              if (markErr) {
                console.error(`[RETOUCH-FLAG] Error marcando cita ${latest.id}:`, markErr.message)
                continue
              }

              if (profile?.id) {
                await supabaseAdmin
                  .from('client_profiles')
                  .update({ last_retouch_reminder_at: new Date().toISOString() })
                  .eq('id', profile.id)
              }
            }

            retouchProcessed.push({
              id: latest.id,
              businessId: latest.business_id,
              daysSince,
              effectiveDays,
              pushSent,
              sent: !dryRunParam,
              actionUrl,
            })
          }
        }
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        channel: 'in_app_realtime_and_web_push',
        dryRun: dryRunParam,
        scanned: (appts || []).length,
        processedCount: processed.length,
        processed,
        returnReminders: {
          skippedNightWindow,
          mexicoHour: mxHour,
          scanned: retouchScanned,
          processedCount: retouchProcessed.length,
          processed: retouchProcessed,
        },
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
