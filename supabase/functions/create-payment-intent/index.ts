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

function cleanPhoneLast10(raw?: unknown): string | null {
  const digits = String(raw || '').replace(/\D/g, '')
  if (digits.length < 10) return null
  return digits.slice(-10)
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

async function validateAndResolveSlot(params: {
  supabaseAdmin: any
  business: any
  businessId: string
  service: any
  appointmentDate?: string
  timeSlot?: string
  rawSpecialistId?: unknown
}): Promise<
  | { ok: true; resolvedSpecialistId: string | null }
  | { ok: false; status: number; error: string }
> {
  const { supabaseAdmin, business, businessId, service, appointmentDate, timeSlot, rawSpecialistId } = params

  if (!appointmentDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(appointmentDate))) {
    return { ok: false, status: 400, error: 'Fecha de cita inválida.' }
  }
  if (!timeSlot || !/^\d{2}:\d{2}$/.test(String(timeSlot))) {
    return { ok: false, status: 400, error: 'Horario inválido.' }
  }

  const startTs = new Date(`${appointmentDate}T${timeSlot}:00-06:00`)
  if (!Number.isFinite(startTs.getTime()) || startTs.getTime() <= Date.now()) {
    return { ok: false, status: 400, error: 'El horario seleccionado ya pasó.' }
  }

  let resolvedSpecialistId: string | null =
    typeof rawSpecialistId === 'string' && UUID_REGEX.test(rawSpecialistId)
      ? rawSpecialistId
      : null

  if (resolvedSpecialistId) {
    const { data: specRow } = await supabaseAdmin
      .from('staff_specialists')
      .select('id, schedule_config')
      .eq('id', resolvedSpecialistId)
      .eq('business_id', businessId)
      .eq('is_active', true)
      .maybeSingle()

    if (!specRow?.id) {
      return {
        ok: false,
        status: 400,
        error: 'La especialista seleccionada no pertenece a este negocio.',
      }
    }

    const { data: extraRows } = await supabaseAdmin
      .from('extra_open_slots')
      .select('id, specialist_id, start_time, end_time')
      .eq('business_id', businessId)
      .eq('slot_date', appointmentDate)

    const hasExtraSlot = (extraRows || []).some((eos: any) =>
      (!eos.specialist_id || eos.specialist_id === resolvedSpecialistId) &&
      String(timeSlot) >= String(eos.start_time) &&
      String(timeSlot) < String(eos.end_time)
    )

    if (!hasExtraSlot && specRow.schedule_config) {
      const dow = new Date(`${appointmentDate}T12:00:00-06:00`).getUTCDay()
      const { data: availRes, error: availErr } = await supabaseAdmin.rpc('is_specialist_available_at', {
        p_schedule_config: specRow.schedule_config,
        p_dow: dow,
        p_slot: timeSlot,
      })
      if (!availErr && availRes === false) {
        return {
          ok: false,
          status: 409,
          error: 'El especialista seleccionado no labora o está en descanso en este horario.',
        }
      }
    }
  } else if (business?.modules_enabled?.multi_staff === true) {
    const { data: assignedId, error: assignErr } = await supabaseAdmin.rpc('assign_available_specialist', {
      p_business_id: businessId,
      p_date: appointmentDate,
      p_slot: timeSlot,
    })
    if (assignErr) {
      if (String(assignErr.message || '').includes('NO_STAFF_AVAILABLE_FOR_SLOT')) {
        return {
          ok: false,
          status: 409,
          error: 'Todas las sillas configuradas se encuentran ocupadas o fuera de servicio para este horario.',
        }
      }
      return {
        ok: false,
        status: 409,
        error: assignErr.message || 'No se pudo asignar especialista disponible para este horario.',
      }
    }
    if (typeof assignedId === 'string' && UUID_REGEX.test(assignedId)) {
      resolvedSpecialistId = assignedId
    }
  }

  const durationMins = Number(service?.duration_minutes ?? 45)
  const bufferMins = Number(service?.buffer_minutes ?? 10)
  const newDurTotal = durationMins + bufferMins
  const [sh, sm] = String(timeSlot).split(':').map(Number)
  const newStartMin = sh * 60 + sm
  const newEndMin = newStartMin + newDurTotal
  const serviceEndTs = new Date(startTs.getTime() + durationMins * 60 * 1000)

  const [{ data: busyRows }, { data: blockRows }] = await Promise.all([
    supabaseAdmin.rpc('get_busy_slots', {
      p_business_id: businessId,
      p_date: appointmentDate,
      p_specialist_id: resolvedSpecialistId,
    }),
    supabaseAdmin
      .from('blocked_slots')
      .select('id, specialist_id, start_at, end_at')
      .eq('business_id', businessId)
      .lt('start_at', serviceEndTs.toISOString())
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
    !blk.specialist_id || !resolvedSpecialistId || blk.specialist_id === resolvedSpecialistId
  )

  if (hasApptConflict || hasBlockConflict) {
    return {
      ok: false,
      status: 409,
      error: 'Este horario acaba de ser apartado o bloqueado. Elige otro disponible.',
    }
  }

  return { ok: true, resolvedSpecialistId }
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

    // Resolver usuario autenticado antes del cálculo de descuentos, exenciones y cobro
    const authHeader = req.headers.get('authorization') ?? ''
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim()
    let authedUser: any = null
    if (bearer) {
      const { data: userRes } = await supabaseAdmin.auth.getUser(bearer)
      if (userRes?.user?.id) authedUser = userRes.user
    }

    const [{ data: service, error: serviceError }, { data: business, error: businessError }] = await Promise.all([
      supabaseAdmin
        .from('services')
        .select('id, name, price, duration_minutes, buffer_minutes, service_kind, is_active')
        .eq('id', serviceId)
        .eq('business_id', businessId)
        .eq('is_active', true)
        .single(),
      supabaseAdmin
        .from('businesses')
        .select(
          'id, is_open, platform_suspended, card_enabled, archived_at, deposit_type, deposit_value, deposit_new_clients_only, modules_enabled, booking_fee_amount, booking_fee_payer, ' +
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

    // Evaluar promoApplication & promoVerification enviados desde cliente (validados en servidor)
    const rawPromoApp = appointmentDetails?.promoApplication || body?.promoApplication || {}
    const rawPromoVerif = appointmentDetails?.promoVerification || body?.promoVerification || {}
    const promoReferralCode = typeof rawPromoApp?.referralCode === 'string' && rawPromoApp.referralCode.trim()
      ? rawPromoApp.referralCode.trim().toUpperCase().slice(0, 32)
      : ''
    const promoRewardId = typeof rawPromoApp?.rewardId === 'string' && UUID_REGEX.test(rawPromoApp.rewardId)
      ? rawPromoApp.rewardId
      : ''
    const promoPromotionId = typeof rawPromoApp?.promotionId === 'string' && UUID_REGEX.test(rawPromoApp.promotionId)
      ? rawPromoApp.promotionId
      : ''
    const promoVerifPath = typeof rawPromoVerif?.idDocumentPath === 'string' ? rawPromoVerif.idDocumentPath.trim() : ''
    const promoVerifLabel = typeof rawPromoVerif?.promoLabel === 'string' ? rawPromoVerif.promoLabel.trim().slice(0, 120) : ''
    const promoVerifPromoId = typeof rawPromoVerif?.promotionId === 'string' && UUID_REGEX.test(rawPromoVerif.promotionId)
      ? rawPromoVerif.promotionId
      : ''

    const clientPhoneRaw = String(appointmentDetails?.clientPhone || body?.clientPhone || '').trim()
    const clientPhoneLast10 = cleanPhoneLast10(clientPhoneRaw)

    let promoDiscount = 0
    let appliedPromoRewardId = ''
    let appliedPromoPromotionId = ''

    if (promoRewardId && authedUser?.id) {
      const { data: rw } = await supabaseAdmin
        .from('client_promo_rewards')
        .select('id, business_id, client_user_id, reward_type, reward_value, status, expires_at, applicable_service_ids')
        .eq('id', promoRewardId)
        .eq('business_id', businessId)
        .eq('client_user_id', authedUser.id)
        .eq('status', 'available')
        .maybeSingle()

      if (rw?.id) {
        const notExpired = !rw.expires_at || new Date(rw.expires_at).getTime() >= Date.now()
        const applicableIds = Array.isArray(rw.applicable_service_ids) ? rw.applicable_service_ids : []
        const appliesToService = applicableIds.length === 0 || applicableIds.includes(serviceId)
        if (notExpired && appliesToService) {
          if (rw.reward_type === 'free_service') {
            promoDiscount = fullPrice
          } else if (rw.reward_type === 'percent') {
            const pct = Math.max(0, Math.min(100, Number(rw.reward_value || 0)))
            promoDiscount = Math.round((fullPrice * pct) / 100)
          } else {
            promoDiscount = Math.min(fullPrice, Math.max(0, Number(rw.reward_value || 0)))
          }
          appliedPromoRewardId = rw.id
        }
      }
    } else if (promoPromotionId) {
      const todayMx = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Mexico_City',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date())

      const { data: promo } = await supabaseAdmin
        .from('promotions')
        .select('id, promo_type, promo_price, rules_config, valid_until, is_active')
        .eq('id', promoPromotionId)
        .eq('business_id', businessId)
        .eq('is_active', true)
        .maybeSingle()

      if (
        promo?.id &&
        (promo.promo_type === 'discount' || promo.promo_type === 'first_visit') &&
        (!promo.valid_until || String(promo.valid_until) >= todayMx)
      ) {
        let eligible = true
        if (promo.promo_type === 'first_visit') {
          const { data: priorAppts } = await supabaseAdmin
            .from('appointments')
            .select('id, user_id, client_phone')
            .eq('business_id', businessId)
            .eq('status', 'completada')
          const hasCompleted = (priorAppts || []).some((a: any) =>
            (authedUser?.id && a.user_id === authedUser.id) ||
            (clientPhoneLast10 && cleanPhoneLast10(a.client_phone) === clientPhoneLast10)
          )
          eligible = !hasCompleted
        }
        if (eligible) {
          const rules = (promo.rules_config || {}) as Record<string, unknown>
          if (promo.promo_price !== null && promo.promo_price !== undefined && Number(promo.promo_price) >= 0 && Number(promo.promo_price) < fullPrice) {
            promoDiscount = round2(fullPrice - Number(promo.promo_price))
          } else if (rules.discount_percent !== undefined && rules.discount_percent !== null && String(rules.discount_percent).trim() !== '') {
            const pct = Math.max(0, Math.min(100, Number(rules.discount_percent)))
            promoDiscount = Math.round((fullPrice * pct) / 100)
          } else if (rules.discount_fixed !== undefined && rules.discount_fixed !== null && String(rules.discount_fixed).trim() !== '') {
            promoDiscount = Math.min(fullPrice, Math.max(0, Number(rules.discount_fixed)))
          }
          if (promoDiscount > 0) appliedPromoPromotionId = promo.id
        }
      }
    }

    promoDiscount = Math.max(0, Math.min(fullPrice, round2(promoDiscount)))
    const effectivePrice = Math.max(0, round2(fullPrice - promoDiscount))

    // Evaluar exención deposit_new_clients_only (retoques y clientas recurrentes)
    const isRetouch = service.service_kind === 'retouch_2w' || service.service_kind === 'retouch_3w'
    let isExistingClient = false
    if (business.deposit_new_clients_only && !isRetouch && (authedUser?.id || clientPhoneLast10)) {
      const { data: profiles } = await supabaseAdmin
        .from('client_profiles')
        .select('client_phone, user_id, is_existing_client, total_visits, last_full_set_at')
        .eq('business_id', businessId)
      isExistingClient = (profiles || []).some((cp: any) => {
        const matchesUser = Boolean(authedUser?.id && cp.user_id === authedUser.id)
        const cpPhone = String(cp.client_phone || '')
        const matchesPhone = Boolean(
          clientPhoneLast10 &&
          !cpPhone.startsWith('cuenta:') &&
          cleanPhoneLast10(cpPhone) === clientPhoneLast10
        )
        if (!matchesUser && !matchesPhone) return false
        return Boolean(cp.is_existing_client === true || Number(cp.total_visits || 0) > 0 || cp.last_full_set_at)
      })
    }
    const depositExempt = Boolean(business.deposit_new_clients_only && (isRetouch || isExistingClient))

    if (!body?.quoteOnly && body?.useCredit !== true && effectivePrice <= 0) {
      return new Response(
        JSON.stringify({ error: 'Tu promoción cubre el 100% del servicio. Confirma tu cita sin pago con tarjeta.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    const depositType = (business.deposit_type || 'none') as 'none' | 'fixed' | 'percent'
    const rawDepositVal = Number(business.deposit_value || 0)

    let depositAmount = effectivePrice
    if (depositType === 'fixed' && rawDepositVal > 0) {
      depositAmount = Math.min(effectivePrice, round2(rawDepositVal))
    } else if (depositType === 'percent' && rawDepositVal > 0) {
      const pct = Math.min(100, Math.max(0, rawDepositVal))
      depositAmount = round2((effectivePrice * pct) / 100)
    }
    if (depositAmount <= 0) {
      depositAmount = effectivePrice
    }

    const bookingFeeAmount = Math.max(0, round2(Number(business.booking_fee_amount ?? 0)))
    const bookingFeePayer = business.booking_fee_payer === 'business' ? 'business' : 'client'
    const serviceFee = bookingFeePayer === 'client' ? bookingFeeAmount : 0
    const totalCharge = round2(depositAmount + serviceFee)
    const remainingBalanceAfterDiscount = Math.max(0, round2(effectivePrice - depositAmount))
    // Para stripe-webhook: guardar saldo pre-descuento y full_price original para que
    // apply_appointment_promo_or_referral reste promoDiscount UNA sola vez (cero doble descuento).
    const preDiscountRemainingBalance = Math.max(0, round2(fullPrice - depositAmount))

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
          effectivePrice,
          promoDiscount,
          depositExempt,
          depositAmount,
          serviceFee,
          remainingBalance: remainingBalanceAfterDiscount,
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

    // Flujo de redención de Saldo a Favor (client_credits) sin cobro en Stripe
    if (body?.useCredit === true) {
      if (!authedUser) {
        return new Response(
          JSON.stringify({ error: 'Inicia sesión para usar tu saldo a favor.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
        )
      }
      const clientPhone = clientPhoneRaw
      const clientName = String(appointmentDetails?.clientName || body?.clientName || '').trim()
      if (!clientPhone || !clientName || !appointmentDate || !timeSlot) {
        return new Response(
          JSON.stringify({ error: 'Nombre, teléfono, fecha y hora son obligatorios para redimir saldo a favor' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }

      if (!clientPhoneLast10) {
        return new Response(
          JSON.stringify({ error: 'Ingresa un teléfono válido de 10 dígitos.' }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }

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
        .filter((c: any) => cleanPhoneLast10(c.client_phone) === clientPhoneLast10)
        .reduce((acc: number, c: any) => acc + Number(c.remaining_amount || 0), 0)

      if (userCreditErr || ownedAvailable < depositAmount) {
        return new Response(
          JSON.stringify({ error: `Saldo a favor insuficiente ($${round2(ownedAvailable)} MXN disponibles)` }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
        )
      }

      const slotCheck = await validateAndResolveSlot({
        supabaseAdmin,
        business,
        businessId,
        service,
        appointmentDate,
        timeSlot,
        rawSpecialistId: appointmentDetails?.specialistId,
      })
      if (!slotCheck.ok) {
        return new Response(
          JSON.stringify({ error: slotCheck.error }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: slotCheck.status }
        )
      }

      const manageToken = appointmentDetails?.manageToken && UUID_REGEX.test(appointmentDetails.manageToken)
        ? appointmentDetails.manageToken
        : crypto.randomUUID()
      const validSpecialistId = slotCheck.resolvedSpecialistId
      const validClientId = authedUser.id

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
          remaining_balance: preDiscountRemainingBalance,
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

      // Aplicar verificación INE y promociones/referidos también en saldo a favor
      if (promoVerifPath && promoVerifPath.startsWith(`${businessId}/${validClientId}/`) && !/(\.\.|[\s<>])/.test(promoVerifPath)) {
        const { data: vRes, error: vErr } = await supabaseAdmin.rpc('attach_appointment_promo_verification', {
          p_appointment_id: insertedAppt.id,
          p_promo_label: promoVerifLabel || 'Promoción con verificación',
          p_id_document_path: promoVerifPath,
          p_promotion_id: promoVerifPromoId || null,
        })
        if (vErr || !vRes?.ok) {
          await supabaseAdmin
            .from('appointments')
            .update({
              promotion_id: promoVerifPromoId || null,
              promo_label: promoVerifLabel || 'Promoción con verificación',
              promo_id_document_path: promoVerifPath,
              promo_verification_status: 'pending',
              promo_verified_at: null,
            })
            .eq('id', insertedAppt.id)
        }
      }
      if (promoReferralCode || appliedPromoRewardId || appliedPromoPromotionId) {
        await supabaseAdmin.rpc('apply_appointment_promo_or_referral', {
          p_appointment_id: insertedAppt.id,
          p_referral_code: promoReferralCode || null,
          p_reward_id: appliedPromoRewardId || null,
          p_promotion_id: appliedPromoPromotionId || null,
        })
      }

      return new Response(
        JSON.stringify({
          paidWithCredit: true,
          appointmentId: insertedAppt.id,
          manageToken: insertedAppt.manage_token,
          creditApplied: depositAmount,
          remainingBalance: remainingBalanceAfterDiscount,
          totalPrice: fullPrice,
          effectivePrice,
          promoDiscount,
          depositExempt,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    // Flujo Tarjeta Stripe: pre-validar disponibilidad de horario y especialista ANTES de cobrar
    const slotCheck = await validateAndResolveSlot({
      supabaseAdmin,
      business,
      businessId,
      service,
      appointmentDate,
      timeSlot,
      rawSpecialistId: appointmentDetails?.specialistId,
    })
    if (!slotCheck.ok) {
      return new Response(
        JSON.stringify({ error: slotCheck.error }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: slotCheck.status }
      )
    }
    const resolvedSpecialistId = slotCheck.resolvedSpecialistId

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
        specialistId: String(resolvedSpecialistId || ''),
        clientId: String(validClientId || ''),
        clientName: String(appointmentDetails?.clientName || ''),
        clientPhone: String(appointmentDetails?.clientPhone || ''),
        clientEmail: String(appointmentDetails?.clientEmail || ''),
        appointmentDate: String(appointmentDate || ''),
        timeSlot: String(timeSlot || ''),
        manageToken: String(appointmentDetails?.manageToken || ''),
        capture_method: captureMethod,
        full_price: String(fullPrice),
        promo_discount: String(promoDiscount),
        deposit_amount: String(depositAmount),
        service_fee: String(serviceFee),
        total_charge: String(totalCharge),
        remaining_balance: String(preDiscountRemainingBalance),
        maintenance_fee: String(maintenanceFee),
        setup_installment: String(setupInstallment),
        business_net_deposit: String(businessNetDeposit),
        spei_compensation: String(speiCompensation),
        promoReferralCode: promoReferralCode,
        promoRewardId: appliedPromoRewardId || promoRewardId,
        promoPromotionId: appliedPromoPromotionId || promoPromotionId,
        promoVerifPath: promoVerifPath,
        promoVerifLabel: promoVerifLabel,
        promoVerifPromoId: promoVerifPromoId,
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
        effectivePrice,
        promoDiscount,
        depositExempt,
        depositAmount,
        serviceFee,
        remainingBalance: remainingBalanceAfterDiscount,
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
