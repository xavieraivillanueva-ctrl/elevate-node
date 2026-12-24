import React, { useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, Send, ShieldAlert, X } from 'lucide-react'
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase'

const REASON_PRESETS = [
  'Interrupción eléctrica en el local',
  'Falla en aire acondicionado / clima',
  'Contingencia hidráulica / falta de agua',
  'Mantenimiento de emergencia',
]

interface ContingencyModalProps {
  businessId: string
  dateStr: string
  affectedCount: number
  onClose: () => void
  onCompleted: (summary: string) => void
}

export const ContingencyModal: React.FC<ContingencyModalProps> = ({
  businessId,
  dateStr,
  affectedCount,
  onClose,
  onCompleted,
}) => {
  const [reason, setReason] = useState(REASON_PRESETS[0])
  const [blockRestOfDay, setBlockRestOfDay] = useState(true)
  const [step, setStep] = useState<1 | 2>(1)
  const [sending, setSending] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [resultInfo, setResultInfo] = useState<{ notified: number; emails: number } | null>(null)

  const handleDispatch = async () => {
    if (!reason.trim()) {
      setErrorMsg('Indica el motivo de la contingencia.')
      return
    }
    setSending(true)
    setErrorMsg(null)
    try {
      const { data: sessData } = await supabase.auth.getSession()
      const token = sessData?.session?.access_token
      let notified = 0
      let emails = 0

      if (token && supabaseUrl && supabaseAnonKey) {
        const res = await fetch(`${supabaseUrl}/functions/v1/dispatch-contingency-alert`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': supabaseAnonKey,
            'Authorization': `Bearer ${token}`,
          },
          body: JSON.stringify({
            businessId,
            date: dateStr,
            reason: reason.trim(),
            blockRestOfDay,
          }),
        })
        const json = await res.json().catch(() => ({}))
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`)
        }
        notified = Number(json.notified_count || 0)
        emails = Number(json.emails_sent || 0)
      } else {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('trigger_contingency_alert', {
          p_business_id: businessId,
          p_date: dateStr,
          p_reason: reason.trim(),
          p_block_rest_of_day: blockRestOfDay,
        })
        if (rpcErr || !rpcRes?.ok) {
          throw new Error(rpcRes?.error || rpcErr?.message || 'Error al emitir alerta masiva.')
        }
        notified = Number(rpcRes.notified_count || 0)
      }

      setResultInfo({ notified, emails })
      onCompleted(`Alerta enviada a ${notified} ${notified === 1 ? 'cliente' : 'clientes'}${emails > 0 ? ` (${emails} correos)` : ''}.`)
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo enviar la alerta masiva.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-md glass-card-gold border-rose-400/40 rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-rose-400" />
              <span>Alerta Masiva / Contingencia</span>
            </h3>
            <p className="text-xs text-[#9AA3B8] mt-0.5">
              Fecha objetivo: <strong className="text-white">{dateStr}</strong> · <strong className="text-rose-300">{affectedCount}</strong> {affectedCount === 1 ? 'cita activa' : 'citas activas'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="p-1.5 rounded-lg bg-white/[0.06] text-[#9AA3B8] hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {resultInfo ? (
          <div className="space-y-4 py-2 text-center">
            <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
            <div>
              <p className="text-sm font-bold text-white">Alerta masiva emitida</p>
              <p className="text-xs text-[#9AA3B8] mt-1">
                Se notificó a <strong className="text-white">{resultInfo.notified}</strong> {resultInfo.notified === 1 ? 'cita' : 'citas'} (In-App + Push{resultInfo.emails > 0 ? ` + ${resultInfo.emails} correo(s)` : ''}).
                {blockRestOfDay && ' El resto del día quedó bloqueado en la agenda.'}
              </p>
            </div>
            <button type="button" onClick={onClose} className="w-full py-2.5 rounded-xl btn-gold text-xs font-bold cursor-pointer">
              Entendido
            </button>
          </div>
        ) : step === 1 ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-[#C7CFDF] block">Motivo rápido</label>
              <div className="flex flex-wrap gap-1.5">
                {REASON_PRESETS.map(p => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setReason(p)}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border cursor-pointer transition ${
                      reason === p
                        ? 'bg-rose-500/25 border-rose-400/50 text-rose-100'
                        : 'bg-white/[0.04] border-white/10 text-[#9AA3B8] hover:text-white'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#C7CFDF] block mb-1">Mensaje / causa exacta</label>
              <textarea
                rows={2}
                value={reason}
                onChange={e => setReason(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
              />
            </div>

            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-white/[0.04] border border-white/[0.08] cursor-pointer">
              <input
                type="checkbox"
                checked={blockRestOfDay}
                onChange={e => setBlockRestOfDay(e.target.checked)}
                className="w-4 h-4 accent-rose-500"
              />
              <span className="text-xs text-[#D5DAE6]">
                Bloquear automáticamente el resto del día para impedir nuevas reservas
              </span>
            </label>

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-400/35 text-xs text-rose-200">{errorMsg}</div>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl btn-glass text-xs font-semibold cursor-pointer">
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Continuar a confirmación →
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-100 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
                <span>Confirmación de doble paso</span>
              </p>
              <p className="leading-relaxed">
                Se enviará una alerta inmediata a <strong>{affectedCount}</strong> {affectedCount === 1 ? 'cliente' : 'clientes'} del <strong>{dateStr}</strong> con el motivo: <em>"{reason}"</em> y su enlace personal para reprogramar.
              </p>
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-400/35 text-xs text-rose-200">{errorMsg}</div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={sending} onClick={() => setStep(1)} className="py-2.5 rounded-xl btn-glass text-xs font-semibold cursor-pointer">
                Volver
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleDispatch()}
                className="py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>{sending ? 'Enviando...' : 'Emitir alerta ahora'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
