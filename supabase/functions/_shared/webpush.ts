import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0'

export interface NotificationPayload {
  notificationId?: string | null
  recipientUserId?: string | null
  recipientPhone?: string | null
  recipientRole: 'client' | 'business'
  businessId?: string | null
  appointmentId?: string | null
  type:
    | 'new_booking'
    | 'reminder_24h'
    | 'reminder_2h'
    | 'checkin_alert_20m'
    | 'noshow_auto'
    | 'cancellation'
    | 'reschedule'
    | 'spei_receipt_uploaded'
    | 'spei_confirmed'
    | 'credit_issued'
    | 'final_payment_requested'
    | 'final_payment_submitted'
    | 'final_payment_confirmed'
    | 'waitlist_open'
    | 'retouch_invite'
    | 'staff_alert'
    | 'inventory_low'
  title: string
  body: string
  actionUrl?: string | null
}

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64Url.length % 4)) % 4)
  const raw = atob(padded)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function uint8ArrayToBase64Url(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function signVapidJwt(
  audience: string,
  subject: string,
  vapidPublicKey: string,
  vapidPrivateKey: string
): Promise<string> {
  const pubBytes = base64UrlToUint8Array(vapidPublicKey)
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID public key format')
  }
  const x = uint8ArrayToBase64Url(pubBytes.slice(1, 33))
  const y = uint8ArrayToBase64Url(pubBytes.slice(33, 65))
  const d = uint8ArrayToBase64Url(base64UrlToUint8Array(vapidPrivateKey))

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  )

  const header = uint8ArrayToBase64Url(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600
  const claims = uint8ArrayToBase64Url(new TextEncoder().encode(JSON.stringify({ aud: audience, exp, sub: subject })))
  const unsigned = `${header}.${claims}`
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new TextEncoder().encode(unsigned)
    )
  )
  return `${unsigned}.${uint8ArrayToBase64Url(sig)}`
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8
  )
  return new Uint8Array(bits)
}

async function encryptWebPushPayload(
  plaintext: string,
  p256dhB64: string,
  authB64: string
): Promise<Uint8Array> {
  const clientPub = base64UrlToUint8Array(p256dhB64)
  const authSecret = base64UrlToUint8Array(authB64)

  const serverKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )
  const serverPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeys.publicKey))
  const clientPubKey = await crypto.subtle.importKey(
    'raw',
    clientPub,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: clientPubKey }, serverKeys.privateKey, 256)
  )

  const infoPrefix = new TextEncoder().encode('WebPush: info\0')
  const keyInfo = new Uint8Array(infoPrefix.length + clientPub.length + serverPubRaw.length)
  keyInfo.set(infoPrefix, 0)
  keyInfo.set(clientPub, infoPrefix.length)
  keyInfo.set(serverPubRaw, infoPrefix.length + clientPub.length)

  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32)
  const salt = crypto.getRandomValues(new Uint8Array(16))

  const cekInfo = new TextEncoder().encode('Content-Encoding: aes128gcm\0')
  const nonceInfo = new TextEncoder().encode('Content-Encoding: nonce\0')
  const cek = await hkdf(salt, ikm, cekInfo, 16)
  const nonce = await hkdf(salt, ikm, nonceInfo, 12)

  const plainBytes = new TextEncoder().encode(plaintext)
  const padded = new Uint8Array(plainBytes.length + 1)
  padded.set(plainBytes, 0)
  padded[plainBytes.length] = 2

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt'])
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded)
  )

  // RFC 8291 header: salt (16) + rs (4) + idlen (1) + keyid (65)
  const header = new Uint8Array(16 + 4 + 1 + serverPubRaw.length)
  header.set(salt, 0)
  new DataView(header.buffer).setUint32(16, 4096, false)
  header[20] = serverPubRaw.length
  header.set(serverPubRaw, 21)

  const body = new Uint8Array(header.length + ciphertext.length)
  body.set(header, 0)
  body.set(ciphertext, header.length)
  return body
}

