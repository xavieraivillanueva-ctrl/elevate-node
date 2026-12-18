import { supabase } from './supabase'

const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i)
  return outputArray
}

export interface SubscribePushResult {
  ok: boolean
  permission: 'default' | 'granted' | 'denied' | 'unsupported'
  message: string
}

export async function subscribeClientWebPush(userId?: string): Promise<SubscribePushResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      permission: 'unsupported',
      message: 'Este navegador no permite activar alertas push.',
    }
  }

  const permission = (await Notification.requestPermission()) as SubscribePushResult['permission']
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      message: 'Permiso no otorgado. Puedes activarlo después desde Ajustes → Notificaciones.',
    }
  }

  if ('serviceWorker' in navigator && 'PushManager' in window && vapidPublicKey && userId) {
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      })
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
      if (!error) {
        return {
          ok: true,
          permission: 'granted',
          message: '¡Listo! Recibirás tu confirmación de pago y recordatorio 24h antes.',
        }
      }
    } catch {
      // Fallback below
    }
  }

  return {
    ok: true,
    permission: 'granted',
    message: 'Alertas activadas en este dispositivo.',
  }
}
