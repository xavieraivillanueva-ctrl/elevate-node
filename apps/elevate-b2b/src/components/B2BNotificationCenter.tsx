import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Bell, CheckCheck, X, Calendar, Landmark, AlertTriangle, Sparkles } from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { AppNotification } from '../types'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface B2BNotificationCenterProps {
  businessId?: string
  isOpen: boolean
  onClose: () => void
  onUnreadChange: (count: number) => void
  onNavigateToAgenda?: () => void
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
  const seenIdsRef = useRef<Set<string>>(new Set())

  const fetchNotifications = useCallback(async () => {
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setItems([])
      onUnreadChange(0)
      return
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
      list.forEach(n => seenIdsRef.current.add(n.id))
      setItems(list)
      onUnreadChange(list.filter(n => !n.is_read).length)
    }
  }, [businessId, onUnreadChange])

  useEffect(() => {
    fetchNotifications()

    if (!businessId || !UUID_REGEX.test(businessId)) return
    const channel = supabase
      .channel(`b2b-notifications-${businessId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `business_id=eq.${businessId}` },
        (payload) => {
          const notif = payload.new as AppNotification
          if (!notif || notif.recipient_role !== 'business') return
          if (!seenIdsRef.current.has(notif.id)) {
            seenIdsRef.current.add(notif.id)
            setPopup(notif)
            setTimeout(() => setPopup(prev => (prev?.id === notif.id ? null : prev)), 6500)
          }
          setItems(prev => {
            const next = [notif, ...prev.filter(i => i.id !== notif.id)]
            onUnreadChange(next.filter(n => !n.is_read).length)
            return next
          })
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [businessId, fetchNotifications, onUnreadChange])

  const handleMarkAllRead = async () => {
    if (!businessId || !UUID_REGEX.test(businessId)) return
    await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('business_id', businessId)
      .eq('recipient_role', 'business')
      .eq('is_read', false)

    setItems(prev => prev.map(i => ({ ...i, is_read: true })))
    onUnreadChange(0)
  }

  const getIcon = (type: AppNotification['type']) => {
    if (type === 'spei_receipt_uploaded' || type === 'spei_confirmed') {
      return <Landmark className="w-4 h-4 text-[#00D4AA] shrink-0" />
    }
    if (type === 'noshow_auto' || type === 'cancellation') {
      return <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
    }
    if (type === 'new_booking' || type === 'reschedule') {
      return <Calendar className="w-4 h-4 text-[#00F0FF] shrink-0" />
    }
    return <Sparkles className="w-4 h-4 text-[#E5A93C] shrink-0" />
  }

  return (
    <>
      {/* Pop-up toast en vivo al llegar evento */}
      {popup && (
        <div className="fixed top-4 right-4 left-4 sm:left-auto sm:w-96 z-50 bg-[#0D1B2E] border-2 border-[#00F0FF]/60 rounded-2xl p-4 shadow-2xl flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#00F0FF]/15 text-[#00F0FF] flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-black text-[#00F0FF] uppercase tracking-wider">{popup.title}</p>
            <p className="text-xs text-white mt-0.5 leading-snug">{popup.body}</p>
          </div>
          <button
            type="button"
            onClick={() => setPopup(null)}
            className="text-[#8CA4C0] hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Drawer / Pestaña de Notificaciones */}
      {isOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex justify-end" onClick={onClose}>
          <div
            className="w-full max-w-md bg-[#0D1B2E] border-l border-[#1C2F4A] h-full flex flex-col shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-4 border-b border-[#1C2F4A] flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-white flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#00F0FF]" />
                  <span>Notificaciones en Vivo</span>
                </h3>
                <p className="text-[11px] text-[#8CA4C0]">Citas, comprobantes SPEI, cancelaciones y No-Show 20 min</p>
              </div>
              <div className="flex items-center gap-1.5">
                {items.some(i => !i.is_read) && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="px-2.5 py-1.5 rounded-lg bg-[#00F0FF]/15 border border-[#00F0FF]/30 text-[#00F0FF] text-[10px] font-black flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Marcar leído</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="p-1.5 rounded-lg bg-[#111D35] text-[#8CA4C0] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {items.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <Bell className="w-10 h-10 text-[#1C2F4A] mx-auto" />
                  <p className="text-xs font-bold text-white">Sin notificaciones recientes</p>
                  <p className="text-[11px] text-[#8CA4C0]">
                    Aquí verás al instante cada nueva reserva, pago SPEI o No-Show automático.
                  </p>
                </div>
              ) : (
                items.map(n => (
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
                        ? 'bg-[#111D35]/70 border-[#1C2F4A]'
                        : 'bg-[#111D35] border-[#00F0FF]/40 shadow-sm'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-xl bg-[#070E1A] border border-[#1C2F4A] flex items-center justify-center shrink-0 mt-0.5">
                      {getIcon(n.type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-black text-white">{n.title}</p>
                        {!n.is_read && <span className="w-2 h-2 rounded-full bg-[#00F0FF] shrink-0" />}
                      </div>
                      <p className="text-[11px] text-[#9FB0C4] mt-0.5 leading-snug">{n.body}</p>
                      <p className="text-[10px] text-[#647B96] mt-1">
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
