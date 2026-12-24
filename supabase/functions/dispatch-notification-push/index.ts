import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'
import { deliverWebPush, resolvePushSubscriptions, type NotificationPayload } from '../_shared/webpush.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-push-secret',
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  const pushSecret = Deno.env.get('PUSH_DISPATCH_SECRET') ?? ''
  const authHeader = req.headers.get('authorization') ?? ''
  const reqPushSecret = req.headers.get('x-push-secret') ?? ''

  const authorizedByServiceRole = Boolean(serviceRoleKey && authHeader === `Bearer ${serviceRoleKey}`)
  const authorizedByPushSecret = Boolean(pushSecret && reqPushSecret && reqPushSecret === pushSecret)

  if (!authorizedByServiceRole && !authorizedByPushSecret) {
    return new Response(
      JSON.stringify({ error: 'Unauthorized: valid x-push-secret or service_role bearer required' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 }
    )
  }

  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    const recipientRole = body.recipient_role as 'business' | 'client' | 'ceo'
    if (recipientRole !== 'business' && recipientRole !== 'client' && recipientRole !== 'ceo') {
      return new Response(JSON.stringify({ error: 'Invalid recipient_role' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const messageBody = typeof body.body === 'string' ? body.body.trim() : ''
    const dryRun = body.dry_run === true

    if (!dryRun && (!title || !messageBody)) {
      return new Response(JSON.stringify({ error: 'title and body are required' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 400,
      })
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      serviceRoleKey
    )

    const payload: NotificationPayload = {
      notificationId: typeof body.notification_id === 'string' ? body.notification_id : null,
      recipientRole,
      recipientUserId: typeof body.recipient_user_id === 'string' ? body.recipient_user_id : null,
      recipientPhone: typeof body.recipient_phone === 'string' ? body.recipient_phone : null,
      businessId: typeof body.business_id === 'string' ? body.business_id : null,
      appointmentId: typeof body.appointment_id === 'string' ? body.appointment_id : null,
      type: (body.type || 'new_booking') as NotificationPayload['type'],
      title: title || 'Elevate Node',
      body: messageBody || 'Tienes una actualización.',
      actionUrl: typeof body.action_url === 'string' ? body.action_url : null,
    }

    if (dryRun) {
      const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') ?? ''
      const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
      const subs = await resolvePushSubscriptions(supabaseAdmin, payload)
      return new Response(
        JSON.stringify({
          ok: true,
          dryRun: true,
          vapidConfigured: Boolean(vapidPublicKey && vapidPrivateKey),
          subscriptionsFound: subs.length,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
      )
    }

    const result = await deliverWebPush(supabaseAdmin, payload)

    if (payload.notificationId && UUID_REGEX.test(payload.notificationId)) {
      await supabaseAdmin
        .from('notifications')
        .update({ push_dispatched: true })
        .eq('id', payload.notificationId)
    }

    return new Response(
      JSON.stringify({
        ok: true,
        pushSent: result.pushSent,
        subscriptionsFound: result.subscriptionsFound,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    )
  } catch (err: any) {
    console.error('Error en dispatch-notification-push:', err?.message || err)
    return new Response(
      JSON.stringify({ error: err?.message || 'Error en dispatch-notification-push' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    )
  }
})
