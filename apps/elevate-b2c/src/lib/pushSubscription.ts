import { supabase } from './supabase'

const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

export const B2C_PUSH_DISABLED_KEY = 'elevate_b2c_push_disabled'
export const B2C_PUSH_ENDPOINT_KEY = 'elevate_b2c_push_endpoint'
export const B2C_PUSH_PREF_EVENT = 'elevate-b2c-push-pref-changed'

export type ClientPushStatus = 'active' | 'disabled' | 'denied' | 'unsupported'

export interface SubscribePushResult {
  ok: boolean
  permission: 'default' | 'granted' | 'denied' | 'unsupported'
  message: string
}

function emitPushPrefChanged() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(B2C_PUSH_PREF_EVENT))
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i)
  return outputArray
}

export function isClientPushMuted(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(B2C_PUSH_DISABLED_KEY) === '1'
  } catch {
    return false
  }
}

export function getClientPushStatus(): ClientPushStatus {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported'
  }
  if (Notification.permission === 'denied') {
    return 'denied'
  }
  if (Notification.permission === 'granted' && !isClientPushMuted()) {
    return 'active'
  }
  return 'disabled'
}

export async function syncClientPushSubscription(userId?: string): Promise<boolean> {
  if (
    !userId ||
    isClientPushMuted() ||
    typeof window === 'undefined' ||
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !vapidPublicKey
  ) {
    return false
  }
  try {
    const reg = await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      })
    }
    try {
      window.localStorage.setItem(B2C_PUSH_ENDPOINT_KEY, sub.endpoint)
    } catch {
      // ignore storage errors
    }
    const json = sub.toJSON()
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: userId,
        role: 'client',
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

export async function subscribeClientWebPush(userId?: string): Promise<SubscribePushResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      permission: 'unsupported',
      message: 'Este navegador no permite activar alertas push.',
    }
  }

  if (Notification.permission === 'denied') {
    return {
      ok: false,
      permission: 'denied',
      message:
        'Las notificaciones están bloqueadas en tu navegador. Toca el ícono de ajustes junto a la dirección web → Permisos → Notificaciones → Permitir y vuelve a intentarlo.',
    }
  }

  try {
    window.localStorage.removeItem(B2C_PUSH_DISABLED_KEY)
  } catch {
    // ignore storage errors
  }
  emitPushPrefChanged()

  const permission = (await Notification.requestPermission()) as SubscribePushResult['permission']
  if (permission !== 'granted') {
    emitPushPrefChanged()
    return {
      ok: false,
      permission,
      message:
        permission === 'denied'
          ? 'Las notificaciones están bloqueadas en tu navegador. Toca el ícono de ajustes junto a la dirección web → Permisos → Notificaciones → Permitir y vuelve a intentarlo.'
          : 'Permiso no otorgado. Puedes activarlas aquí cuando quieras.',
    }
  }

  if ('serviceWorker' in navigator && 'PushManager' in window && vapidPublicKey && userId) {
    try {
      const reg = await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        })
      }
      try {
        window.localStorage.setItem(B2C_PUSH_ENDPOINT_KEY, sub.endpoint)
      } catch {
        // ignore storage errors
      }
      const json = sub.toJSON()
      const { error } = await supabase.from('push_subscriptions').upsert(
        {
          user_id: userId,
          role: 'client',
          endpoint: sub.endpoint,
          p256dh: json.keys?.p256dh || '',
          auth: json.keys?.auth || '',
          user_agent: navigator.userAgent,
        },
        { onConflict: 'endpoint' }
      )
      emitPushPrefChanged()
      if (!error) {
        return {
          ok: true,
          permission: 'granted',
          message: '¡Listo! Alertas activadas en este dispositivo.',
        }
      }
    } catch {
      // Fallback below
    }
  }

  emitPushPrefChanged()
  return {
    ok: true,
    permission: 'granted',
    message: '¡Listo! Alertas activadas en este dispositivo.',
  }
}

export async function unsubscribeClientWebPush(userId?: string): Promise<SubscribePushResult> {
  try {
    window.localStorage.setItem(B2C_PUSH_DISABLED_KEY, '1')
  } catch {
    // ignore storage errors
  }

  let endpoint: string | null = null
  try {
    endpoint = window.localStorage.getItem(B2C_PUSH_ENDPOINT_KEY)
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

  if (userId && endpoint) {
    try {
      await supabase
        .from('push_subscriptions')
        .delete()
        .eq('user_id', userId)
        .eq('role', 'client')
        .eq('endpoint', endpoint)
    } catch {
      // ignore remote delete failures
    }
  }

  try {
    window.localStorage.removeItem(B2C_PUSH_ENDPOINT_KEY)
  } catch {
    // ignore storage errors
  }

  emitPushPrefChanged()
  return {
    ok: true,
    permission: 'default',
    message: 'Alertas desactivadas en este dispositivo. Puedes volver a activarlas aquí cuando quieras.',
  }
}
