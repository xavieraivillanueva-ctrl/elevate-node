import React, { useEffect, useMemo, useState } from 'react'
import { X, Check, Star, MessageCircle } from 'lucide-react'
import type {
  BusinessReviewItem,
  BusinessReviewsSummary,
  ReviewFilterState,
  StaffReviewRating,
} from '../types'
import {
  countMatchingReviews,
  formatRatingComma,
  getAuthorInitials,
} from '../hooks/useBusinessReviews'

interface ReviewFiltersModalProps {
  open: boolean
  onClose: () => void
  summary: BusinessReviewsSummary
  staffRatings: StaffReviewRating[]
  allReviews: BusinessReviewItem[]
  appliedFilters: ReviewFilterState
  onApply: (next: Pick<ReviewFilterState, 'ratings' | 'specialistIds' | 'onlyWithReply'>) => void
}

const STARS_DESC: Array<5 | 4 | 3 | 2 | 1> = [5, 4, 3, 2, 1]

export const ReviewFiltersModal: React.FC<ReviewFiltersModalProps> = ({
  open,
  onClose,
  summary,
  staffRatings,
  allReviews,
  appliedFilters,
  onApply,
}) => {
  const [draftRatings, setDraftRatings] = useState<number[]>(appliedFilters.ratings)
  const [draftSpecialists, setDraftSpecialists] = useState<string[]>(appliedFilters.specialistIds)
  const [draftOnlyReply, setDraftOnlyReply] = useState<boolean>(appliedFilters.onlyWithReply)

  useEffect(() => {
    if (open) {
      setDraftRatings(appliedFilters.ratings)
      setDraftSpecialists(appliedFilters.specialistIds)
      setDraftOnlyReply(appliedFilters.onlyWithReply)
    }
  }, [open, appliedFilters])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const draftCount = useMemo(
    () =>
      countMatchingReviews(allReviews, {
        ratings: draftRatings,
        specialistIds: draftSpecialists,
        onlyWithReply: draftOnlyReply,
        search: appliedFilters.search,
      }),
    [allReviews, draftRatings, draftSpecialists, draftOnlyReply, appliedFilters.search]
  )

  if (!open) return null

  const toggleRating = (star: number) => {
    setDraftRatings(prev =>
      prev.includes(star) ? prev.filter(s => s !== star) : [...prev, star]
    )
  }

  const toggleSpecialist = (id: string) => {
    setDraftSpecialists(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  const handleClearAll = () => {
    setDraftRatings([])
    setDraftSpecialists([])
    setDraftOnlyReply(false)
  }

  const handleApply = () => {
    onApply({
      ratings: draftRatings,
      specialistIds: draftSpecialists,
      onlyWithReply: draftOnlyReply,
    })
    onClose()
  }

  const maxTotal = Math.max(1, summary.totalCount)

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Filtros de reseñas"
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 pt-5 pb-3 flex items-center justify-between border-b border-[#0A1628]/6">
          <h2 className="text-xl font-bold text-[#0A1628]">Filtros</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar filtros"
            className="w-9 h-9 rounded-full hover:bg-[#0A1628]/[0.06] flex items-center justify-center text-[#0A1628] transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Valoraciones */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[#0A1628]">Valoraciones</h3>
            <div className="space-y-3">
              {STARS_DESC.map(star => {
                const count = summary.distribution[star] || 0
                const pct = summary.totalCount > 0 ? (count / maxTotal) * 100 : 0
                const checked = draftRatings.includes(star)
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => toggleRating(star)}
                    className="w-full flex items-center gap-3 group cursor-pointer text-left"
                  >
                    <span
                      className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition ${
                        checked
                          ? 'bg-[#0A1628] border-[#0A1628] text-white'
                          : 'bg-[#F4F6FA] border-[#0A1628]/15 group-hover:border-[#0A1628]/40'
                      }`}
                    >
                      {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </span>
                    <span className="w-4 text-sm font-semibold text-[#5C6D85] tabular-nums">
                      {star}
                    </span>
                    <div className="flex-1 h-2 rounded-full bg-[#ECEFF4] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#FBBF24] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-7 text-right text-sm font-medium text-[#5C6D85] tabular-nums">
                      {count}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="h-px bg-[#0A1628]/8" />

          {/* Miembros del equipo */}
          {staffRatings.length > 0 && (
            <>
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-[#0A1628]">Miembros del equipo</h3>
                <div className="flex flex-wrap gap-2.5">
                  {staffRatings.map(member => {
                    const selected = draftSpecialists.includes(member.specialistId)
                    return (
                      <button
                        key={member.specialistId}
                        type="button"
                        onClick={() => toggleSpecialist(member.specialistId)}
                        className={`inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-full border text-sm transition cursor-pointer ${
                          selected
                            ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-sm'
                            : 'bg-white text-[#0A1628] border-[#0A1628]/14 hover:border-[#0A1628]/35'
                        }`}
                      >
                        {member.avatarUrl ? (
                          <img
                            src={member.avatarUrl}
                            alt={member.name}
                            className="w-7 h-7 rounded-full object-cover object-[50%_20%] shrink-0"
                          />
                        ) : (
                          <span
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                              selected
                                ? 'bg-white/20 text-white'
                                : 'bg-indigo-100 text-indigo-700'
                            }`}
                          >
                            {getAuthorInitials(member.name)}
                          </span>
                        )}
                        <span className="font-semibold text-[13px] truncate max-w-[110px]">
                          {member.name}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[13px] font-bold tabular-nums">
                          <Star className="w-3.5 h-3.5 fill-[#FBBF24] text-[#FBBF24]" />
                          {member.reviewCount > 0 ? formatRatingComma(member.avgRating) : '—'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="h-px bg-[#0A1628]/8" />
            </>
          )}

          {/* Solo mostrar */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[#0A1628]">Solo mostrar</h3>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-[#F4F6FA] flex items-center justify-center text-[#0A1628] shrink-0">
                  <MessageCircle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#0A1628]">Respuestas</p>
                  <p className="text-xs text-[#5C6D85]">
                    Reseñas con respuesta del negocio ({summary.withReplyCount})
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draftOnlyReply}
                aria-label="Mostrar solo reseñas con respuesta del negocio"
                onClick={() => setDraftOnlyReply(v => !v)}
                className={`relative w-12 h-7 rounded-full transition-colors shrink-0 cursor-pointer ${
                  draftOnlyReply ? 'bg-[#0A1628]' : 'bg-[#DCE2EC]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
                    draftOnlyReply ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#0A1628]/8 bg-white flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={handleClearAll}
            className="text-sm font-bold text-[#0A1628] hover:opacity-70 transition cursor-pointer"
          >
            Eliminar todos
          </button>
          <button
            type="button"
            onClick={handleApply}
            className="px-6 py-3 rounded-full bg-[#0A1628] hover:bg-[#142748] text-white text-sm font-bold shadow-md transition active:scale-[0.98] cursor-pointer tabular-nums"
          >
            Mostrar {draftCount} {draftCount === 1 ? 'valoración' : 'valoraciones'}
          </button>
        </div>
      </div>
    </div>
  )
}
