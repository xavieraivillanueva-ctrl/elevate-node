import React, { useState, useEffect, useRef, useMemo } from 'react'
import {
  X, ChevronLeft, ChevronRight, Maximize2, Crown, Clock,
  Lock, Info, AlertTriangle, Loader2, ArrowRight, Images, Users
} from 'lucide-react'
import { CategoryIcon } from './CategoryIcon'
import type { Service, ServiceEligibility, ServiceMediaItem } from '../types'

interface ServiceExpressModalProps {
  service: Service | null
  initialZoomIndex?: number | null
  onClose: () => void
  onBookService: (svc: Service) => void
  onBookGroup?: (svc: Service) => void
  businessName: string
  primaryCol: string
  primaryTextCol: string
  accentCol: string
  accentTextCol: string
  categoryIconKey?: string
  retouchChildren: Service[]
  clientPhone: string
  onClientPhoneChange: (val: string) => void
  checkingElig: boolean
  eligibility: ServiceEligibility | null
  claimExistingSet: boolean
  onToggleClaimExistingSet: () => void
}

export function getServiceGallery(svc?: Service | null): ServiceMediaItem[] {
  if (!svc) return []
  if (Array.isArray(svc.galleryUrls) && svc.galleryUrls.length > 0) {
    return svc.galleryUrls.filter(item => item && typeof item.url === 'string' && item.url.trim().length > 0)
  }
  if (svc.mediaUrl && svc.mediaUrl.trim().length > 0) {
    return [{ url: svc.mediaUrl, mediaType: svc.mediaType === 'video' ? 'video' : 'image' }]
  }
  return []
}

