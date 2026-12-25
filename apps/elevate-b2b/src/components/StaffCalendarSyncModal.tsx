import React, { useState, useEffect } from 'react'
import {
  CalendarSync,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Unlink,
  X,
} from 'lucide-react'
import { supabaseUrl } from '../lib/supabase'
import type { StaffSpecialist } from '../hooks/useManageStaff'

interface StaffCalendarSyncModalProps {
  staffMember: StaffSpecialist
  saving: boolean
  onClose: () => void
  onSave: (
    staffId: string,
    externalIcalUrl: string | null,
    enabled: boolean
  ) => Promise<{ ok: boolean; error?: string; externalIcalUrl?: string | null; icalSyncEnabled?: boolean }>
  onSyncNow: (staffId: string) => Promise<{ ok: boolean; syncedCount?: number; error?: string }>
  onRotateToken: (staffId: string) => Promise<{ ok: boolean; token?: string; error?: string }>
}

export const StaffCalendarSyncModal: React.FC<StaffCalendarSyncModalProps> = ({
  staffMember,
  saving,
  onClose,
  onSave,
  onSyncNow,
  onRotateToken,
}) => {
  const [urlInput, setUrlInput] = useState(staffMember.externalIcalUrl || '')
  const [enabled, setEnabled] = useState(Boolean(staffMember.icalSyncEnabled))
  const [feedToken, setFeedToken] = useState(staffMember.icalFeedToken || '')
  const [showGuide, setShowGuide] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null)
  const [copiedFeed, setCopiedFeed] = useState(false)
  const [syncingNow, setSyncingNow] = useState(false)
  const [rotating, setRotating] = useState(false)

  useEffect(() => {
    setUrlInput(staffMember.externalIcalUrl || '')
    setEnabled(Boolean(staffMember.icalSyncEnabled))
    if (staffMember.icalFeedToken) setFeedToken(staffMember.icalFeedToken)
  }, [staffMember.id, staffMember.externalIcalUrl, staffMember.icalSyncEnabled, staffMember.icalFeedToken])

  const feedUrl = feedToken
    ? `${supabaseUrl}/functions/v1/staff-calendar-feed?token=${feedToken}`
    : ''
  const webcalUrl = feedUrl ? feedUrl.replace(/^https:\/\//i, 'webcal://') : ''
  const googleSubscribeUrl = webcalUrl
    ? `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`
    : ''

  const handleSaveAndSync = async () => {
    setFeedback(null)
    const trimmed = urlInput.trim()
    if (!trimmed) {
      setFeedback({ type: 'error', text: 'Pega la URL privada iCal (.ics) de Google Calendar, Outlook o Apple.' })
      return
    }
    const res = await onSave(staffMember.id, trimmed, true)
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error || 'No se pudo guardar la URL del calendario.' })
      return
    }
    setUrlInput(res.externalIcalUrl || trimmed)
    setEnabled(true)

    setSyncingNow(true)
    const syncRes = await onSyncNow(staffMember.id)
    setSyncingNow(false)
    if (syncRes.ok) {
      setFeedback({
        type: 'ok',
        text: `¡Conectado! Se sincronizaron ${syncRes.syncedCount ?? 0} bloqueos ocupados (sin mostrar títulos privados).`,
      })
    } else {
      setFeedback({
        type: 'error',
        text: `URL guardada, pero falló la primera lectura: ${syncRes.error || 'verifica que el enlace siga activo.'}`,
      })
    }
  }

  const handleToggleEnabled = async () => {
    setFeedback(null)
    if (!urlInput.trim() && !enabled) {
      setFeedback({ type: 'error', text: 'Primero pega tu enlace iCal (.ics) y presiona "Guardar y sincronizar".' })
      return
    }
    const nextEnabled = !enabled
    const res = await onSave(staffMember.id, urlInput.trim() || null, nextEnabled)
    if (!res.ok) {
      setFeedback({ type: 'error', text: res.error || 'No se pudo actualizar el estado.' })
      return
    }
    setEnabled(nextEnabled)
    setFeedback({
      type: 'ok',
      text: nextEnabled
        ? 'Sincronización automática reactivada (cada 15 min).'
        : 'Sincronización pausada. Se liberaron los bloqueos importados del calendario externo.',
    })
  }

  const handleSyncNow = async () => {
    setFeedback(null)
    setSyncingNow(true)
    const res = await onSyncNow(staffMember.id)
    setSyncingNow(false)
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: `Sincronización completada: ${res.syncedCount ?? 0} bloqueos activos en los próximos 45 días.`,
      })
    } else {
      setFeedback({ type: 'error', text: res.error || 'No se pudo sincronizar ahora.' })
    }
  }

  const handleDisconnect = async () => {
    if (!window.confirm(`¿Desconectar el calendario externo de ${staffMember.name}? Se eliminarán los bloqueos importados automáticamente.`)) {
      return
    }
    setFeedback(null)
    const res = await onSave(staffMember.id, null, false)
    if (res.ok) {
      setUrlInput('')
      setEnabled(false)
      setFeedback({ type: 'ok', text: 'Calendario externo desconectado correctamente.' })
    } else {
      setFeedback({ type: 'error', text: res.error || 'No se pudo desconectar.' })
    }
  }

  const handleCopyFeed = async () => {
    if (!feedUrl) return
    try {
      await navigator.clipboard.writeText(feedUrl)
      setCopiedFeed(true)
      setTimeout(() => setCopiedFeed(false), 2000)
    } catch {
      setFeedback({ type: 'error', text: 'No se pudo copiar. Selecciona el enlace manualmente.' })
    }
  }

  const handleRotateToken = async () => {
    if (!window.confirm('¿Regenerar el enlace privado? El enlace anterior dejará de funcionar en Google / Apple / Outlook y deberás volver a suscribirte.')) {
      return
    }
    setFeedback(null)
    setRotating(true)
    const res = await onRotateToken(staffMember.id)
    setRotating(false)
    if (res.ok && res.token) {
      setFeedToken(res.token)
      setFeedback({ type: 'ok', text: 'Enlace privado regenerado. Suscribe el nuevo enlace en tu calendario.' })
    } else {
      setFeedback({ type: 'error', text: res.error || 'No se pudo regenerar el enlace.' })
    }
  }

  const lastSyncedLabel = staffMember.icalLastSyncedAt
    ? new Date(staffMember.icalLastSyncedAt).toLocaleString('es-MX', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'America/Mexico_City',
      })
    : null

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[#0F131D] border border-white/10 shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-4 bg-[#0F131D]/95 backdrop-blur border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
              <CalendarSync className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white truncate">
                Sincronización de calendario · {staffMember.name}
              </h3>
              <p className="text-[11px] text-[#8B93A7]">
                Google Calendar, Outlook / Tec y Apple Calendar (vía iCal privado, sin permisos invasivos)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[#9AA3B8] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {feedback && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-start gap-2 border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-200'
                  : 'bg-rose-500/10 border-rose-400/30 text-rose-200'
              }`}
            >
              {feedback.type === 'ok' ? (
                <Check className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Card 1: Inbound Import */}
          <section className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-white">
                  1. Bloquear automáticamente tus horarios ocupados
                </h4>
                <p className="text-[11px] text-[#8B93A7] mt-0.5">
                  Elevate Node lee tu enlace iCal cada 15 min y bloquea solo las horas ocupadas de {staffMember.name}.
                </p>
              </div>
              <button
                type="button"
                disabled={saving || syncingNow}
                onClick={handleToggleEnabled}
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition cursor-pointer disabled:opacity-50 ${
                  enabled
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                    : 'bg-white/[0.06] border-white/15 text-[#9AA3B8]'
                }`}
              >
                {enabled ? 'Activa (15 min)' : 'Pausada'}
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-[#C7CFDF] block">
                Dirección secreta en formato iCal (.ics o webcal://)
              </label>
              <input
                type="url"
                value={urlInput}
                onChange={e => setUrlInput(e.target.value)}
                placeholder="https://calendar.google.com/calendar/ical/.../private-.../basic.ics"
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/15 text-xs text-white placeholder:text-[#5B6478] focus:outline-none focus:border-sky-400/60"
              />
              <div className="flex items-center gap-1.5 text-[10px] text-[#8B93A7]">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Privacidad garantizada: nunca guardamos títulos ni asistentes de tus juntas personales o del Tec.</span>
              </div>
            </div>

            {/* Status Pill */}
            {(lastSyncedLabel || staffMember.icalLastSyncStatus === 'error') && (
              <div
                className={`rounded-xl px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 border ${
                  staffMember.icalLastSyncStatus === 'error'
                    ? 'bg-rose-500/10 border-rose-400/30 text-rose-200'
                    : 'bg-sky-500/10 border-sky-400/30 text-sky-200'
                }`}
              >
                <span>
                  {staffMember.icalLastSyncStatus === 'error'
                    ? `Último error: ${staffMember.icalLastSyncError || 'Error al leer el enlace'}`
                    : `Última lectura: ${lastSyncedLabel || '—'} · ${staffMember.icalSyncedEventsCount ?? 0} bloqueo(s) activos`}
                </span>
              </div>
            )}

            {/* Quick Guide Collapsible */}
            <button
              type="button"
              onClick={() => setShowGuide(v => !v)}
              className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-300 hover:text-sky-200 cursor-pointer"
            >
              {showGuide ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              <span>¿Dónde encuentro mi enlace iCal en Google Calendar u Outlook?</span>
            </button>

            {showGuide && (
              <div className="rounded-xl bg-black/35 border border-white/10 p-3.5 text-[11px] text-[#C7CFDF] space-y-2.5">
                <div>
                  <p className="font-bold text-white">Google Calendar (en computadora):</p>
                  <p className="text-[#9AA3B8] mt-0.5">
                    Configuración → elige tu calendario → Integrar calendario → copia{' '}
                    <span className="text-white font-medium">"Dirección secreta en formato iCal"</span>.
                  </p>
                </div>
                <div>
                  <p className="font-bold text-white">Outlook / Microsoft 365 (ej. Tec de Monterrey):</p>
                  <p className="text-[#9AA3B8] mt-0.5">
                    Configuración → Calendario → Calendarios compartidos → Publicar un calendario → elige{' '}
                    <span className="text-white font-medium">"Solo disponible / ocupado"</span> → copia el enlace{' '}
                    <span className="text-white font-medium">ICS</span>.
                  </p>
                </div>
                <div>
                  <p className="font-bold text-white">Apple Calendar (iCloud):</p>
                  <p className="text-[#9AA3B8] mt-0.5">
                    iCloud.com → Calendario → ícono de compartir → activa calendario público y pega el enlace <span className="text-white font-medium">webcal://</span>.
                  </p>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={saving || syncingNow}
                onClick={handleSaveAndSync}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#06130E] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {saving || syncingNow ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                <span>Guardar y sincronizar</span>
              </button>

              {enabled && staffMember.externalIcalUrl && (
                <button
                  type="button"
                  disabled={saving || syncingNow}
                  onClick={handleSyncNow}
                  className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                  <span>Sincronizar ahora</span>
                </button>
              )}

              {(staffMember.externalIcalUrl || enabled) && (
                <button
                  type="button"
                  disabled={saving || syncingNow}
                  onClick={handleDisconnect}
                  className="px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ml-auto"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>Desconectar</span>
                </button>
              )}
            </div>
          </section>

          {/* Card 2: Outbound Feed */}
          <section className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
            <div>
              <h4 className="text-sm font-bold text-white">
                2. Ver tus citas de Elevate Node en tu celular
              </h4>
              <p className="text-[11px] text-[#8B93A7] mt-0.5">
                Suscríbete con este enlace privado en Google Calendar, Apple Calendar u Outlook para ver todas las citas de {staffMember.name}.
              </p>
            </div>

            {feedUrl ? (
              <>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={feedUrl}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[11px] text-[#C7CFDF] font-mono select-all"
                  />
                  <button
                    type="button"
                    onClick={handleCopyFeed}
                    className="px-3 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedFeed ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedFeed ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={googleSubscribeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Agregar a Google Calendar</span>
                  </a>
                  <a
                    href={webcalUrl}
                    className="px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Abrir en Apple / Outlook</span>
                  </a>
                  <button
                    type="button"
                    disabled={rotating || saving}
                    onClick={handleRotateToken}
                    className="px-3 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 text-amber-200 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ml-auto"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
                    <span>Regenerar enlace privado</span>
                  </button>
                </div>
              </>
            ) : (
              <p className="text-xs text-[#8B93A7]">
                Enlace aún no disponible. Recarga la vista de Equipo para generarlo.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