export interface PushSubscriptionRow {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

export async function resolvePushSubscriptions(
  supabaseAdmin: SupabaseClient,
  payload: Pick<NotificationPayload, 'recipientRole' | 'businessId' | 'recipientUserId' | 'recipientPhone'>
): Promise<PushSubscriptionRow[]> {
  if (payload.recipientRole === 'business' && payload.businessId) {
    const { data } = await supabaseAdmin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('role', 'business')
      .eq('business_id', payload.businessId)
    return (data || []) as PushSubscriptionRow[]
  }

  if (payload.recipientRole === 'client') {
    let targetUserId = payload.recipientUserId || null

    if (!targetUserId && payload.recipientPhone) {
      const digits = String(payload.recipientPhone).replace(/\D/g, '')
      if (digits.length >= 7) {
        const last10 = digits.slice(-10)
        const { data: appts } = await supabaseAdmin
          .from('appointments')
          .select('user_id, client_phone, created_at')
          .not('user_id', 'is', null)
          .ilike('client_phone', `%${last10.slice(-7)}%`)
          .order('created_at', { ascending: false })
          .limit(10)

        const matched = (appts || []).find((a: any) => {
          const d = String(a.client_phone || '').replace(/\D/g, '')
          return d.length >= 7 && d.slice(-10) === last10
        })
        if (matched?.user_id) {
          targetUserId = String(matched.user_id)
        }
      }
    }

    if (!targetUserId) {
      return []
    }

    const { data } = await supabaseAdmin
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('role', 'client')
      .eq('user_id', targetUserId)
    return (data || []) as PushSubscriptionRow[]
  }

  return []
}

const ALLOWED_PUSH_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
  'webpush.api.opera.com',
]

function isAllowedPushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return ALLOWED_PUSH_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
  } catch {
    return false
  }
}

export async function deliverWebPush(
  supabaseAdmin: SupabaseClient,
  payload: NotificationPayload
): Promise<{ pushSent: number; subscriptionsFound: number }> {
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') ?? ''
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:hola@elevatenode.com'

  if (!vapidPublicKey || !vapidPrivateKey) {
    console.log(`[WEBPUSH-SKIP] VAPID keys no configuradas: ${payload.title}`)
    return { pushSent: 0, subscriptionsFound: 0 }
  }

  const subs = await resolvePushSubscriptions(supabaseAdmin, payload)
  if (subs.length === 0) {
    return { pushSent: 0, subscriptionsFound: 0 }
  }

  let pushSent = 0
  const pushJson = JSON.stringify({
    id: payload.notificationId || undefined,
    title: payload.title,
    body: payload.body,
    url: payload.actionUrl || (payload.recipientRole === 'business' ? '/?section=agenda' : '/?tab=citas'),
    type: payload.type,
  })

  for (const sub of subs) {
    try {
      if (!isAllowedPushEndpoint(sub.endpoint)) {
        console.warn('[WEBPUSH-SSRF-BLOCK] Endpoint rechazado fuera de allowlist:', sub.endpoint)
        await supabaseAdmin.from('push_subscriptions').delete().eq('id', sub.id)
        continue
      }
      const origin = new URL(sub.endpoint).origin
      const jwt = await signVapidJwt(origin, vapidSubject, vapidPublicKey, vapidPrivateKey)
      const encryptedBody = await encryptWebPushPayload(pushJson, sub.p256dh, sub.auth)

      const res = await fetch(sub.endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `vapid t=${jwt}, k=${vapidPublicKey}`,
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          'TTL': '86400',
          'Urgency': 'high',
        },
        body: encryptedBody,
      })

      if (res.status === 404 || res.status === 410) {
        await supabaseAdmin.from('push_subscriptions').delete().eq('id', sub.id)
      } else if (res.ok) {
        pushSent += 1
      } else {
        console.warn(`[WEBPUSH-HTTP] ${res.status} para sub ${sub.id}`)
      }
    } catch (err) {
      console.error('Error enviando Web Push:', err)
    }
  }

  return { pushSent, subscriptionsFound: subs.length }
}

export async function notifyAndPush(
  supabaseAdmin: SupabaseClient,
  payload: NotificationPayload
): Promise<{ notificationId: string | null; pushSent: number }> {
  const { data: inserted, error: insertErr } = await supabaseAdmin
    .from('notifications')
    .insert({
      recipient_user_id: payload.recipientUserId || null,
      recipient_phone: payload.recipientPhone || null,
      recipient_role: payload.recipientRole,
      business_id: payload.businessId || null,
      appointment_id: payload.appointmentId || null,
      type: payload.type,
      title: payload.title,
      body: payload.body,
      action_url: payload.actionUrl || null,
      is_read: false,
      push_dispatched: true,
    })
    .select('id')
    .single()

  if (insertErr) {
    console.error('Error insertando notification:', insertErr.message)
  }

  const { pushSent } = await deliverWebPush(supabaseAdmin, {
    ...payload,
    notificationId: inserted?.id || null,
  })

  return { notificationId: inserted?.id || null, pushSent }
}
