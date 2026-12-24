import React, { useState } from 'react'
import { LifeBuoy, X, Send, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react'
import { reportElevateEvent } from '../lib/elevateTelemetry'

interface SupportModalProps {
  isOpen: boolean
  onClose: () => void
  businessId?: string | null
  businessFolio?: string | null
  businessName?: string | null
  verticalKey?: string | null
  currentSection?: string
  defaultCategory?: string
  defaultSubject?: string
}

const CATEGORIES = [
  'Falla técnica',
  'Duda de configuración',
  'Activar borrador / Piloto',
  'Facturación y pagos',
]

export const SupportModal: React.FC<SupportModalProps> = ({
  isOpen,
  onClose,
  businessId,
  businessFolio,
  businessName,
  verticalKey,
  currentSection = 'cockpit',
  defaultCategory = 'Falla técnica',
  defaultSubject = '',
}) => {
  const [category, setCategory] = useState(defaultCategory)
  const [subject, setSubject] = useState(defaultSubject)
  const [message, setMessage] = useState('')
  const [phone, setPhone] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!isOpen) return null

  const handleClose = () => {
    setSent(false)
    setError(null)
    setSubject(defaultSubject)
    setMessage('')
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subject.trim() || !message.trim()) {
      setError('Describe brevemente el asunto y detalle de tu solicitud.')
      return
    }
    setSending(true)
    setError(null)
    const res = await reportElevateEvent({
      eventType: 'support_request',
      severity: category === 'Falla técnica' ? 'warning' : 'info',
      sourceApp: 'b2b',
      businessId: businessId || null,
      businessFolio: businessFolio || null,
      businessName: businessName || null,
      verticalKey: verticalKey || null,
      reporterPhone: phone.trim() || null,
      section: currentSection,
      subject: `[${category}] ${subject.trim()}`,
      message: message.trim(),
      metadata: { category, url: window.location.href },
    })
    setSending(false)
    if (!res.ok) {
      setError(res.error || 'No pudimos enviar tu reporte en este momento. Intenta de nuevo.')
      return
    }
    setSent(true)
  }

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-md glass-card rounded-3xl p-6 space-y-4 border border-[#D8B25A]/30 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#D8B25A]/15 border border-[#D8B25A]/35 flex items-center justify-center text-[#D8B25A]">
              <LifeBuoy className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white leading-tight">Soporte Elevate Node</h3>
              <p className="text-[11px] text-[#8B93A7]">
                {businessName ? `${businessName}${businessFolio ? ` · ${businessFolio}` : ''}` : 'Asistencia directa al equipo'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-[#8B93A7] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {sent ? (
          <div className="py-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center mx-auto text-emerald-300">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-bold text-white">Reporte enviado al equipo Elevate Node</h4>
            <p className="text-xs text-[#9AA3B8] leading-relaxed">
              Ya llegó al panel de dirección y al correo de soporte. Te contactaremos a la brevedad con seguimiento de tu folio {businessFolio || ''}.
            </p>
            <button
              type="button"
              onClick={handleClose}
              className="w-full py-2.5 rounded-xl btn-gold text-xs font-bold cursor-pointer"
            >
              Entendido
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map(cat => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                    category === cat
                      ? 'bg-[#D8B25A]/20 text-[#F4D584] border-[#D8B25A]/50'
                      : 'bg-white/[0.03] text-[#9AA3B8] border-white/10 hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#9AA3B8] block mb-1">Asunto *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={subject}
                onChange={e => setSubject(e.target.value)}
                placeholder="Ej. No me aparecen mis horarios del sábado"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#9AA3B8] block mb-1">Describe qué pasó o qué necesitas *</label>
              <textarea
                required
                rows={4}
                maxLength={1500}
                value={message}
                onChange={e => setMessage(e.target.value)}
                placeholder="Cuéntanos qué botón tocaste o qué ayuda necesitas para resolverlo rápido."
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs resize-none"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#9AA3B8] block mb-1">WhatsApp o teléfono de contacto (opcional)</label>
              <input
                type="tel"
                maxLength={25}
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="10 dígitos para responderte más rápido"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs"
              />
            </div>

            <div className="text-[10px] text-[#6B7387] bg-white/[0.03] border border-white/[0.06] rounded-xl px-3 py-2">
              Se adjunta automáticamente: <span className="font-mono text-[#9AA3B8]">sección={currentSection}</span>
              {businessFolio ? <>, <span className="font-mono text-[#9AA3B8]">folio={businessFolio}</span></> : null}
            </div>

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-400/30 text-xs text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={sending}
              className="w-full py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{sending ? 'Enviando reporte...' : 'Enviar reporte a Elevate Node'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
