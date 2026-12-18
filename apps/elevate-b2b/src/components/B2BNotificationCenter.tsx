import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Bell, CheckCheck, X, Calendar, Landmark, AlertTriangle, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { IOSPushGuide } from './IOSPushGuide'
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

export const B2BNotificationCenter: React.FC<B2BNotificationCenterProps> = ({
  businessId,
  isOpen,
  onClose,
  onUnreadChange,
  onNavigateToAgenda,
}) => {
  const [items, setItems] = useState<AppNotification[]>([])
  const [popup, setPopup] = useState<AppNotification | null>(null)
  const storageKey = businessId ? `elevate_b2b_dismissed_${businessId}` : 'elevate_b2b_dismissed'
  const [hiddenIds, setHiddenIds] = useState<string[]>(() => readHiddenIds(storageKey))
  const seenIdsRef = useRef<Set<string>>(new Set())
  const isOpenRef = useRef(isOpen)
  isOpenRef.current = isOpen

  useEffect(() => {
    setHiddenIds(readHiddenIds(storageKey))
  }, [storageKey])

  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds])
  const visibleItems = useMemo(() => items.filter(n => !hiddenSet.has(n.id)), [items, hiddenSet])

  const fetchNotifications = useCallback(async (): Promise<AppNotification[]> => {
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
      list.forEach(n => seenIdsRef.current.add(n.id))
      setItems(list)
      const hidden = new Set(readHiddenIds(storageKey))
      onUnreadChange(list.filter(n => !n.is_read && !hidden.has(n.id)).length)
      return list
    }
    return []
  }, [businessId, onUnreadChange, storageKey])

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
          const normalized: AppNotification = isOpenRef.current ? { ...notif, is_read: true } : notif
          if (isOpenRef.current && !notif.is_read) {
            supabase.from('notifications').update({ is_read: true }).eq('id', notif.id)
          } else if (!seenIdsRef.current.has(notif.id)) {
            seenIdsRef.current.add(notif.id)
            setPopup(notif)
            setTimeout(() => setPopup(prev => (prev?.id === notif.id ? null : prev)), 6500)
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

    return () => {
      supabase.removeChannel(channel)
    }
  }, [businessId, fetchNotifications, onUnreadChange, storageKey])

  // Marcar como leídas automáticamente al abrir el panel de avisos
  useEffect(() => {
    if (!isOpen) return
    setPopup(null)
    fetchNotifications().then((list) => {
      if (list.some(n => !n.is_read)) {
        markAllRead()
      } else {
        onUnreadChange(0)
      }
    })
  }, [isOpen, fetchNotifications, markAllRead, onUnreadChange])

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
          className="fixed top-4 right-4 left-4 sm:left-auto sm:w-96 z-50 glass-card-gold rounded-2xl p-4 shadow-2xl flex items-start gap-3 cursor-pointer"
        >
          <div className="w-9 h-9 rounded-xl bg-[#D8B25A]/15 text-[#D8B25A] flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-bold text-[#D8B25A] uppercase tracking-wider">{popup.title}</p>
            <p className="text-xs text-white mt-0.5 leading-snug">{popup.body}</p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setPopup(null)
            }}
            className="text-[#8B93A7] hover:text-white p-1 cursor-pointer"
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
                  className="p-1.5 rounded-lg btn-glass text-[#8B93A7] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              <IOSPushGuide compact />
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
