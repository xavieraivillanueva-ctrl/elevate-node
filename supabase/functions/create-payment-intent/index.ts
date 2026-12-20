import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import Stripe from 'https://esm.sh/stripe@12.18.0?target=deno'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'

const stripe = new Stripe(Deno.env.get('STRIPE_SECRET_KEY') ?? '', {
  httpClient: Stripe.createFetchHttpClient(),
  apiVersion: '2022-11-15',
})

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function round2(val: number): number {
  return Math.round(val * 100) / 100
}

function computeHybridCaptureMode(appointmentDate?: string, timeSlot?: string): {
  captureMethod: 'manual' | 'automatic'
  plannedPaymentStatus: 'authorized' | 'captured'
  daysUntilAppointment: number | null
} {
  if (!appointmentDate) {
    return { captureMethod: 'automatic', plannedPaymentStatus: 'captured', daysUntilAppointment: null }
  }
  const slot = timeSlot && /^\d{2}:\d{2}$/.test(timeSlot) ? timeSlot : '12:00'
  const apptMs = new Date(`${appointmentDate}T${slot}:00-06:00`).getTime()
  if (!Number.isFinite(apptMs)) {
    return { captureMethod: 'automatic', plannedPaymentStatus: 'captured', daysUntilAppointment: null }
  }
  const diffHours = (apptMs - Date.now()) / (1000 * 60 * 60)
  const diffDays = round2(diffHours / 24)
  // Regla C1.4: <= 5 días (120h) fondos congelados manual; > 5 días cobro automático inmediato
  if (diffHours <= 120) {
    return { captureMethod: 'manual', plannedPaymentStatus: 'authorized', daysUntilAppointment: diffDays }
  }
  return { captureMethod: 'automatic', plannedPaymentStatus: 'captured', daysUntilAppointment: diffDays }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const body = await req.json()
    const currency = 'mxn'
    const appointmentDetails = body?.appointmentDetails || {}

    const businessId = appointmentDetails.businessId || body?.businessId
    const serviceId = appointmentDetails.serviceId || body?.serviceId
    const appointmentDate = appointmentDetails.appointmentDate || body?.appointmentDate
    const timeSlot = appointmentDetails.timeSlot || body?.timeSlot

    if (!businessId || !serviceId) {
      return new Response(
        JSON.stringify({ error: 'businessId y serviceId son obligatorios' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const [{ data: service, error: serviceError }, { data: business, error: businessError }] = await Promise.all([
      supabaseAdmin
        .from('services')
        .select('id, name, price, is_active')
        .eq('id', serviceId)
        .eq('business_id', businessId)
        .eq('is_active', true)
        .single(),
      supabaseAdmin
        .from('businesses')
        .select(
          'id, is_open, platform_suspended, card_enabled, archived_at, deposit_type, deposit_value, booking_fee_amount, booking_fee_payer, ' +
          'maintenance_plan, maintenance_fee_per_booking, ' +
          'setup_total_amount, setup_paid_amount, setup_installment_per_booking, platform_balance_due'
        )
        .eq('id', businessId)
        .single(),
    ])

    if (serviceError || !service || businessError || !business || business.archived_at) {
      return new Response(
        JSON.stringify({ error: 'Servicio o negocio no encontrado/inactivo' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404 }
      )
    }

    if (!body?.quoteOnly && (business.is_open === false || business.platform_suspended === true)) {
      return new Response(
        JSON.stringify({ error: 'El negocio está temporalmente pausado y no acepta reservas.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    if (!body?.quoteOnly && body?.useCredit !== true && business.card_enabled === false) {
      return new Response(
        JSON.stringify({ error: 'El pago con tarjeta no está habilitado para este negocio.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    const fullPrice = Number(service.price)
    if (!Number.isFinite(fullPrice) || fullPrice <= 0) {
      return new Response(
        JSON.stringify({ error: 'El precio oficial del servicio es inválido' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    const depositType = (business.deposit_type || 'none') as 'none' | 'fixed' | 'percent'
    const rawDepositVal = Number(business.deposit_value || 0)

    let depositAmount = fullPrice
    if (depositType === 'fixed' && rawDepositVal > 0) {
      depositAmount = Math.min(fullPrice, round2(rawDepositVal))
    } else if (depositType === 'percent' && rawDepositVal > 0) {
      const pct = Math.min(100, Math.max(0, rawDepositVal))
      depositAmount = round2((fullPrice * pct) / 100)
    }
    if (depositAmount <= 0) {
      depositAmount = fullPrice
    }

    const bookingFeeAmount = Math.max(0, round2(Number(business.booking_fee_amount ?? 0)))
    const bookingFeePayer = business.booking_fee_payer === 'business' ? 'business' : 'client'
    const serviceFee = bookingFeePayer === 'client' ? bookingFeeAmount : 0
    const totalCharge = round2(depositAmount + serviceFee)
    const remainingBalance = Math.max(0, round2(fullPrice - depositAmount))

    const maintenancePlan = business.maintenance_plan === 'fixed' ? 'fixed' : 'flexible'
    const maintenanceFee = maintenancePlan === 'flexible'
      ? Math.max(0, round2(Number(business.maintenance_fee_per_booking ?? 0)))
      : 0

    const setupTotal = Math.max(0, round2(Number(business.setup_total_amount ?? 0)))
    const setupPaid = Math.max(0, round2(Number(business.setup_paid_amount ?? 0)))
    const setupRemaining = Math.max(0, round2(setupTotal - setupPaid))
    const setupInstallmentCfg = Math.max(0, round2(Number(business.setup_installment_per_booking ?? 0)))
    const setupInstallment = setupRemaining > 0 ? Math.min(setupInstallmentCfg, setupRemaining) : 0

    const businessAbsorbedFee = bookingFeePayer === 'business' ? bookingFeeAmount : 0
    const businessNetDeposit = Math.max(0, round2(depositAmount - maintenanceFee - setupInstallment - businessAbsorbedFee))
    const platformBalanceDue = Math.max(0, round2(Number(business.platform_balance_due ?? 0)))
    const speiCompensation = platformBalanceDue > 0 ? round2(Math.min(businessNetDeposit, platformBalanceDue)) : 0
    const amountInCents = Math.round(totalCharge * 100)

    const { captureMethod, plannedPaymentStatus, daysUntilAppointment } = computeHybridCaptureMode(
      appointmentDate,
      timeSlot
    )

    // Modo cotización read-only para pruebas E2E y preview
    if (body?.quoteOnly === true) {
      return new Response(
        JSON.stringify({
          quoteOnly: true,
          verifiedAmount: totalCharge,
          totalCharge,
          fullPrice,
          depositAmount,
          serviceFee,
          remainingBalance,
          maintenanceFee,
          setupInstallment,
          businessNetDeposit,
          captureMethod,
          paymentCaptureMode: captureMethod,
          plannedPaymentStatus,
          daysUntilAppointment,
          platformBalanceDue,
          speiCompensation,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    // Validar sesión JWT real para operaciones sensibles (guardar tarjeta, usar tarjeta guardada, redimir saldo)
    const authHeader = req.headers.get('authorization') ?? ''
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim()
    let authedUser: any = null
    if (bearer) {
      const { data: userRes } = await supabaseAdmin.auth.getUser(bearer)
      if (userRes?.user?.id) authedUser = userRes.user
    }

    // Flujo de redención de Saldo a Favor (client_credits) sin cobro en Stripe
    if (body?.useCredit === true) {
      if (!authedUser) {
        return new Response(
          JSON.stringify({ error: 'Inicia sesión para usar tu saldo a favor.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
        )
      }
      const clientPhone = String(appointmentDetails?.clientPhone || body?.clientPhone || '').trim()
      const clientName = String(appointmentDetails?.clientName || body?.clientName || '').trim()
      if (!clientPhone || !clientName || !appointmentDate || !timeSlot) {
        return new Response(
          JSON.stringify({ error: 'Nombre, teléfono, fecha y hora son obligatorios para redimir saldo a favor' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }

      const digits = clientPhone.replace(/\D/g, '')
      if (digits.length < 10) {
        return new Response(
          JSON.stringify({ error: 'Ingresa un teléfono válido de 10 dígitos.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }
      const last10 = digits.slice(-10)

      // Zero-Trust ownership check: credit MUST belong to authedUser.id
      const { data: userCredits, error: userCreditErr } = await supabaseAdmin
        .from('client_credits')
        .select('id, client_phone, remaining_amount, expires_at')
        .eq('business_id', businessId)
        .eq('client_user_id', authedUser.id)
        .eq('status', 'active')
        .gt('remaining_amount', 0)
        .gt('expires_at', new Date().toISOString())

      const ownedAvailable = (userCredits || [])
        .filter((c: any) => String(c.client_phone || '').replace(/\D/g, '').slice(-10) === last10)
        .reduce((acc: number, c: any) => acc + Number(c.remaining_amount || 0), 0)

      if (userCreditErr || ownedAvailable < depositAmount) {
        return new Response(
          JSON.stringify({ error: `Saldo a favor insuficiente ($${round2(ownedAvailable)} MXN disponibles)` }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }

      const manageToken = appointmentDetails?.manageToken && UUID_REGEX.test(appointmentDetails.manageToken)
        ? appointmentDetails.manageToken
        : crypto.randomUUID()
      const validSpecialistId = appointmentDetails?.specialistId && UUID_REGEX.test(appointmentDetails.specialistId)
        ? appointmentDetails.specialistId
        : null
      const validClientId = authedUser.id

      if (validSpecialistId) {
        const { data: specRow } = await supabaseAdmin
          .from('staff_specialists')
          .select('id')
          .eq('id', validSpecialistId)
          .eq('business_id', businessId)
          .eq('is_active', true)
          .maybeSingle()
        if (!specRow?.id) {
          return new Response(
            JSON.stringify({ error: 'La especialista seleccionada no pertenece a este negocio.' }),
            { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
          )
        }
      }

      // Check slot availability (time format, not in past, busy slots, blocked slots)
      if (!/^\d{2}:\d{2}$/.test(String(timeSlot))) {
        return new Response(
          JSON.stringify({ error: 'Horario inválido.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }
      const startTs = new Date(`${appointmentDate}T${timeSlot}:00-06:00`)
      if (!Number.isFinite(startTs.getTime()) || startTs.getTime() <= Date.now()) {
        return new Response(
          JSON.stringify({ error: 'El horario seleccionado ya pasó.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }
      const { data: svcDurRow } = await supabaseAdmin
        .from('services')
        .select('duration_minutes, buffer_minutes')
        .eq('id', serviceId)
        .single()
      const newDur = Number(svcDurRow?.duration_minutes ?? 45) + Number(svcDurRow?.buffer_minutes ?? 10)
      const [sh, sm] = String(timeSlot).split(':').map(Number)
      const newStartMin = sh * 60 + sm
      const newEndMin = newStartMin + newDur
      const endTs = new Date(startTs.getTime() + newDur * 60 * 1000)

      const [{ data: busyRows }, { data: blockRows }] = await Promise.all([
        supabaseAdmin.rpc('get_busy_slots', {
          p_business_id: businessId,
          p_date: appointmentDate,
          p_specialist_id: validSpecialistId,
        }),
        supabaseAdmin
          .from('blocked_slots')
          .select('id, specialist_id, start_at, end_at')
          .eq('business_id', businessId)
          .lt('start_at', endTs.toISOString())
          .gt('end_at', startTs.toISOString()),
      ])

      const hasApptConflict = (busyRows || []).some((b: any) => {
        if (!/^\d{2}:\d{2}$/.test(String(b.time_slot || ''))) return false
        const [bh, bm] = String(b.time_slot).split(':').map(Number)
        const bStart = bh * 60 + bm
        const bEnd = bStart + Number(b.duration_minutes ?? 45) + Number(b.buffer_minutes ?? 10)
        return newStartMin < bEnd && bStart < newEndMin
      })
      const hasBlockConflict = (blockRows || []).some((blk: any) =>
        !blk.specialist_id || !validSpecialistId || blk.specialist_id === validSpecialistId
      )
      if (hasApptConflict || hasBlockConflict) {
        return new Response(
          JSON.stringify({ error: 'Este horario acaba de ser apartado o bloqueado. Elige otro disponible.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 409 }
        )
      }

      const { data: insertedAppt, error: insertErr } = await supabaseAdmin
        .from('appointments')
        .insert({
          business_id: businessId,
          service_id: serviceId,
          specialist_id: validSpecialistId,
          user_id: validClientId,
          client_name: clientName,
          client_phone: clientPhone,
          client_email: appointmentDetails?.clientEmail || null,
          appointment_date: appointmentDate,
          time_slot: timeSlot,
          total_price: fullPrice,
          deposit_paid_amount: depositAmount,
          service_fee_amount: 0,
          remaining_balance: remainingBalance,
          payment_method: 'credit',
          payment_capture_mode: 'none',
          payment_status: 'captured',
          status: 'confirmada',
          manage_token: manageToken,
        })
        .select('id, manage_token')
        .single()

      if (insertErr || !insertedAppt) {
        return new Response(
          JSON.stringify({ error: insertErr?.message || 'Error al registrar cita con saldo a favor' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
        )
      }

      const { data: redeemData, error: redeemErr } = await supabaseAdmin.rpc('redeem_client_credit_for_booking', {
        p_business_id: businessId,
        p_client_phone: clientPhone,
        p_appointment_id: insertedAppt.id,
        p_amount: depositAmount,
      })

      if (redeemErr || !redeemData?.ok) {
        await supabaseAdmin.from('appointments').delete().eq('id', insertedAppt.id)
        return new Response(
          JSON.stringify({ error: redeemData?.error || redeemErr?.message || 'No se pudo descontar el saldo a favor' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }

      return new Response(
        JSON.stringify({
          paidWithCredit: true,
          appointmentId: insertedAppt.id,
          manageToken: insertedAppt.manage_token,
          creditApplied: depositAmount,
          remainingBalance,
          totalPrice: fullPrice,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    // Flujo Tarjeta Stripe (1 Toque / Nueva Tarjeta + Captura Híbrida <= 5 días manual / > 5 días automática)
    const saveCard = body?.saveCard === true
    const savedPaymentMethodId = typeof body?.savedPaymentMethodId === 'string' && body.savedPaymentMethodId.startsWith('pm_')
      ? body.savedPaymentMethodId
      : null

    if ((saveCard || savedPaymentMethodId) && !authedUser) {
      return new Response(
        JSON.stringify({ error: 'Inicia sesión para guardar o usar una tarjeta guardada.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      )
    }

    const validClientId = authedUser?.id || null

    let stripeCustomerId: string | undefined
    if (saveCard || savedPaymentMethodId) {
      if (validClientId) {
        // Only trust server-controlled app_metadata.stripe_customer_id (never client-mutable user_metadata)
        const existingCid = authedUser?.app_metadata?.stripe_customer_id
        if (typeof existingCid === 'string' && existingCid.startsWith('cus_')) {
          stripeCustomerId = existingCid
        } else {
          const customer = await stripe.customers.create({
            email: appointmentDetails?.clientEmail || authedUser?.email || undefined,
            name: appointmentDetails?.clientName || undefined,
            phone: appointmentDetails?.clientPhone || undefined,
            metadata: { userId: validClientId },
          })
          stripeCustomerId = customer.id
          await supabaseAdmin.auth.admin.updateUserById(validClientId, {
            app_metadata: { ...(authedUser?.app_metadata || {}), stripe_customer_id: stripeCustomerId },
          })
        }
      }
    }

    const piParams: Stripe.PaymentIntentCreateParams = {
      amount: amountInCents,
      currency,
      capture_method: captureMethod,
      ...(stripeCustomerId ? { customer: stripeCustomerId } : {}),
      ...(saveCard && stripeCustomerId ? { setup_future_usage: 'off_session' } : {}),
      ...(savedPaymentMethodId && stripeCustomerId
        ? {
            payment_method: savedPaymentMethodId,
            confirm: true,
            automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
          }
        : {
            automatic_payment_methods: { enabled: true },
          }),
      metadata: {
        businessId: String(businessId),
        serviceId: String(serviceId),
        specialistId: String(appointmentDetails?.specialistId || ''),
        clientId: String(validClientId || ''),
        clientName: String(appointmentDetails?.clientName || ''),
        clientPhone: String(appointmentDetails?.clientPhone || ''),
        clientEmail: String(appointmentDetails?.clientEmail || ''),
        appointmentDate: String(appointmentDate || ''),
        timeSlot: String(timeSlot || ''),
        manageToken: String(appointmentDetails?.manageToken || ''),
        capture_method: captureMethod,
        full_price: String(fullPrice),
        deposit_amount: String(depositAmount),
        service_fee: String(serviceFee),
        total_charge: String(totalCharge),
        remaining_balance: String(remainingBalance),
        maintenance_fee: String(maintenanceFee),
        setup_installment: String(setupInstallment),
        business_net_deposit: String(businessNetDeposit),
        spei_compensation: String(speiCompensation),
      },
    }

    const paymentIntent = await stripe.paymentIntents.create(piParams)

    return new Response(
      JSON.stringify({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        status: paymentIntent.status,
        verifiedAmount: totalCharge,
        totalCharge,
        fullPrice,
        depositAmount,
        serviceFee,
        remainingBalance,
        maintenanceFee,
        setupInstallment,
        businessNetDeposit,
        captureMethod,
        paymentCaptureMode: captureMethod,
        plannedPaymentStatus,
        daysUntilAppointment,
        speiCompensation,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  } catch (error: any) {
    return new Response(
      JSON.stringify({ error: error?.message || 'Error interno al crear PaymentIntent' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
