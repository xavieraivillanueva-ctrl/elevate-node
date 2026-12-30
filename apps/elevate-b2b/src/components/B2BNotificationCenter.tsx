import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Bell, BellOff, BellRing, CheckCheck, X, Calendar, Landmark, AlertTriangle, Trash2, ArrowRight, Loader2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { IOSPushGuide } from './IOSPushGuide'
import { useIOSInstallState } from '../hooks/useIOSInstallState'
import {
  syncBusinessPushSubscription,
  getBusinessPushStatus,
  subscribeBusinessWebPush,
  unsubscribeBusinessWebPush,
  isBusinessPushMuted,
  B2B_PUSH_PREF_EVENT,
  type BusinessPushStatus,
} from '../lib/pushSubscription'
import type { AppNotification } from '../types'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface B2BNotificationCenterProps {
  businessId?: string
  isOpen: boolean
  onClose: () => void
  onUnreadChange: (count: number) => void
  onNavigateToAgenda?: () => void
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
    // ignore storage quota errors
  }
}

function playAlertChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    const notes = [880, 1174.66]
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + idx * 0.14)
      gain.gain.setValueAtTime(0.001, now + idx * 0.14)
      gain.gain.exponentialRampToValueAtTime(0.07, now + idx * 0.14 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.28)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + idx * 0.14)
      osc.stop(now + idx * 0.14 + 0.3)
    })
    setTimeout(() => {
      ctx.close().catch(() => {})
    }, 600)
  } catch {
    // ignore autoplay restriction errors
  }
}