export const ServiceExpressModal: React.FC<ServiceExpressModalProps> = ({
  service,
  initialZoomIndex = null,
  onClose,
  onBookService,
  onBookGroup,
  businessName,
  primaryCol,
  primaryTextCol,
  accentCol,
  accentTextCol,
  categoryIconKey = 'store',
  retouchChildren,
  clientPhone,
  onClientPhoneChange,
  checkingElig,
  eligibility,
  claimExistingSet,
  onToggleClaimExistingSet,
}) => {
  const gallery = useMemo(() => getServiceGallery(service), [service])
  const [slideIdx, setSlideIdx] = useState(0)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const carouselRef = useRef<HTMLDivElement>(null)
  const touchStartXRef = useRef<number | null>(null)

  // Lock background body scroll while express modal or lightbox is open
  useEffect(() => {
    if (!service) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [service])

  useEffect(() => {
    if (!service) {
      setLightboxOpen(false)
      setSlideIdx(0)
      return
    }
    const startIdx =
      initialZoomIndex !== null && initialZoomIndex >= 0 && initialZoomIndex < gallery.length
        ? initialZoomIndex
        : 0
    setSlideIdx(startIdx)
    setLightboxOpen(initialZoomIndex !== null && gallery.length > 0)
    window.setTimeout(() => {
      const el = carouselRef.current
      if (el && el.clientWidth > 0) {
        el.scrollTo({ left: startIdx * el.clientWidth, behavior: 'auto' })
      }
    }, 30)
  }, [service?.id, initialZoomIndex, gallery.length])

  useEffect(() => {
    if (!service) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxOpen) {
          setLightboxOpen(false)
        } else {
          onClose()
        }
      } else if (gallery.length > 1 && e.key === 'ArrowRight') {
        goToSlide(slideIdx + 1)
      } else if (gallery.length > 1 && e.key === 'ArrowLeft') {
        goToSlide(slideIdx - 1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [service, lightboxOpen, slideIdx, gallery.length, onClose])

  if (!service) return null

  const goToSlide = (next: number) => {
    if (gallery.length === 0) return
    const wrapped = ((next % gallery.length) + gallery.length) % gallery.length
    setSlideIdx(wrapped)
    const el = carouselRef.current
    if (el && el.clientWidth > 0) {
      el.scrollTo({ left: wrapped * el.clientWidth, behavior: 'smooth' })
    }
  }

  const retouch2w = retouchChildren.find(c => c.serviceKind === 'retouch_2w')
  const retouch3w = retouchChildren.find(c => c.serviceKind === 'retouch_3w')
  const hasRetouches = retouchChildren.length > 0
  const eligStatus = eligibility?.status || 'new_client'
  const isRenewalRequired = eligStatus === 'renewal_required'
  const retouchUnlocked = eligStatus === 'eligible_retouch' || claimExistingSet
  const activeMedia = gallery[slideIdx] || gallery[0]

  return (
    <>
      {/* Express Service Info Modal */}
      <div
        className="fixed inset-0 z-[75] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-label={service.name}
      >
        <div
          className="relative w-full sm:max-w-lg max-h-[92vh] bg-[#F7F8FC] rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl flex flex-col"
          onClick={e => e.stopPropagation()}
        >
          {/* Floating Close button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="absolute top-3 right-3 z-30 w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md text-white flex items-center justify-center shadow-lg transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="overflow-y-auto flex-1">
            {/* Media Hero / Multi-Model Carousel */}
            {gallery.length > 0 ? (
              <div className="relative bg-slate-950">
                <div
                  ref={carouselRef}
                  onScroll={e => {
                    const el = e.currentTarget
                    if (el.clientWidth > 0) {
                      const idx = Math.round(el.scrollLeft / el.clientWidth)
                      if (idx !== slideIdx && idx >= 0 && idx < gallery.length) {
                        setSlideIdx(idx)
                      }
                    }
                  }}
                  className="flex overflow-x-auto scrollbar-none snap-x snap-mandatory scroll-smooth"
                >
                  {gallery.map((item, idx) => (
                    <div
                      key={`${item.url}-${idx}`}
                      onClick={() => {
                        setSlideIdx(idx)
                        setLightboxOpen(true)
                      }}
                      className="snap-center shrink-0 w-full aspect-[4/3] sm:aspect-[16/11] relative bg-slate-950 cursor-zoom-in overflow-hidden"
                    >
                      {item.mediaType === 'video' ? (
                        <video
                          src={item.url}
                          autoPlay
                          muted
                          loop
                          playsInline
                          controls={false}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={item.url}
                          alt={`${service.name} - modelo ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                  ))}
                </div>

                {/* Top-left badges */}
                <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5">
                  {service.isVip && (
                    <span
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold shadow-md"
                      style={{ backgroundColor: accentCol, color: accentTextCol }}
                    >
                      <Crown className="w-3 h-3" /> VIP
                    </span>
                  )}
                  {gallery.length > 1 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-md text-white text-[10px] font-bold tabular-nums">
                      <Images className="w-3 h-3" />
                      {slideIdx + 1} / {gallery.length}
                    </span>
                  )}
                </div>

                {/* Enlarge pill */}
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  className="absolute bottom-3 right-3 z-20 px-3 py-1.5 rounded-full bg-black/60 hover:bg-black/85 backdrop-blur-md text-white text-[11px] font-semibold flex items-center gap-1.5 shadow-md transition cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Agrandar</span>
                </button>

                {/* Carousel arrows */}
                {gallery.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => goToSlide(slideIdx - 1)}
                      aria-label="Modelo anterior"
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-black/50 hover:bg-black/75 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => goToSlide(slideIdx + 1)}
                      aria-label="Siguiente modelo"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-black/50 hover:bg-black/75 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </>
                )}

                {/* Dots */}
                {gallery.length > 1 && (
                  <div className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5">
                    {gallery.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => goToSlide(idx)}
                        aria-label={`Ver modelo ${idx + 1}`}
                        className="h-1.5 rounded-full transition-all cursor-pointer"
                        style={{
                          width: idx === slideIdx ? 20 : 6,
                          backgroundColor: idx === slideIdx ? '#FFFFFF' : 'rgba(255,255,255,0.45)',
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div
                className="relative h-36 flex flex-col items-center justify-center gap-2"
                style={{
                  background: `linear-gradient(135deg, ${primaryCol}, ${primaryCol}CC)`,
                  color: primaryTextCol,
                }}
              >
                <div
                  className="w-14 h-14 rounded-2xl flex items-center justify-center shadow-lg"
                  style={{ backgroundColor: `${accentCol}28`, color: accentCol }}
                >
                  {service.isVip ? <Crown className="w-7 h-7" /> : <CategoryIcon iconKey={categoryIconKey} className="w-7 h-7" />}
                </div>
                {service.isVip && (
                  <span
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold"
                    style={{ backgroundColor: accentCol, color: accentTextCol }}
                  >
                    <Crown className="w-3 h-3" /> Servicio VIP
                  </span>
                )}
              </div>
            )}

            {/* Thumbnail strip when multiple models */}
            {gallery.length > 1 && (
              <div className="px-4 pt-3 pb-1 flex items-center gap-2 overflow-x-auto scrollbar-none bg-white border-b border-[#0A1628]/8">
                {gallery.map((item, idx) => (
                  <button
                    key={`${item.url}-thumb-${idx}`}
                    type="button"
                    onClick={() => goToSlide(idx)}
                    className={`shrink-0 w-14 h-14 rounded-xl overflow-hidden border-2 transition cursor-pointer ${
                      idx === slideIdx ? 'scale-[1.03] shadow-sm' : 'opacity-60 hover:opacity-100 border-transparent'
                    }`}
                    style={idx === slideIdx ? { borderColor: primaryCol } : undefined}
                  >
                    {item.mediaType === 'video' ? (
                      <video src={item.url} muted playsInline className="w-full h-full object-cover" />
                    ) : (
                      <img src={item.url} alt={`Miniatura ${idx + 1}`} className="w-full h-full object-cover" />
                    )}
                  </button>
                ))}
              </div>
            )}

            {/* Express Info Body */}
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#0A1628]/[0.07] text-[#5C6D85]">
                    {service.category || 'General'}
                  </span>
                  <h2 className="text-xl font-bold text-[#0A1628] leading-tight mt-1.5">
                    {service.name}
                  </h2>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <p className="text-xl font-bold text-[#0A1628]">${service.price.toLocaleString()}</p>
                  <p className="text-[11px] font-semibold text-[#9E7312]">MXN</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#5C6D85]">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-[#0A1628]/10 font-semibold text-[#0A1628] tabular-nums">
                  <Clock className="w-3.5 h-3.5" style={{ color: accentCol }} />
                  {service.durationMinutes} min
                </span>
                {gallery.length > 1 && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 font-semibold text-emerald-700">
                    <Images className="w-3.5 h-3.5" />
                    {gallery.length} modelos disponibles
                  </span>
                )}
              </div>

              {service.description && (
                <p className="text-xs sm:text-sm text-[#42526B] leading-relaxed bg-white rounded-2xl p-3.5 border border-[#0A1628]/8">
                  {service.description}
                </p>
              )}

              {/* Retouch variants section inside Express Modal */}
              {hasRetouches ? (
                <div className="space-y-3 pt-1">
                  <div className="bg-white rounded-2xl p-3.5 border border-[#0A1628]/10 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="text-[11px] font-bold text-[#0A1628]">
                        ¿Ya nos visitaste antes? (10 dígitos)
                      </label>
                      {checkingElig && (
                        <span className="text-[10px] font-medium text-[#5C6D85] flex items-center gap-1">
                          <Loader2 className="w-3 h-3 animate-spin" /> Revisando...
                        </span>
                      )}
                      {!checkingElig && eligibility && (
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          eligibility.status === 'eligible_retouch'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : eligibility.status === 'renewal_required'
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}>
                          {eligibility.status === 'eligible_retouch'
                            ? 'Retoques activos'
                            : eligibility.status === 'renewal_required'
                              ? `${eligibility.days_since_full_set}d · Renovación`
                              : 'Primera visita'}
                        </span>
                      )}
                    </div>
                    <input
                      type="tel"
                      placeholder="Teléfono celular (opcional para retoques)"
                      value={clientPhone}
                      onChange={e => onClientPhoneChange(e.target.value)}
                      className="w-full glass-input-light rounded-xl px-3 py-2 text-xs text-[#0A1628] placeholder:text-[#8E9DB3] outline-none"
                    />
                  </div>

                  {isRenewalRequired && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-[11px] text-amber-900 space-y-0.5">
                      <p className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>Renovación requerida ({eligibility?.days_since_full_set ?? 90}+ días)</span>
                      </p>
                      <p>Han pasado más de 3 meses desde tu última aplicación completa.</p>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => onBookService(service)}
                      style={isRenewalRequired ? { backgroundColor: primaryCol, color: primaryTextCol } : undefined}
                      className={`rounded-2xl border p-3 text-center flex flex-col items-center justify-between min-h-[86px] transition cursor-pointer ${
                        isRenewalRequired
                          ? 'shadow-md'
                          : 'bg-white hover:bg-[#0A1628] hover:text-white text-[#0A1628] border-[#0A1628]/15'
                      }`}
                    >
                      <span className="text-[11px] font-bold leading-tight">
                        {isRenewalRequired ? 'Renovación' : 'Aplicación nueva'}
                      </span>
                      <span className="text-base font-bold text-[#C89624] tabular-nums">
                        ${service.price.toLocaleString()}
                      </span>
                      <span className="text-[10px] opacity-75">{service.durationMinutes} min</span>
                    </button>

                    {retouch2w && (
                      <button
                        type="button"
                        disabled={!retouchUnlocked || isRenewalRequired}
                        onClick={() => retouchUnlocked && !isRenewalRequired && onBookService(retouch2w)}
                        className={`rounded-2xl border p-3 text-center flex flex-col items-center justify-between min-h-[86px] transition ${
                          retouchUnlocked && !isRenewalRequired
                            ? 'bg-white hover:bg-[#0A1628] hover:text-white text-[#0A1628] border-[#0A1628]/15 cursor-pointer'
                            : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-70'
                        }`}
                      >
                        <span className="text-[11px] font-bold leading-tight flex items-center gap-1">
                          {(!retouchUnlocked || isRenewalRequired) && <Lock className="w-3 h-3 shrink-0" />}
                          <span>Retoque 2 sem.</span>
                        </span>
                        <span className="text-base font-bold text-[#C89624] tabular-nums">
                          ${retouch2w.price.toLocaleString()}
                        </span>
                        <span className="text-[10px] opacity-75">{retouch2w.durationMinutes} min</span>
                      </button>
                    )}

                    {retouch3w && (
                      <button
                        type="button"
                        disabled={!retouchUnlocked || isRenewalRequired}
                        onClick={() => retouchUnlocked && !isRenewalRequired && onBookService(retouch3w)}
                        className={`rounded-2xl border p-3 text-center flex flex-col items-center justify-between min-h-[86px] transition ${
                          retouchUnlocked && !isRenewalRequired
                            ? 'bg-white hover:bg-[#0A1628] hover:text-white text-[#0A1628] border-[#0A1628]/15 cursor-pointer'
                            : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-70'
                        }`}
                      >
                        <span className="text-[11px] font-bold leading-tight flex items-center gap-1">
                          {(!retouchUnlocked || isRenewalRequired) && <Lock className="w-3 h-3 shrink-0" />}
                          <span>Retoque 3 sem.</span>
                        </span>
                        <span className="text-base font-bold text-[#C89624] tabular-nums">
                          ${retouch3w.price.toLocaleString()}
                        </span>
                        <span className="text-[10px] opacity-75">{retouch3w.durationMinutes} min</span>
                      </button>
                    )}
                  </div>

                  {eligStatus === 'new_client' && (
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={onToggleClaimExistingSet}
                        className="text-[11px] font-semibold text-[#0A1628] underline text-left flex items-center gap-1 cursor-pointer"
                      >
                        <Info className="w-3.5 h-3.5 text-[#C89624]" />
                        <span>
                          {claimExistingSet
                            ? 'Ocultar retoques (primera vez)'
                            : `¿Ya tienes aplicación previa con ${businessName}? Habilitar retoques`}
                        </span>
                      </button>
                      {claimExistingSet && (
                        <p className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 font-medium">
                          Sujeto a valoración al llegar (confirmamos estado y retención de tu aplicación actual).
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onBookService(service)}
                  style={{ backgroundColor: primaryCol, color: primaryTextCol }}
                  className="w-full py-3.5 rounded-2xl text-sm font-bold shadow-md flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer"
                >
                  <span>Agendar este servicio · ${service.price.toLocaleString()} MXN</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
              {onBookGroup && (
                <button
                  type="button"
                  onClick={() => onBookGroup(service)}
                  className="w-full py-2.5 rounded-xl border border-[#0A1628]/14 bg-white hover:bg-[#0A1628]/[0.04] text-[#0A1628] text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5 text-[#C89624]" />
                  <span>¿Vienen en grupo? Reservar cita de grupo</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Fullscreen Lightbox */}
      {lightboxOpen && activeMedia && (
        <div
          className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-md flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Vista ampliada"
        >
          {/* Top bar */}
          <div className="w-full max-w-4xl flex items-center justify-between gap-2 pb-3 shrink-0" onClick={e => e.stopPropagation()}>
            <div className="text-white min-w-0">
              <p className="text-xs sm:text-sm font-bold truncate">{service.name}</p>
              <p className="text-[11px] text-white/70 tabular-nums">
                {gallery.length > 1 ? `Modelo ${slideIdx + 1} de ${gallery.length}` : 'Vista ampliada'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="px-3.5 py-2 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
              <span>Cerrar</span>
            </button>
          </div>

          {/* Centered media */}
          <div
            className="relative flex-1 w-full flex items-center justify-center min-h-0"
            onClick={e => e.stopPropagation()}
            onTouchStart={e => { touchStartXRef.current = e.touches[0]?.clientX ?? null }}
            onTouchEnd={e => {
              if (gallery.length <= 1 || touchStartXRef.current === null) return
              const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current
              const dx = endX - touchStartXRef.current
              touchStartXRef.current = null
              if (Math.abs(dx) > 45) {
                goToSlide(dx < 0 ? slideIdx + 1 : slideIdx - 1)
              }
            }}
          >
            {activeMedia.mediaType === 'video' ? (
              <video
                src={activeMedia.url}
                controls
                autoPlay
                playsInline
                className="max-h-[80vh] max-w-[94vw] rounded-2xl shadow-2xl object-contain"
              />
            ) : (
              <img
                src={activeMedia.url}
                alt={`${service.name} - modelo ${slideIdx + 1}`}
                className="max-h-[80vh] max-w-[94vw] rounded-2xl shadow-2xl object-contain select-none"
              />
            )}

            {gallery.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => goToSlide(slideIdx - 1)}
                  aria-label="Anterior"
                  className="absolute left-1 sm:left-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>
                <button
                  type="button"
                  onClick={() => goToSlide(slideIdx + 1)}
                  aria-label="Siguiente"
                  className="absolute right-1 sm:right-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
              </>
            )}
          </div>

          {/* Bottom dots */}
          {gallery.length > 1 && (
            <div className="pt-3 flex items-center gap-2 shrink-0" onClick={e => e.stopPropagation()}>
              {gallery.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => goToSlide(idx)}
                  aria-label={`Ir a modelo ${idx + 1}`}
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    idx === slideIdx ? 'w-7 bg-[#D8B25A]' : 'w-2 bg-white/40 hover:bg-white/70'
                  }`}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
}
