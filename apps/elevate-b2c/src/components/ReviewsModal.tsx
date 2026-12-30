import React, { useEffect, useState } from 'react'
import {
  ArrowLeft, X, Search, SlidersHorizontal, ChevronDown,
  Star, Loader2, CornerDownRight,
} from 'lucide-react'
import type {
  BusinessReviewItem,
  BusinessReviewsSummary,
  ReviewFilterState,
  ReviewSortOption,
  StaffReviewRating,
} from '../types'
import {
  formatRatingComma,
  formatRelativeDateEs,
  getAuthorInitials,
} from '../hooks/useBusinessReviews'
import { ReviewFiltersModal } from './ReviewFiltersModal'

interface ReviewsModalProps {
  open: boolean
  onClose: () => void
  businessName: string
  summary: BusinessReviewsSummary
  staffRatings: StaffReviewRating[]
  allReviews: BusinessReviewItem[]
  reviews: BusinessReviewItem[]
  filteredCount: number
  filters: ReviewFilterState
  activeFilterCount: number
  loading: boolean
  onUpdateFilters: (partial: Partial<ReviewFilterState>) => void
  onSetSort: (sort: ReviewSortOption) => void
  onResetFilters: () => void
  fallbackRating?: number
  fallbackReviewCount?: number
}

const SORT_LABELS: Record<ReviewSortOption, string> = {
  relevance: 'Relevancia',
  recent: 'Más recientes',
  highest: 'Mayor calificación',
  lowest: 'Menor calificación',
}

const STARS_DESC: Array<5 | 4 | 3 | 2 | 1> = [5, 4, 3, 2, 1]

export const PartialStars: React.FC<{ rating: number; size?: 'sm' | 'md' }> = ({
  rating,
  size = 'md',
}) => {
  const cls = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'
  return (
    <div className="inline-flex items-center gap-0.5" aria-label={`${formatRatingComma(rating)} de 5 estrellas`}>
      {[1, 2, 3, 4, 5].map(idx => {
        const fill = Math.max(0, Math.min(1, rating - (idx - 1)))
        if (fill >= 0.85) {
          return <Star key={idx} className={`${cls} fill-[#FBBF24] text-[#FBBF24]`} />
        }
        if (fill <= 0.15) {
          return <Star key={idx} className={`${cls} text-[#FBBF24]`} />
        }
        return (
          <span key={idx} className={`relative inline-block ${cls}`}>
            <Star className={`${cls} text-[#FBBF24]`} />
            <span
              className="absolute inset-0 overflow-hidden"
              style={{ width: `${Math.round(fill * 100)}%` }}
            >
              <Star className={`${cls} fill-[#FBBF24] text-[#FBBF24]`} />
            </span>
          </span>
        )
      })}
    </div>
  )
}