export const B2BNotificationCenter: React.FC<B2BNotificationCenterProps> = ({
  businessId,
  isOpen,
  onClose,
  onUnreadChange,
  onNavigateToAgenda,
}) => {
  const [items, setItems] = useState<AppNotification[]>([])
  const [popup, setPopup] = useState<AppNotification | null>(null)
  const [pushStatus, setPushStatus] = useState<BusinessPushStatus>(() => getBusinessPushStatus())
  const [pushBusy, setPushBusy] = useState(false)
  const [pushNotice, setPushNotice] = useState<string | null>(null)
  const iosState = useIOSInstallState('elevate_b2b_ios_pwa_dismissed')

  const storageKey = businessId ? `elevate_b2b_dismissed_${businessId}` : 'elevate_b2b_dismissed'
  const [hiddenIds, setHiddenIds] = useState<string[]>(() => readHiddenIds(storageKey))
  const seenIdsRef = useRef<Set<string>>(new Set())
  const initializedRef = useRef(false)
  const isOpenRef = useRef(isOpen)
  const popupTimerRef = useRef<number | null>(null)
  const onNavigateToAgendaRef = useRef(onNavigateToAgenda)
  isOpenRef.current = isOpen
  onNavigateToAgendaRef.current = onNavigateToAgenda

  useEffect(() => {
    setHiddenIds(readHiddenIds(storageKey))
  }, [storageKey])

  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds])
  const visibleItems = useMemo(() => items.filter(n => !hiddenSet.has(n.id)), [items, hiddenSet])

  const triggerAlertPopup = useCallback((notif: AppNotification) => {
    if (isBusinessPushMuted()) return
    setPopup(notif)
    playAlertChime()
    if (popupTimerRef.current) {
      window.clearTimeout(popupTimerRef.current)
    }
    popupTimerRef.current = window.setTimeout(() => {
      setPopup(prev => (prev?.id === notif.id ? null : prev))
    }, 9000)

    if (
      typeof document !== 'undefined' &&
      document.visibilityState !== 'visible' &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      'serviceWorker' in navigator
    ) {
      navigator.serviceWorker.ready
        .then(reg =>
          reg.showNotification(notif.title, {
            body: notif.body,
            icon: '/icon-192.png?v=2',
            badge: '/icon-192.png?v=2',
            tag: notif.id,
            renotify: true,
            data: { url: notif.action_url || '/?section=agenda', id: notif.id },
          } as NotificationOptions)
        )
        .catch(() => {})
    }
  }, [])

  useEffect(() => {
    return () => {
      if (popupTimerRef.current) window.clearTimeout(popupTimerRef.current)
    }
  }, [])

  // Silent auto-sync of Web Push subscription when permission is already granted & not muted
  useEffect(() => {
    if (!businessId || !UUID_REGEX.test(businessId)) return
    setPushStatus(getBusinessPushStatus())
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && !isBusinessPushMuted()) {
      void syncBusinessPushSubscription(businessId)
    }
  }, [businessId])

  useEffect(() => {
    const refresh = () => setPushStatus(getBusinessPushStatus())
    refresh()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener(B2B_PUSH_PREF_EVENT, refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener(B2B_PUSH_PREF_EVENT, refresh)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const fetchNotifications = useCallback(async (triggerPopup = false): Promise<AppNotification[]> => {
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setItems([])
      onUnreadChange(0)
      return []
    }
    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('business_id', businessId)
      .eq('recipient_role', 'business')
      .order('created_at', { ascending: false })
      .limit(40)

    if (!error && Array.isArray(data)) {
      const list = data as AppNotification[]
      const hidden = new Set(readHiddenIds(storageKey))

      if (triggerPopup && initializedRef.current && !isOpenRef.current) {
        const newest = list.find(n => !n.is_read && !hidden.has(n.id) && !seenIdsRef.current.has(n.id))
        if (newest) {
          triggerAlertPopup(newest)
        }
      }

      list.forEach(n => seenIdsRef.current.add(n.id))
      initializedRef.current = true
      setItems(list)
      onUnreadChange(list.filter(n => !n.is_read && !hidden.has(n.id)).length)
      return list
    }
    return []
  }, [businessId, onUnreadChange, storageKey, triggerAlertPopup])

  const markAllRead = useCallback(async () => {
    setPopup(null)
    setItems(prev => prev.map(i => ({ ...i, is_read: true })))
    onUnreadChange(0)
    if (!businessId || !UUID_REGEX.test(businessId)) return
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('business_id', businessId)
      .eq('recipient_role', 'business')
      .eq('is_read', false)
    if (error) {
      console.error('Error marcando avisos como leídos:', error)
    }
  }, [businessId, onUnreadChange])

  useEffect(() => {
    initializedRef.current = false
    seenIdsRef.current.clear()
    fetchNotifications(false)

    if (!businessId || !UUID_REGEX.test(businessId)) return
    const channel = supabase
      .channel(`b2b-notifications-${businessId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `business_id=eq.${businessId}` },
        (payload) => {
          const notif = payload.new as AppNotification
          if (!notif || notif.recipient_role !== 'business') return
          const normalized: AppNotification = isOpenRef.current ? { ...notif, is_read: true } : notif
          if (isOpenRef.current && !notif.is_read) {
            supabase
              .from('notifications')
              .update({ is_read: true })
              .eq('id', notif.id)
              .then(({ error: updErr }) => {
                if (updErr) console.error('Error marcando aviso como leído:', updErr.message)
              })
            seenIdsRef.current.add(notif.id)
          } else if (!seenIdsRef.current.has(notif.id)) {
            seenIdsRef.current.add(notif.id)
            triggerAlertPopup(notif)
          }
          setItems(prev => {
            const next = [normalized, ...prev.filter(i => i.id !== normalized.id)]
            const hidden = new Set(readHiddenIds(storageKey))
            onUnreadChange(next.filter(n => !n.is_read && !hidden.has(n.id)).length)
            return next
          })
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'notifications', filter: `business_id=eq.${businessId}` },
        (payload) => {
          const updated = payload.new as AppNotification
          if (!updated || updated.recipient_role !== 'business') return
          setItems(prev => {
            const next = prev.map(i => (i.id === updated.id ? updated : i))
            const hidden = new Set(readHiddenIds(storageKey))
            onUnreadChange(next.filter(n => !n.is_read && !hidden.has(n.id)).length)
            return next
          })
        }
      )
      .subscribe()

    // Fallback polling + tab visibility/focus sync + Service Worker bridge
    const pollTimer = window.setInterval(() => {
      void fetchNotifications(true)
    }, 25000)

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void fetchNotifications(true)
      }
    }
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'ELEVATE_PUSH_RECEIVED') {
        void fetchNotifications(true)
      } else if (msg.type === 'ELEVATE_NOTIFICATION_CLICK') {
        onNavigateToAgendaRef.current?.()
      }
    }

    document.addEventListener('visibilitychange', onVisibilityOrFocus)
    window.addEventListener('focus', onVisibilityOrFocus)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage)
    }

    return () => {
      window.clearInterval(pollTimer)
      document.removeEventListener('visibilitychange', onVisibilityOrFocus)
      window.removeEventListener('focus', onVisibilityOrFocus)
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage)
      }
      supabase.removeChannel(channel)
    }
  }, [businessId, fetchNotifications, onUnreadChange, storageKey, triggerAlertPopup])

  // Marcar como leídas automáticamente al abrir el panel de avisos
  useEffect(() => {
    if (!isOpen) return
    setPopup(null)
    fetchNotifications(false).then((list) => {
      if (list.some(n => !n.is_read)) {
        markAllRead()
      } else {
        onUnreadChange(0)
      }
    })
  }, [isOpen, fetchNotifications, markAllRead, onUnreadChange])

  const handleEnablePushFromDrawer = async () => {
    setPushBusy(true)
    setPushNotice(null)
    try {
      const res = await subscribeBusinessWebPush(businessId, false)
      setPushStatus(getBusinessPushStatus())
      iosState.refreshPermission()
      setPushNotice(res.message)
    } finally {
      setPushBusy(false)
    }
  }

  const handleDisablePushFromDrawer = async () => {
    setPushBusy(true)
    setPushNotice(null)
    try {
      const res = await unsubscribeBusinessWebPush(businessId, false)
      setPushStatus(getBusinessPushStatus())
      iosState.refreshPermission()
      setPopup(null)
      setPushNotice(res.message)
    } finally {
      setPushBusy(false)
    }
  }

  const handleDismissOne = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    const next = Array.from(new Set([...hiddenIds, id]))
    setHiddenIds(next)
    writeHiddenIds(storageKey, next)
    const nextSet = new Set(next)
    onUnreadChange(items.filter(n => !n.is_read && !nextSet.has(n.id)).length)
  }

  const handleClearVisible = async () => {
    await markAllRead()
    const next = Array.from(new Set([...hiddenIds, ...visibleItems.map(i => i.id)]))
    setHiddenIds(next)
    writeHiddenIds(storageKey, next)
  }

  const getIcon = (type: AppNotification['type']) => {
    if (type === 'spei_receipt_uploaded' || type === 'spei_confirmed' || type === 'final_payment_submitted' || type === 'final_payment_confirmed') {
      return <Landmark className="w-4 h-4 text-emerald-400 shrink-0" />
    }
    if (type === 'noshow_auto' || type === 'cancellation' || type === 'inventory_low') {
      return <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
    }
    if (type === 'new_booking' || type === 'reschedule' || type === 'waitlist_open' || type === 'retouch_invite' || type === 'staff_alert') {
      return <Calendar className="w-4 h-4 text-[#D8B25A] shrink-0" />
    }
    return <Bell className="w-4 h-4 text-[#D8B25A] shrink-0" />
  }

  return (
    <>
      {popup && (
        <div
          onClick={() => {
            if (onNavigateToAgenda) onNavigateToAgenda()
            setPopup(null)
          }}
          role="alert"
          className="fixed top-4 right-4 left-4 sm:left-auto sm:w-[400px] z-[80] glass-card-gold border-2 border-[#D8B25A]/70 rounded-2xl p-4 shadow-[0_20px_60px_rgba(0,0,0,0.65)] flex items-start gap-3 cursor-pointer transition-all duration-300"
        >
          <div className="w-10 h-10 rounded-xl bg-[#D8B25A]/20 text-[#F4D584] flex items-center justify-center shrink-0 ring-1 ring-[#D8B25A]/40">
            <BellRing className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-bold text-[#F4D584] uppercase tracking-wider">{popup.title}</p>
            <p className="text-xs text-white mt-0.5 leading-snug">{popup.body}</p>
            <span className="inline-flex items-center gap-1 mt-2 px-2.5 py-1 rounded-full bg-[#D8B25A] text-[#0B0C10] text-[10px] font-bold">
              <span>Abrir agenda</span>
              <ArrowRight className="w-3 h-3" />
            </span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setPopup(null)
            }}
            className="text-[#9AA3B8] hover:text-white p-1 cursor-pointer shrink-0"
            aria-label="Cerrar notificación"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {isOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex justify-end" onClick={onClose}>
          <div
            className="w-full max-w-md glass-sidebar h-full flex flex-col shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-4 border-b border-white/[0.08] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#D8B25A]" />
                  <span>Avisos recientes</span>
                </h3>
                <p className="text-[11px] text-[#8B93A7]">Nuevas reservas, transferencias, inventario bajo y alertas del equipo</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {visibleItems.some(i => !i.is_read) && (
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="px-2.5 py-1.5 rounded-lg btn-glass text-[#E8C875] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Leídos</span>
                  </button>
                )}
                {visibleItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearVisible}
                    className="px-2.5 py-1.5 rounded-lg btn-glass text-[#C7CFDF] hover:text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    title="Limpiar lista de avisos"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Limpiar</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cerrar avisos"
                  className="p-1.5 rounded-lg btn-glass text-[#8B93A7] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              <IOSPushGuide compact onEnablePush={handleEnablePushFromDrawer} busy={pushBusy} />

              {!iosState.needsIOSInstallForPush && pushStatus !== 'unsupported' && (
                pushStatus === 'active' ? (
                  <div className="glass-subcard rounded-2xl p-3 flex items-center justify-between gap-2.5 border border-emerald-400/25">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">Alertas emergentes activadas</p>
                        <p className="text-[10px] text-[#8B93A7]">Toca para pausar avisos en este equipo</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={handleDisablePushFromDrawer}
                      className="px-2.5 py-1.5 rounded-xl border border-rose-400/35 bg-rose-500/12 text-rose-200 hover:bg-rose-500/20 text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {pushBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <BellOff className="w-3 h-3" />}
                      <span>Desactivar alertas</span>
                    </button>
                  </div>
                ) : pushStatus === 'denied' ? (
                  <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-400/30 space-y-2">
                    <div className="flex items-start gap-2.5">
                      <BellOff className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-bold text-white">Alertas bloqueadas en el navegador</p>
                        <p className="text-[11px] text-rose-200/90 leading-snug mt-0.5">
                          Abre el ícono de ajustes junto a la dirección web → Permisos → Notificaciones → Permitir.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={handleEnablePushFromDrawer}
                      className="w-full py-2 rounded-xl btn-glass text-[#E8C875] text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {pushBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellRing className="w-3.5 h-3.5" />}
                      <span>Reintentar</span>
                    </button>
                  </div>
                ) : (
                  <div className="glass-card-gold rounded-2xl p-3.5 space-y-2.5 border border-[#D8B25A]/35">
                    <div className="flex items-start gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-[#D8B25A]/20 text-[#F4D584] flex items-center justify-center shrink-0">
                        <BellRing className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-white">Alertas emergentes desactivadas</p>
                        <p className="text-[11px] text-[#C7CFDF] leading-snug mt-0.5">
                          Actívalas para recibir un pop-up inmediato aunque el panel esté cerrado.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={handleEnablePushFromDrawer}
                      className="w-full py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {pushBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellRing className="w-3.5 h-3.5" />}
                      <span>Activar alertas</span>
                    </button>
                  </div>
                )
              )}

              {pushNotice && (
                <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-[11px] text-emerald-200 font-medium">
                  {pushNotice}
                </div>
              )}

              {visibleItems.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <Bell className="w-10 h-10 text-white/15 mx-auto" />
                  <p className="text-xs font-bold text-white">Todo al día</p>
                  <p className="text-[11px] text-[#8B93A7]">
                    Aquí recibirás al instante cada nueva reserva, comprobante de pago o cambio de horario.
                  </p>
                </div>
              ) : (
                visibleItems.map(n => (
                  <div
                    key={n.id}
                    onClick={() => {
                      if (onNavigateToAgenda) {
                        onNavigateToAgenda()
                        onClose()
                      }
                    }}
                    className={`p-3.5 rounded-2xl border transition flex items-start gap-3 cursor-pointer ${
                      n.is_read
                        ? 'glass-subcard'
                        : 'glass-card-gold'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-xl glass-subcard flex items-center justify-center shrink-0 mt-0.5">
                      {getIcon(n.type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-white">{n.title}</p>
                        <button
                          type="button"
                          onClick={(e) => handleDismissOne(n.id, e)}
                          className="p-1 -m-1 rounded-md text-[#8B93A7] hover:text-white cursor-pointer shrink-0"
                          title="Quitar aviso"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-[11px] text-[#C7CFDF] mt-0.5 leading-snug">{n.body}</p>
                      <p className="text-[10px] text-[#7D93B2] mt-1">
                        {new Date(n.created_at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
