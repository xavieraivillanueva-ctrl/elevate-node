import React, { useEffect } from 'react'
import { X, MapPin, Clock, Wifi, Battery, ChevronRight, CheckCircle2, Smartphone, Crown, Briefcase } from 'lucide-react'
import { ElevateLogo } from './ElevateLogo'
import { CategoryIcon } from './CategoryIcon'
import { getReadableTextColor } from '../lib/uiUtils'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import type { MediaType, Promotion } from '../types'

export interface PreviewService {
  id: string
  name: string
  price: number
  durationMinutes: number
  category?: string
  description?: string
  isActive?: boolean
  isVip?: boolean
  mediaUrl?: string
  mediaType?: MediaType
}

export interface PreviewStaff {
  id: string
  name: string
  role: string
  avatarUrl: string
  status: 'disponible' | 'ocupado' | 'descanso'
}

export interface AppPreviewModalProps {
  isOpen: boolean
  onClose: () => void
  personality: VerticalPersonality
  business: {
    name: string
    subtitle?: string
    address: string
    schedule: string
    isOpen: boolean
    bannerUrl?: string
    bannerMediaType?: MediaType
    logoUrl?: string
    type?: string
    primaryColor?: string
    accentColor?: string
    ctaText?: string
    promoBanners?: Array<{
      id: string
      title: string
      subtitle: string
      tag?: string
      price?: string
      imageUrl?: string
      mediaType?: MediaType
      bgStyle?: 'gold' | 'navy' | 'teal'
    }>
  }
  promotions?: Promotion[]
  services: PreviewService[]
  staff: PreviewStaff[]
}

const statusBadge = {
  disponible: { text: 'Disponible', dot: 'bg-emerald-500' },
  ocupado:    { text: 'En atención', dot: 'bg-rose-500' },
  descanso:   { text: 'Descanso',   dot: 'bg-amber-500' },
}

