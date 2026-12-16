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

function round2(val: number): number {
  return Math.round(val * 100) / 100
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const body = await req.json()
    const currency = (body?.currency || 'mxn').toLowerCase()
    const appointmentDetails = body?.appointmentDetails || {}

    const businessId = appointmentDetails.businessId || body?.businessId
    const serviceId = appointmentDetails.serviceId || body?.serviceId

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
          'id, deposit_type, deposit_value, booking_fee_amount, booking_fee_payer, ' +
          'maintenance_plan, maintenance_fee_per_booking, ' +
          'setup_total_amount, setup_paid_amount, setup_installment_per_booking'
        )
        .eq('id', businessId)
        .single(),
    ])

    if (serviceError || !service || businessError || !business) {
      return new Response(
        JSON.stringify({ error: 'Servicio o negocio no encontrado/inactivo' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404 }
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

    const businessNetDeposit = Math.max(0, round2(depositAmount - maintenanceFee - setupInstallment))
    const amountInCents = Math.round(totalCharge * 100)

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
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountInCents,
      currency,
      automatic_payment_methods: { enabled: true },
      metadata: {
        businessId: String(businessId),
        serviceId: String(serviceId),
        specialistId: String(appointmentDetails?.specialistId || ''),
        clientId: String(appointmentDetails?.clientId || ''),
        clientName: String(appointmentDetails?.clientName || ''),
        clientPhone: String(appointmentDetails?.clientPhone || ''),
        clientEmail: String(appointmentDetails?.clientEmail || ''),
        appointmentDate: String(appointmentDetails?.appointmentDate || ''),
        timeSlot: String(appointmentDetails?.timeSlot || ''),
        manageToken: String(appointmentDetails?.manageToken || ''),
        full_price: String(fullPrice),
        deposit_amount: String(depositAmount),
        service_fee: String(serviceFee),
        total_charge: String(totalCharge),
        remaining_balance: String(remainingBalance),
        maintenance_fee: String(maintenanceFee),
        setup_installment: String(setupInstallment),
        business_net_deposit: String(businessNetDeposit),
      },
    })

    return new Response(
      JSON.stringify({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        verifiedAmount: totalCharge,
        totalCharge,
        fullPrice,
        depositAmount,
        serviceFee,
        remainingBalance,
        maintenanceFee,
        setupInstallment,
        businessNetDeposit,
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
