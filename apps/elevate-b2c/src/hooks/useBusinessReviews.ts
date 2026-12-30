import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type {
  BusinessReviewItem,
  BusinessReviewsSummary,
  ReviewFilterState,
  ReviewSortOption,
  StaffReviewRating,
} from '../types'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const EMPTY_REVIEWS_SUMMARY: BusinessReviewsSummary = {
  averageRating: 0,
  totalCount: 0,
  distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
  withReplyCount: 0,
}

export const DEFAULT_REVIEW_FILTERS: ReviewFilterState = {
  ratings: [],
  specialistIds: [],
  onlyWithReply: false,
  search: '',
  sort: 'relevance',
}

export function formatRatingComma(val: number): string {
  const safe = Number.isFinite(val) ? val : 0
  return safe.toFixed(1).replace('.', ',')
}

export function getAuthorInitials(name?: string | null): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'CL'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase()
}

export function formatRelativeDateEs(isoDate: string): string {
  const ts = new Date(isoDate).getTime()
  if (!Number.isFinite(ts)) return 'Reciente'
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return 'Hace un momento'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return diffMin === 1 ? 'Hace 1 min' : `Hace ${diffMin} min`
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) return diffHours === 1 ? 'Hace 1 hora' : `Hace ${diffHours} horas`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) return 'Hace 1 día'
  if (diffDays < 30) return `Hace ${diffDays} días`
  const diffMonths = Math.floor(diffDays / 30)
  if (diffMonths === 1) return 'Hace 1 mes'
  if (diffMonths < 12) return `Hace ${diffMonths} meses`
  const diffYears = Math.floor(diffDays / 365)
  return diffYears === 1 ? 'Hace 1 año' : `Hace ${diffYears} años`
}

function mapReviewRow(r: any): BusinessReviewItem {
  return {
    id: String(r.id),
    authorName: String(r.author_name || 'Cliente verificado'),
    authorAvatarUrl: r.author_avatar_url || null,
    rating: Number(r.rating || 5),
    comment: r.comment || null,
    photoUrl: r.photo_url || null,
    serviceId: r.service_id || null,
    serviceName: r.service_name || null,
    specialistId: r.specialist_id || null,
    specialistName: r.specialist_name || null,
    specialistAvatarUrl: r.specialist_avatar_url || null,
    businessReply: r.business_reply || null,
    businessRepliedAt: r.business_replied_at || null,
    createdAt: String(r.created_at || new Date().toISOString()),
  }
}

function mapStaffRating(s: any): StaffReviewRating {
  return {
    specialistId: String(s.specialist_id),
    name: String(s.name || 'Especialista'),
    role: String(s.role || ''),
    avatarUrl: s.avatar_url || null,
    avgRating: Number(s.avg_rating || 0),
    reviewCount: Number(s.review_count || 0),
  }
}

function mapSummary(raw: any): BusinessReviewsSummary {
  const dist = raw?.distribution || {}
  return {
    averageRating: Number(raw?.average_rating || 0),
    totalCount: Number(raw?.total_count || 0),
    distribution: {
      5: Number(dist['5'] ?? 0),
      4: Number(dist['4'] ?? 0),
      3: Number(dist['3'] ?? 0),
      2: Number(dist['2'] ?? 0),
      1: Number(dist['1'] ?? 0),
    },
    withReplyCount: Number(raw?.with_reply_count || 0),
  }
}

