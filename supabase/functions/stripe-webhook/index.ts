import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import Stripe from 'https://esm.sh/stripe@12.18.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  httpClient: Stripe.createFetchHttpClient(),
  apiVersion: '2022-11-15',
})

const endpointSecret = Deno.env.get('STRIPE_WEBHOOK_SIGNING_SECRET') ?? ''
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function parseMoney(raw: unknown, fallback = 0): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback
}

async function upsertAppointmentFromPaymentIntent(
  paymentIntent: Stripe.PaymentIntent,
  targetPaymentStatus: 'authorized' | 'captured',
  applyFinances: boolean
) {
  const meta = paymentIntent.metadata || {}
  if (!meta.businessId || !UUID_REGEX.test(meta.businessId)) return
  if (String(paymentIntent.currency || '').toLowerCase() !== 'mxn') {
    console.warn('⚠️ PaymentIntent ignorado por moneda no MXN:', paymentIntent.id, paymentIntent.currency)
    return
  }

  const supabaseAdmin = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  )

  const validUserId = meta.clientId && UUID_REGEX.test(meta.clientId) ? meta.clientId : null
  const validSpecialistId = meta.specialistId && UUID_REGEX.test(meta.specialistId) ? meta.specialistId : null
  const validServiceId = meta.serviceId && UUID_REGEX.test(meta.serviceId) ? meta.serviceId : null
  const validManageToken = meta.manageToken && UUID_REGEX.test(meta.manageToken) ? meta.manageToken : undefined

  const depositPaidAmount = parseMoney(meta.deposit_amount, paymentIntent.amount / 100)
  const serviceFeeAmount = parseMoney(meta.service_fee, 0)
  const fullPrice = parseMoney(meta.full_price, depositPaidAmount)
  const remainingBalance = parseMoney(meta.remaining_balance, Math.max(0, fullPrice - depositPaidAmount))
  const maintenanceFee = parseMoney(meta.maintenance_fee, 0)
  const setupInstallment = parseMoney(meta.setup_installment, 0)
  const speiCompensation = parseMoney(meta.spei_compensation, 0)
  const businessNetDeposit = parseMoney(
    meta.business_net_deposit,
    Math.max(0, depositPaidAmount - maintenanceFee - setupInstallment)
  )
  const captureMode = meta.capture_method === 'manual' ? 'manual' : 'automatic'

  const financialPatch: Record<string, unknown> = {
    payment_method: 'card',
    payment_capture_mode: captureMode,
    payment_status: targetPaymentStatus,
    stripe_payment_intent_id: paymentIntent.id,
    status: 'confirmada',
    total_price: fullPrice,
    deposit_paid_amount: depositPaidAmount,
    service_fee_amount: serviceFeeAmount,
    business_maintenance_fee: maintenanceFee,
    business_setup_installment: setupInstallment,
    business_net_deposit: businessNetDeposit,
    spei_compensation_applied: speiCompensation,
    remaining_balance: remainingBalance,
  }

  const { data: existing } = await supabaseAdmin
    .from('appointments')
    .select('id, status')
    .or(`stripe_payment_intent_id.eq.${paymentIntent.id},stripe_session_id.eq.${paymentIntent.id}`)
    .maybeSingle()

  let targetAppointmentId: string | null = existing?.id || null
  let wasInserted = false

  const PROTECTED_STATUSES = ['en_curso', 'completada', 'no_show', 'cancelada']

  if (targetAppointmentId) {
    const patchToApply = { ...financialPatch }
    if (existing?.status && PROTECTED_STATUSES.includes(existing.status)) {
      delete patchToApply.status
    }
    const { error: updateError } = await supabaseAdmin
      .from('appointments')
      .update(patchToApply)
      .eq('id', targetAppointmentId)

    if (updateError) {
      throw new Error(updateError.message)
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
      stripe_session_id: paymentIntent.id,
      ...financialPatch,
    }
    if (validManageToken) {
      appointmentData.manage_token = validManageToken
    }

    const { data: inserted, error: insertError } = await supabaseAdmin
      .from('appointments')
      .insert(appointmentData)
      .select('id')
      .single()

    if (insertError) {
      if (insertError.code === '23505') {
        const { data: raced } = await supabaseAdmin
          .from('appointments')
          .select('id, status')
          .or(`stripe_session_id.eq.${paymentIntent.id},stripe_payment_intent_id.eq.${paymentIntent.id}`)
          .maybeSingle()
        if (raced?.id) {
          targetAppointmentId = raced.id
          const racedPatch = { ...financialPatch }
          if (raced.status && PROTECTED_STATUSES.includes(raced.status)) {
            delete racedPatch.status
          }
          const { error: racedUpdateErr } = await supabaseAdmin
            .from('appointments')
            .update(racedPatch)
            .eq('id', raced.id)
          if (racedUpdateErr) {
            throw new Error(racedUpdateErr.message)
          }
        } else {
          // Colisión real de silla/horario: cancelar retención o reembolsar automáticamente
          let refundAction = 'none'
          try {
            if (paymentIntent.status === 'requires_capture') {
              await stripe.paymentIntents.cancel(paymentIntent.id, { cancellation_reason: 'duplicate' })
              refundAction = 'hold_cancelled'
            } else {
              await stripe.refunds.create(
                { payment_intent: paymentIntent.id, reason: 'duplicate' },
                { idempotencyKey: `conflict_${paymentIntent.id}` }
              )
              refundAction = 'refunded'
            }
          } catch (revErr: any) {
            refundAction = `reversal_failed:${revErr?.message || 'unknown'}`
            console.error('❌ Error revirtiendo cobro en colisión 23505:', revErr?.message)
          }

          const { error: evtErr } = await supabaseAdmin
            .from('elevate_support_events')
            .insert({
              event_type: 'payment_error',
              severity: 'critical',
              source_app: 'b2c',
              business_id: meta.businessId,
              reporter_email: meta.clientEmail || null,
              reporter_phone: meta.clientPhone || null,
              section: 'stripe-webhook',
              subject: 'Colisión de horario Stripe (auto-reembolsado)',
              message: `Colisión 23505 para PI ${paymentIntent.id} el ${meta.appointmentDate || ''} ${meta.timeSlot || ''}`,
              metadata: {
                paymentIntentId: paymentIntent.id,
                specialistId: validSpecialistId,
                action: refundAction,
              },
              status: 'open',
            })
          if (evtErr) {
            console.warn('⚠️ No se pudo registrar elevate_support_events:', evtErr.message)
          }
          return
        }
      } else {
        throw new Error(insertError.message)
      }
    } else if (inserted?.id) {
      targetAppointmentId = inserted.id
      wasInserted = true
    }
  }

  // Aplicar verificación INE y promociones/referidos solo en el INSERT autoritativo (cero doble descuento)
  if (wasInserted && targetAppointmentId) {
    const cleanVerifPath = typeof meta.promoVerifPath === 'string' ? meta.promoVerifPath.trim() : ''
    const cleanVerifLabel = (typeof meta.promoVerifLabel === 'string' && meta.promoVerifLabel.trim())
      ? meta.promoVerifLabel.trim().slice(0, 120)
      : 'Promoción con verificación'
    const validPromoVerifId = meta.promoVerifPromoId && UUID_REGEX.test(meta.promoVerifPromoId)
      ? meta.promoVerifPromoId
      : null

    if (cleanVerifPath && validUserId) {
      const expectedPrefix = `${meta.businessId}/${validUserId}/`
      if (cleanVerifPath.startsWith(expectedPrefix) && !/(\.\.|[\s<>])/.test(cleanVerifPath)) {
        const { data: verifRes, error: verifErr } = await supabaseAdmin.rpc('attach_appointment_promo_verification', {
          p_appointment_id: targetAppointmentId,
          p_promo_label: cleanVerifLabel,
          p_id_document_path: cleanVerifPath,
          p_promotion_id: validPromoVerifId,
        })
        if (verifErr || !verifRes?.ok) {
          console.warn('⚠️ Fallback directo para promoVerification en stripe-webhook:', verifErr?.message || verifRes?.error)
          const { error: fbUpdErr } = await supabaseAdmin
            .from('appointments')
            .update({
              promotion_id: validPromoVerifId,
              promo_label: cleanVerifLabel,
              promo_id_document_path: cleanVerifPath,
              promo_verification_status: 'pending',
              promo_verified_at: null,
            })
            .eq('id', targetAppointmentId)
          if (fbUpdErr) {
            console.warn('⚠️ Error en fallback update promoVerification:', fbUpdErr.message)
          } else {
            await supabaseAdmin.from('notifications').insert({
              recipient_role: 'business',
              business_id: meta.businessId,
              appointment_id: targetAppointmentId,
              type: 'new_booking',
              title: 'Identificación recibida · Promoción',
              body: `${meta.clientName || 'Una clienta'} adjuntó su identificación para validar: ${cleanVerifLabel}`,
              action_url: '/?section=agenda',
              is_read: false,
            })
          }
        }
      }
    }

    const promoReferralCode = typeof meta.promoReferralCode === 'string' && meta.promoReferralCode.trim()
      ? meta.promoReferralCode.trim().toUpperCase()
      : null
    const validPromoRewardId = meta.promoRewardId && UUID_REGEX.test(meta.promoRewardId)
      ? meta.promoRewardId
      : null
    const validPromoPromotionId = meta.promoPromotionId && UUID_REGEX.test(meta.promoPromotionId)
      ? meta.promoPromotionId
      : null

    if (promoReferralCode || validPromoRewardId || validPromoPromotionId) {
      const { error: promoErr } = await supabaseAdmin.rpc('apply_appointment_promo_or_referral', {
        p_appointment_id: targetAppointmentId,
        p_referral_code: promoReferralCode,
        p_reward_id: validPromoRewardId,
        p_promotion_id: validPromoPromotionId,
      })
      if (promoErr) {
        console.warn('⚠️ Error aplicando promoción/referido en stripe-webhook:', promoErr.message)
      }
    }
  }

  if (targetAppointmentId && applyFinances) {
    const { error: rpcError } = await supabaseAdmin.rpc('apply_setup_installment', {
      p_appointment_id: targetAppointmentId,
    })
    if (rpcError) {
      throw new Error(`apply_setup_installment failed: ${rpcError.message}`)
    }
    if (speiCompensation > 0) {
      const { error: compErr } = await supabaseAdmin.rpc('apply_spei_compensation', {
        p_appointment_id: targetAppointmentId,
      })
      if (compErr) {
        throw new Error(`apply_spei_compensation failed: ${compErr.message}`)
      }
    }
  }
}

