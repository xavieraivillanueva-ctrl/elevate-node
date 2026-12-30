import React, { useEffect } from 'react'
import { X, Smartphone } from 'lucide-react'
import {
  LivePhonePreview,
  type PreviewBusiness,
  type PreviewService,
  type PreviewStaff,
} from './LivePhonePreview'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import type { Promotion } from '../types'

export type { PreviewBusiness, PreviewService, PreviewStaff }
export { LivePhonePreview }

export interface AppPreviewModalProps {
  isOpen: boolean
  onClose: () => void
  personality: VerticalPersonality
  business: PreviewBusiness
  promotions?: Promotion[]
  services: PreviewService[]
  staff: PreviewStaff[]
  isDemoMode?: boolean
  activeBannerFocusId?: string | null
}

export const AppPreviewModal: React.FC<AppPreviewModalProps> = ({
  isOpen,
  onClose,
  personality,
  business,
  promotions = [],
  services,
  staff,
  isDemoMode = false,
  activeBannerFocusId = null,
}) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    if (isOpen) {
      document.body.style.overflow = 'hidden'
      window.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/80 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="relative flex flex-col items-center max-h-full"
        onClick={e => e.stopPropagation()}
      >
        <div className="w-full max-w-sm flex items-center justify-between mb-2 px-2">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-xs font-bold text-white tracking-wide flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-[#D8B25A]" /> Vista previa 1:1 de tu app clientes
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full btn-glass text-[#C7CFDF] hover:text-white cursor-pointer"
            title="Cerrar vista previa"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <LivePhonePreview
          personality={personality}
          business={business}
          promotions={promotions}
          services={services}
          staff={staff}
          isDemoMode={isDemoMode}
          activeBannerFocusId={activeBannerFocusId}
          isActive={isOpen}
        />
      </div>
    </div>
  )
}