export function countMatchingReviews(
  reviews: BusinessReviewItem[],
  filters: Pick<ReviewFilterState, 'ratings' | 'specialistIds' | 'onlyWithReply' | 'search'>
): number {
  const q = filters.search.trim().toLowerCase()
  return reviews.filter(r => {
    if (filters.ratings.length > 0 && !filters.ratings.includes(r.rating)) return false
    if (filters.specialistIds.length > 0 && (!r.specialistId || !filters.specialistIds.includes(r.specialistId))) return false
    if (filters.onlyWithReply && (!r.businessReply || r.businessReply.trim().length === 0)) return false
    if (q) {
      const hay = [r.comment, r.authorName, r.businessReply, r.serviceName, r.specialistName]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  }).length
}

export function useBusinessReviews(businessId?: string) {
  const [filters, setFilters] = useState<ReviewFilterState>(DEFAULT_REVIEW_FILTERS)
  const [summary, setSummary] = useState<BusinessReviewsSummary>(EMPTY_REVIEWS_SUMMARY)
  const [staffRatings, setStaffRatings] = useState<StaffReviewRating[]>([])
  const [allReviews, setAllReviews] = useState<BusinessReviewItem[]>([])
  const [reviews, setReviews] = useState<BusinessReviewItem[]>([])
  const [filteredCount, setFilteredCount] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)

  const fetchAll = useCallback(async () => {
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setAllReviews([])
      setSummary(EMPTY_REVIEWS_SUMMARY)
      setStaffRatings([])
      return
    }
    const { data, error: rpcErr } = await supabase.rpc('get_business_reviews', {
      p_business_id: businessId,
      p_ratings: null,
      p_specialist_ids: null,
      p_only_with_reply: false,
      p_search: null,
      p_sort: 'relevance',
      p_limit: 200,
      p_offset: 0,
    })
    if (!rpcErr && data) {
      setSummary(mapSummary((data as any).summary))
      setStaffRatings(Array.isArray((data as any).staff_ratings) ? (data as any).staff_ratings.map(mapStaffRating) : [])
      setAllReviews(Array.isArray((data as any).reviews) ? (data as any).reviews.map(mapReviewRow) : [])
    }
  }, [businessId])

  const fetchFiltered = useCallback(async (activeFilters: ReviewFilterState) => {
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setReviews([])
      setFilteredCount(0)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('get_business_reviews', {
        p_business_id: businessId,
        p_ratings: activeFilters.ratings.length > 0 ? activeFilters.ratings : null,
        p_specialist_ids: activeFilters.specialistIds.length > 0 ? activeFilters.specialistIds : null,
        p_only_with_reply: activeFilters.onlyWithReply,
        p_search: activeFilters.search.trim() || null,
        p_sort: activeFilters.sort,
        p_limit: 100,
        p_offset: 0,
      })
      if (rpcErr) throw rpcErr
      const payload = data as any
      setSummary(mapSummary(payload?.summary))
      setStaffRatings(Array.isArray(payload?.staff_ratings) ? payload.staff_ratings.map(mapStaffRating) : [])
      const mapped = Array.isArray(payload?.reviews) ? payload.reviews.map(mapReviewRow) : []
      setReviews(mapped)
      setFilteredCount(Number(payload?.filtered_count ?? mapped.length))
    } catch (err: any) {
      setError(err?.message || 'No pudimos cargar las reseñas.')
    } finally {
      setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    fetchAll()
  }, [fetchAll])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      fetchFiltered(filters)
    }, filters.search.trim() ? 180 : 0)
    return () => window.clearTimeout(timer)
  }, [fetchFiltered, filters])

  const updateFilters = useCallback((partial: Partial<ReviewFilterState>) => {
    setFilters(prev => ({ ...prev, ...partial }))
  }, [])

  const setSort = useCallback((sort: ReviewSortOption) => {
    setFilters(prev => ({ ...prev, sort }))
  }, [])

  const resetFilters = useCallback(() => {
    setFilters(prev => ({
      ...DEFAULT_REVIEW_FILTERS,
      sort: prev.sort,
    }))
  }, [])

  const activeFilterCount =
    filters.ratings.length +
    filters.specialistIds.length +
    (filters.onlyWithReply ? 1 : 0)

  const refetch = useCallback(async () => {
    await Promise.all([fetchAll(), fetchFiltered(filters)])
  }, [fetchAll, fetchFiltered, filters])

  return {
    summary,
    staffRatings,
    allReviews,
    reviews,
    filteredCount,
    filters,
    activeFilterCount,
    loading,
    error,
    setFilters,
    updateFilters,
    setSort,
    resetFilters,
    refetch,
  }
}
