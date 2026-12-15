import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import Stripe from 'https://esm.sh/stripe@12.18.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  httpClient: Stripe.createFetchHttpClient(),
  apiVersion: '2022-11-15',
})

const endpointSecret = Deno.env.get('STRIPE_WEBHOOK_SIGNING_SECRET') ?? ''
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*' } })
  }

  const signature = req.headers.get('stripe-signature')
  if (!endpointSecret) {
    console.error('❌ STRIPE_WEBHOOK_SIGNING_SECRET no configurado en el servidor')
    return new Response(JSON.stringify({ error: 'Webhook signing secret not configured' }), {
      headers: { 'Content-Type': 'application/json' },
      status: 500,
    })
  }

  if (!signature) {
    console.error('❌ Petición rechazada: falta header stripe-signature')
    return new Response(JSON.stringify({ error: 'Missing stripe-signature header' }), {
      headers: { 'Content-Type': 'application/json' },
      status: 400,
    })
  }

  const body = await req.text()
  let event: Stripe.Event

  try {
    event = await stripe.webhooks.constructEventAsync(body, signature, endpointSecret)
  } catch (err: any) {
    console.error(`⚠️ Webhook signature verification failed: ${err.message}`)
    return new Response(JSON.stringify({ error: `Invalid signature: ${err.message}` }), {
      headers: { 'Content-Type': 'application/json' },
      status: 400,
    })
  }

  if (event.type === 'payment_intent.succeeded') {
    const paymentIntent = event.data.object as Stripe.PaymentIntent
    const meta = paymentIntent.metadata || {}

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    if (meta.businessId && UUID_REGEX.test(meta.businessId)) {
      const validUserId = meta.clientId && UUID_REGEX.test(meta.clientId) ? meta.clientId : null
      const validSpecialistId = meta.specialistId && UUID_REGEX.test(meta.specialistId) ? meta.specialistId : null
      const validServiceId = meta.serviceId && UUID_REGEX.test(meta.serviceId) ? meta.serviceId : null
      const validManageToken = meta.manageToken && UUID_REGEX.test(meta.manageToken) ? meta.manageToken : undefined

      const depositPaidAmount = Number(meta.deposit_amount) > 0
        ? Number(meta.deposit_amount)
        : paymentIntent.amount / 100
      const fullPrice = Number(meta.full_price) > 0
        ? Number(meta.full_price)
        : depositPaidAmount
      const remainingBalance = Number.isFinite(Number(meta.remaining_balance))
        ? Math.max(0, Number(meta.remaining_balance))
        : Math.max(0, fullPrice - depositPaidAmount)

      const { data: existing } = await supabaseAdmin
        .from('appointments')
        .select('id')
        .eq('stripe_session_id', paymentIntent.id)
        .maybeSingle()

      if (existing?.id) {
        const { error: updateError } = await supabaseAdmin
          .from('appointments')
          .update({
            payment_status: 'pagado',
            status: 'confirmada',
            total_price: fullPrice,
            deposit_paid_amount: depositPaidAmount,
            remaining_balance: remainingBalance,
          })
          .eq('id', existing.id)

        if (updateError) {
          console.error('❌ Error actualizando cita idempotente:', updateError)
          return new Response(JSON.stringify({ error: updateError.message }), {
            headers: { 'Content-Type': 'application/json' },
            status: 500,
          })
        }
      } else {
        const appointmentData: Record<string, unknown> = {
          business_id: meta.businessId,
          service_id: validServiceId,
          specialist_id: validSpecialistId,
          user_id: validUserId,
          client_name: meta.clientName || 'Cliente Stripe',
          client_phone: meta.clientPhone || 'N/A',
          client_email: meta.clientEmail || null,
          appointment_date: meta.appointmentDate || new Date().toISOString().split('T')[0],
          time_slot: meta.timeSlot || '12:00',
          total_price: fullPrice,
          deposit_paid_amount: depositPaidAmount,
          remaining_balance: remainingBalance,
          payment_status: 'pagado',
          status: 'confirmada',
          stripe_session_id: paymentIntent.id,
        }
        if (validManageToken) {
          appointmentData.manage_token = validManageToken
        }

        const { error: insertError } = await supabaseAdmin
          .from('appointments')
          .insert(appointmentData)

        if (insertError && insertError.code !== '23505') {
          console.error('❌ Error al registrar cita en Postgres:', insertError)
          return new Response(JSON.stringify({ error: insertError.message }), {
            headers: { 'Content-Type': 'application/json' },
            status: 500,
          })
        }
      }
    }
  }

  return new Response(JSON.stringify({ received: true }), {
    headers: { 'Content-Type': 'application/json' },
    status: 200,
  })
})
