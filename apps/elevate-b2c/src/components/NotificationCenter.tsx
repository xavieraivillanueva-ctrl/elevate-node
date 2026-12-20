import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Bell, CheckCheck, X, Calendar, CreditCard, AlertTriangle, Clock, Trash2, Sparkles, Package } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ElevateLogo } from './ElevateLogo'
import { IOSPushGuide } from './IOSPushGuide'
import type { AppNotification } from '../types'

const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

interface NotificationCenterProps {
  userId?: string
  clientPhone?: string
  isTabView?: boolean
  onUnreadChange?: (count: number) => void
  onNavigate?: (actionUrl: string) => void
}

function getStoredPhone(): string {
  try {
    return localStorage.getItem('elevate_b2c_phone') || ''
  } catch {
    return ''
  }
}

function readHiddenIds(storageKey: string): string[] {
  try {
    const raw = localStorage.getItem(storageKey)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function writeHiddenIds(storageKey: string, ids: string[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(ids.slice(-150)))
  } catch {
    // ignore storage errors
  }
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i)
  return outputArray
}

async function syncClientPushSubscription(userId: string) {
  if (
    typeof window === 'undefined' ||
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !vapidPublicKey ||
    !userId
  ) {
    return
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
    const json = sub.toJSON()
    await supabase.from('push_subscriptions').upsert(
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
  } catch {
    // ignore silent sync failures
  }
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  userId,
  clientPhone,
  isTabView = false,
  onUnreadChange,
  onNavigate,
}) => {
  const [items, setItems] = useState<AppNotification[]>([])
  const [loading, setLoading] = useState(false)
  const [popup, setPopup] = useState<AppNotification | null>(null)
  const storageKey = userId ? `elevate_b2c_dismissed_${userId}` : 'elevate_b2c_dismissed'
  const [hiddenIds, setHiddenIds] = useState<string[]>(() => readHiddenIds(storageKey))
  const seenIdsRef = useRef<Set<string>>(new Set())
  const initializedRef = useRef(false)
  const isTabRef = useRef(isTabView)
  isTabRef.current = isTabView
  const effectivePhone = (clientPhone || getStoredPhone()).trim()

  useEffect(() => {
    setHiddenIds(readHiddenIds(storageKey))
  }, [storageKey])

  // Silent Web Push auto-sync when permission is already granted
  useEffect(() => {
    if (userId) {
      void syncClientPushSubscription(userId)
    }
  }, [userId])

  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds])
  const visibleItems = useMemo(() => items.filter(n => !hiddenSet.has(n.id)), [items, hiddenSet])

  const fetchNotifications = useCallback(async (triggerPopup = false, silent = false): Promise<AppNotification[]> => {
    if (!userId && effectivePhone.replace(/\D/g, '').length < 7) {
      setItems([])
      onUnreadChange?.(0)
      return []
    }
    if (!silent) setLoading(true)
    const { data, error } = await supabase.rpc('get_client_notifications', {
      p_client_phone: effectivePhone || null,
      p_limit: 30,
    })
    if (!silent) setLoading(false)

    if (!error && Array.isArray(data)) {
      const list = data as AppNotification[]
      const hidden = new Set(readHiddenIds(storageKey))
      if (triggerPopup && initializedRef.current && list.length > 0 && !isTabRef.current) {
        const newestUnread = list.find(n => !n.is_read && !hidden.has(n.id) && !seenIdsRef.current.has(n.id))
        if (newestUnread) {
          setPopup(newestUnread)
          setTimeout(() => setPopup(prev => (prev?.id === newestUnread.id ? null : prev)), 7500)
        }
      }
      list.forEach(n => seenIdsRef.current.add(n.id))
      initializedRef.current = true
      setItems(list)
      onUnreadChange?.(list.filter(n => !n.is_read && !hidden.has(n.id)).length)
      return list
    }
    return []
  }, [userId, effectivePhone, onUnreadChange, storageKey])

  const markAllRead = useCallback(async () => {
    setPopup(null)
    setItems(prev => prev.map(i => ({ ...i, is_read: true })))
    onUnreadChange?.(0)
    if (!userId && effectivePhone.replace(/\D/g, '').length < 7) return
    const { error } = await supabase.rpc('mark_client_notifications_read', {
      p_client_phone: effectivePhone || null,
    })
    if (error) {
      console.error('Error marcando avisos como leídos:', error)
    }
  }, [userId, effectivePhone, onUnreadChange])

  useEffect(() => {
    initializedRef.current = false
    seenIdsRef.current.clear()
    fetchNotifications(false)
  }, [fetchNotifications])

  useEffect(() => {
    // Fallback polling + tab visibility/focus sync + Service Worker bridge (works for guests & logged-in clients)
    const pollTimer = window.setInterval(() => {
      void fetchNotifications(true, true)
    }, 30000)

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void fetchNotifications(true, true)
      }
    }
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'ELEVATE_PUSH_RECEIVED') {
        void fetchNotifications(true, true)
      } else if (msg.type === 'ELEVATE_NOTIFICATION_CLICK' && typeof msg.url === 'string' && onNavigate) {
        onNavigate(msg.url)
      }
    }

    document.addEventListener('visibilitychange', onVisibilityOrFocus)
    window.addEventListener('focus', onVisibilityOrFocus)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage)
    }

    let channel: ReturnType<typeof supabase.channel> | null = null
    if (userId) {
      channel = supabase
        .channel(`b2c-notif-${userId}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_user_id=eq.${userId}` },
          (payload) => {
            const newNotif = payload.new as AppNotification
            if (!newNotif || !newNotif.id) return
            seenIdsRef.current.add(newNotif.id)
            const normalized: AppNotification = isTabRef.current ? { ...newNotif, is_read: true } : newNotif
            if (isTabRef.current && !newNotif.is_read) {
              supabase.rpc('mark_client_notifications_read', {
                p_client_phone: effectivePhone || null,
              })
            } else {
              setPopup(newNotif)
              setTimeout(() => setPopup(prev => (prev?.id === newNotif.id ? null : prev)), 7500)
            }
            setItems(prev => {
              const next = [normalized, ...prev.filter(i => i.id !== normalized.id)]
              const hidden = new Set(readHiddenIds(storageKey))
              onUnreadChange?.(next.filter(n => !n.is_read && !hidden.has(n.id)).length)
              return next
            })
          }
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `recipient_user_id=eq.${userId}` },
          (payload) => {
            const updated = payload.new as AppNotification
            if (!updated || !updated.id) return
            setItems(prev => {
              const next = prev.map(i => (i.id === updated.id ? updated : i))
              const hidden = new Set(readHiddenIds(storageKey))
              onUnreadChange?.(next.filter(n => !n.is_read && !hidden.has(n.id)).length)
              return next
            })
          }
        )
        .subscribe()
    }

    return () => {
      window.clearInterval(pollTimer)
      document.removeEventListener('visibilitychange', onVisibilityOrFocus)
      window.removeEventListener('focus', onVisibilityOrFocus)
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage)
      }
      if (channel) supabase.removeChannel(channel)
    }
  }, [userId, effectivePhone, fetchNotifications, onUnreadChange, onNavigate, storageKey])

  // Marcar como leídas automáticamente al entrar a la pestaña de Avisos
  useEffect(() => {
    if (!isTabView) return
    setPopup(null)
    fetchNotifications(false).then((list) => {
      if (list.some(n => !n.is_read)) {
        markAllRead()
      } else {
        onUnreadChange?.(0)
      }
    })
  }, [isTabView, fetchNotifications, markAllRead, onUnreadChange])

  const handleDismissOne = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const next = Array.from(new Set([...hiddenIds, id]))
    setHiddenIds(next)
    writeHiddenIds(storageKey, next)
    const nextSet = new Set(next)
    onUnreadChange?.(items.filter(n => !n.is_read && !nextSet.has(n.id)).length)
  }

  const handleClearVisible = async () => {
    await markAllRead()
    const next = Array.from(new Set([...hiddenIds, ...visibleItems.map(i => i.id)]))
    setHiddenIds(next)
    writeHiddenIds(storageKey, next)
  }

  const getIcon = (type: AppNotification['type']) => {
    switch (type) {
      case 'credit_issued':
      case 'spei_confirmed':
      case 'final_payment_confirmed':
        return <CreditCard className="w-4 h-4 text-emerald-600 shrink-0" />
      case 'final_payment_requested':
        return <CreditCard className="w-4 h-4 text-amber-600 shrink-0" />
      case 'noshow_auto':
      case 'cancellation':
        return <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
      case 'reminder_24h':
      case 'reminder_2h':
        return <Clock className="w-4 h-4 text-sky-600 shrink-0" />
      case 'new_booking':
      case 'reschedule':
        return <Calendar className="w-4 h-4 text-[#0A1628] shrink-0" />
      case 'waitlist_open':
      case 'retouch_invite':
        return <Sparkles className="w-4 h-4 text-[#C89624] shrink-0" />
      case 'inventory_low':
        return <Package className="w-4 h-4 text-amber-600 shrink-0" />
      case 'staff_alert':
        return <Bell className="w-4 h-4 text-sky-600 shrink-0" />
      default:
        return <Bell className="w-4 h-4 text-[#C89624] shrink-0" />
    }
  }

  const popupBanner = popup && (
    <div
      onClick={() => {
        if (popup.action_url && onNavigate) {
          onNavigate(popup.action_url)
          setPopup(null)
        }
      }}
      role="alert"
      className={`fixed top-4 right-4 left-4 sm:left-auto sm:w-96 z-[80] bg-[#0A1628]/95 backdrop-blur-xl text-white border-2 border-[#D8B25A]/65 rounded-2xl p-4 shadow-[0_20px_60px_rgba(0,0,0,0.45)] flex items-start gap-3 ${
        popup.action_url ? 'cursor-pointer' : ''
      }`}
    >
      <div className="w-9 h-9 rounded-xl bg-[#D8B25A]/20 text-[#F4D584] flex items-center justify-center shrink-0">
        <Bell className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-bold text-[#F4D584]">{popup.title}</p>
        <p className="text-xs text-white/90 mt-0.5 leading-snug">{popup.body}</p>
      </div>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setPopup(null)
        }}
        className="text-white/60 hover:text-white p-1 cursor-pointer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  )

  if (!isTabView) {
    return popupBanner
  }

  const unreadCount = visibleItems.filter(i => !i.is_read).length

  return (
    <div className="min-h-screen pearl-bg flex flex-col pb-28">
      {popupBanner}
      <header className="glass-header-light px-5 pt-5 pb-4 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <ElevateLogo variant="light" size="md" showTagline tagline="AVISOS Y RECORDATORIOS" />
            {unreadCount > 0 && (
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#0A1628] text-[#F4D584]">
                {unreadCount} nuevos
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="px-3 py-1.5 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Leídos</span>
              </button>
            )}
            {visibleItems.length > 0 && (
              <button
                type="button"
                onClick={handleClearVisible}
                className="px-3 py-1.5 rounded-xl bg-[#0A1628]/[0.06] hover:bg-[#0A1628]/[0.11] text-[#0A1628] text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                title="Limpiar lista de avisos"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpiar</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl mx-auto w-full px-5 py-6 space-y-3">
        <IOSPushGuide variant="compact" />
        {loading ? (
          <div className="glass-card-light rounded-3xl p-10 text-center text-xs text-[#5C6D85]">
            Cargando avisos...
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="glass-card-light rounded-3xl p-10 text-center space-y-2">
            <Bell className="w-10 h-10 text-[#9AB0CA] mx-auto" />
            <p className="text-sm font-bold text-[#0A1628]">Todo al día</p>
            <p className="text-xs text-[#5C6D85]">
              Aquí verás tus recordatorios de citas y confirmaciones de pago al instante.
            </p>
          </div>
        ) : (
          visibleItems.map(notif => (
            <div
              key={notif.id}
              onClick={() => {
                if (notif.action_url && onNavigate) onNavigate(notif.action_url)
              }}
              className={`glass-card-light rounded-2xl p-4 transition flex items-start gap-3 ${
                !notif.is_read ? 'border-[#C89624]/45' : ''
              } ${notif.action_url ? 'cursor-pointer hover:border-[#0A1628]/25' : ''}`}
            >
              <div className="w-9 h-9 rounded-xl bg-[#0A1628]/[0.05] flex items-center justify-center shrink-0 mt-0.5">
                {getIcon(notif.type)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[#0A1628]">{notif.title}</p>
                  <button
                    type="button"
                    onClick={(e) => handleDismissOne(notif.id, e)}
                    className="p-1 -m-1 rounded-md text-[#8E9DB3] hover:text-[#0A1628] cursor-pointer shrink-0"
                    title="Quitar aviso"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-[#5C6D85] mt-1 leading-relaxed">{notif.body}</p>
                <p className="text-[10px] text-[#8E9DB3] mt-1.5">
                  {new Date(notif.created_at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
              </div>
            </div>
          ))
        )}
      </main>
    </div>
  )
}
