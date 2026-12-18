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
    const authHeader = req.headers.get('authorization') ?? ''
    const token = authHeader.replace(/^Bearer\s+/i, '').trim()
    if (!token) {
      return new Response(JSON.stringify({ error: 'Sesión requerida' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 401,
      })
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token)
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Token inválido o expirado' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 401,
      })
    }

    const user = userData.user
    const body = await req.json()
    const action = body?.action as 'list' | 'create_setup_intent' | 'detach'

    let customerId = (user.app_metadata?.stripe_customer_id || user.user_metadata?.stripe_customer_id) as string | undefined
    if (customerId && customerId.startsWith('cus_') && !user.app_metadata?.stripe_customer_id) {
      await supabaseAdmin.auth.admin.updateUserById(user.id, {
        app_metadata: { ...(user.app_metadata || {}), stripe_customer_id: customerId },
      })
    }
    if (!customerId || !customerId.startsWith('cus_')) {
      const customer = await stripe.customers.create({
        email: user.email || undefined,
        name: user.user_metadata?.full_name || user.user_metadata?.name || undefined,
        metadata: { userId: user.id },
      })
      customerId = customer.id
      await supabaseAdmin.auth.admin.updateUserById(user.id, {
        app_metadata: { ...(user.app_metadata || {}), stripe_customer_id: customerId },
      })
    }

    if (action === 'list') {
      const list = await stripe.paymentMethods.list({
        customer: customerId,
        type: 'card',
      })
      const paymentMethods = (list.data || []).map((pm) => ({
        id: pm.id,
        brand: pm.card?.brand || 'card',
        last4: pm.card?.last4 || '••••',
        expMonth: pm.card?.exp_month || 0,
        expYear: pm.card?.exp_year || 0,
      }))
      return new Response(JSON.stringify({ ok: true, customerId, paymentMethods }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'create_setup_intent') {
      const si = await stripe.setupIntents.create({
        customer: customerId,
        payment_method_types: ['card'],
        usage: 'off_session',
      })
      return new Response(JSON.stringify({ ok: true, clientSecret: si.client_secret, customerId }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    if (action === 'detach') {
      const pmId = String(body?.paymentMethodId || '')
      if (!pmId.startsWith('pm_')) {
        return new Response(JSON.stringify({ error: 'paymentMethodId inválido' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 400,
        })
      }
      const pm = await stripe.paymentMethods.retrieve(pmId)
      if (pm.customer !== customerId) {
        return new Response(JSON.stringify({ error: 'No autorizado para eliminar esta tarjeta' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 403,
        })
      }
      await stripe.paymentMethods.detach(pmId)
      return new Response(JSON.stringify({ ok: true, detached: pmId }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      })
    }

    return new Response(JSON.stringify({ error: 'Acción no soportada' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    })
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err?.message || 'Error en manage-payment-methods' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