async function handlePaymentIntentCanceled(paymentIntent: Stripe.PaymentIntent) {
  const supabaseAdmin = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  )
  const { data: existing } = await supabaseAdmin
    .from('appointments')
    .select('id, status')
    .or(`stripe_payment_intent_id.eq.${paymentIntent.id},stripe_session_id.eq.${paymentIntent.id}`)
    .maybeSingle()

  if (!existing?.id) return
  if (existing.status === 'en_curso' || existing.status === 'completada') return

  const { error } = await supabaseAdmin
    .from('appointments')
    .update({
      payment_status: 'cancelled_hold',
      status: 'cancelada',
      cancellation_reason: 'Retención cancelada en Stripe',
    })
    .eq('id', existing.id)
  if (error) throw new Error(error.message)
}

async function handleChargeRefunded(charge: Stripe.Charge) {
  const piId = typeof charge.payment_intent === 'string'
    ? charge.payment_intent
    : charge.payment_intent?.id
  if (!piId) return

  const supabaseAdmin = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  )
  const { data: existing } = await supabaseAdmin
    .from('appointments')
    .select('id, status')
    .or(`stripe_payment_intent_id.eq.${piId},stripe_session_id.eq.${piId}`)
    .maybeSingle()

  if (!existing?.id) return

  const patch: Record<string, unknown> = {
    payment_status: 'refunded',
  }
  if (existing.status === 'confirmada') {
    patch.status = 'cancelada'
    patch.cancellation_reason = 'Reembolsada en Stripe'
  }
  const { error: updErr } = await supabaseAdmin
    .from('appointments')
    .update(patch)
    .eq('id', existing.id)
  if (updErr) throw new Error(updErr.message)

  const { error: revErr } = await supabaseAdmin.rpc('reverse_appointment_platform_finances', {
    p_appointment_id: existing.id,
  })
  if (revErr) {
    throw new Error(`reverse_appointment_platform_finances failed: ${revErr.message}`)
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*' } })
  }

  const signature = req.headers.get('stripe-signature')
  if (!endpointSecret) {
    return new Response(JSON.stringify({ error: 'Webhook signing secret not configured' }), {
      headers: { 'Content-Type': 'application/json' },
      status: 500,
    })
  }

  if (!signature) {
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
    return new Response(JSON.stringify({ error: `Invalid signature: ${err.message}` }), {
      headers: { 'Content-Type': 'application/json' },
      status: 400,
    })
  }

  try {
    if (event.type === 'payment_intent.amount_capturable_updated') {
      const pi = event.data.object as Stripe.PaymentIntent
      await upsertAppointmentFromPaymentIntent(pi, 'authorized', false)
    } else if (event.type === 'payment_intent.succeeded') {
      const pi = event.data.object as Stripe.PaymentIntent
      await upsertAppointmentFromPaymentIntent(pi, 'captured', true)
    } else if (event.type === 'payment_intent.canceled') {
      const pi = event.data.object as Stripe.PaymentIntent
      await handlePaymentIntentCanceled(pi)
    } else if (event.type === 'charge.refunded') {
      const ch = event.data.object as Stripe.Charge
      await handleChargeRefunded(ch)
    }
  } catch (err: any) {
    console.error('❌ Error procesando evento Stripe:', err.message)
    return new Response(JSON.stringify({ error: err.message }), {
      headers: { 'Content-Type': 'application/json' },
      status: 500,
    })
  }

  return new Response(JSON.stringify({ received: true }), {
    headers: { 'Content-Type': 'application/json' },
    status: 200,
  })
})
