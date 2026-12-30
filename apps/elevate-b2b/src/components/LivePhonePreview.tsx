import React, { useEffect, useMemo, useState } from 'react'
import {
  MapPin, Clock, Wifi, Battery, Crown, Calendar, Tag, Navigation,
  ChevronLeft, ChevronRight, Star, RefreshCw, ExternalLink, Smartphone, Globe, Pause,
} from 'lucide-react'
import { ElevateLogo } from './ElevateLogo'
import { CategoryIcon } from './CategoryIcon'
import { getReadableTextColor } from '../lib/uiUtils'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import type { MediaType, Promotion, ServiceKind, ServiceMediaItem } from '../types'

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
  galleryUrls?: ServiceMediaItem[]
}

export interface PreviewStaff {
  id: string
  name: string
  role: string
  avatarUrl: string
  status: 'disponible' | 'ocupado' | 'descanso'
}

export interface PreviewBusiness {
  name: string
  slug?: string
  subtitle?: string
  address: string
  city?: string | null
  schedule: string
  isOpen: boolean
  rating?: number
  reviewCount?: number
  bannerUrl?: string
  bannerMediaType?: MediaType
  logoUrl?: string
  type?: string
  primaryColor?: string
  accentColor?: string
  ctaText?: string
  retouchCyclesEnabled?: boolean
  locationVerified?: boolean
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

export interface LivePhonePreviewProps {
  personality: VerticalPersonality
  business: PreviewBusiness
  promotions?: Promotion[]
  services: PreviewService[]
  staff: PreviewStaff[]
  isDemoMode?: boolean
  activeBannerFocusId?: string | null
  compact?: boolean
  isActive?: boolean
}

const statusConfig = {
  disponible: { label: 'Disponible', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  ocupado:    { label: 'En atención', dot: 'bg-rose-500', text: 'text-rose-600' },
  descanso:   { label: 'Descanso',   dot: 'bg-amber-500', text: 'text-amber-600' },
}

const B2C_ORIGIN = 'https://elevate-b2c.vercel.app'

export const LivePhonePreview: React.FC<LivePhonePreviewProps> = ({
  personality,
  business,
  promotions = [],
  services,
  staff,
  isDemoMode = false,
  activeBannerFocusId = null,
  compact = false,
  isActive = true,
}) => {
  const [bannerIdx, setBannerIdx] = useState(0)
  const [homeTab, setHomeTab] = useState<'servicios' | 'promociones'>('servicios')
  const [previewMode, setPreviewMode] = useState<'draft' | 'real'>('draft')
  const [iframeKey, setIframeKey] = useState(0)

  const canShowRealApp = Boolean(business.slug) && !isDemoMode
  const realAppUrl = canShowRealApp ? `${B2C_ORIGIN}/${encodeURIComponent(business.slug!)}` : ''

  useEffect(() => {
    if (!canShowRealApp && previewMode === 'real') {
      setPreviewMode('draft')
    }
  }, [canShowRealApp, previewMode])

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
  const totalSlides = 1 + banners.length
  const safeSlideIdx = Math.min(bannerIdx, totalSlides - 1)

  // Auto-focus the banner the partner is currently editing or creating (offset +1 because slide 0 is Portada)
  useEffect(() => {
    if (!activeBannerFocusId || banners.length === 0) return
    const targetIdx = banners.findIndex(b => b.id === activeBannerFocusId)
    if (targetIdx >= 0) {
      setBannerIdx(targetIdx + 1)
    }
  }, [activeBannerFocusId, banners])

  const [previewCarouselPaused, setPreviewCarouselPaused] = useState(false)

  // Unified carousel timing: 10s on Portada (slide 0), 5s per flyer (slides 1..N)
  useEffect(() => {
    if (!isActive || previewMode !== 'draft' || totalSlides <= 1 || activeBannerFocusId || previewCarouselPaused) return
    const delayMs = safeSlideIdx === 0 ? 10000 : 5000
    const timer = window.setTimeout(() => {
      setBannerIdx(prev => (prev + 1) % totalSlides)
    }, delayMs)
    return () => window.clearTimeout(timer)
  }, [isActive, previewMode, safeSlideIdx, totalSlides, activeBannerFocusId, previewCarouselPaused])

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

  const activeBanner = safeSlideIdx > 0 ? banners[safeSlideIdx - 1] : undefined
  // Match B2C BusinessPage.tsx 1:1: fall back to main business bannerUrl when banner has no custom media
  const activeBannerMediaUrl = activeBanner ? (activeBanner.imageUrl || business.bannerUrl) : business.bannerUrl
  const activeBannerMediaType: MediaType | undefined = activeBanner
    ? (activeBanner.imageUrl ? (activeBanner.mediaType || 'image') : business.bannerMediaType)
    : business.bannerMediaType

  const showRatingBadge = (business.reviewCount ?? 0) > 0
  const displayRating = (business.rating ?? 5).toFixed(1).replace('.', ',')

  return (
    <div className="flex flex-col items-center gap-2.5 w-full">
      {/* Mode switcher: En vivo (borrador) vs App real */}
      <div className="w-full flex items-center justify-between gap-2 px-1">
        <div className="inline-flex items-center p-0.5 rounded-xl bg-white/[0.05] border border-white/10">
          <button
            type="button"
            onClick={() => setPreviewMode('draft')}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
              previewMode === 'draft'
                ? 'bg-[#D8B25A] text-[#0B0C10]'
                : 'text-[#9AA3B8] hover:text-white'
            }`}
          >
            <Smartphone className="w-3 h-3" />
            <span>En vivo</span>
          </button>
          {canShowRealApp && (
            <button
              type="button"
              onClick={() => setPreviewMode('real')}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition cursor-pointer ${
                previewMode === 'real'
                  ? 'bg-[#D8B25A] text-[#0B0C10]'
                  : 'text-[#9AA3B8] hover:text-white'
              }`}
            >
              <Globe className="w-3 h-3" />
              <span>App real</span>
            </button>
          )}
        </div>

        {previewMode === 'real' && canShowRealApp ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIframeKey(k => k + 1)}
              className="p-1.5 rounded-lg btn-glass text-[#C7CFDF] hover:text-white cursor-pointer"
              title="Recargar app publicada"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
            <a
              href={realAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2 py-1 rounded-lg btn-glass text-[10px] font-semibold text-[#E8C875] flex items-center gap-1"
            >
              <span>Abrir</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          </div>
        ) : (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>Tiempo real</span>
          </span>
        )}
      </div>

      {/* Phone frame */}
      <div
        className={`relative ${
          compact
            ? 'w-full max-w-[350px] h-[640px] rounded-[42px] border-[7px]'
            : 'w-[345px] sm:w-[372px] h-[660px] sm:h-[720px] rounded-[48px] border-[8px]'
        } bg-[#0B0C10] border-[#222631] shadow-[0_24px_70px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden select-none ring-1 ring-white/15`}
      >
        {previewMode === 'real' && canShowRealApp ? (
          <div className="flex-1 flex flex-col bg-white overflow-hidden">
            <div className="bg-white/95 border-b border-slate-200 px-3 py-1.5 flex items-center justify-between text-[10px] text-slate-600 shrink-0">
              <span className="truncate font-mono">{`elevate-b2c.vercel.app/${business.slug}`}</span>
              <span className="text-emerald-600 font-bold shrink-0 ml-2">Publicada</span>
            </div>
            <iframe
              key={iframeKey}
              title={`App real de ${business.name}`}
              src={`${realAppUrl}?preview_ts=${iframeKey}`}
              className="flex-1 w-full border-0 bg-[#F4F6FA]"
            />
          </div>
        ) : (
          <div
            className="flex-1 flex flex-col overflow-y-auto relative scrollbar-none"
            style={{
              backgroundColor: '#F4F6FA',
              backgroundImage:
                'radial-gradient(ellipse 80% 45% at 15% 0%, rgba(216,178,90,0.12), transparent 60%), radial-gradient(ellipse 70% 45% at 90% 15%, rgba(16,46,98,0.08), transparent 60%)',
            }}
          >
            {/* Status Bar */}
            <div className="sticky top-0 z-30 shrink-0 bg-white/85 backdrop-blur-xl pt-2 px-5 pb-1.5 flex items-center justify-between text-[#0A1628] text-[11px] font-semibold border-b border-[#0A1628]/5">
              <span>9:41</span>
              <div className="w-18 h-4 bg-[#0A1628] rounded-full mx-auto -mt-0.5 flex items-center justify-end px-2">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              </div>
              <div className="flex items-center gap-1">
                <Wifi className="w-3 h-3" />
                <span className="text-[9px] font-bold">5G</span>
                <Battery className="w-3.5 h-3.5" />
              </div>
            </div>

            {/* Header B2C Glass */}
            <header className="bg-white/80 backdrop-blur-xl px-4 py-2.5 flex items-center justify-between gap-2 border-b border-[#0A1628]/8 sticky top-7 z-20 shrink-0">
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
              <div className="flex items-center gap-1.5 shrink-0">
                {showRatingBadge && (
                  <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200/80 text-[10px] font-bold text-[#9E7312] tabular-nums">
                    <Star className="w-2.5 h-2.5 fill-[#D8B25A] text-[#D8B25A]" />
                    <span>{displayRating}</span>
                  </span>
                )}
                {business.isOpen ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Abierto
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                    Pausa
                  </span>
                )}
              </div>
            </header>

            <div className="p-3.5 space-y-3.5 pb-8">
              {/* Carrusel Unificado: Portada Principal (10s) → Flyers (5s c/u) → Portada (10s) · Toca para pausar */}
              <section className="rounded-3xl overflow-hidden shadow-md border border-white/80 bg-white">
                <div
                  className="relative cursor-pointer"
                  onClick={() => {
                    if (totalSlides > 1) setPreviewCarouselPaused(prev => !prev)
                  }}
                >
                  {totalSlides > 1 && previewCarouselPaused && (
                    <span className="absolute top-2.5 left-2.5 z-20 px-2 py-0.5 rounded-full bg-black/65 text-white text-[9px] font-semibold flex items-center gap-1">
                      <Pause className="w-2.5 h-2.5 text-[#F4D584]" /> Pausado
                    </span>
                  )}
                  {safeSlideIdx === 0 || !activeBanner ? (
                    <div
                      className="relative h-56 flex flex-col justify-end p-4 overflow-hidden"
                      style={{ backgroundColor: primaryCol, color: primaryTextCol }}
                    >
                      {business.bannerUrl && business.bannerMediaType !== 'video' && (
                        <img src={business.bannerUrl} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 pointer-events-none" />
                      )}
                      {business.bannerUrl && (
                        business.bannerMediaType === 'video' ? (
                          <video src={business.bannerUrl} autoPlay muted loop playsInline controls={false} className="absolute inset-0 w-full h-full object-contain object-center opacity-100" />
                        ) : (
                          <img src={business.bannerUrl} alt={business.name} className="absolute inset-0 w-full h-full object-contain object-center opacity-100" />
                        )
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent pointer-events-none" />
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
                          <h1 className="text-white font-bold text-lg leading-tight truncate drop-shadow-sm">{business.name || 'Nombre del negocio'}</h1>
                          <p className="text-white/90 text-[11px] mt-0.5 truncate drop-shadow-sm">{business.subtitle || personality.label}</p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {activeBannerMediaUrl && (
                        <div
                          className="relative w-full h-56 overflow-hidden flex items-center justify-center"
                          style={{ backgroundColor: primaryCol }}
                        >
                          {activeBannerMediaType !== 'video' && (
                            <img
                              src={activeBannerMediaUrl}
                              alt=""
                              aria-hidden="true"
                              className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 pointer-events-none"
                            />
                          )}
                          {activeBannerMediaType === 'video' ? (
                            <video
                              src={activeBannerMediaUrl}
                              autoPlay
                              muted
                              loop
                              playsInline
                              controls={false}
                              className="relative z-10 w-full h-full object-contain opacity-100"
                            />
                          ) : (
                            <img
                              src={activeBannerMediaUrl}
                              alt={activeBanner.title}
                              className="relative z-10 w-full h-full object-contain opacity-100"
                            />
                          )}
                        </div>
                      )}
                      {(activeBanner.tag || activeBanner.title || activeBanner.subtitle || activeBanner.price) && (
                        <div className="px-3.5 py-2.5 bg-white border-t border-[#0A1628]/8">
                          {activeBanner.tag && (
                            <span
                              className="inline-block px-2 py-0.5 text-[9px] font-bold rounded-full mb-1"
                              style={{ backgroundColor: accentCol, color: accentTextCol }}
                            >
                              {activeBanner.tag}
                            </span>
                          )}
                          {activeBanner.title && (
                            <h2 className="text-[#0A1628] font-bold text-sm leading-snug whitespace-pre-line">
                              {activeBanner.title}
                            </h2>
                          )}
                          {activeBanner.subtitle && (
                            <p className="text-[#5C6D85] text-[11px] mt-0.5">{activeBanner.subtitle}</p>
                          )}
                          {activeBanner.price && (
                            <p className="font-bold text-xs mt-0.5 tabular-nums text-[#0A1628]">
                              {activeBanner.price}
                            </p>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {totalSlides > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setBannerIdx(prev => (prev - 1 + totalSlides) % totalSlides)}
                        className="absolute left-2 top-28 -translate-y-1/2 z-20 w-6 h-6 rounded-full bg-black/45 text-white flex items-center justify-center cursor-pointer"
                        aria-label="Slide anterior"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setBannerIdx(prev => (prev + 1) % totalSlides)}
                        className="absolute right-2 top-28 -translate-y-1/2 z-20 w-6 h-6 rounded-full bg-black/45 text-white flex items-center justify-center cursor-pointer"
                        aria-label="Siguiente slide"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      <div className="flex justify-center gap-1.5 py-2 bg-white border-t border-[#0A1628]/5">
                        {Array.from({ length: totalSlides }).map((_, i) => (
                          <button
                            key={i === 0 ? 'preview-cover-dot' : (banners[i - 1]?.id || `preview-dot-${i}`)}
                            type="button"
                            onClick={() => setBannerIdx(i)}
                            className="h-1.5 rounded-full transition-all cursor-pointer"
                            style={{
                              width: i === safeSlideIdx ? 18 : 6,
                              backgroundColor: i === safeSlideIdx ? primaryCol : '#CBD5E1',
                            }}
                            aria-label={i === 0 ? 'Ver portada principal' : `Ver aviso ${i}`}
                          />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </section>

              {/* Info del negocio + Cómo llegar */}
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

              {/* Tabs Servicios / Promociones */}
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

              {/* Promociones activas */}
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

              {/* Servicios disponibles */}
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
                        const coverUrl = svc.galleryUrls?.[0]?.url || svc.mediaUrl
                        const coverType = svc.galleryUrls?.[0]?.mediaType || svc.mediaType
                        const photoCount = svc.galleryUrls?.length ?? (coverUrl ? 1 : 0)
                        const cardEl = (
                          <div
                            className={`flex items-center gap-2.5 text-xs p-2.5 ${
                              svc.isVip
                                ? 'bg-white/95 rounded-[15.5px]'
                                : 'bg-white/75 border border-[#0A1628]/8 rounded-2xl'
                            }`}
                          >
                            {coverUrl ? (
                              <div className="relative w-10 h-10 rounded-xl overflow-hidden shrink-0">
                                {coverType === 'video' ? (
                                  <video src={coverUrl} autoPlay muted loop playsInline controls={false} className="w-full h-full object-cover" />
                                ) : (
                                  <img src={coverUrl} alt={svc.name} className="w-full h-full object-cover" />
                                )}
                                {photoCount > 1 && (
                                  <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/70 text-white text-[8px] font-bold leading-tight">
                                    +{photoCount - 1}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div
                                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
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
                                    Retoques
                                  </span>
                                )}
                              </div>
                              {svc.description && (
                                <p className="text-[10px] text-[#5C6D85] truncate">{svc.description}</p>
                              )}
                              <p className="text-[10px] text-[#7D8DA3] tabular-nums">{svc.durationMinutes} min</p>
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

              {/* Nuestro equipo */}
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

              {/* CTA Principal */}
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
        )}

        {/* Home indicator */}
        <div className="bg-white/90 py-2 shrink-0 flex justify-center">
          <div className="w-28 h-1 bg-[#CBD5E1] rounded-full" />
        </div>
      </div>
    </div>
  )
}