export const ReviewsModal: React.FC<ReviewsModalProps> = ({
  open,
  onClose,
  businessName,
  summary,
  staffRatings,
  allReviews,
  reviews,
  filteredCount,
  filters,
  activeFilterCount,
  loading,
  onUpdateFilters,
  onSetSort,
  onResetFilters,
  fallbackRating = 0,
  fallbackReviewCount = 0,
}) => {
  const [searchOpen, setSearchOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [sortOpen, setSortOpen] = useState(false)
  const [lightboxPhoto, setLightboxPhoto] = useState<{ url: string; authorName: string; serviceName?: string | null } | null>(null)

  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !filtersOpen) {
        if (lightboxPhoto) setLightboxPhoto(null)
        else if (sortOpen) setSortOpen(false)
        else onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, filtersOpen, sortOpen, lightboxPhoto, onClose])

  if (!open) return null

  const maxTotal = Math.max(1, summary.totalCount)
  const effectiveRating = summary.totalCount > 0 ? summary.averageRating : 0
  const effectiveCount = summary.totalCount
  void fallbackRating
  void fallbackReviewCount
  const satisfactionPct = effectiveRating > 0
    ? Math.round((Math.min(5, Math.max(0, effectiveRating)) / 5) * 100)
    : null

  const handleQuickStarFilter = (star: number) => {
    const next = filters.ratings.includes(star)
      ? filters.ratings.filter(s => s !== star)
      : [...filters.ratings, star]
    onUpdateFilters({ ratings: next })
  }

  const handleFilterBySpecialist = (specialistId?: string | null) => {
    if (!specialistId) return
    if (filters.specialistIds.includes(specialistId)) return
    onUpdateFilters({ specialistIds: [...filters.specialistIds, specialistId] })
  }

  const hasAnyActiveFilter =
    activeFilterCount > 0 || filters.search.trim().length > 0

  return (
    <>
      <div
        className="fixed inset-0 z-[85] bg-white sm:bg-black/55 sm:backdrop-blur-sm flex items-center justify-center sm:p-4"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-label={`Reseñas de ${businessName}`}
      >
        <div
          className="w-full h-full sm:h-auto sm:max-h-[90vh] sm:max-w-xl bg-white sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
          onClick={e => e.stopPropagation()}
        >
          {/* Top navigation bar */}
          <div className="px-4 sm:px-6 py-3.5 flex items-center justify-between border-b border-[#0A1628]/6 shrink-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Volver"
              className="w-10 h-10 rounded-full hover:bg-[#0A1628]/[0.06] flex items-center justify-center text-[#0A1628] transition cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="text-xs font-semibold text-[#5C6D85] truncate max-w-[180px]">
              {businessName}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar reseñas"
              className="w-10 h-10 rounded-full hover:bg-[#0A1628]/[0.06] flex items-center justify-center text-[#0A1628] transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable content */}
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 pt-4 pb-8 space-y-6">
            <h1 className="text-2xl sm:text-3xl font-bold text-[#0A1628] tracking-tight">
              Reseñas
            </h1>

            {/* Summary score + horizontal bars */}
            <div className="flex items-center gap-6">
              <div className="flex flex-col items-start shrink-0">
                <span className="text-5xl font-bold text-[#0A1628] leading-none tabular-nums">
                  {effectiveRating > 0 ? formatRatingComma(effectiveRating) : '—'}
                </span>
                <div className="mt-2">
                  <PartialStars rating={effectiveRating} size="md" />
                </div>
                {satisfactionPct !== null && (
                  <span className="mt-2 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums">
                    {satisfactionPct}% de calificación
                  </span>
                )}
                <span className="text-xs font-medium text-[#5C6D85] mt-1.5 tabular-nums">
                  {effectiveCount} {effectiveCount === 1 ? 'reseña' : 'reseñas'}
                </span>
              </div>

              <div className="flex-1 space-y-1.5">
                {STARS_DESC.map(star => {
                  const count = summary.distribution[star] || 0
                  const pct = summary.totalCount > 0 ? (count / maxTotal) * 100 : 0
                  const active = filters.ratings.includes(star)
                  return (
                    <button
                      key={star}
                      type="button"
                      onClick={() => handleQuickStarFilter(star)}
                      title={`Filtrar ${star} estrellas (${count})`}
                      className="w-full flex items-center gap-2.5 cursor-pointer group"
                    >
                      <span
                        className={`w-3 text-xs font-semibold tabular-nums ${
                          active ? 'text-[#0A1628]' : 'text-[#5C6D85]'
                        }`}
                      >
                        {star}
                      </span>
                      <div className={`flex-1 h-2 rounded-full overflow-hidden ${active ? 'bg-[#0A1628]/15' : 'bg-[#ECEFF4]'}`}>
                        <div
                          className="h-full rounded-full bg-[#FBBF24] transition-all duration-300 group-hover:brightness-95"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-9 text-right text-[11px] font-semibold text-[#5C6D85] tabular-nums">
                        {Math.round(pct)}%
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Action bar: Search + Filters + Sort */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSearchOpen(v => !v)}
                    aria-label="Buscar reseñas"
                    className={`h-10 w-10 rounded-full border flex items-center justify-center transition cursor-pointer ${
                      searchOpen || filters.search.trim()
                        ? 'bg-[#0A1628] text-white border-[#0A1628]'
                        : 'bg-white text-[#0A1628] border-[#0A1628]/16 hover:border-[#0A1628]/35'
                    }`}
                  >
                    <Search className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setFiltersOpen(true)}
                    aria-label="Abrir filtros de reseñas"
                    className={`relative h-10 px-3.5 rounded-full border flex items-center gap-1.5 transition cursor-pointer ${
                      activeFilterCount > 0
                        ? 'bg-[#0A1628] text-white border-[#0A1628]'
                        : 'bg-white text-[#0A1628] border-[#0A1628]/16 hover:border-[#0A1628]/35'
                    }`}
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                    {activeFilterCount > 0 && (
                      <span className="text-xs font-bold tabular-nums">{activeFilterCount}</span>
                    )}
                  </button>
                </div>

                {/* Sort dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setSortOpen(v => !v)}
                    className="h-10 px-4 rounded-full border border-[#0A1628]/16 bg-white hover:border-[#0A1628]/35 text-sm font-semibold text-[#0A1628] flex items-center gap-2 transition cursor-pointer"
                  >
                    <span>{SORT_LABELS[filters.sort]}</span>
                    <ChevronDown className={`w-4 h-4 transition-transform ${sortOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {sortOpen && (
                    <div
                      className="absolute right-0 mt-2 w-48 rounded-2xl bg-white border border-[#0A1628]/12 shadow-xl py-1.5 z-30"
                      role="listbox"
                    >
                      {(Object.keys(SORT_LABELS) as ReviewSortOption[]).map(option => {
                        const isActive = filters.sort === option
                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => {
                              onSetSort(option)
                              setSortOpen(false)
                            }}
                            className={`w-full px-4 py-2.5 text-left text-sm transition cursor-pointer ${
                              isActive
                                ? 'bg-[#0A1628]/[0.06] font-bold text-[#0A1628]'
                                : 'text-[#42526B] hover:bg-[#F4F6FA]'
                            }`}
                          >
                            {SORT_LABELS[option]}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>

              {searchOpen && (
                <div className="relative">
                  <Search className="w-4 h-4 text-[#7D8DA3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={filters.search}
                    onChange={e => onUpdateFilters({ search: e.target.value })}
                    placeholder="Buscar por comentario, servicio o especialista..."
                    autoFocus
                    className="w-full h-11 pl-10 pr-9 rounded-full bg-[#F4F6FA] border border-[#0A1628]/12 text-sm text-[#0A1628] placeholder:text-[#7D8DA3] outline-none focus:bg-white focus:border-[#0A1628]/40"
                  />
                  {filters.search && (
                    <button
                      type="button"
                      onClick={() => onUpdateFilters({ search: '' })}
                      aria-label="Limpiar búsqueda"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7D8DA3] hover:text-[#0A1628] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}

              {/* Active filter chips */}
              {hasAnyActiveFilter && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {filters.ratings.map(star => (
                    <button
                      key={`r-${star}`}
                      type="button"
                      onClick={() => handleQuickStarFilter(star)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#0A1628]/[0.07] text-[#0A1628] text-xs font-semibold cursor-pointer hover:bg-[#0A1628]/15"
                    >
                      <span>{star} ★</span>
                      <X className="w-3 h-3" />
                    </button>
                  ))}
                  {filters.specialistIds.map(id => {
                    const member = staffRatings.find(m => m.specialistId === id)
                    return (
                      <button
                        key={`sp-${id}`}
                        type="button"
                        onClick={() =>
                          onUpdateFilters({
                            specialistIds: filters.specialistIds.filter(x => x !== id),
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-semibold cursor-pointer hover:bg-indigo-100"
                      >
                        <span>con {member?.name || 'Especialista'}</span>
                        <X className="w-3 h-3" />
                      </button>
                    )
                  })}
                  {filters.onlyWithReply && (
                    <button
                      type="button"
                      onClick={() => onUpdateFilters({ onlyWithReply: false })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold cursor-pointer hover:bg-emerald-100"
                    >
                      <span>Con respuesta</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onResetFilters}
                    className="text-xs font-bold text-[#5C6D85] hover:text-[#0A1628] underline cursor-pointer ml-1"
                  >
                    Limpiar todo
                  </button>
                  <span className="ml-auto text-[11px] font-medium text-[#7D8DA3] tabular-nums">
                    {filteredCount} resultado{filteredCount === 1 ? '' : 's'}
                  </span>
                </div>
              )}
            </div>

            {/* Reviews list */}
            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-[#5C6D85]">
                <Loader2 className="w-6 h-6 animate-spin text-[#0A1628]" />
                <span className="text-xs font-medium">Cargando reseñas...</span>
              </div>
            ) : reviews.length === 0 ? (
              <div className="py-10 text-center space-y-3 bg-[#F7F8FC] rounded-2xl border border-[#0A1628]/8 px-6">
                <Star className="w-8 h-8 text-[#CBD5E1] mx-auto" />
                <div>
                  <p className="text-sm font-bold text-[#0A1628]">
                    {hasAnyActiveFilter
                      ? 'No hay reseñas con estos filtros'
                      : 'Aún no hay reseñas públicas'}
                  </p>
                  <p className="text-xs text-[#5C6D85] mt-1">
                    {hasAnyActiveFilter
                      ? 'Prueba quitar alguno de los filtros o cambiar tu búsqueda.'
                      : 'Cuando los clientes califiquen su visita completada, aparecerán aquí.'}
                  </p>
                </div>
                {hasAnyActiveFilter && (
                  <button
                    type="button"
                    onClick={onResetFilters}
                    className="px-4 py-2 rounded-full bg-[#0A1628] text-white text-xs font-bold cursor-pointer"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#0A1628]/8">
                {reviews.map(rv => (
                  <article key={rv.id} className="py-5 first:pt-2 space-y-3">
                    <div className="flex items-center gap-3.5">
                      {rv.authorAvatarUrl ? (
                        <img
                          src={rv.authorAvatarUrl}
                          alt={rv.authorName}
                          className="w-12 h-12 rounded-full object-cover shrink-0 border border-[#0A1628]/10"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-full bg-indigo-50 text-indigo-700 flex items-center justify-center text-sm font-bold shrink-0">
                          {getAuthorInitials(rv.authorName)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-[15px] font-bold text-[#0A1628] truncate">
                          {rv.authorName}
                        </p>
                        <div className="mt-0.5">
                          <PartialStars rating={rv.rating} size="sm" />
                        </div>
                      </div>
                    </div>

                    {rv.comment && (
                      <p className="text-[15px] leading-relaxed text-[#1E293B]">
                        {rv.comment}
                      </p>
                    )}

                    {rv.photoUrl && (
                      <button
                        type="button"
                        onClick={() => setLightboxPhoto({ url: rv.photoUrl!, authorName: rv.authorName, serviceName: rv.serviceName })}
                        className="group relative inline-block rounded-2xl overflow-hidden border border-[#0A1628]/10 shadow-sm cursor-pointer hover:opacity-95 transition text-left"
                      >
                        <img
                          src={rv.photoUrl}
                          alt={`Foto de muestra de ${rv.authorName}`}
                          className="max-h-56 w-auto max-w-full object-cover block"
                          loading="lazy"
                        />
                        <span className="absolute bottom-2 left-2 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-sm text-[10px] font-semibold text-white">
                          Foto de muestra · Toca para ampliar
                        </span>
                      </button>
                    )}

                    <p className="text-xs text-[#64748B] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span>{formatRelativeDateEs(rv.createdAt)}</span>
                      {rv.serviceName && (
                        <>
                          <span>•</span>
                          <span>{rv.serviceName}</span>
                        </>
                      )}
                      {rv.specialistName && (
                        <>
                          <span>•</span>
                          <span>
                            con{' '}
                            <button
                              type="button"
                              onClick={() => handleFilterBySpecialist(rv.specialistId)}
                              className="text-indigo-600 hover:text-indigo-800 font-semibold hover:underline cursor-pointer"
                            >
                              {rv.specialistName}
                            </button>
                          </span>
                        </>
                      )}
                    </p>

                    {rv.businessReply && (
                      <div className="ml-4 pl-3.5 border-l-2 border-[#D8B25A]/70 bg-[#F8FAFC] rounded-r-xl py-2.5 pr-3 space-y-1">
                        <p className="text-[11px] font-bold text-[#0A1628] flex items-center gap-1.5">
                          <CornerDownRight className="w-3.5 h-3.5 text-[#C89624]" />
                          <span>Respuesta de {businessName}</span>
                          {rv.businessRepliedAt && (
                            <span className="font-normal text-[#7D8DA3]">
                              · {formatRelativeDateEs(rv.businessRepliedAt)}
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-[#42526B] leading-relaxed">
                          {rv.businessReply}
                        </p>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ReviewFiltersModal
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        summary={summary}
        staffRatings={staffRatings}
        allReviews={allReviews}
        appliedFilters={filters}
        onApply={next => onUpdateFilters(next)}
      />

      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-[95] bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxPhoto(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`Foto de muestra de ${lightboxPhoto.authorName}`}
        >
          <button
            type="button"
            onClick={() => setLightboxPhoto(null)}
            aria-label="Cerrar imagen"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="max-w-3xl w-full flex flex-col items-center gap-3" onClick={e => e.stopPropagation()}>
            <img
              src={lightboxPhoto.url}
              alt={`Foto de muestra de ${lightboxPhoto.authorName}`}
              className="max-w-full max-h-[82vh] object-contain rounded-2xl shadow-2xl"
            />
            <div className="text-center">
              <p className="text-sm font-bold text-white">{lightboxPhoto.authorName}</p>
              {lightboxPhoto.serviceName && (
                <p className="text-xs text-white/75 mt-0.5">{lightboxPhoto.serviceName}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