export const AppPreviewModal: React.FC<AppPreviewModalProps> = ({
  isOpen,
  onClose,
  personality,
  business,
  promotions = [],
  services,
  staff,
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

  const activeServices = services.filter(s => s.isActive !== false)
  const activePromos = promotions.filter(p => p.isActive)

  const primaryCol = business.primaryColor || personality.primaryColor || '#0A1628'
  const accentCol = business.accentColor || personality.accentColor || '#D8B25A'
  const primaryTextCol = getReadableTextColor(primaryCol)
  const accentTextCol = getReadableTextColor(accentCol)
  const ctaBtnText = (business.ctaText || personality.defaultCtaText || 'Agendar cita').replace(/^✦\s*/, '')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/80 backdrop-blur-md">
      <div className="relative flex flex-col items-center max-h-full">
        {/* Barra superior */}
        <div className="w-full max-w-sm flex items-center justify-between mb-3 px-2">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span className="text-xs font-bold text-white tracking-wide flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-[#D8B25A]" /> Vista previa de tu página de reservas
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full btn-glass text-[#C7CFDF] hover:text-white cursor-pointer"
            title="Cerrar vista previa"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Marco de teléfono en Linear Dark */}
        <div className="relative w-[345px] sm:w-[372px] h-[660px] sm:h-[725px] bg-[#0B0C10] rounded-[48px] border-[8px] border-[#222631] shadow-[0_30px_80px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden select-none ring-1 ring-white/15">
          {/* Pantalla Frosted Pearl Glass (1:1 con B2C) */}
          <div
            className="flex-1 flex flex-col overflow-y-auto relative scrollbar-none"
            style={{
              backgroundColor: '#F4F6FA',
              backgroundImage:
                'radial-gradient(ellipse 80% 45% at 15% 0%, rgba(216,178,90,0.12), transparent 60%), radial-gradient(ellipse 70% 45% at 90% 15%, rgba(16,46,98,0.08), transparent 60%)',
            }}
          >
            {/* Status Bar */}
            <div className="sticky top-0 z-30 shrink-0 bg-white/85 backdrop-blur-xl pt-2 px-6 pb-1.5 flex items-center justify-between text-[#0A1628] text-[11px] font-semibold border-b border-[#0A1628]/5">
              <span>9:41</span>
              <div className="w-20 h-4 bg-[#0A1628] rounded-full mx-auto -mt-0.5 flex items-center justify-end px-2">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              </div>
              <div className="flex items-center gap-1.5">
                <Wifi className="w-3 h-3" />
                <span className="text-[9px] font-bold">5G</span>
                <Battery className="w-3.5 h-3.5" />
              </div>
            </div>

            {/* Header B2C Glass */}
            <header className="bg-white/80 backdrop-blur-xl px-4 py-2.5 flex items-center justify-between border-b border-[#0A1628]/8 sticky top-7 z-20 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {business.logoUrl ? (
                  <img src={business.logoUrl} alt="Logo" className="w-6 h-6 rounded-lg object-contain shrink-0" />
                ) : (
                  <ElevateLogo variant="light" size="sm" showTagline={false} />
                )}
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#5C6D85] truncate">
                  {personality.label}
                </span>
              </div>
              {business.isOpen ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Abierto
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                  En pausa
                </span>
              )}
            </header>

            {/* Hero del Negocio (Soporta imagen o video) */}
            <div
              className="relative h-40 shrink-0 overflow-hidden flex flex-col justify-end p-4"
              style={{ backgroundColor: primaryCol }}
            >
              {business.bannerUrl && (
                business.bannerMediaType === 'video' ? (
                  <video
                    src={business.bannerUrl}
                    autoPlay
                    muted
                    loop
                    playsInline
                    className="absolute inset-0 w-full h-full object-cover opacity-55"
                  />
                ) : (
                  <img
                    src={business.bannerUrl}
                    alt="Portada"
                    className="absolute inset-0 w-full h-full object-cover opacity-55"
                  />
                )
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />

              <div className="relative z-10 flex items-end gap-3">
                {business.logoUrl ? (
                  <img src={business.logoUrl} alt={business.name} className="w-11 h-11 rounded-2xl object-cover bg-white/95 p-0.5 shadow-md shrink-0" />
                ) : (
                  <div
                    className="w-11 h-11 rounded-2xl flex items-center justify-center shadow-md shrink-0 backdrop-blur-md border border-white/25"
                    style={{ backgroundColor: accentCol, color: accentTextCol }}
                  >
                    <CategoryIcon iconKey={personality.iconKey} className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-white font-bold text-base leading-tight truncate drop-shadow-sm">
                    {business.name || 'Nombre del negocio'}
                  </h2>
                  <p className="text-white/85 text-[11px] truncate mt-0.5">
                    {business.subtitle || personality.description}
                  </p>
                </div>
              </div>
            </div>

            {/* Info Glass Card */}
            <div className="px-3 pt-3">
              <div className="bg-white/75 backdrop-blur-xl border border-white/90 rounded-2xl px-3.5 py-2.5 shadow-sm text-[11px] space-y-1.5">
                <div className="flex items-center gap-1.5 text-[#4A5B73]">
                  <MapPin className="w-3.5 h-3.5 shrink-0" style={{ color: accentCol }} />
                  <span className="truncate">{business.address || 'Dirección por confirmar'}</span>
                </div>
                <div className="flex items-center gap-1.5 text-[#4A5B73]">
                  <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: accentCol }} />
                  <span>{business.schedule || 'Lun a Sáb: 10:00 – 20:00'}</span>
                </div>
              </div>
            </div>

            {/* Promociones reales o banners */}
            {(activePromos.length > 0 || (business.promoBanners && business.promoBanners.length > 0)) && (
              <div className="px-3 pt-3 space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#5C6D85]">Promociones</p>
                <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                  {activePromos.map(p => (
                    <div
                      key={p.id}
                      className="shrink-0 w-52 rounded-2xl p-3 relative overflow-hidden shadow-sm border border-white/20"
                      style={{ backgroundColor: primaryCol, color: primaryTextCol }}
                    >
                      {p.mediaUrl && (
                        p.mediaType === 'video' ? (
                          <video src={p.mediaUrl} autoPlay muted loop playsInline className="absolute inset-0 w-full h-full object-cover opacity-30" />
                        ) : (
                          <img src={p.mediaUrl} alt={p.title} className="absolute inset-0 w-full h-full object-cover opacity-30" />
                        )
                      )}
                      <div className="relative z-10">
                        {p.discountLabel && (
                          <span
                            className="text-[9px] font-bold px-2 py-0.5 rounded-full inline-block mb-1"
                            style={{ backgroundColor: accentCol, color: accentTextCol }}
                          >
                            {p.discountLabel}
                          </span>
                        )}
                        <p className="text-xs font-bold truncate">{p.title}</p>
                        {p.description && <p className="text-[10px] opacity-80 truncate">{p.description}</p>}
                        {p.promoPrice !== null && p.promoPrice !== undefined && (
                          <p className="text-xs font-bold mt-1 tabular-nums" style={{ color: accentCol }}>
                            ${p.promoPrice.toLocaleString()} MXN
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                  {(business.promoBanners || []).map(b => (
                    <div
                      key={b.id}
                      className="shrink-0 w-52 rounded-2xl p-3 relative overflow-hidden shadow-sm border border-white/20"
                      style={{ backgroundColor: primaryCol, color: primaryTextCol }}
                    >
                      {b.imageUrl && (
                        <img src={b.imageUrl} alt={b.title} className="absolute inset-0 w-full h-full object-cover opacity-30" />
                      )}
                      <div className="relative z-10">
                        {b.tag && (
                          <span
                            className="text-[9px] font-bold px-2 py-0.5 rounded-full inline-block mb-1"
                            style={{ backgroundColor: accentCol, color: accentTextCol }}
                          >
                            {b.tag}
                          </span>
                        )}
                        <p className="text-xs font-bold truncate">{b.title}</p>
                        <p className="text-[10px] opacity-80 truncate">{b.subtitle}</p>
                        {b.price && (
                          <p className="text-xs font-bold mt-1 tabular-nums" style={{ color: accentCol }}>
                            {b.price}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Equipo */}
            {staff.length > 0 && (
              <div className="px-3 pt-3">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#132238]">
                    {personality.staffPlural}
                  </h3>
                  <span className="text-[10px] text-[#5C6D85] font-medium">
                    {staff.length} disponibles
                  </span>
                </div>

                <div className="flex gap-2.5 overflow-x-auto pb-1 scrollbar-none">
                  {staff.map(sp => {
                    const badge = statusBadge[sp.status] || statusBadge.disponible
                    return (
                      <div
                        key={sp.id}
                        className="shrink-0 w-24 bg-white/80 backdrop-blur-lg border border-white/90 rounded-2xl p-2.5 text-center flex flex-col items-center shadow-sm"
                      >
                        <div className="relative mb-1.5">
                          {sp.avatarUrl ? (
                            <img
                              src={sp.avatarUrl}
                              alt={sp.name}
                              className="w-10 h-10 rounded-full object-cover border border-[#0A1628]/10"
                            />
                          ) : (
                            <div
                              className="w-10 h-10 rounded-full border border-[#0A1628]/10 flex items-center justify-center text-xs font-bold"
                              style={{ backgroundColor: primaryCol, color: accentCol }}
                            >
                              {sp.name.trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('') || 'ES'}
                            </div>
                          )}
                          <span className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-white ${badge.dot}`} />
                        </div>
                        <p className="text-[11px] font-bold text-[#0A1628] truncate w-full">{sp.name}</p>
                        <p className="text-[9px] text-[#5C6D85] truncate w-full">{sp.role}</p>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Catálogo de Servicios */}
            <div className="p-3 space-y-2 pb-20">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#132238]">
                  Servicios
                </h3>
                <span className="text-[10px] font-medium text-[#5C6D85] flex items-center gap-0.5">
                  Elige uno <ChevronRight className="w-3 h-3" />
                </span>
              </div>

              {activeServices.length === 0 ? (
                <div className="p-5 text-center text-xs text-[#5C6D85] bg-white/75 rounded-2xl border border-dashed border-[#CBD5E1]">
                  Aún no hay servicios activos. Agrégalos desde la sección Servicios.
                </div>
              ) : (
                activeServices.map(svc => (
                  <div
                    key={svc.id}
                    className="bg-white/80 backdrop-blur-lg border border-white/95 rounded-2xl p-3 flex items-center justify-between gap-2.5 shadow-sm"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {svc.mediaUrl ? (
                        svc.mediaType === 'video' ? (
                          <video src={svc.mediaUrl} autoPlay muted loop playsInline className="w-10 h-10 rounded-xl object-cover shrink-0" />
                        ) : (
                          <img src={svc.mediaUrl} alt={svc.name} className="w-10 h-10 rounded-xl object-cover shrink-0" />
                        )
                      ) : (
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                          style={{ backgroundColor: `${primaryCol}12`, color: primaryCol }}
                        >
                          {svc.isVip ? <Crown className="w-4 h-4" /> : <Briefcase className="w-4 h-4" />}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0A1628] truncate flex items-center gap-1">
                          <span>{svc.name}</span>
                          {svc.isVip && (
                            <span className="px-1.5 py-0.5 rounded-full text-[8px] font-bold bg-amber-100 text-amber-800">
                              VIP
                            </span>
                          )}
                        </p>
                        <p className="text-[10px] text-[#5C6D85]">
                          {svc.durationMinutes} min · {svc.category || 'General'}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-xs font-bold text-[#0A1628] tabular-nums">
                        ${svc.price.toLocaleString()} MXN
                      </p>
                      <span
                        className="inline-block text-[9px] font-bold px-2.5 py-0.5 mt-1 rounded-full"
                        style={{ backgroundColor: accentCol, color: accentTextCol }}
                      >
                        Reservar
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Sticky Bottom CTA */}
          <div className="bg-white/90 backdrop-blur-xl border-t border-[#0A1628]/8 px-4 pt-2.5 pb-3 shrink-0">
            <button
              type="button"
              style={{ backgroundColor: primaryCol, color: primaryTextCol }}
              className="w-full py-2.5 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-md cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" style={{ color: accentCol }} />
              <span>{ctaBtnText}</span>
            </button>
            <div className="w-28 h-1 bg-[#CBD5E1] rounded-full mx-auto mt-2.5" />
          </div>
        </div>
      </div>
    </div>
  )
}
