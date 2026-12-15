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

    // Consultar el precio oficial server-side desde public.services (NUNCA confiar en amount del cliente)
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const { data: service, error: serviceError } = await supabaseAdmin
      .from('services')
      .select('id, name, price, is_active')
      .eq('id', serviceId)
      .eq('business_id', businessId)
      .eq('is_active', true)
      .single()

    if (serviceError || !service) {
      return new Response(
        JSON.stringify({ error: 'Servicio no encontrado o inactivo para este negocio' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 404 }
      )
    }

    const officialPrice = Number(service.price)
    if (!Number.isFinite(officialPrice) || officialPrice <= 0) {
      return new Response(
        JSON.stringify({ error: 'El precio oficial del servicio es inválido' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    const amountInCents = Math.round(officialPrice * 100)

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
      },
    })

    return new Response(
      JSON.stringify({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        verifiedAmount: officialPrice,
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
