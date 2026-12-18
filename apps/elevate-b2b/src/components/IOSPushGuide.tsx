import React from 'react'
import { Share, PlusSquare, BellRing, Smartphone, X, AlertTriangle, Compass, CheckCircle2, Loader2 } from 'lucide-react'
import { useIOSInstallState } from '../hooks/useIOSInstallState'

interface IOSPushGuideProps {
  compact?: boolean
  forceOpenModal?: boolean
  onCloseModal?: () => void
  onEnablePush?: () => Promise<void> | void
  busy?: boolean
}

export const IOSPushGuide: React.FC<IOSPushGuideProps> = ({
  compact = false,
  forceOpenModal = false,
  onCloseModal,
  onEnablePush,
  busy = false,
}) => {
  const ios = useIOSInstallState('elevate_b2b_ios_pwa_dismissed')

  const renderInstallSteps = (insideModal = false) => (
    <div className="space-y-2.5">
      {ios.isInAppBrowser && (
        <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/35 text-[11px] text-amber-200 flex items-start gap-2">
          <Compass className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>
            <strong>Paso previo:</strong> estás en un navegador interno. Toca la brújula o <strong>⋯ → Abrir en Safari</strong> para instalar el panel.
          </span>
        </div>
      )}

      {!ios.isSafari && !ios.isInAppBrowser && ios.isIOS && (
        <div className="p-3 rounded-xl bg-sky-500/15 border border-sky-400/30 text-[11px] text-sky-200 flex items-start gap-2">
          <Compass className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
          <span>
            En iPhone, abre este panel en <strong>Safari</strong> para agregarlo a tu pantalla de inicio y recibir alertas push.
          </span>
        </div>
      )}

      {!ios.supportsIOSPush && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/30 text-[11px] text-rose-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
          <span>Requiere <strong>iOS 16.4 o superior</strong> para recibir notificaciones push en iPhone.</span>
        </div>
      )}

      <ol className={`space-y-2 text-xs text-[#E8EDF5] ${insideModal ? 'pt-1' : ''}`}>
        <li className="flex items-start gap-2.5 glass-subcard rounded-xl p-2.5">
          <span className="w-5 h-5 rounded-full bg-[#D8B25A] text-[#0B0C10] text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
            1
          </span>
          <span className="leading-snug flex-1">
            Toca <strong className="inline-flex items-center gap-1 text-white"><Share className="w-3.5 h-3.5 text-[#D8B25A]" /> Compartir</strong> en la barra inferior de Safari.
          </span>
        </li>
        <li className="flex items-start gap-2.5 glass-subcard rounded-xl p-2.5">
          <span className="w-5 h-5 rounded-full bg-[#D8B25A] text-[#0B0C10] text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
            2
          </span>
          <span className="leading-snug flex-1">
            Elige <strong className="inline-flex items-center gap-1 text-white"><PlusSquare className="w-3.5 h-3.5 text-[#D8B25A]" /> Agregar a inicio</strong> y confirma <strong>Agregar</strong>.
          </span>
        </li>
        <li className="flex items-start gap-2.5 glass-subcard rounded-xl p-2.5">
          <span className="w-5 h-5 rounded-full bg-[#D8B25A] text-[#0B0C10] text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
            3
          </span>
          <span className="leading-snug flex-1">
            Abre <strong>Elevate B2B</strong> desde el nuevo ícono en tu inicio y toca <strong>Activar alertas</strong>.
          </span>
        </li>
      </ol>
    </div>
  )

  if (forceOpenModal) {
    return (
      <div
        className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-md flex items-end sm:items-center justify-center p-4"
        onClick={onCloseModal}
      >
        <div
          className="w-full max-w-sm glass-card-gold rounded-3xl p-5 shadow-2xl space-y-4 text-left"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#D8B25A]/15 text-[#D8B25A] flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Modo iPhone · Alertas Push</h3>
                <p className="text-[11px] text-[#9AA3B8]">Apple exige instalarla en inicio primero</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCloseModal}
              className="p-1 text-[#8B93A7] hover:text-white cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {renderInstallSteps(true)}

          <button
            type="button"
            onClick={onCloseModal}
            className="w-full py-3 rounded-xl btn-gold text-xs font-bold cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </div>
    )
  }

  if (!ios.isIOS) return null

  if (ios.isStandalone && ios.notificationPermission === 'default' && onEnablePush) {
    return (
      <div className="p-4 rounded-2xl bg-emerald-500/12 border border-emerald-400/35 space-y-2.5">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-bold text-white">¡Panel listo en tu iPhone!</p>
            <p className="text-[11px] text-emerald-200 mt-0.5 leading-snug">
              Activa las notificaciones push para enterarte al instante de nuevas citas y comprobantes SPEI.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onEnablePush}
          className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellRing className="w-3.5 h-3.5" />}
          <span>Activar notificaciones push</span>
        </button>
      </div>
    )
  }

  if (ios.isStandalone && ios.notificationPermission === 'denied') {
    return (
      <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
        <p className="leading-snug text-[11px]">
          Las notificaciones están bloqueadas en tu iPhone. Ve a <strong>Ajustes → Notificaciones → Elevate B2B → Permitir notificaciones</strong>.
        </p>
      </div>
    )
  }

  if (!ios.needsIOSInstallForPush) return null
  if (compact && ios.isDismissed) return null

  return (
    <div className="glass-card-gold rounded-2xl p-4 space-y-3 border border-[#D8B25A]/30">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-[#D8B25A]/15 text-[#D8B25A] flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div>
            <p className="text-xs font-bold text-white">Modo iPhone · Alertas en tu inicio</p>
            <p className="text-[10px] text-[#9AA3B8]">En Safari, instala la app para activar push</p>
          </div>
        </div>
        {compact && (
          <button
            type="button"
            onClick={ios.dismissBanner}
            className="p-1 text-[#8B93A7] hover:text-white cursor-pointer"
            aria-label="Ocultar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {renderInstallSteps(false)}
    </div>
  )
}
