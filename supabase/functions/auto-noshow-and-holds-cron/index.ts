import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import Stripe from 'https://esm.sh/stripe@12.18.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { notifyAndPush } from '../_shared/webpush.ts'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  httpClient: Stripe.createFetchHttpClient(),
  apiVersion: '2022-11-15',
})

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
}

function getMexicoTodayStr(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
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
    const dryRun = url.searchParams.get('dry_run') === 'true'

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      serviceRoleKey
    )

    const todayStr = getMexicoTodayStr()
    const nowMs = Date.now()

    // 1. Regla automática de 20 minutos (No-Show)
    const { data: candidates, error: candErr } = await supabaseAdmin
      .from('appointments')
      .select(`
        id, business_id, user_id, client_name, client_phone, appointment_date, time_slot,
        payment_status, stripe_payment_intent_id, stripe_session_id, status, checked_in_at, is_walk_in,
        businesses ( id, name, noshow_grace_minutes ),
        services ( name )
      `)
      .eq('status', 'confirmada')
      .eq('is_walk_in', false)
      .is('checked_in_at', null)
      .neq('payment_status', 'pending_spei')
      .lte('appointment_date', todayStr)

    if (candErr) {
      throw new Error(candErr.message)
    }

    const noShowProcessed: Array<{ id: string; captured: boolean; captureError?: string }> = []
    const attendanceChecksSent: string[] = []

    for (const appt of candidates || []) {
      if ((appt as any).is_walk_in) continue
      const graceMins = Number((appt as any).businesses?.noshow_grace_minutes ?? 20)
      if (!appt.time_slot || !/^\d{2}:\d{2}$/.test(appt.time_slot)) continue
      const slot = appt.time_slot
      const startMs = new Date(`${appt.appointment_date}T${slot}:00-06:00`).getTime()
      if (!Number.isFinite(startMs)) continue
      const deadlineMs = startMs + graceMins * 60 * 1000
      if (nowMs < deadlineMs) continue

      const svcName = (appt as any).services?.name || 'tu servicio'
      const bizName = (appt as any).businesses?.name || 'el estudio'

      // NEVER auto-mark pay-at-venue (en_local) appointments as no_show without partner confirmation.
      // Otherwise shops that don't tap Check-In lose completed revenue, visit history & return reminders.
      if (appt.payment_status === 'en_local') {
        if (!dryRun) {
          const { data: existingCheck } = await supabaseAdmin
            .from('notifications')
            .select('id')
            .eq('appointment_id', appt.id)
            .eq('type', 'attendance_check')
            .limit(1)
            .maybeSingle()

          if (!existingCheck) {
            await notifyAndPush(supabaseAdmin, {
              recipientRole: 'business',
              businessId: appt.business_id,
              appointmentId: appt.id,
              type: 'attendance_check',
              title: `¿Asistió ${appt.client_name}?`,
              body: `Confirma en tu agenda si ${appt.client_name} asistió a ${svcName} (${appt.time_slot} hrs) para registrar el cobro y activar su recordatorio de regreso.`,
              actionUrl: '/?section=agenda',
            })
            attendanceChecksSent.push(appt.id)
          }
        } else {
          attendanceChecksSent.push(appt.id)
        }
        continue
      }

      let captured = false
      let captureError: string | undefined

      if (!dryRun) {
        const piId = (appt.stripe_payment_intent_id || appt.stripe_session_id || '') as string
        let finalPaymentStatus = appt.payment_status

        if (appt.payment_status === 'authorized' && piId.startsWith('pi_')) {
          try {
            await stripe.paymentIntents.capture(piId)
            finalPaymentStatus = 'captured'
            captured = true
          } catch (stripeErr: any) {
            captureError = stripeErr?.message || 'capture_failed'
            console.error(`⚠️ Error capturando No-Show PI ${piId}:`, captureError)
            // Do not mark no_show if Stripe capture failed so cron retries on next run
            noShowProcessed.push({ id: appt.id, captured: false, captureError })
            continue
          }
        }

        const nowIso = new Date().toISOString()
        const { data: updatedRows, error: updErr } = await supabaseAdmin
          .from('appointments')
          .update({
            status: 'no_show',
            payment_status: finalPaymentStatus,
            noshow_auto_captured_at: nowIso,
            cancellation_reason: `No-Show automático (${graceMins} min sin check-in)`,
          })
          .eq('id', appt.id)
          .eq('status', 'confirmada')
          .is('checked_in_at', null)
          .select('id')

        if (updErr || !updatedRows || updatedRows.length === 0) {
          continue
        }

        if (captured) {
          const { error: setupErr } = await supabaseAdmin.rpc('apply_setup_installment', { p_appointment_id: appt.id })
          if (setupErr) console.error('⚠️ apply_setup_installment error:', setupErr.message)
          const { error: compErr } = await supabaseAdmin.rpc('apply_spei_compensation', { p_appointment_id: appt.id })
          if (compErr) console.error('⚠️ apply_spei_compensation error:', compErr.message)
        }

        await Promise.all([
          notifyAndPush(supabaseAdmin, {
            recipientRole: 'business',
            businessId: appt.business_id,
            appointmentId: appt.id,
            type: 'noshow_auto',
            title: `No-Show automático (${graceMins} min)`,
            body: `${appt.client_name} superó los ${graceMins} min de tolerancia para ${svcName} (${appt.time_slot} hrs).${captured ? ' Anticipo capturado.' : ''}`,
            actionUrl: '/?section=agenda',
          }),
          notifyAndPush(supabaseAdmin, {
            recipientRole: 'client',
            recipientUserId: appt.user_id,
            recipientPhone: appt.client_phone,
            businessId: appt.business_id,
            appointmentId: appt.id,
            type: 'noshow_auto',
            title: 'Cita cerrada por inasistencia',
            body: `Tu cita en ${bizName} (${appt.appointment_date} ${appt.time_slot} hrs) cerró tras ${graceMins} min de tolerancia sin registro de llegada.`,
            actionUrl: '/?tab=citas',
          }),
        ])
      }

      noShowProcessed.push({ id: appt.id, captured, ...(captureError ? { captureError } : {}) })
    }

    // 2. Limpieza de apartados SPEI expirados (sin comprobante dentro del margen configurado)
    const nowIso = new Date().toISOString()
    const { data: expiredSpeis, error: speiErr } = await supabaseAdmin
      .from('appointments')
      .select('id, business_id, user_id, client_name, client_phone, appointment_date, time_slot, businesses ( name, spei_hold_minutes )')
      .eq('status', 'confirmada')
      .eq('is_walk_in', false)
      .eq('payment_status', 'pending_spei')
      .is('spei_receipt_url', null)
      .lt('spei_hold_expires_at', nowIso)

    if (speiErr) {
      throw new Error(speiErr.message)
    }

    const speiExpiredIds: string[] = []
    for (const sAppt of expiredSpeis || []) {
      const holdMins = Number((sAppt as any).businesses?.spei_hold_minutes ?? 60)
      if (!dryRun) {
        const { data: expiredRows, error: expErr } = await supabaseAdmin
          .from('appointments')
          .update({
            status: 'cancelada',
            payment_status: 'cancelled_hold',
            cancellation_reason: `Apartado SPEI expirado (${holdMins} min sin comprobante)`,
          })
          .eq('id', sAppt.id)
          .eq('status', 'confirmada')
          .eq('payment_status', 'pending_spei')
          .is('spei_receipt_url', null)
          .select('id')

        if (expErr || !expiredRows || expiredRows.length === 0) {
          continue
        }

        const bizName = (sAppt as any).businesses?.name || 'el estudio'
        await notifyAndPush(supabaseAdmin, {
          recipientRole: 'client',
          recipientUserId: sAppt.user_id,
          recipientPhone: sAppt.client_phone,
          businessId: sAppt.business_id,
          appointmentId: sAppt.id,
          type: 'cancellation',
          title: 'Apartado SPEI expirado',
          body: `Pasaron ${holdMins} minutos sin recibir tu comprobante para ${bizName} (${sAppt.appointment_date} ${sAppt.time_slot} hrs). El espacio volvió a estar disponible.`,
          actionUrl: '/?tab=inicio',
        })
      }
      speiExpiredIds.push(sAppt.id)
    }

    return new Response(
      JSON.stringify({
        ok: true,
        dryRun,
        noShowCount: noShowProcessed.length,
        noShowProcessed,
        attendanceChecksCount: attendanceChecksSent.length,
        attendanceChecksSent,
        speiExpiredCount: speiExpiredIds.length,
        speiExpiredIds,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err?.message || 'Error en auto-noshow-and-holds-cron' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
