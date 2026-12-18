import React, { useEffect, useMemo, useState } from 'react'
import { X, MapPin, Clock, Wifi, Battery, Smartphone, Crown, Calendar, Tag, Navigation, ChevronLeft, ChevronRight } from 'lucide-react'
import { ElevateLogo } from './ElevateLogo'
import { CategoryIcon } from './CategoryIcon'
import { getReadableTextColor } from '../lib/uiUtils'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import type { MediaType, Promotion, ServiceKind } from '../types'

export interface PreviewService {
  id: string
  name: string
  price: number
  durationMinutes: number
  category?: string
  description?: string
  isActive?: boolean
  isVip?: boolean
  serviceKind?: ServiceKind
  parentServiceId?: string | null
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
    city?: string | null
    schedule: string
    isOpen: boolean
    bannerUrl?: string
    bannerMediaType?: MediaType
    logoUrl?: string
    type?: string
    primaryColor?: string
    accentColor?: string
    ctaText?: string
    retouchCyclesEnabled?: boolean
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

const statusConfig = {
  disponible: { label: 'Disponible', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  ocupado:    { label: 'En atención', dot: 'bg-rose-500', text: 'text-rose-600' },
  descanso:   { label: 'Descanso',   dot: 'bg-amber-500', text: 'text-amber-600' },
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
  const [bannerIdx, setBannerIdx] = useState(0)
  const [homeTab, setHomeTab] = useState<'servicios' | 'promociones'>('servicios')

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

  const todayMx = useMemo(
    () => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Monterrey',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date()),
    []
  )

  const activePromotions = useMemo(
    () => promotions.filter(p => p.isActive !== false && (!p.validUntil || p.validUntil >= todayMx)),
    [promotions, todayMx]
  )

  useEffect(() => {
    if (activePromotions.length === 0 && homeTab === 'promociones') {
      setHomeTab('servicios')
    }
  }, [activePromotions.length, homeTab])

  const banners = business.promoBanners || []
  const safeBannerIdx = banners.length > 0 ? Math.min(bannerIdx, banners.length - 1) : 0

  useEffect(() => {
    if (!isOpen || banners.length <= 1) return
    const timer = window.setInterval(() => {
      setBannerIdx(prev => (prev + 1) % banners.length)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [isOpen, banners.length])

  if (!isOpen) return null

  const activeServices = services.filter(s => s.isActive !== false)
  const retouchModuleEnabled = business.retouchCyclesEnabled !== false
  const baseServices = retouchModuleEnabled
    ? activeServices.filter(s => s.serviceKind !== 'retouch_2w' && s.serviceKind !== 'retouch_3w')
    : activeServices
  const getRetouchCount = (baseId: string) =>
    retouchModuleEnabled
      ? activeServices.filter(s => s.parentServiceId === baseId && (s.serviceKind === 'retouch_2w' || s.serviceKind === 'retouch_3w')).length
      : 0

  const primaryCol = business.primaryColor || personality.primaryColor || '#0A1628'
  const accentCol = business.accentColor || personality.accentColor || '#D8B25A'
  const primaryTextCol = getReadableTextColor(primaryCol)
  const accentTextCol = getReadableTextColor(accentCol)
  const ctaBtnText = (business.ctaText || personality.defaultCtaText || 'Agendar cita').replace(/^✦\s*/, '')

  const addrText = business.address || 'Dirección por confirmar'
  const locationText = business.city && !addrText.toLowerCase().includes(business.city.toLowerCase())
    ? `${addrText} · ${business.city}`
    : addrText

  const activeBanner = banners[safeBannerIdx]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/80 backdrop-blur-md">
      <div className="relative flex flex-col items-center max-h-full">
        {/* Barra superior */}
        <div className="w-full max-w-sm flex items-center justify-between mb-3 px-2">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span className="text-xs font-bold text-white tracking-wide flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-[#D8B25A]" /> Vista previa 1:1 de tu app clientes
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
          {/* Pantalla Frosted Pearl Glass (1:1 con B2C BusinessPage) */}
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
                  <>
                    <img src={business.logoUrl} alt={business.name} className="w-7 h-7 rounded-lg object-cover bg-white border border-[#0A1628]/10 shrink-0" />
                    <span className="text-xs font-bold text-[#0A1628] truncate">{business.name || 'Mi negocio'}</span>
                  </>
                ) : (
                  <ElevateLogo variant="light" size="sm" showTagline tagline={personality.label.toUpperCase()} />
                )}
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

            <div className="p-3.5 space-y-3.5 pb-8">
              {/* Hero / Portada del Negocio (1:1 con BusinessPage: banners en portada) */}
              <section className="rounded-3xl overflow-hidden shadow-md border border-white/80">
                {banners.length > 0 && activeBanner ? (
                  <div className="relative">
                    <div
                      className="relative min-h-[168px] flex flex-col justify-end p-4"
                      style={{ backgroundColor: primaryCol }}
                    >
                      {activeBanner.imageUrl && (
                        activeBanner.mediaType === 'video' ? (
                          <video
                            src={activeBanner.imageUrl}
                            autoPlay
                            muted
                            loop
                            playsInline
                            controls={false}
                            className="absolute inset-0 w-full h-full object-cover opacity-55"
                          />
                        ) : (
                          <img
                            src={activeBanner.imageUrl}
                            alt={activeBanner.title}
                            className="absolute inset-0 w-full h-full object-cover opacity-55"
                          />
                        )
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
                      {banners.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() => setBannerIdx(prev => (prev - 1 + banners.length) % banners.length)}
                            className="absolute left-2 top-1/2 -translate-y-1/2 z-20 w-6 h-6 rounded-full bg-black/40 text-white flex items-center justify-center cursor-pointer"
                            aria-label="Anterior aviso"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setBannerIdx(prev => (prev + 1) % banners.length)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 z-20 w-6 h-6 rounded-full bg-black/40 text-white flex items-center justify-center cursor-pointer"
                            aria-label="Siguiente aviso"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <div className="relative z-10 flex items-end gap-3">
                        {business.logoUrl && (
                          <img src={business.logoUrl} alt={business.name} className="w-11 h-11 rounded-2xl object-cover bg-white/95 p-0.5 shadow-md shrink-0" />
                        )}
                        <div className="min-w-0">
                          {activeBanner.tag && (
                            <span
                              className="inline-block px-2 py-0.5 text-[9px] font-bold rounded-full mb-1"
                              style={{ backgroundColor: accentCol, color: accentTextCol }}
                            >
                              {activeBanner.tag}
                            </span>
                          )}
                          <h1 className="text-white font-bold text-lg leading-tight whitespace-pre-line drop-shadow-sm">
                            {activeBanner.title}
                          </h1>
                          <p className="text-white/85 text-[11px] mt-0.5">{activeBanner.subtitle}</p>
                          {activeBanner.price && (
                            <p className="font-bold text-xs mt-0.5 tabular-nums" style={{ color: accentCol }}>
                              {activeBanner.price}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                    {banners.length > 1 && (
                      <div className="flex justify-center gap-1.5 py-2 bg-white/85 backdrop-blur-md">
                        {banners.map((_, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => setBannerIdx(i)}
                            className="h-1.5 rounded-full transition-all cursor-pointer"
                            style={{
                              width: i === safeBannerIdx ? 18 : 6,
                              backgroundColor: i === safeBannerIdx ? primaryCol : '#CBD5E1',
                            }}
                            aria-label={`Ver portada ${i + 1}`}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    className="relative min-h-[158px] flex flex-col justify-end p-4"
                    style={{ backgroundColor: primaryCol, color: primaryTextCol }}
                  >
                    {business.bannerUrl && (
                      business.bannerMediaType === 'video' ? (
                        <video src={business.bannerUrl} autoPlay muted loop playsInline controls={false} className="absolute inset-0 w-full h-full object-cover opacity-55" />
                      ) : (
                        <img src={business.bannerUrl} alt={business.name} className="absolute inset-0 w-full h-full object-cover opacity-55" />
                      )
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
                    <div className="relative z-10 flex items-end gap-3">
                      {business.logoUrl ? (
                        <img src={business.logoUrl} alt={business.name} className="w-11 h-11 rounded-2xl object-cover bg-white/95 p-0.5 shadow-md shrink-0" />
                      ) : (
                        <div
                          className="w-11 h-11 rounded-2xl flex items-center justify-center shadow-md shrink-0"
                          style={{ backgroundColor: accentCol, color: accentTextCol }}
                        >
                          <CategoryIcon iconKey={personality.iconKey} className="w-5 h-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <h1 className="text-white font-bold text-lg leading-tight truncate">{business.name || 'Nombre del negocio'}</h1>
                        <p className="text-white/85 text-[11px] mt-0.5 truncate">{personality.label}</p>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Información del Negocio + Cómo llegar (Google / Apple Maps, sin Waze) */}
              <section className="bg-white/80 backdrop-blur-xl border border-white/90 rounded-3xl p-4 shadow-sm space-y-2.5 text-xs">
                <div className="flex items-start gap-2 text-[#132238]">
                  <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: accentCol }} />
                  <span className="font-medium leading-snug flex-1">{locationText}</span>
                </div>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-[#132238]">
                    <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: accentCol }} />
                    <span className="font-medium">{business.schedule || 'Lun a Sáb: 10:00 – 20:00'}</span>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#0A1628] text-[#F4D584] text-[10px] font-bold inline-flex items-center gap-1">
                    <Navigation className="w-3 h-3" />
                    <span>Cómo llegar</span>
                  </span>
                </div>
                <div>
                  <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${business.isOpen ? 'text-emerald-700' : 'text-amber-700'}`}>
                    <span className="relative flex h-2 w-2">
                      {business.isOpen && <span className="fx-live-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />}
                      <span className={`relative inline-flex rounded-full h-2 w-2 ${business.isOpen ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                    </span>
                    {business.isOpen ? 'Disponible para reservas' : 'Temporalmente en pausa'}
                  </span>
                </div>
              </section>

              {/* Selector de pestaña: Servicios vs Promociones activas (solo si hay promos vigentes) */}
              {activePromotions.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#0A1628]/[0.06] border border-[#0A1628]/8">
                  <button
                    type="button"
                    onClick={() => setHomeTab('servicios')}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer ${
                      homeTab === 'servicios'
                        ? 'bg-white text-[#0A1628] shadow-sm'
                        : 'text-[#5C6D85]'
                    }`}
                  >
                    <Calendar className="w-3 h-3" />
                    <span>Servicios</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHomeTab('promociones')}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold transition flex items-center justify-center gap-1 cursor-pointer ${
                      homeTab === 'promociones'
                        ? 'bg-white text-[#0A1628] shadow-sm'
                        : 'text-[#5C6D85]'
                    }`}
                  >
                    <Tag className="w-3 h-3 text-[#C89624]" />
                    <span>Promos ({activePromotions.length})</span>
                  </button>
                </div>
              )}

              {/* Pestaña dedicada: Promociones activas */}
              {activePromotions.length > 0 && homeTab === 'promociones' && (
                <section className="bg-white/80 backdrop-blur-xl border border-white/90 rounded-3xl p-4 shadow-sm space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-bold text-[#0A1628] uppercase tracking-wider flex items-center gap-1.5">
                      <Tag className="w-3 h-3 text-[#C89624]" />
                      <span>Promociones activas</span>
                    </h3>
                    <span className="text-[10px] font-semibold text-[#9E7312]">
                      {activePromotions.length} vigente{activePromotions.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {activePromotions.map(promo => (
                      <div
                        key={promo.id}
                        className="rounded-2xl border border-[#0A1628]/10 bg-white overflow-hidden shadow-sm"
                      >
                        {promo.mediaUrl && (
                          <div className="h-28 w-full overflow-hidden bg-slate-900">
                            {promo.mediaType === 'video' ? (
                              <video src={promo.mediaUrl} autoPlay muted loop playsInline controls={false} className="w-full h-full object-cover" />
                            ) : (
                              <img src={promo.mediaUrl} alt={promo.title} className="w-full h-full object-cover" />
                            )}
                          </div>
                        )}
                        <div className="p-3 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#0A1628] truncate">{promo.title}</p>
                            {promo.discountLabel && (
                              <span
                                className="px-2 py-0.5 rounded-full text-[9px] font-bold shrink-0"
                                style={{ backgroundColor: accentCol, color: accentTextCol }}
                              >
                                {promo.discountLabel}
                              </span>
                            )}
                          </div>
                          {promo.description && <p className="text-[10px] text-[#5C6D85] line-clamp-2">{promo.description}</p>}
                          <div className="flex items-center justify-between pt-1 border-t border-[#0A1628]/6 tabular-nums">
                            {promo.promoPrice !== null && promo.promoPrice !== undefined ? (
                              <span className="text-xs font-bold text-[#9E7312]">${promo.promoPrice.toLocaleString()} MXN</span>
                            ) : (
                              <span className="text-[10px] font-semibold text-[#9E7312]">Promoción especial</span>
                            )}
                            {promo.validUntil ? (
                              <span className="text-[9px] text-[#7D8DA3]">Vence {promo.validUntil}</span>
                            ) : (
                              <span className="text-[9px] text-emerald-700 font-semibold">Vigente</span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Servicios disponibles (1:1 con BusinessPage) */}
              {(activePromotions.length === 0 || homeTab === 'servicios') && (
                <section className="bg-white/80 backdrop-blur-xl border border-white/90 rounded-3xl p-4 shadow-sm space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-bold text-[#0A1628] uppercase tracking-wider">Servicios disponibles</h3>
                    <span className="text-[10px] text-[#5C6D85]">Toca uno para reservar</span>
                  </div>

                  {baseServices.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[#5C6D85] bg-white/75 rounded-2xl border border-dashed border-[#CBD5E1]">
                      Aún no hay servicios activos. Agrégalos desde la sección Servicios.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {baseServices.map(svc => {
                        const hasRetouches = getRetouchCount(svc.id) > 0
                        const cardEl = (
                          <div
                            className={`flex items-center gap-2.5 text-xs p-2.5 ${
                              svc.isVip
                                ? 'bg-white/95 rounded-[15.5px]'
                                : 'bg-white/75 border border-[#0A1628]/8 rounded-2xl'
                            }`}
                          >
                            {svc.mediaUrl ? (
                              svc.mediaType === 'video' ? (
                                <video src={svc.mediaUrl} autoPlay muted loop playsInline controls={false} className="w-9 h-9 rounded-xl object-cover shrink-0" />
                              ) : (
                                <img src={svc.mediaUrl} alt={svc.name} className="w-9 h-9 rounded-xl object-cover shrink-0" />
                              )
                            ) : (
                              <div
                                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                                style={{ backgroundColor: `${primaryCol}12`, color: primaryCol }}
                              >
                                {svc.isVip ? <Crown className="w-4 h-4" /> : <CategoryIcon iconKey={personality.iconKey} className="w-4 h-4" />}
                              </div>
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1 flex-wrap">
                                <span className="font-bold text-[#0A1628] truncate">{svc.name}</span>
                                {svc.isVip && (
                                  <span
                                    className="px-1.5 py-0.5 rounded-full text-[8px] font-bold"
                                    style={{ backgroundColor: accentCol, color: accentTextCol }}
                                  >
                                    VIP
                                  </span>
                                )}
                                {hasRetouches && (
                                  <span className="px-1.5 py-0.5 rounded-full text-[8px] font-semibold bg-[#0A1628]/[0.06] text-[#5C6D85]">
                                    Opciones de retoque
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-[#5C6D85] tabular-nums">{svc.durationMinutes} min</p>
                            </div>
                            <span className="font-bold text-[#0A1628] text-[11px] tabular-nums shrink-0">
                              ${svc.price.toLocaleString()} MXN
                            </span>
                          </div>
                        )
                        return svc.isVip ? (
                          <div key={svc.id} className="fx-vip-border shadow-sm">{cardEl}</div>
                        ) : (
                          <React.Fragment key={svc.id}>{cardEl}</React.Fragment>
                        )
                      })}
                    </div>
                  )}
                </section>
              )}

              {/* Nuestro equipo (mismo orden que B2C: después de Servicios) */}
              {staff.length > 0 && (
                <section className="bg-white/80 backdrop-blur-xl border border-white/90 rounded-3xl p-4 shadow-sm space-y-2.5">
                  <h3 className="text-[11px] font-bold text-[#0A1628] uppercase tracking-wider">Nuestro equipo</h3>
                  <div className="flex gap-2.5 overflow-x-auto pb-1 scrollbar-none">
                    {staff.map(sp => {
                      const st = statusConfig[sp.status] || statusConfig.disponible
                      return (
                        <div key={sp.id} className="shrink-0 bg-white/80 border border-[#0A1628]/8 rounded-2xl p-2.5 flex flex-col items-center gap-1 w-24 text-center">
                          <div className="relative">
                            {sp.avatarUrl ? (
                              <img src={sp.avatarUrl} alt={sp.name} className="w-11 h-11 rounded-full object-cover border-2 border-white shadow-sm" />
                            ) : (
                              <div
                                className="w-11 h-11 rounded-full border-2 border-white shadow-sm flex items-center justify-center text-xs font-bold"
                                style={{ backgroundColor: primaryCol, color: accentCol }}
                              >
                                {sp.name.trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('') || 'ES'}
                              </div>
                            )}
                            <span className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-white ${st.dot}`} />
                          </div>
                          <p className="text-[11px] font-bold text-[#0A1628] truncate w-full">{sp.name}</p>
                          <p className="text-[9px] text-[#5C6D85] truncate w-full">{sp.role}</p>
                          <span className={`text-[9px] font-semibold ${st.text}`}>{st.label}</span>
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              {/* CTA Principal + Footer limpio */}
              <button
                type="button"
                style={{ backgroundColor: primaryCol, color: primaryTextCol }}
                className="w-full py-3.5 rounded-2xl text-xs font-bold flex items-center justify-center gap-2 shadow-lg cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5" style={{ color: accentCol }} />
                <span>{ctaBtnText}</span>
              </button>

              <p className="text-[10px] text-[#7D8DA3] text-center pt-1">
                Elevate Node · Reservas en línea
              </p>
            </div>
          </div>

          {/* Home indicator */}
          <div className="bg-white/90 py-2 shrink-0 flex justify-center">
            <div className="w-28 h-1 bg-[#CBD5E1] rounded-full" />
          </div>
        </div>
      </div>
    </div>
  )
}
