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
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey)

    const authHeader = req.headers.get('authorization') ?? ''
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim()

    const body = await req.json().catch(() => ({}))
    const action = body?.action as 'capture' | 'refund_or_release'
    const appointmentId = body?.appointmentId as string | undefined
    const manageToken = body?.manageToken as string | undefined
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const hasValidManageToken = Boolean(
      action === 'refund_or_release' &&
      typeof manageToken === 'string' &&
      uuidRe.test(manageToken)
    )

    if (!bearer && !hasValidManageToken) {
      return new Response(
        JSON.stringify({ error: 'Autenticación o token de gestión requerido.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      )
    }

    if (action !== 'capture' && action !== 'refund_or_release') {
      return new Response(JSON.stringify({ error: 'Acción no soportada' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    let apptQuery = supabaseAdmin
      .from('appointments')
      .select('*, businesses ( id, name, cancellation_window_hours )')

    if (appointmentId) {
      apptQuery = apptQuery.eq('id', appointmentId)
    } else if (manageToken) {
      apptQuery = apptQuery.eq('manage_token', manageToken)
    } else {
      return new Response(JSON.stringify({ error: 'appointmentId o manageToken requerido' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    const { data: appt, error: apptErr } = await apptQuery.single()
    if (apptErr || !appt) {
      return new Response(JSON.stringify({ error: 'Cita no encontrada' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 404,
      })
    }

    const isServiceRole = Boolean(serviceRoleKey && bearer === serviceRoleKey)
    let isBusinessMember = isServiceRole
    if (!isBusinessMember && bearer) {
      const { data: userData } = await supabaseAdmin.auth.getUser(bearer)
      if (userData?.user?.id) {
        const { data: ownerRow } = await supabaseAdmin
          .from('business_owners')
          .select('id')
          .eq('business_id', appt.business_id)
          .eq('user_id', userData.user.id)
          .maybeSingle()
        isBusinessMember = Boolean(ownerRow?.id)
      }
    }

    const piId = (appt.stripe_payment_intent_id || appt.stripe_session_id || '') as string

    if (action === 'capture') {
      if (!isBusinessMember) {
        return new Response(JSON.stringify({ error: 'Solo el negocio autorizado puede capturar fondos' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 403,
        })
      }

      if (appt.payment_status === 'captured' || appt.payment_status === 'pagado') {
        return new Response(
          JSON.stringify({ ok: true, alreadyCaptured: true, paymentStatus: appt.payment_status }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
        )
      }

      if (appt.payment_status !== 'authorized' || !piId.startsWith('pi_')) {
        return new Response(
          JSON.stringify({ ok: true, skippedCapture: true, paymentStatus: appt.payment_status }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
        )
      }

      const capturedIntent = await stripe.paymentIntents.capture(piId)
      const nowIso = new Date().toISOString()

      await supabaseAdmin
        .from('appointments')
        .update({
          payment_status: 'captured',
          status: appt.status === 'confirmada' ? 'en_curso' : appt.status,
          checked_in_at: appt.checked_in_at || nowIso,
        })
        .eq('id', appt.id)

      const { error: setupErr } = await supabaseAdmin.rpc('apply_setup_installment', { p_appointment_id: appt.id })
      if (setupErr) console.error('⚠️ Error aplicando abono de construcción:', setupErr.message)
      const { error: compErr } = await supabaseAdmin.rpc('apply_spei_compensation', { p_appointment_id: appt.id })
      if (compErr) console.error('⚠️ Error aplicando compensación SPEI:', compErr.message)

      return new Response(
        JSON.stringify({
          ok: true,
          captured: true,
          paymentStatus: 'captured',
          stripeStatus: capturedIntent.status,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    if (action === 'refund_or_release') {
      const tokenMatches = Boolean(manageToken && appt.manage_token === manageToken)
      if (!isBusinessMember && !tokenMatches) {
        return new Response(JSON.stringify({ error: 'Token o sesión inválida para reembolso' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 403,
        })
      }

      if (appt.status === 'cancelada' && (appt.payment_status === 'refunded' || appt.payment_status === 'cancelled_hold')) {
        return new Response(JSON.stringify({ ok: true, alreadyProcessed: true, paymentStatus: appt.payment_status }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        })
      }

      if (appt.status !== 'confirmada') {
        return new Response(
          JSON.stringify({ error: `Solo se puede reembolsar o liberar una cita confirmada (estado actual: ${appt.status}).` }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }

      if (!isBusinessMember) {
        const windowHours = Number((appt as any).businesses?.cancellation_window_hours ?? 24)
        const apptMs = new Date(`${appt.appointment_date}T${appt.time_slot}:00-06:00`).getTime()
        const hoursLeft = (apptMs - Date.now()) / (1000 * 60 * 60)
        if (hoursLeft < windowHours) {
          return new Response(
            JSON.stringify({ error: `Faltan menos de ${windowHours}h; fuera de ventana para devolución.` }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
          )
        }
      }

      let nextPaymentStatus = appt.payment_status
      let releaseMode: 'hold_cancelled' | 'refunded' | 'none' = 'none'

      if (appt.payment_status === 'authorized' && piId.startsWith('pi_')) {
        await stripe.paymentIntents.cancel(piId)
        nextPaymentStatus = 'cancelled_hold'
        releaseMode = 'hold_cancelled'
      } else if ((appt.payment_status === 'captured' || appt.payment_status === 'pagado') && piId.startsWith('pi_')) {
        const depositNum = Number(appt.deposit_paid_amount)
        if (!Number.isFinite(depositNum) || depositNum <= 0) {
          return new Response(
            JSON.stringify({ error: 'Monto de anticipo inválido para reembolso.' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
          )
        }
        const refundAmountCents = Math.max(100, Math.round(depositNum * 100))
        await stripe.refunds.create(
          {
            payment_intent: piId,
            amount: refundAmountCents,
          },
          { idempotencyKey: `refund_${appt.id}` }
        )
        nextPaymentStatus = 'refunded'
        releaseMode = 'refunded'
      }

      await supabaseAdmin
        .from('appointments')
        .update({
          status: 'cancelada',
          payment_status: nextPaymentStatus,
          cancellation_reason: releaseMode === 'hold_cancelled'
            ? 'Cancelada >24h (retención liberada)'
            : releaseMode === 'refunded'
              ? 'Cancelada >24h (reembolso de anticipo)'
              : 'Cancelada >24h por clienta',
        })
        .eq('id', appt.id)

      if (releaseMode === 'refunded') {
        const { error: revErr } = await supabaseAdmin.rpc('reverse_appointment_platform_finances', {
          p_appointment_id: appt.id,
        })
        if (revErr) {
          console.error('⚠️ Error revirtiendo finanzas de plataforma:', revErr.message)
        }
      }

      await Promise.all([
        notifyAndPush(supabaseAdmin, {
          recipientRole: 'business',
          businessId: appt.business_id,
          appointmentId: appt.id,
          type: 'cancellation',
          title: 'Cita cancelada (>24h) con devolución',
          body: `${appt.client_name} canceló su cita del ${appt.appointment_date} ${appt.time_slot} hrs (${releaseMode === 'hold_cancelled' ? 'retención liberada' : 'reembolso de anticipo'}).`,
          actionUrl: '/?section=agenda',
        }),
        notifyAndPush(supabaseAdmin, {
          recipientRole: 'client',
          recipientUserId: appt.user_id,
          recipientPhone: appt.client_phone,
          businessId: appt.business_id,
          appointmentId: appt.id,
          type: 'cancellation',
          title: releaseMode === 'hold_cancelled' ? 'Retención liberada al instante' : 'Reembolso de anticipo en proceso',
          body: releaseMode === 'hold_cancelled'
            ? 'Tu cita fue cancelada y el monto congelado quedó liberado sin cargos.'
            : 'Tu cita fue cancelada y se procesó la devolución de tu anticipo a tu tarjeta (5–10 días hábiles).',
          actionUrl: '/?tab=citas',
        }),
      ])

      return new Response(
        JSON.stringify({
          ok: true,
          releaseMode,
          paymentStatus: nextPaymentStatus,
          status: 'cancelada',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    return new Response(JSON.stringify({ error: 'Acción no soportada' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    })
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err?.message || 'Error en capture-or-refund-payment' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
