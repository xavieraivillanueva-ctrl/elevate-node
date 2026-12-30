import React, { useState } from 'react'
import { AlertTriangle, Check, Crown, Loader2, ShieldCheck, Sparkles, Star, X } from 'lucide-react'

interface UpgradeProModalProps {
  businessName: string
  saving: boolean
  errorMsg?: string | null
  onClose: () => void
  onConfirmUpgrade: (termsVersion?: string) => Promise<boolean>
}

const PRO_MODULES = [
  {
    icon: ShieldCheck,
    title: 'Bitácoras COFEPRIS / RPBI',
    desc: 'Checklists diarios sanitarios (esterilización y barbicida, estaciones, sanitarios, fauna nociva, RPBI) con firma de operador, hora exacta y exportación CSV auditable.',
    color: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35',
  },
  {
    icon: Star,
    title: 'Escudo de Reputación Google Reviews',
    desc: 'Encuesta post-servicio: 1 a 3 estrellas se atienden en privado con alerta inmediata; 4 a 5 estrellas se dirigen directo a tu perfil de Google Reviews.',
    color: 'text-[#F4D584] bg-[#D8B25A]/15 border-[#D8B25A]/40',
  },
  {
    icon: AlertTriangle,
    title: 'Alerta Masiva / Botón de Contingencia',
    desc: 'Ante fallas de luz, agua o clima, avisa en 1 clic a todas las citas del día (In-App, Push y correo) con enlace de reprogramación y bloqueo automático.',
    color: 'text-rose-300 bg-rose-500/15 border-rose-400/35',
  },
]

export const UpgradeProModal: React.FC<UpgradeProModalProps> = ({
  businessName,
  saving,
  errorMsg,
  onClose,
  onConfirmUpgrade,
}) => {
  const [accepted, setAccepted] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const handleActivate = async () => {
    if (!accepted) {
      setLocalError('Debes aceptar la tarifa y condiciones del Plan Pro para continuar.')
      return
    }
    setLocalError(null)
    const ok = await onConfirmUpgrade('v1_pro_2026')
    if (ok) onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-lg glass-card-gold rounded-3xl p-5 sm:p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#D8B25A]/20 text-[#F4D584] border border-[#D8B25A]/40">
              <Crown className="w-3 h-3" /> Oferta Exclusiva Primer Socio
            </span>
            <h3 className="text-lg font-bold text-white leading-tight">
              Subir {businessName} a Nivel Pro
            </h3>
            <p className="text-xs text-[#9AA3B8]">
              Activación instantánea de los 3 módulos de blindaje operativo y reputación.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg bg-white/[0.06] text-[#9AA3B8] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5">
          {PRO_MODULES.map(mod => {
            const Icon = mod.icon
            return (
              <div key={mod.title} className="rounded-2xl bg-white/[0.04] border border-white/[0.08] p-3.5 flex items-start gap-3">
                <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${mod.color}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white">{mod.title}</p>
                  <p className="text-[11px] text-[#9AA3B8] leading-relaxed mt-0.5">{mod.desc}</p>
                </div>
              </div>
            )
          })}
        </div>

        <div className="rounded-2xl bg-[#D8B25A]/10 border border-[#D8B25A]/35 p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs text-[#C7CFDF]">Precio de lista regular Plan Pro:</span>
            <span className="text-sm font-semibold text-[#9AA3B8] line-through tabular-nums">
              $1,199 MXN/mes
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 flex-wrap">
            <span className="text-xs font-bold text-[#F4D584]">Primeros 3 meses (piloto):</span>
            <span className="text-2xl font-extrabold text-white tabular-nums">
              $699 <span className="text-xs font-semibold text-[#9AA3B8]">MXN/mes</span>
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[#D8B25A]/25 text-[11px]">
            <span className="text-[#C7CFDF]">A partir del mes 4 (tarifa fija primer socio):</span>
            <span className="font-bold text-emerald-300 tabular-nums">$899 MXN/mes · ahorras $300/mes</span>
          </div>
        </div>

        <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.1] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={accepted}
            onChange={e => {
              setAccepted(e.target.checked)
              if (e.target.checked) setLocalError(null)
            }}
            className="mt-0.5 w-4 h-4 accent-[#D8B25A] shrink-0 cursor-pointer"
          />
          <span className="text-[11px] text-[#D5DAE6] leading-relaxed">
            Acepto el cambio a Nivel Pro, las nuevas funciones y la tarifa exclusiva de primer socio ($699 MXN/mes durante los primeros 3 meses y $899 MXN/mes a partir del mes 4; precio de lista regular Pro: $1,199 MXN/mes)
          </span>
        </label>

        {(localError || errorMsg) && (
          <div className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-400/35 text-xs text-rose-200">
            {localError || errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl btn-glass text-xs text-[#C7CFDF] font-semibold cursor-pointer"
          >
            Ahora no
          </button>
          <button
            type="button"
            disabled={saving || !accepted}
            onClick={() => void handleActivate()}
            className="px-5 py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{saving ? 'Activando Nivel Pro...' : 'Activar Nivel Pro ahora'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
