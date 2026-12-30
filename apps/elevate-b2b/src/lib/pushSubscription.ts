import { supabase } from './supabase'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

export const B2B_PUSH_DISABLED_KEY = 'elevate_b2b_push_disabled'
export const B2B_PUSH_ENDPOINT_KEY = 'elevate_b2b_push_endpoint'
export const B2B_PUSH_PREF_EVENT = 'elevate-b2b-push-pref-changed'

export type BusinessPushStatus = 'active' | 'disabled' | 'denied' | 'unsupported'

export interface BusinessPushResult {
  ok: boolean
  status: BusinessPushStatus
  message: string
}

function emitPushPrefChanged() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(B2B_PUSH_PREF_EVENT))
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i)
  return outputArray
}

export function isBusinessPushMuted(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(B2B_PUSH_DISABLED_KEY) === '1'
  } catch {
    return false
  }
}

export function getBusinessPushStatus(): BusinessPushStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported'
  }
  if (Notification.permission === 'denied') {
    return 'denied'
  }
  if (Notification.permission === 'granted' && !isBusinessPushMuted()) {
    return 'active'
  }
  return 'disabled'
}

export async function syncBusinessPushSubscription(businessId: string): Promise<boolean> {
  if (
    isBusinessPushMuted() ||
    typeof window === 'undefined' ||
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !vapidPublicKey ||
    !UUID_REGEX.test(businessId)
  ) {
    return false
  }
  try {
    const { data: userRes } = await supabase.auth.getUser()
    const userId = userRes?.user?.id
    if (!userId) return false
    const reg = await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      })
    }
    try {
      window.localStorage.setItem(B2B_PUSH_ENDPOINT_KEY, sub.endpoint)
    } catch {
      // ignore storage errors
    }
    const json = sub.toJSON()
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: userId,
        business_id: businessId,
        role: 'business',
        endpoint: sub.endpoint,
        p256dh: json.keys?.p256dh || '',
        auth: json.keys?.auth || '',
        user_agent: navigator.userAgent,
      },
      { onConflict: 'endpoint' }
    )
    return !error
  } catch {
    return false
  }
}

export async function subscribeBusinessWebPush(
  businessId?: string,
  isDemoMode = false
): Promise<BusinessPushResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      status: 'unsupported',
      message: 'Este navegador no permite notificaciones del sistema.',
    }
  }

  if (Notification.permission === 'denied') {
    return {
      ok: false,
      status: 'denied',
      message:
        'Las notificaciones están bloqueadas en tu navegador. Toca el ícono de ajustes junto a la dirección web → Permisos → Notificaciones → Permitir y vuelve a intentarlo.',
    }
  }

  try {
    window.localStorage.removeItem(B2B_PUSH_DISABLED_KEY)
  } catch {
    // ignore storage errors
  }
  emitPushPrefChanged()

  const perm = await Notification.requestPermission()
  if (perm !== 'granted') {
    emitPushPrefChanged()
    return {
      ok: false,
      status: perm === 'denied' ? 'denied' : 'disabled',
      message:
        perm === 'denied'
          ? 'Las notificaciones están bloqueadas en tu navegador. Toca el ícono de ajustes junto a la dirección web → Permisos → Notificaciones → Permitir y vuelve a intentarlo.'
          : 'Permiso no otorgado. Puedes activarlas aquí cuando quieras.',
    }
  }

  if (!isDemoMode && businessId && UUID_REGEX.test(businessId)) {
    const synced = await syncBusinessPushSubscription(businessId)
    emitPushPrefChanged()
    return {
      ok: true,
      status: 'active',
      message: synced
        ? 'Alertas emergentes activadas en este dispositivo.'
        : 'Alertas en pantalla activadas en este dispositivo.',
    }
  }

  emitPushPrefChanged()
  return {
    ok: true,
    status: 'active',
    message: 'Alertas en vivo activadas para tu sesión.',
  }
}

export async function unsubscribeBusinessWebPush(
  businessId?: string,
  isDemoMode = false
): Promise<BusinessPushResult> {
  try {
    window.localStorage.setItem(B2B_PUSH_DISABLED_KEY, '1')
  } catch {
    // ignore storage errors
  }

  let endpoint: string | null = null
  try {
    endpoint = window.localStorage.getItem(B2B_PUSH_ENDPOINT_KEY)
  } catch {
    endpoint = null
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      if (sub) {
        endpoint = sub.endpoint || endpoint
        await sub.unsubscribe()
      }
    } catch {
      // ignore push unsubscribe failures
    }
  }

  if (!isDemoMode && endpoint) {
    try {
      const { data: userRes } = await supabase.auth.getUser()
      const userId = userRes?.user?.id
      if (userId) {
        let query = supabase
          .from('push_subscriptions')
          .delete()
          .eq('user_id', userId)
          .eq('role', 'business')
          .eq('endpoint', endpoint)
        if (businessId && UUID_REGEX.test(businessId)) {
          query = query.eq('business_id', businessId)
        }
        await query
      }
    } catch {
      // ignore remote delete failures
    }
  }

  try {
    window.localStorage.removeItem(B2B_PUSH_ENDPOINT_KEY)
  } catch {
    // ignore storage errors
  }

  emitPushPrefChanged()
  return {
    ok: true,
    status: 'disabled',
    message: 'Alertas desactivadas en este dispositivo. Puedes volver a activarlas aquí cuando quieras.',
  }
}
