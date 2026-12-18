import React, { useState } from 'react'
import {
  Share, PlusSquare, BellRing, Smartphone, X, AlertTriangle,
  Compass, CheckCircle2, Loader2, Copy, Check, LogIn
} from 'lucide-react'
import { useIOSInstallState } from '../hooks/useIOSInstallState'

interface IOSPushGuideProps {
  variant?: 'post-booking' | 'settings' | 'compact'
  compact?: boolean
  businessName?: string
  cancelWindowHours?: number
  userId?: string
  forceOpenModal?: boolean
  onCloseModal?: () => void
  onRequestGoogleLogin?: () => void
  onEnablePush?: () => Promise<void> | void
  busy?: boolean
}

export const IOSPushGuide: React.FC<IOSPushGuideProps> = ({
  variant = 'settings',
  compact = false,
  businessName = 'Elevate Node',
  cancelWindowHours = 24,
  userId,
  forceOpenModal = false,
  onCloseModal,
  onRequestGoogleLogin,
  onEnablePush,
  busy = false,
}) => {
  const ios = useIOSInstallState('elevate_b2c_ios_pwa_dismissed')
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [localSheetOpen, setLocalSheetOpen] = useState(false)

  const isCompact = compact || variant === 'compact'
  const isPostBooking = variant === 'post-booking'

  const handleCopyUrl = async () => {
    const href = typeof window !== 'undefined' ? window.location.href : ''
    if (!href) return
    try {
      await navigator.clipboard.writeText(href)
      setCopiedUrl(true)
      setTimeout(() => setCopiedUrl(false), 2500)
    } catch {
      window.prompt('Copia este enlace y ábrelo en Safari:', href)
    }
  }

  const renderTwoStepInstructions = () => (
    <div className="space-y-2.5">
      {!ios.supportsIOSPush && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-800 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>Requiere <strong>iOS 16.4 o superior</strong> para alertas en pantalla bloqueada.</span>
        </div>
      )}

      {!ios.isSafari && !ios.isInAppBrowser && ios.isIOS && (
        <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-900 flex items-start gap-2">
          <Compass className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
          <span>En iPhone abre este enlace en <strong>Safari</strong> para poder guardarlo en tu pantalla de inicio.</span>
        </div>
      )}

      <ol className="space-y-2.5 text-xs text-[#132238]">
        <li className="flex items-center gap-3 bg-white border border-[#0A1628]/10 rounded-2xl p-3 shadow-sm">
          <div className="w-10 h-10 rounded-xl bg-[#0A1628]/[0.06] border border-[#0A1628]/10 flex items-center justify-center shrink-0">
            <Share className="w-5 h-5 text-[#007AFF]" />
          </div>
          <div className="min-w-0 leading-snug">
            <p className="font-bold text-[#0A1628]">1. Toca Compartir (↑)</p>
            <p className="text-[11px] text-[#5C6D85]">En la barra inferior de Safari</p>
          </div>
        </li>
        <li className="flex items-center gap-3 bg-white border border-[#0A1628]/10 rounded-2xl p-3 shadow-sm">
          <div className="w-10 h-10 rounded-xl bg-[#0A1628]/[0.06] border border-[#0A1628]/10 flex items-center justify-center shrink-0">
            <PlusSquare className="w-5 h-5 text-[#0A1628]" />
          </div>
          <div className="min-w-0 leading-snug">
            <p className="font-bold text-[#0A1628]">2. Elige &quot;Agregar a inicio&quot;</p>
            <p className="text-[11px] text-[#5C6D85]">Y confirma <strong>Agregar</strong> arriba a la derecha</p>
          </div>
        </li>
      </ol>

      <p className="text-[11px] text-[#5C6D85] text-center leading-snug pt-0.5">
        Al abrir <strong>{businessName}</strong> desde tu pantalla principal podrás activar tus alertas en 1 toque.
      </p>
    </div>
  )

  const renderBottomSheet = (open: boolean, onClose: () => void) => {
    if (!open) return null
    return (
      <div
        className="fixed inset-0 z-[90] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
        onClick={onClose}
      >
        <div
          className="w-full max-w-sm bg-[#F8FAFD] rounded-3xl p-5 shadow-2xl border border-[#0A1628]/10 space-y-4 text-left"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#0A1628] text-[#F4D584] flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#0A1628]">Guarda tu Pase de Cita</h3>
                <p className="text-[11px] text-[#5C6D85]">En solo 2 pasos desde Safari</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-[#8E9DB3] hover:text-[#0A1628] cursor-pointer"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {ios.isInAppBrowser ? (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-950 leading-snug flex items-start gap-2.5">
                <Compass className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Para guardar tu pase y activar alertas, toca <strong>•••</strong> arriba y elige <strong>Abrir en Safari</strong>.
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="w-full py-2.5 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUrl ? 'Enlace copiado' : 'Copiar enlace para Safari'}</span>
              </button>
            </div>
          ) : (
            renderTwoStepInstructions()
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full py-3 rounded-xl bg-[#0A1628]/[0.07] text-[#0A1628] text-xs font-bold cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </div>
    )
  }

  if (forceOpenModal) {
    return renderBottomSheet(true, () => onCloseModal?.())
  }

  if (!ios.isIOS) return null

  // ESTADO 1: WebView interno (Instagram / Facebook / TikTok)
  if (ios.isInAppBrowser) {
    if (isCompact && ios.isDismissed) return null
    return (
      <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 space-y-2.5 text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <Compass className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-950 leading-snug">
              Para guardar tu pase y activar alertas, toca <strong>•••</strong> arriba y elige <strong>Abrir en Safari</strong>.
            </p>
          </div>
          {isCompact && (
            <button
              type="button"
              onClick={ios.dismissBanner}
              className="p-1 text-amber-700/70 hover:text-amber-950 cursor-pointer"
              aria-label="Ocultar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={handleCopyUrl}
          className="w-full py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
        >
          {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copiedUrl ? 'Enlace copiado (pégalo en Safari)' : 'Copiar enlace para abrir en Safari'}</span>
        </button>
      </div>
    )
  }

  // ESTADO 3: PWA instalada (standalone)
  if (ios.isStandalone) {
    if (!userId && onRequestGoogleLogin) {
      return (
        <div className="p-4 rounded-2xl bg-[#0A1628]/[0.04] border border-[#0A1628]/15 space-y-2.5 text-left">
          <p className="text-xs font-bold text-[#0A1628]">Conecta tu cuenta para ver tu cita</p>
          <p className="text-[11px] text-[#5C6D85] leading-snug">
            En iPhone la app instalada inicia sesión por separado. Entra con Google en 1 toque para vincular tus alertas.
          </p>
          <button
            type="button"
            onClick={onRequestGoogleLogin}
            className="w-full py-2.5 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Iniciar con Google</span>
          </button>
        </div>
      )
    }

    if (ios.needsPushPrompt && onEnablePush) {
      return (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2.5 text-left">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-emerald-950">Recibe tu confirmación y recordatorios</p>
              <p className="text-[11px] text-emerald-800 mt-0.5 leading-snug">
                Te avisaremos al confirmar tu pago y {cancelWindowHours}h antes de tu cita.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onEnablePush}
            className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellRing className="w-4 h-4" />}
            <span>Activar alertas de mi cita</span>
          </button>
        </div>
      )
    }

    if (ios.permission === 'denied') {
      return (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5 text-left">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p className="leading-snug text-[11px]">
            Las alertas están desactivadas en tu iPhone. Ve a <strong>Ajustes → Notificaciones → Elevate Node → Permitir notificaciones</strong>.
          </p>
        </div>
      )
    }

    return null
  }

  // ESTADO 2: Safari en iOS (no instalada)
  if (!ios.needsInstall) return null
  if (isCompact && ios.isDismissed) return null

  return (
    <>
      <div className="p-4 rounded-2xl bg-gradient-to-br from-[#0A1628]/[0.05] to-amber-50/80 border border-[#C89624]/40 space-y-3 text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0A1628] text-[#F4D584] flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <p className="text-xs font-semibold text-[#0A1628] leading-snug">
              Guarda tu Pase de Cita en tu iPhone para recibir tu confirmación de pago y recordatorio {cancelWindowHours}h antes.
            </p>
          </div>
          {isCompact && (
            <button
              type="button"
              onClick={ios.dismissBanner}
              className="p-1 text-[#8E9DB3] hover:text-[#0A1628] cursor-pointer"
              aria-label="Ocultar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {isPostBooking ? (
          <button
            type="button"
            onClick={() => setLocalSheetOpen(true)}
            className="w-full py-2.5 px-3 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Share className="w-3.5 h-3.5" />
            <span>Guardar Pase en mi iPhone (2 pasos)</span>
          </button>
        ) : (
          renderTwoStepInstructions()
        )}
      </div>

      {renderBottomSheet(localSheetOpen, () => setLocalSheetOpen(false))}
    </>
  )
}
