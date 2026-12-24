import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'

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
    if (!authHeader.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Unauthorized: Bearer token requerido' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      )
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const resendApiKey = Deno.env.get('RESEND_API_KEY') ?? ''

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    })

    const { data: userData, error: userErr } = await userClient.auth.getUser()
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Sesión inválida o expirada.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
      )
    }

    const body = await req.json()
    const businessId = String(body?.businessId || '').trim()
    const date = String(body?.date || '').trim()
    const reason = String(body?.reason || '').trim() || 'Contingencia operativa en el local'
    const blockRestOfDay = body?.blockRestOfDay !== false

    if (!businessId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Parámetros businessId o date inválidos.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      )
    }

    // Ejecuta RPC con el JWT del propietario: valida is_business_owner() y mass_contingency_alert
    const { data: rpcRes, error: rpcErr } = await userClient.rpc('trigger_contingency_alert', {
      p_business_id: businessId,
      p_date: date,
      p_reason: reason,
      p_block_rest_of_day: blockRestOfDay,
    })

    if (rpcErr || !rpcRes?.ok) {
      return new Response(
        JSON.stringify({ ok: false, error: rpcRes?.error || rpcErr?.message || 'No se pudo emitir la alerta.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 403 }
      )
    }

    const recipients = Array.isArray(rpcRes.recipients) ? rpcRes.recipients : []
    const businessName = String(rpcRes.business_name || 'Tu negocio')
    let emailsSent = 0

    if (resendApiKey && recipients.length > 0) {
      for (const rec of recipients) {
        const email = typeof rec?.client_email === 'string' ? rec.client_email.trim() : ''
        if (!email || !email.includes('@')) continue
        const manageUrl = `https://elevate-b2c.vercel.app/?manage=${encodeURIComponent(String(rec.manage_token || ''))}`
        const subject = `Aviso importante de ${businessName}: reprograma tu cita`
        const text = `Hola ${rec.client_name || 'cliente'}, por "${reason}" necesitamos reprogramar tu cita del ${date} a las ${rec.time_slot} hrs en ${businessName}. Elige tu nuevo horario sin costo aquí: ${manageUrl}`
        try {
          const emailRes = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${resendApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: 'Elevate Node <noreply@elevatenode.com>',
              to: [email],
              subject,
              text,
            }),
          })
          if (emailRes.ok) emailsSent += 1
        } catch (err) {
          console.warn('[CONTINGENCY-EMAIL] Error:', err)
        }
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        business_name: businessName,
        date,
        reason,
        notified_count: Number(rpcRes.notified_count || 0),
        emails_sent: emailsSent,
        blocked_slot_id: rpcRes.blocked_slot_id || null,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  } catch (err: any) {
    return new Response(
      JSON.stringify({ ok: false, error: err?.message || 'Error interno en dispatch-contingency-alert' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
