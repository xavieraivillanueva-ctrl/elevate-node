import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Bell, CheckCheck, X, Calendar, CreditCard, AlertTriangle, Sparkles, Clock } from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { AppNotification } from '../types'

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
  const seenIdsRef = useRef<Set<string>>(new Set())
  const effectivePhone = (clientPhone || getStoredPhone()).trim()

  const fetchNotifications = useCallback(async (triggerPopup = false) => {
    if (!userId && effectivePhone.replace(/\D/g, '').length < 7) {
      setItems([])
      onUnreadChange?.(0)
      return
    }
    setLoading(true)
    const { data, error } = await supabase.rpc('get_client_notifications', {
      p_client_phone: effectivePhone || null,
      p_limit: 30,
    })
    setLoading(false)

    if (!error && Array.isArray(data)) {
      const list = data as AppNotification[]
      if (triggerPopup && list.length > 0) {
        const newestUnread = list.find(n => !n.is_read && !seenIdsRef.current.has(n.id))
        if (newestUnread) {
          setPopup(newestUnread)
          setTimeout(() => setPopup(prev => (prev?.id === newestUnread.id ? null : prev)), 6000)
        }
      }
      list.forEach(n => seenIdsRef.current.add(n.id))
      setItems(list)
      onUnreadChange?.(list.filter(n => !n.is_read).length)
    }
  }, [userId, effectivePhone, onUnreadChange])

  useEffect(() => {
    fetchNotifications(false)
  }, [fetchNotifications])

  useEffect(() => {
    if (!userId) return
    const channel = supabase
      .channel(`b2c-notif-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_user_id=eq.${userId}` },
        (payload) => {
          const newNotif = payload.new as AppNotification
          if (newNotif && newNotif.id) {
            seenIdsRef.current.add(newNotif.id)
            setItems(prev => {
              const next = [newNotif, ...prev.filter(i => i.id !== newNotif.id)]
              onUnreadChange?.(next.filter(n => !n.is_read).length)
              return next
            })
            setPopup(newNotif)
            setTimeout(() => setPopup(prev => (prev?.id === newNotif.id ? null : prev)), 6000)
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [userId, onUnreadChange])

  const handleMarkAllRead = async () => {
    await supabase.rpc('mark_client_notifications_read', {
      p_client_phone: effectivePhone || null,
    })
    setItems(prev => prev.map(i => ({ ...i, is_read: true })))
    onUnreadChange?.(0)
  }

  const getIcon = (type: AppNotification['type']) => {
    switch (type) {
      case 'credit_issued':
      case 'spei_confirmed':
        return <CreditCard className="w-4 h-4 text-emerald-600 shrink-0" />
      case 'noshow_auto':
      case 'cancellation':
        return <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
      case 'reminder_24h':
      case 'reminder_2h':
        return <Clock className="w-4 h-4 text-blue-600 shrink-0" />
      case 'new_booking':
      case 'reschedule':
        return <Calendar className="w-4 h-4 text-[#0A1628] shrink-0" />
      default:
        return <Sparkles className="w-4 h-4 text-[#D4A017] shrink-0" />
    }
  }

  const popupBanner = popup && (
    <div className="fixed top-4 right-4 left-4 sm:left-auto sm:w-96 z-50 bg-[#0A1628] text-white border border-[#D4A017]/50 rounded-2xl p-4 shadow-2xl flex items-start gap-3 animate-in fade-in slide-in-from-top-2">
      <div className="w-9 h-9 rounded-xl bg-[#D4A017]/20 text-[#D4A017] flex items-center justify-center shrink-0">
        <Bell className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-black text-[#D4A017] uppercase tracking-wider">{popup.title}</p>
        <p className="text-xs text-white/90 mt-0.5 leading-snug">{popup.body}</p>
      </div>
      <button
        type="button"
        onClick={() => setPopup(null)}
        className="text-white/60 hover:text-white p-1"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  )

  if (!isTabView) {
    return popupBanner
  }

  const unreadCount = items.filter(i => !i.is_read).length

  return (
    <div className="min-h-screen bg-[#F0F2F5] flex flex-col pb-28">
      {popupBanner}
      <header className="bg-white border-b border-[#E2E6EC] px-5 pt-5 pb-4 sticky top-0 z-30 shadow-sm">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
          <div>
            <h1 className="text-base font-black text-[#0A1628] flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#D4A017]" />
              <span>Centro de Notificaciones</span>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-[#D4A017] text-[#0A1628]">
                  {unreadCount} nuevas
                </span>
              )}
            </h1>
            <p className="text-[11px] text-[#6B7B8F]">Recordatorios de citas, validaciones SPEI y saldo a favor</p>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="px-3 py-1.5 rounded-xl bg-[#0A1628] text-white text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Marcar leído</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-2xl mx-auto w-full px-5 py-5 space-y-3">
        {loading ? (
          <div className="bg-white rounded-3xl border border-[#E2E6EC] p-10 text-center text-xs text-[#6B7B8F]">
            Cargando notificaciones...
          </div>
        ) : items.length === 0 ? (
          <div className="bg-white rounded-3xl border border-[#E2E6EC] p-10 text-center space-y-2">
            <Bell className="w-10 h-10 text-[#C0C9D6] mx-auto" />
            <p className="text-sm font-black text-[#0A1628]">Sin notificaciones todavía</p>
            <p className="text-xs text-[#6B7B8F]">
              Aquí recibirás recordatorios 24h y 2h antes de tu cita, validación de pagos SPEI y avisos de saldo a favor.
            </p>
          </div>
        ) : (
          items.map(notif => (
            <div
              key={notif.id}
              onClick={() => {
                if (notif.action_url && onNavigate) onNavigate(notif.action_url)
              }}
              className={`rounded-2xl border p-4 transition flex items-start gap-3 ${
                notif.is_read
                  ? 'bg-white border-[#E2E6EC]'
                  : 'bg-amber-50/60 border-[#D4A017]/50 shadow-sm'
              } ${notif.action_url ? 'cursor-pointer hover:border-[#0A1628]' : ''}`}
            >
              <div className="w-9 h-9 rounded-xl bg-[#F0F2F5] flex items-center justify-center shrink-0 mt-0.5">
                {getIcon(notif.type)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-black text-[#0A1628]">{notif.title}</p>
                  {!notif.is_read && <span className="w-2 h-2 rounded-full bg-[#D4A017] shrink-0" />}
                </div>
                <p className="text-xs text-[#6B7B8F] mt-1 leading-relaxed">{notif.body}</p>
                <p className="text-[10px] text-[#A0ADB8] mt-1.5">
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
