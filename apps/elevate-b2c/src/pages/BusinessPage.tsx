import React, { useState, useMemo, useEffect, useRef } from 'react'
import {
  ArrowLeft, MapPin, Clock, Star, ChevronLeft, ChevronRight, Check, Calendar,
  Loader2, Crown, BellRing, CreditCard, Store, AlertTriangle, Copy,
  Lock, ShieldCheck, Tag, Landmark, Upload, CheckCircle2, Info,
  Download, Settings2, LayoutGrid, List, Maximize2, Images, Users,
  SlidersHorizontal, RotateCcw, X, Camera, Gift, Pause, Play
} from 'lucide-react'
import { ElevateLogo } from '../components/ElevateLogo'
import { CategoryIcon } from '../components/CategoryIcon'
import { DirectionsButton } from '../components/DirectionsButton'
import { IOSPushGuide } from '../components/IOSPushGuide'
import { BookingCalendar } from '../components/BookingCalendar'
import { ServiceExpressModal, getServiceGallery } from '../components/ServiceExpressModal'
import { BookingModeSelector } from '../components/BookingModeSelector'
import { GroupBookingBuilder } from '../components/GroupBookingBuilder'
import { ReviewsModal, PartialStars } from '../components/ReviewsModal'
import { StudioWelcomeSplash } from '../components/StudioWelcomeSplash'
import { PromoActionModal, type PromoRewardItem } from '../components/PromoActionModal'
import { useBusinessReviews, formatRatingComma, formatRelativeDateEs, getAuthorInitials } from '../hooks/useBusinessReviews'
import { useIOSInstallState } from '../hooks/useIOSInstallState'
import { downloadAppointmentICS } from '../lib/calendarIcs'
import { compressReceiptImageIfNeeded } from '../lib/imageCompress'
import { subscribeClientWebPush } from '../lib/pushSubscription'
import { reportPaymentError } from '../lib/elevateTelemetry'
import { getReadableTextColor, translateUserError } from '../lib/uiUtils'
import {
  CATEGORIES,
  type Business,
  type GroupBookingGuestInput,
  type PaymentCaptureMode,
  type Promotion,
  type Service,
  type ServiceEligibility,
  type StaffMember,
} from '../types'
import { useBooking, type PromoApplicationPayload, type PromoVerificationPayload } from '../hooks/useBooking'
import { useLiveBusiness } from '../hooks/useLiveBusiness'
import { useAvailability, getDaySchedule, registerWaitlist } from '../hooks/useAvailability'
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase'
import { loadStripe } from '@stripe/stripe-js'
import { Elements } from '@stripe/react-stripe-js'
import { StripePaymentForm } from '../components/StripePaymentForm'

const stripeKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined
const stripePromise = stripeKey && stripeKey.startsWith('pk_') ? loadStripe(stripeKey) : null
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function makeBookingToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

type Step = 'home' | 'mode' | 'step1' | 'step2' | 'step3' | 'step4' | 'step5'
type BookingMode = 'individual' | 'group'
type PayMode = 'venue' | 'stripe' | 'spei_direct' | 'credit'

const statusConfig = {
  disponible: { label: 'Disponible', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  ocupado:    { label: 'En atención', dot: 'bg-rose-500',    text: 'text-rose-600' },
  descanso:   { label: 'Descanso',    dot: 'bg-amber-500',   text: 'text-amber-700' },
}

interface DateSlot {
  dayNumber: number
  dayName: string
  monthName: string
  fullDateStr: string
  isAvailable: boolean
}

function generateDateSlots(workingHours?: any, maxDays = 45, extraOpenDates?: Set<string>): DateSlot[] {
  const daysShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
  const slots: DateSlot[] = []
  const today = new Date()
  const count = Math.max(1, Math.min(90, maxDays || 45))

  for (let i = 0; i < count; i++) {
    const d = new Date(today)
    d.setDate(today.getDate() + i)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const fullDateStr = `${yyyy}-${mm}-${dd}`
    const daySched = getDaySchedule(fullDateStr, workingHours)

    slots.push({
      dayNumber: d.getDate(),
      dayName: i === 0 ? 'Hoy' : i === 1 ? 'Mañ' : daysShort[d.getDay()],
      monthName: months[d.getMonth()],
      fullDateStr,
      isAvailable: daySched.active || Boolean(extraOpenDates?.has(fullDateStr)),
    })
  }
  return slots
}

function formatLocation(address?: string, city?: string): string {
  const addr = (address || '').trim()
  const c = (city || '').trim()
  if (!c) return addr
  if (addr.toLowerCase().includes(c.toLowerCase())) return addr
  return `${addr} · ${c}`
}

function getStaffTerm(category?: string, verticalKey?: string): string {
  const key = (verticalKey || category || '').toLowerCase()
  if (key === 'barberia') return 'Barbero'
  if (key === 'salud') return 'Doctor'
  if (key === 'dental') return 'Odontólogo'
  if (key === 'veterinaria') return 'Veterinario'
  if (key === 'consultoria') return 'Asesor'
  if (key === 'fitness') return 'Entrenador'
  if (key === 'automotriz') return 'Técnico'
  if (key === 'spa') return 'Terapeuta'
  if (key === 'salon') return 'Estilista'
  return 'Especialista'
}

function getVenueTerm(category?: string, verticalKey?: string): string {
  const key = (verticalKey || category || '').toLowerCase()
  if (key === 'barberia') return 'la barbería'
  if (key === 'spa') return 'el spa'
  if (key === 'salon') return 'el salón'
  if (key === 'estetica' || key === 'dental' || key === 'veterinaria') return 'la clínica'
  if (key === 'salud') return 'el consultorio'
  if (key === 'consultoria') return 'el despacho'
  if (key === 'automotriz') return 'el taller'
  if (key === 'fitness') return 'el centro'
  if (key === 'lashes' || key === 'nails') return 'el estudio'
  return 'el negocio'
}

function getVenuePrepositionDel(category?: string, verticalKey?: string): string {
  const term = getVenueTerm(category, verticalKey)
  return term.startsWith('el ') ? `del ${term.slice(3)}` : `de ${term}`
}

function getVenuePrepositionAl(category?: string, verticalKey?: string): string {
  const term = getVenueTerm(category, verticalKey)
  return term.startsWith('el ') ? `al ${term.slice(3)}` : `a ${term}`
}

interface BusinessPageProps {
  businessId: string
  onBack: () => void
  tab: 'inicio' | 'citas' | 'perfil' | 'ajustes'
  onTabChange: (t: 'inicio' | 'citas' | 'perfil' | 'ajustes') => void
  onBookingFlowChange?: (inFlow: boolean) => void
  onManageAppointment?: (manageToken: string) => void
  onBackRef?: React.MutableRefObject<(() => boolean) | null>
  userId?: string
  userName: string
  userEmail?: string
  userPhone?: string
  onPhoneSaved?: (phone: string) => void
  repeatServiceId?: string | null
  onRepeatServiceConsumed?: () => void
}

const EMPTY_PLACEHOLDER_BIZ: Business = {
  id: '',
  name: '',
  category: 'general',
  slug: '',
  address: '',
  city: '',
  schedule: '',
  isOpen: false,
  rating: 0,
  reviewCount: 0,
  ctaText: 'Agendar cita',
  primaryColor: '#0A1628',
  accentColor: '#D8B25A',
  banners: [],
  services: [],
  staff: [],
}

function getInitials(name?: string | null): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'ES'
  return parts.slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('')
}

function hexLuminance(hex?: string | null): number {
  const clean = (hex || '').replace('#', '').trim()
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean
  if (!/^[0-9a-f]{6}$/i.test(full)) return 0
  const r = parseInt(full.slice(0, 2), 16) / 255
  const g = parseInt(full.slice(2, 4), 16) / 255
  const b = parseInt(full.slice(4, 6), 16) / 255
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

function pickContrastingColor(bgHex: string, preferredHex: string, fallbackHex: string): string {
  const l1 = hexLuminance(bgHex)
  const l2 = hexLuminance(preferredHex)
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  return ratio >= 4.5 ? preferredHex : fallbackHex
}

export const BusinessPage: React.FC<BusinessPageProps> = ({
  businessId,
  onBack,
  onBookingFlowChange,
  onManageAppointment,
  onBackRef,
  userId,
  userName,
  userEmail = '',
  userPhone = '',
  onPhoneSaved,
  repeatServiceId,
  onRepeatServiceConsumed,
}) => {
  const { business: liveBiz, loading: bizLoading } = useLiveBusiness(businessId)
  const biz = liveBiz || EMPTY_PLACEHOLDER_BIZ

  useEffect(() => {
    if (biz?.id && UUID_REGEX.test(biz.id)) {
      try { localStorage.setItem('elevate_last_business_id', biz.id) } catch {}
    }
  }, [biz?.id])

  const primaryCol = biz.primaryColor || '#0A1628'
  const accentCol = biz.accentColor || '#D8B25A'
  const primaryTextCol = getReadableTextColor(primaryCol)
  const accentTextCol = getReadableTextColor(accentCol)
  const accentOnPrimary = pickContrastingColor(primaryCol, accentCol, primaryTextCol)
  const isMultiStaff = biz.modules_enabled?.multi_staff === true
  const hasSingleStaff = biz.staff.length === 1 && !isMultiStaff
  const staffTerm = (biz.ui_labels?.staff_singular || '').trim() || getStaffTerm(biz.category, biz.verticalKey)
  const staffPluralLabel = (biz.ui_labels?.staff_plural || '').trim() || (
    staffTerm.toLowerCase() === 'barbero' ? 'Barberos' : `${staffTerm}s`
  )
  const catInfo = CATEGORIES.find(c => c.id === (biz.verticalKey || biz.category) || c.dbCategory === biz.category)
  const verticalKeyOrCat = (biz.verticalKey || biz.category || 'general').toLowerCase()
  const isFemaleClientVertical = verticalKeyOrCat === 'lashes' || verticalKeyOrCat === 'nails'
  const venueTerm = getVenueTerm(biz.category, biz.verticalKey)
  const venueDel = getVenuePrepositionDel(biz.category, biz.verticalKey)
  const venueAl = getVenuePrepositionAl(biz.category, biz.verticalKey)

  const [extraOpenDates, setExtraOpenDates] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    if (!biz.id || !UUID_REGEX.test(biz.id)) return
    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Monterrey',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
    let cancelled = false
    supabase
      .from('extra_open_slots')
      .select('slot_date')
      .eq('business_id', biz.id)
      .gte('slot_date', todayStr)
      .then(({ data, error }) => {
        if (cancelled || error || !Array.isArray(data)) return
        setExtraOpenDates(new Set(data.map((r: any) => String(r.slot_date))))
      })
    return () => { cancelled = true }
  }, [biz.id])

  const dateSlots = useMemo(
    () => generateDateSlots(biz.workingHours, biz.maxAdvanceBookingDays || 45, extraOpenDates),
    [biz.workingHours, biz.maxAdvanceBookingDays, extraOpenDates]
  )
  const [step, setStep] = useState<Step>('home')
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    }
  }, [step])
  const [bookingMode, setBookingMode] = useState<BookingMode>('individual')
  const [groupGuests, setGroupGuests] = useState<GroupBookingGuestInput[]>([])
  const [reviewsOpen, setReviewsOpen] = useState(false)
  const [showWelcomeSplash, setShowWelcomeSplash] = useState(false)
  const splashTriggeredForSlugRef = useRef<string | null>(null)
  const reviewsHook = useBusinessReviews(biz.id || undefined)

  useEffect(() => {
    if (bizLoading || !biz.id || !biz.slug || !UUID_REGEX.test(biz.id)) return
    if (splashTriggeredForSlugRef.current === biz.slug) return
    let alreadySeen = false
    try {
      alreadySeen = sessionStorage.getItem(`elevate_b2c_splash_seen_${biz.slug}`) === '1'
    } catch {
      alreadySeen = false
    }
    splashTriggeredForSlugRef.current = biz.slug
    if (!alreadySeen) {
      setShowWelcomeSplash(true)
      try {
        sessionStorage.setItem(`elevate_b2c_splash_seen_${biz.slug}`, '1')
      } catch {
        // ignore storage errors
      }
    }
  }, [bizLoading, biz.id, biz.slug])
  const activeSteps: readonly Step[] = bookingMode === 'group'
    ? (isMultiStaff && biz.staff.length > 0
        ? ['mode', 'step1', 'step2', 'step3', 'step4', 'step5']
        : ['mode', 'step1', 'step3', 'step4', 'step5'])
    : (hasSingleStaff
        ? ['mode', 'step1', 'step3', 'step4', 'step5']
        : ['mode', 'step1', 'step2', 'step3', 'step4', 'step5'])
  const [selectedService, setSelectedService] = useState<Service | null>(null)
  const [expandedBaseService, setExpandedBaseService] = useState<Service | null>(null)
  const [selectedStaff, setSelectedStaff] = useState<StaffMember | null>(null)
  const [anyStaffSelected, setAnyStaffSelected] = useState(false)
  const selectedStaffDisplay = selectedStaff
    ? selectedStaff.name
    : (anyStaffSelected ? `Cualquier ${staffTerm.toLowerCase()} disponible` : staffTerm)
  const [pendingManageToken, setPendingManageToken] = useState<string>(() => makeBookingToken())
  const [installPrompt, setInstallPrompt] = useState<any>(() =>
    typeof window !== 'undefined' ? (window as any).__elevateInstallPrompt || null : null
  )
  const [installHint, setInstallHint] = useState<string | null>(null)
  const [showIOSModal, setShowIOSModal] = useState(false)
  const [iosPushBusy, setIosPushBusy] = useState(false)
  const iosState = useIOSInstallState('elevate_b2c_ios_pwa_dismissed')

  useEffect(() => {
    onBookingFlowChange?.(step !== 'home')
    return () => onBookingFlowChange?.(false)
  }, [step, onBookingFlowChange])

  useEffect(() => {
    const syncPrompt = () => setInstallPrompt((window as any).__elevateInstallPrompt || null)
    const onBeforeInstall = (e: Event) => {
      e.preventDefault()
      ;(window as any).__elevateInstallPrompt = e
      setInstallPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('elevate-install-available', syncPrompt)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('elevate-install-available', syncPrompt)
    }
  }, [])
  const [selectedDateStr, setSelectedDateStr] = useState<string>(() => {
    const initial = generateDateSlots()
    return (initial.find(s => s.isAvailable) || initial[0]).fullDateStr
  })
  const [selectedTime, setSelectedTime] = useState<string | null>(null)
  const [bannerIdx, setBannerIdx] = useState(0)
  const [carouselPaused, setCarouselPaused] = useState(false)
  const [zoomBanner, setZoomBanner] = useState<{
    url: string
    title: string
    subtitle?: string
    isVideo?: boolean
    banner?: (typeof biz.banners)[number]
  } | null>(null)
  const [promoActionModal, setPromoActionModal] = useState<{
    open: boolean
    mode: 'referral' | 'loyalty'
    promotion?: Promotion | null
  } | null>(null)
  const [availableRewards, setAvailableRewards] = useState<PromoRewardItem[]>([])
  const [loyaltyProgress, setLoyaltyProgress] = useState<Array<{
    promotion_id: string
    title: string
    required_visits: number
    completed_visits: number
    cycle_progress: number
  }>>([])
  const [selectedRewardId, setSelectedRewardId] = useState<string | null>(null)
  const [selectedDirectPromoId, setSelectedDirectPromoId] = useState<string | null>(null)
  const [referralCodeInput, setReferralCodeInput] = useState('')
  const [claimedReferrerBanner, setClaimedReferrerBanner] = useState<string | null>(null)
  const [carouselLockedPaused, setCarouselLockedPaused] = useState(false)
  const isCarouselFrozen = carouselPaused || carouselLockedPaused
  const bannerScrollRef = useRef<HTMLDivElement>(null)
  const heroTotalSlides = 1 + biz.banners.length

  useEffect(() => {
    setBannerIdx(0)
    setCarouselLockedPaused(false)
    const el = bannerScrollRef.current
    if (el) el.scrollTo({ left: 0, behavior: 'auto' })
  }, [biz.id])

  const goToBanner = (nextIdx: number) => {
    if (heroTotalSlides <= 0) return
    const wrapped = ((nextIdx % heroTotalSlides) + heroTotalSlides) % heroTotalSlides
    setBannerIdx(wrapped)
    const el = bannerScrollRef.current
    if (el && el.clientWidth > 0) {
      el.scrollTo({ left: wrapped * el.clientWidth, behavior: 'smooth' })
    }
  }

  useEffect(() => {
    if (step !== 'home' || heroTotalSlides <= 1 || showWelcomeSplash || Boolean(zoomBanner) || isCarouselFrozen) return
    const delayMs = bannerIdx === 0 ? 10000 : 5000
    const timer = window.setTimeout(() => {
      goToBanner(bannerIdx + 1)
    }, delayMs)
    return () => window.clearTimeout(timer)
  }, [step, heroTotalSlides, bannerIdx, showWelcomeSplash, zoomBanner, isCarouselFrozen])

  const [homeTab, setHomeTab] = useState<'servicios' | 'promociones'>(() => {
    try {
      const saved = sessionStorage.getItem(`elevate_b2c_home_tab_${businessId}`)
      return saved === 'promociones' ? 'promociones' : 'servicios'
    } catch {
      return 'servicios'
    }
  })

  useEffect(() => {
    try {
      sessionStorage.setItem(`elevate_b2c_home_tab_${businessId}`, homeTab)
    } catch {
      // ignore storage errors
    }
  }, [businessId, homeTab])

  const [clientName, setClientName] = useState(userName || '')
  const [clientPhone, setClientPhone] = useState(() => {
    try { return userPhone || localStorage.getItem('elevate_b2c_phone') || '' } catch { return userPhone || '' }
  })
  const [clientEmail, setClientEmail] = useState(userEmail || '')
  const [quickPhoneInput, setQuickPhoneInput] = useState('')
  const [savingQuickPhone, setSavingQuickPhone] = useState(false)
  const [quickPhoneMsg, setQuickPhoneMsg] = useState<string | null>(null)
  const lastRegisteredKeyRef = useRef<string>('')

  useEffect(() => {
    const cleanIncoming = String(userPhone || '').replace(/\D/g, '')
    if (cleanIncoming.length >= 10) {
      const norm = cleanIncoming.slice(-10)
      setClientPhone(prev => (prev.replace(/\D/g, '').length >= 10 ? prev : norm))
    }
  }, [userPhone])

  useEffect(() => {
    if (!userId || !UUID_REGEX.test(biz.id)) return
    const rawDigits = clientPhone.replace(/\D/g, '')
    const clean10 = rawDigits.length >= 10 ? rawDigits.slice(-10) : ''
    const regKey = `${biz.id}:${userId}:${clean10}`
    if (lastRegisteredKeyRef.current === regKey) return
    lastRegisteredKeyRef.current = regKey
    supabase
      .rpc('register_client_for_business', {
        p_business_id: biz.id,
        p_client_name: (userName || clientName || '').trim() || null,
        p_client_phone: clean10 || null,
      })
      .then(({ data, error }) => {
        if (!error && data && (data as any).ok && (data as any).is_existing_client) {
          setStep4ExistingClient(true)
        }
      })
  }, [userId, biz.id, userName, clientName, clientPhone])

  const handleSaveQuickPhone = async (e: React.FormEvent) => {
    e.preventDefault()
    const raw = quickPhoneInput.replace(/\D/g, '')
    const clean10 = raw.length >= 10 ? raw.slice(-10) : raw
    if (clean10.length !== 10) {
      setQuickPhoneMsg('Ingresa los 10 dígitos de tu WhatsApp.')
      return
    }
    setSavingQuickPhone(true)
    setQuickPhoneMsg(null)
    try {
      setClientPhone(clean10)
      try { localStorage.setItem('elevate_b2c_phone', clean10) } catch {}
      onPhoneSaved?.(clean10)
      if (userId) {
        await supabase.auth.updateUser({ data: { phone: clean10 } }).catch(() => {})
        if (UUID_REGEX.test(biz.id)) {
          lastRegisteredKeyRef.current = `${biz.id}:${userId}:${clean10}`
          const { data } = await supabase.rpc('register_client_for_business', {
            p_business_id: biz.id,
            p_client_name: (userName || clientName || '').trim() || null,
            p_client_phone: clean10,
          })
          if (data && (data as any).ok && (data as any).is_existing_client) {
            setStep4ExistingClient(true)
          }
        }
      }
      setQuickPhoneInput('')
      setQuickPhoneMsg(`WhatsApp guardado. Tu cuenta ya quedó vinculada ${venueAl}.`)
    } catch {
      setQuickPhoneMsg('No pudimos guardar tu número, intenta de nuevo.')
    } finally {
      setSavingQuickPhone(false)
    }
  }
  const [eligibility, setEligibility] = useState<ServiceEligibility | null>(null)
  const [checkingElig, setCheckingElig] = useState(false)
  const [step4ExistingClient, setStep4ExistingClient] = useState(false)
  const [checkingStep4Client, setCheckingStep4Client] = useState(false)
  const [claimExistingSet, setClaimExistingSet] = useState(false)
  const [slotConflictMsg, setSlotConflictMsg] = useState<string | null>(null)
  const [copiedClabe, setCopiedClabe] = useState(false)
  const [copiedConcept, setCopiedConcept] = useState(false)
  const [speiFile, setSpeiFile] = useState<File | null>(null)
  const [speiPreviewUrl, setSpeiPreviewUrl] = useState<string | null>(null)
  const [speiReceiptUrl, setSpeiReceiptUrl] = useState<string | null>(null)
  const [speiBusy, setSpeiBusy] = useState(false)
  const [speiPlan, setSpeiPlan] = useState<'deposit' | 'full'>('deposit')
  const [selectedPromoIdKey, setSelectedPromoIdKey] = useState<string | null>(null)
  const [promoIdFile, setPromoIdFile] = useState<File | null>(null)
  const [promoIdPreviewUrl, setPromoIdPreviewUrl] = useState<string | null>(null)
  const [uploadedPromoIdPath, setUploadedPromoIdPath] = useState<string | null>(null)
  const [promoIdError, setPromoIdError] = useState<string | null>(null)
  const [uploadingPromoId, setUploadingPromoId] = useState(false)

  useEffect(() => {
    if (!promoIdFile) {
      setPromoIdPreviewUrl(null)
      return
    }
    const objUrl = URL.createObjectURL(promoIdFile)
    setPromoIdPreviewUrl(objUrl)
    return () => {
      URL.revokeObjectURL(objUrl)
    }
  }, [promoIdFile])

  const handleSelectPromoIdFile = async (raw: File | null) => {
    if (!raw) {
      setPromoIdFile(null)
      setUploadedPromoIdPath(null)
      return
    }
    if (!raw.type.startsWith('image/') || raw.size > 15 * 1024 * 1024) {
      setPromoIdError('Toma o sube una imagen válida de máximo 15 MB.')
      return
    }
    const processed = await compressReceiptImageIfNeeded(raw)
    if (processed.size > 8 * 1024 * 1024) {
      setPromoIdError('La imagen es demasiado pesada incluso optimizada (máximo 8 MB).')
      return
    }
    setPromoIdError(null)
    setUploadedPromoIdPath(null)
    setPromoIdFile(processed)
  }

  const resolvePromoVerificationPayload = async (): Promise<{ ok: boolean; payload?: PromoVerificationPayload }> => {
    if (!selectedPromoIdKey) return { ok: true, payload: undefined }
    const promo = idVerificationPromos.find(p => p.key === selectedPromoIdKey)
    if (!promo) return { ok: true, payload: undefined }
    if (!promoIdFile && !uploadedPromoIdPath) {
      setPromoIdError('Toma o sube una foto de tu identificación oficial para aplicar esta promoción.')
      setSlotConflictMsg('Adjunta tu identificación oficial para aplicar la promoción de cumpleaños.')
      return { ok: false }
    }
    if (!userId) {
      setPromoIdError('Inicia sesión para adjuntar tu identificación de forma privada.')
      return { ok: false }
    }
    let finalPath = uploadedPromoIdPath
    if (!finalPath && promoIdFile) {
      setUploadingPromoId(true)
      try {
        const extRaw = promoIdFile.name.split('.').pop()?.toLowerCase() || 'jpg'
        const safeExt = ['jpg', 'jpeg', 'png', 'webp'].includes(extRaw) ? extRaw : 'jpg'
        const storagePath = `${biz.id}/${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeExt}`
        const { error: upErr } = await supabase.storage
          .from('id-verifications')
          .upload(storagePath, promoIdFile, { contentType: promoIdFile.type || 'image/jpeg', upsert: false })
        if (upErr) {
          setPromoIdError('No pudimos subir tu identificación. Intenta con otra foto.')
          return { ok: false }
        }
        finalPath = storagePath
        setUploadedPromoIdPath(storagePath)
      } finally {
        setUploadingPromoId(false)
      }
    }
    if (!finalPath) {
      setPromoIdError('No pudimos validar tu archivo de identificación.')
      return { ok: false }
    }
    return {
      ok: true,
      payload: {
        promotionId: promo.promotionId,
        promoLabel: promo.label,
        idDocumentPath: finalPath,
      },
    }
  }
  const [confirmedMethodLabel, setConfirmedMethodLabel] = useState<string>('Confirmado')
  const [confirmedCreditToken] = useState<string | null>(null)

  const [showWaitlistForm, setShowWaitlistForm] = useState(false)
  const [wlName, setWlName] = useState(userName || '')
  const [wlPhone, setWlPhone] = useState('')
  const [wlSaving, setWlSaving] = useState(false)
  const [wlSuccess, setWlSuccess] = useState(false)
  const [wlError, setWlError] = useState<string | null>(null)

  const allowVenue = biz.allowPayAtVenue !== false
  const hasValidClabe = (biz.speiClabe || '').replace(/\D/g, '').length === 18
  const speiEnabled = biz.speiEnabled !== false && hasValidClabe
  const cardEnabled = biz.cardEnabled !== false && Boolean(stripePromise)
  const speiHoldMinutes = Number(biz.speiHoldMinutes ?? 60)
  const hasRequiredDeposit = Boolean(
    biz.depositType && biz.depositType !== 'none' && Number(biz.depositValue || 0) > 0
  )
  const isSelectedServiceRetouch = bookingMode === 'individual' && (
    selectedService?.serviceKind === 'retouch_2w' || selectedService?.serviceKind === 'retouch_3w'
  )
  const isVerifiedExistingClient = step4ExistingClient || Boolean(
    eligibility && (
      eligibility.is_existing_client ||
      eligibility.status === 'eligible_retouch' ||
      eligibility.status === 'renewal_required'
    )
  )
  const canBookWithoutDeposit = Boolean(
    biz.depositNewClientsOnly && (isSelectedServiceRetouch || isVerifiedExistingClient)
  )
  const allowVenueForThisBooking = canBookWithoutDeposit || (allowVenue && !hasRequiredDeposit)
  const depositMandatoryForThisBooking = hasRequiredDeposit && !canBookWithoutDeposit

  const [payMode, setPayMode] = useState<PayMode>(() => {
    if (hasRequiredDeposit || !allowVenue) {
      if (cardEnabled) return 'stripe'
      if (speiEnabled) return 'spei_direct'
      return 'stripe'
    }
    return 'venue'
  })

  useEffect(() => {
    const clean = clientPhone.replace(/\D/g, '')
    if (!biz.depositNewClientsOnly || !UUID_REGEX.test(biz.id) || (!userId && clean.length < 10)) {
      setStep4ExistingClient(false)
      setCheckingStep4Client(false)
      return
    }
    let cancelled = false
    setCheckingStep4Client(true)
    supabase
      .rpc('get_client_service_eligibility', {
        p_business_id: biz.id,
        p_client_phone: clean.length >= 10 ? clean.slice(-10) : '',
        p_base_service_id: selectedService?.parentServiceId || selectedService?.id || null,
      })
      .then(({ data, error }) => {
        if (cancelled) return
        if (!error && data) {
          const el = data as ServiceEligibility
          setStep4ExistingClient(Boolean(
            el.is_existing_client ||
            el.status === 'eligible_retouch' ||
            el.status === 'renewal_required'
          ))
        } else {
          setStep4ExistingClient(false)
        }
        setCheckingStep4Client(false)
      })
    return () => { cancelled = true }
  }, [biz.depositNewClientsOnly, biz.id, userId, clientPhone, selectedService?.id, selectedService?.parentServiceId])

  useEffect(() => {
    const effectiveCardEnabled = cardEnabled && bookingMode === 'individual'
    if (canBookWithoutDeposit) {
      setPayMode(prev => {
        if (prev === 'spei_direct' && speiEnabled) return 'spei_direct'
        if (prev === 'stripe' && effectiveCardEnabled) return 'stripe'
        return 'venue'
      })
    } else if (depositMandatoryForThisBooking || !allowVenueForThisBooking) {
      setPayMode(prev => {
        if (prev === 'spei_direct' && speiEnabled) return 'spei_direct'
        if (effectiveCardEnabled) return 'stripe'
        if (speiEnabled) return 'spei_direct'
        return bookingMode === 'group' ? 'spei_direct' : 'stripe'
      })
    } else {
      setPayMode('venue')
    }
  }, [canBookWithoutDeposit, depositMandatoryForThisBooking, allowVenueForThisBooking, cardEnabled, speiEnabled, bookingMode])

  useEffect(() => {
    if (!speiFile || !speiFile.type.startsWith('image/')) {
      setSpeiPreviewUrl(null)
      return
    }
    const objUrl = URL.createObjectURL(speiFile)
    setSpeiPreviewUrl(objUrl)
    return () => URL.revokeObjectURL(objUrl)
  }, [speiFile])

  useEffect(() => {
    const clean = clientPhone.replace(/\D/g, '')
    if (clean.length >= 7) {
      try { localStorage.setItem('elevate_b2c_phone', clean) } catch {}
    }
  }, [clientPhone])

  const activePromotions = useMemo(() => {
    const list = biz.promotions || []
    const nowMx = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Monterrey',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
    return list.filter(p => p.isActive !== false && (!p.validUntil || p.validUntil >= nowMx))
  }, [biz.promotions])

  useEffect(() => {
    if (!bizLoading && activePromotions.length === 0 && homeTab === 'promociones') {
      setHomeTab('servicios')
    }
  }, [bizLoading, activePromotions.length, homeTab])

  const retouchModuleEnabled = biz.enabledModules?.retouchCycles === true
    || (biz.enabledModules?.retouchCycles === undefined && isFemaleClientVertical)

  // Load client promo wallet (available rewards, loyalty stamps, pending referral)
  useEffect(() => {
    if (!userId || !biz.id || !UUID_REGEX.test(biz.id)) return
    let cancelled = false
    supabase
      .rpc('get_client_promo_wallet', {
        p_business_id: biz.id,
        p_client_phone: clientPhone.replace(/\D/g, '').slice(-10) || null,
      })
      .then(({ data, error }) => {
        if (cancelled || error || !data?.ok) return
        setAvailableRewards(Array.isArray(data.available_rewards) ? data.available_rewards : [])
        setLoyaltyProgress(Array.isArray(data.loyalty_progress) ? data.loyalty_progress : [])
        if (data.pending_referral?.code) {
          setReferralCodeInput(prev => prev || String(data.pending_referral.code))
          setClaimedReferrerBanner(
            `Recomendación de ${data.pending_referral.referrer_name || 'un contacto'} · Al completar tu cita sumas a su promoción.`
          )
        }
      })
    return () => { cancelled = true }
  }, [userId, biz.id, clientPhone, step])

  // Auto-claim ?ref=CODIGO saved before login redirect
  useEffect(() => {
    if (!userId || !biz.id || !UUID_REGEX.test(biz.id)) return
    let pendingRef = ''
    try {
      pendingRef = (localStorage.getItem('elevate_b2c_pending_ref_code') || '').trim().toUpperCase()
    } catch {
      return
    }
    if (!pendingRef) return
    supabase
      .rpc('claim_referral_code', {
        p_business_id: biz.id,
        p_code: pendingRef,
        p_client_phone: clientPhone.replace(/\D/g, '').slice(-10) || null,
        p_client_name: (userName || clientName || '').trim() || null,
      })
      .then(({ data, error }) => {
        try { localStorage.removeItem('elevate_b2c_pending_ref_code') } catch {}
        if (!error && data?.ok) {
          setReferralCodeInput(String(data.code || pendingRef))
          const benefit = data.friend_benefit_label ? ` (${data.friend_benefit_label})` : ''
          setClaimedReferrerBanner(
            `Recomendada por ${data.referrer_name || 'tu amiga'}${benefit} · Al completar tu cita sumas a su promoción.`
          )
        }
      })
  }, [userId, biz.id, clientPhone, userName, clientName])

  const buildPromoApplicationPayload = (): PromoApplicationPayload | undefined => {
    const cleanRef = referralCodeInput.trim().toUpperCase() || null
    const rewardId = selectedRewardId || null
    const promotionId = !rewardId ? (selectedDirectPromoId || null) : null
    if (!cleanRef && !rewardId && !promotionId) return undefined
    return {
      referralCode: cleanRef,
      rewardId,
      promotionId,
    }
  }

  const handleActivatePromo = (promo: Promotion) => {
    const pType = promo.promoType || 'discount'
    const text = `${promo.title} ${promo.description || ''}`
    if (pType === 'referral' || /recomend|referid|amiga|invita|trae/i.test(text)) {
      setPromoActionModal({ open: true, mode: 'referral', promotion: promo })
      return
    }
    if (pType === 'loyalty') {
      setPromoActionModal({ open: true, mode: 'loyalty', promotion: promo })
      return
    }
    if (!biz.isOpen) return
    if (pType === 'birthday' || promo.requiresIdVerification || /cumple|birthday|ine/i.test(text)) {
      setSelectedPromoIdKey(`promo:${promo.id}`)
      setSelectedDirectPromoId(null)
    } else {
      setSelectedDirectPromoId(promo.id)
    }
    setStep('mode')
  }

  const handleActivateCarouselBanner = (banner: (typeof biz.banners)[number], bannerIdxOffset: number) => {
    // 1. Explicit link configured by partner in B2B
    if (banner.linkedPromotionId) {
      const explicit = activePromotions.find(p => p.id === banner.linkedPromotionId)
      if (explicit) {
        handleActivatePromo(explicit)
        return
      }
    }
    // 2. Smart keyword auto-detection fallback
    const hay = `${banner.title || ''} ${banner.subtitle || ''} ${banner.tag || ''}`
    if (/recomend|referid|amiga|invita|trae/i.test(hay)) {
      const matched = activePromotions.find(p => p.promoType === 'referral' || /recomend|referid|amiga/i.test(p.title))
      setPromoActionModal({ open: true, mode: 'referral', promotion: matched || null })
      return
    }
    if (/lealtad|sellos|frecuente/i.test(hay)) {
      const matched = activePromotions.find(p => p.promoType === 'loyalty')
      if (matched) {
        setPromoActionModal({ open: true, mode: 'loyalty', promotion: matched })
        return
      }
    }
    if (/cumple|birthday|ine/i.test(hay)) {
      if (!biz.isOpen) return
      const matchedPromo = activePromotions.find(p => p.promoType === 'birthday' || p.requiresIdVerification || /cumple|birthday/i.test(p.title))
      setSelectedPromoIdKey(matchedPromo ? `promo:${matchedPromo.id}` : `banner:${bannerIdxOffset}`)
      setSelectedDirectPromoId(null)
      setStep('mode')
      return
    }
    // 3. Any matching active promo or jump straight to Promociones tab / booking
    if (activePromotions.length > 0) {
      setHomeTab('promociones')
      window.setTimeout(() => {
        document.getElementById('b2c-promociones-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 60)
    } else if (biz.isOpen) {
      setStep('mode')
    }
  }

  const idVerificationPromos = useMemo(() => {
    const items: Array<{ key: string; promotionId: string | null; label: string; subtitle: string }> = []
    for (const p of activePromotions) {
      if (p.requiresIdVerification || /cumple|birthday|ine|identificaci[oó]n/i.test(`${p.title} ${p.description || ''}`)) {
        items.push({
          key: `promo:${p.id}`,
          promotionId: p.id,
          label: p.title,
          subtitle: p.discountLabel || p.description || 'Requiere identificación oficial para validar fecha',
        })
      }
    }
    ;(biz.banners || []).forEach((b, idx) => {
      if (/cumple|birthday/i.test(`${b.title || ''} ${b.subtitle || ''} ${b.tag || ''}`)) {
        items.push({
          key: `banner:${idx}`,
          promotionId: null,
          label: b.title || 'Promoción de cumpleaños',
          subtitle: b.subtitle || 'Presenta tu identificación para validar tu fecha de cumpleaños',
        })
      }
    })
    return items
  }, [activePromotions, biz.banners])
  const hasAnyRetouches = useMemo(
    () => retouchModuleEnabled && biz.services.some(s => s.serviceKind === 'retouch_2w' || s.serviceKind === 'retouch_3w'),
    [retouchModuleEnabled, biz.services]
  )

  const baseServices = useMemo(
    () => biz.services.filter(s => !s.serviceKind || s.serviceKind === 'base' || s.serviceKind === 'renewal'),
    [biz.services]
  )

  const [selectedServiceCategory, setSelectedServiceCategory] = useState<string>('all')
  const [catalogLayout, setCatalogLayout] = useState<'grid' | 'list'>('grid')
  const [expressService, setExpressService] = useState<Service | null>(null)
  const [expressZoomIndex, setExpressZoomIndex] = useState<number | null>(null)

  const openServiceExpress = (svc: Service, zoomIdx: number | null = null) => {
    setExpressService(svc)
    setExpressZoomIndex(zoomIdx)
    if (getRetouchChildren(svc.id).length > 0) {
      setExpandedBaseService(svc)
    }
  }

  const advanceFromService = (svc: Service) => {
    setSelectedService(svc)
    if (hasSingleStaff) {
      setAnyStaffSelected(false)
      setSelectedStaff(biz.staff[0])
      setSelectedTime(null)
      setStep('step3')
    } else {
      setStep('step2')
    }
  }

  const handleBookFromExpress = (svc: Service) => {
    if (!biz.isOpen) return
    setExpressService(null)
    setExpressZoomIndex(null)
    setBookingMode('individual')
    advanceFromService(svc)
  }

  // Deep-link / 1-tap "Repetir servicio" handler (from Mis citas or return-reminder notification)
  useEffect(() => {
    if (!repeatServiceId || bizLoading || !UUID_REGEX.test(biz.id) || biz.services.length === 0) return
    const target = biz.services.find(s => s.id === repeatServiceId)
    onRepeatServiceConsumed?.()
    if (!target || !biz.isOpen) return
    if (target.parentServiceId) {
      const parent = biz.services.find(s => s.id === target.parentServiceId)
      openServiceExpress(parent || target)
    } else if (getRetouchChildren(target.id).length > 0) {
      openServiceExpress(target)
    } else {
      handleBookFromExpress(target)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repeatServiceId, bizLoading, biz.id, biz.services.length, biz.isOpen])

  // "Tu último servicio" shortcut for signed-in clients (ignores client_hidden_at so follow-up never breaks)
  const [lastCompletedVisit, setLastCompletedVisit] = useState<{
    appointmentDate: string
    serviceId: string
    serviceName: string
  } | null>(null)

  useEffect(() => {
    if (!userId || !UUID_REGEX.test(biz.id)) {
      setLastCompletedVisit(null)
      return
    }
    let cancelled = false
    supabase
      .from('appointments')
      .select('appointment_date, service_id, services ( name )')
      .eq('business_id', biz.id)
      .eq('user_id', userId)
      .eq('status', 'completada')
      .order('appointment_date', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled || error || !data || !data.service_id) {
          if (!cancelled) setLastCompletedVisit(null)
          return
        }
        setLastCompletedVisit({
          appointmentDate: data.appointment_date,
          serviceId: data.service_id,
          serviceName: (data as any).services?.name || 'Servicio',
        })
      })
    return () => { cancelled = true }
  }, [userId, biz.id])

  const lastCompletedResolved = useMemo(() => {
    if (!lastCompletedVisit || biz.services.length === 0) return null
    const rawSvc = biz.services.find(s => s.id === lastCompletedVisit.serviceId)
    if (!rawSvc) return null
    const baseOrTarget = rawSvc.parentServiceId
      ? (biz.services.find(s => s.id === rawSvc.parentServiceId) || rawSvc)
      : rawSvc
    const hasRetouches = getRetouchChildren(baseOrTarget.id).length > 0

    const mxToday = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mexico_City' })
    const [y1, m1, d1] = lastCompletedVisit.appointmentDate.split('-').map(Number)
    const [y2, m2, d2] = mxToday.split('-').map(Number)
    const daysAgo = Math.max(
      0,
      Math.round((Date.UTC(y2, (m2 || 1) - 1, d2 || 1) - Date.UTC(y1, (m1 || 1) - 1, d1 || 1)) / (1000 * 60 * 60 * 24))
    )
    const agoLabel = daysAgo === 0 ? 'Hoy' : daysAgo === 1 ? 'Ayer' : `Hace ${daysAgo} días`

    return {
      service: baseOrTarget,
      previousName: rawSvc.name || lastCompletedVisit.serviceName,
      hasRetouches,
      agoLabel,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastCompletedVisit, biz.services])

  const startGroupBooking = (preselectedService?: Service) => {
    if (!biz.isOpen) return
    const firstSvcId = preselectedService?.id || baseServices[0]?.id || biz.services[0]?.id || ''
    setExpressService(null)
    setExpressZoomIndex(null)
    setBookingMode('group')
    setSelectedTime(null)
    setSlotConflictMsg(null)
    setGroupGuests([
      { guestName: clientName.trim() || 'Tú', serviceId: firstSvcId, specialistId: null },
      { guestName: 'Invitado 2', serviceId: firstSvcId, specialistId: null },
    ])
    setStep('step1')
  }

  const serviceCategories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const svc of baseServices) {
      const cat = (svc.category || 'General').trim() || 'General'
      counts.set(cat, (counts.get(cat) || 0) + 1)
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }))
  }, [baseServices])

  useEffect(() => {
    if (selectedServiceCategory !== 'all' && !serviceCategories.some(c => c.name === selectedServiceCategory)) {
      setSelectedServiceCategory('all')
    }
  }, [biz.id, serviceCategories, selectedServiceCategory])

  const groupedBaseServices = useMemo(() => {
    const map = new Map<string, Service[]>()
    for (const svc of baseServices) {
      const cat = (svc.category || 'General').trim() || 'General'
      if (selectedServiceCategory !== 'all' && cat !== selectedServiceCategory) continue
      const list = map.get(cat) || []
      list.push(svc)
      map.set(cat, list)
    }
    return Array.from(map.entries()).map(([category, items]) => ({
      category,
      items: items.slice().sort((a, b) => a.price - b.price),
    }))
  }, [baseServices, selectedServiceCategory])

  const getRetouchChildren = (baseId: string) =>
    biz.services.filter(s => s.parentServiceId === baseId && (s.serviceKind === 'retouch_2w' || s.serviceKind === 'retouch_3w'))

  // Reset eligibility & claim toggle whenever the user opens a different base service
  useEffect(() => {
    setEligibility(null)
    setClaimExistingSet(false)
  }, [expandedBaseService?.id])

  // Advance default date when liveBiz workingHours finish loading if current default date is closed
  useEffect(() => {
    if (!liveBiz?.workingHours) return
    const current = getDaySchedule(selectedDateStr, liveBiz.workingHours)
    if (!current.active) {
      const nextOpen = dateSlots.find(s => s.isAvailable)
      if (nextOpen && nextOpen.fullDateStr !== selectedDateStr) {
        setSelectedDateStr(nextOpen.fullDateStr)
      }
    }
  }, [liveBiz?.id, liveBiz?.workingHours, dateSlots, selectedDateStr])

  useEffect(() => {
    const clean = clientPhone.replace(/\D/g, '')
    if (!hasAnyRetouches || !expandedBaseService || (!userId && clean.length < 10) || !UUID_REGEX.test(biz.id)) {
      if (!userId && clean.length < 10) setEligibility(null)
      return
    }
    let cancelled = false
    setCheckingElig(true)
    supabase
      .rpc('get_client_service_eligibility', {
        p_business_id: biz.id,
        p_client_phone: clean.length >= 10 ? clean.slice(-10) : '',
        p_base_service_id: expandedBaseService.id,
      })
      .then(({ data, error }) => {
        if (cancelled) return
        if (!error && data) {
          setEligibility(data as ServiceEligibility)
          if ((data as ServiceEligibility).status !== 'new_client') {
            setClaimExistingSet(false)
          }
        }
        setCheckingElig(false)
      })
    return () => { cancelled = true }
  }, [hasAnyRetouches, userId, clientPhone, expandedBaseService?.id, biz.id])

  const groupTotalPrice = useMemo(
    () => groupGuests.reduce((acc, g) => {
      const svc = biz.services.find(s => s.id === g.serviceId)
      return acc + (svc?.price || 0)
    }, 0),
    [groupGuests, biz.services]
  )
  const groupTotalDuration = useMemo(() => {
    if (groupGuests.length === 0) return 0
    if (isMultiStaff) {
      return Math.max(0, ...groupGuests.map(g => biz.services.find(s => s.id === g.serviceId)?.durationMinutes || 0))
    }
    return groupGuests.reduce((acc, g) => {
      const svc = biz.services.find(s => s.id === g.serviceId)
      return acc + (svc ? svc.durationMinutes + (svc.bufferMinutes ?? 10) : 0)
    }, 0)
  }, [groupGuests, biz.services, isMultiStaff])
  const fullPrice = bookingMode === 'group' ? groupTotalPrice : (selectedService?.price || 0)
  const depositAmount = useMemo(() => {
    if (!hasRequiredDeposit || fullPrice <= 0) return fullPrice
    const val = Number(biz.depositValue || 0)
    if (biz.depositType === 'fixed') return Math.min(fullPrice, Math.round(val * 100) / 100)
    if (biz.depositType === 'percent') return Math.round(fullPrice * Math.min(100, Math.max(0, val))) / 100
    return fullPrice
  }, [hasRequiredDeposit, fullPrice, biz.depositType, biz.depositValue])

  const serviceFeeAmount = useMemo(() => {
    if (payMode !== 'stripe') return 0
    if (biz.bookingFeePayer === 'business') return 0
    return Math.max(0, Math.round(Number(biz.bookingFeeAmount || 0) * 100) / 100)
  }, [payMode, biz.bookingFeeAmount, biz.bookingFeePayer])

  const totalChargeToday = Math.round(((hasRequiredDeposit ? depositAmount : fullPrice) + serviceFeeAmount) * 100) / 100
  const remainingBalance = Math.max(0, Math.round((fullPrice - depositAmount) * 100) / 100)
  const canSplitSpeiDeposit = hasRequiredDeposit && depositAmount > 0 && depositAmount < fullPrice
  const effectiveSpeiPlan: 'deposit' | 'full' = canSplitSpeiDeposit ? speiPlan : 'full'
  const speiAmountToPay = effectiveSpeiPlan === 'deposit' ? depositAmount : fullPrice
  const speiRemainingAmount = Math.max(0, Math.round((fullPrice - speiAmountToPay) * 100) / 100)
  const cancelWindowHours = biz.cancellationWindowHours ?? 24

  const selectedSlot: DateSlot = useMemo(() => {
    const existing = dateSlots.find(s => s.fullDateStr === selectedDateStr)
    if (existing) return existing
    if (/^\d{4}-\d{2}-\d{2}$/.test(selectedDateStr)) {
      const [yy, mm, dd] = selectedDateStr.split('-').map(Number)
      const d = new Date(yy, (mm || 1) - 1, dd || 1)
      const daysShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
      const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
      return {
        dayNumber: d.getDate(),
        dayName: daysShort[d.getDay()],
        monthName: months[d.getMonth()],
        fullDateStr: selectedDateStr,
        isAvailable: getDaySchedule(selectedDateStr, biz.workingHours).active,
      }
    }
    return dateSlots[0]
  }, [dateSlots, selectedDateStr, biz.workingHours])

  const captureModePreview: 'manual' | 'automatic' = useMemo(() => {
    if (!selectedSlot?.fullDateStr || !selectedTime) return 'automatic'
    const apptMs = new Date(`${selectedSlot.fullDateStr}T${selectedTime}:00-06:00`).getTime()
    const diffHours = (apptMs - Date.now()) / (1000 * 60 * 60)
    return diffHours <= 120 ? 'manual' : 'automatic'
  }, [selectedSlot?.fullDateStr, selectedTime])

  const {
    slots: timeSlots,
    loading: availLoading,
    isClosedDay,
    availableCount,
    verifySlotStillAvailable,
  } = useAvailability({
    businessId: biz.id,
    dateStr: selectedSlot?.fullDateStr,
    specialistId: (bookingMode === 'group' || anyStaffSelected) ? undefined : selectedStaff?.id,
    isMultiStaff: biz.modules_enabled?.multi_staff === true,
    workingHours: biz.workingHours,
    durationMinutes: selectedService?.durationMinutes || 45,
    bufferMinutes: selectedService?.bufferMinutes ?? 15,
    minAdvanceHours: biz.minAdvanceBookingHours ?? 2,
    groupSize: bookingMode === 'group' ? Math.max(2, groupGuests.length) : 1,
    groupTotalDurationMinutes: bookingMode === 'group' ? Math.max(30, groupTotalDuration) : undefined,
  })

  const {
    state: bookingState,
    error: bookingError,
    manageToken,
    appointmentFolio,
    clientFolio,
    groupResult,
    insertAppointment,
    insertGroupAppointment,
    reset: resetBooking2,
  } = useBooking()

  const resetBooking = () => {
    setStep('home')
    setBookingMode('individual')
    setGroupGuests([])
    setSelectedService(null)
    setExpandedBaseService(null)
    setSelectedStaff(null)
    setAnyStaffSelected(false)
    setSelectedTime(null)
    setSlotConflictMsg(null)
    setShowWaitlistForm(false)
    setWlSuccess(false)
    setWlError(null)
    setPendingManageToken(makeBookingToken())
    setInstallHint(null)
    setSpeiFile(null)
    setSpeiReceiptUrl(null)
    setSpeiPlan('deposit')
    setSelectedPromoIdKey(null)
    setPromoIdFile(null)
    setUploadedPromoIdPath(null)
    setPromoIdError(null)
    setUploadingPromoId(false)
    setSelectedRewardId(null)
    setSelectedDirectPromoId(null)
    resetBooking2()
  }

  const prevStepRef = useRef<Step>('home')
  useEffect(() => {
    const order: Record<Step, number> = { home: 0, mode: 1, step1: 2, step2: 3, step3: 4, step4: 5, step5: 6 }
    if (order[step] > order[prevStepRef.current]) {
      try {
        window.history.pushState({ elevateStep: step }, '', window.location.href)
      } catch {
        // ignore
      }
    }
    prevStepRef.current = step
  }, [step])

  useEffect(() => {
    if (!onBackRef) return
    onBackRef.current = () => {
      if (step === 'home') return false
      if (step === 'mode' || step === 'step5') {
        resetBooking()
        return true
      }
      const idx = activeSteps.indexOf(step)
      if (idx > 0) {
        setStep(activeSteps[idx - 1])
        return true
      }
      resetBooking()
      return true
    }
    return () => {
      onBackRef.current = null
    }
  })

  const handlePickVariant = (svc: Service) => {
    advanceFromService(svc)
  }

  const handleJoinWaitlist = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!wlName.trim() || !wlPhone.trim()) {
      setWlError('Ingresa tu nombre y teléfono para avisarte.')
      return
    }
    setWlSaving(true)
    setWlError(null)
    const res = await registerWaitlist({
      businessId: biz.id,
      serviceId: selectedService?.id || null,
      clientName: wlName,
      clientPhone: wlPhone,
      desiredDate: selectedSlot.fullDateStr,
    })
    setWlSaving(false)
    if (res.ok) {
      setWlSuccess(true)
    } else {
      setWlError(translateUserError(res.error, 'No se pudo registrar en lista de espera.'))
    }
  }

  const handleConfirmPayAtVenue = async () => {
    if (!selectedTime) return
    if (bookingMode === 'individual' && (!selectedService || (!selectedStaff && !anyStaffSelected))) return
    if (bookingMode === 'group' && groupGuests.length < 2) return
    if (clientName.trim().length < 2 || clientPhone.replace(/\D/g, '').length < 10) {
      setSlotConflictMsg('Por favor ingresa tu nombre completo y teléfono válido (10 dígitos).')
      return
    }
    setSlotConflictMsg(null)

    const stillFree = await verifySlotStillAvailable(selectedTime)
    if (!stillFree) {
      setSlotConflictMsg('Este horario acaba de ser apartado. Elige otro disponible.')
      setSelectedTime(null)
      setStep('step3')
      return
    }

    const promoRes = await resolvePromoVerificationPayload()
    if (!promoRes.ok) return
    const promoApp = buildPromoApplicationPayload()

    if (bookingMode === 'group') {
      const res = await insertGroupAppointment({
        businessId: biz.id,
        organizerName: clientName,
        organizerPhone: clientPhone,
        organizerEmail: clientEmail,
        appointmentDate: selectedSlot.fullDateStr,
        timeSlot: selectedTime,
        paymentMode: 'venue',
        guests: groupGuests,
        promoVerification: promoRes.payload,
        promoApplication: promoApp,
      })
      if (res) {
        setConfirmedMethodLabel(`Cita de grupo (${res.groupSize}) · Pago al asistir`)
        setStep('step5')
      }
      return
    }

    const token = await insertAppointment({
      businessId: biz.id,
      businessSlug: biz.slug,
      serviceId: selectedService!.id,
      specialistId: anyStaffSelected ? null : (selectedStaff?.id || null),
      clientId: userId,
      clientName,
      clientPhone,
      clientEmail,
      appointmentDate: selectedSlot.fullDateStr,
      timeSlot: selectedTime,
      totalPrice: selectedService!.price,
      depositPaidAmount: 0,
      serviceFeeAmount: 0,
      remainingBalance: selectedService!.price,
      paymentStatus: 'en_local',
      promoVerification: promoRes.payload,
      promoApplication: promoApp,
    })
    if (token) {
      setConfirmedMethodLabel('Pago al asistir')
      setStep('step5')
    }
  }

  const handleConfirmSpeiDirect = async () => {
    if (!selectedTime) return
    if (bookingMode === 'individual' && (!selectedService || (!selectedStaff && !anyStaffSelected))) return
    if (bookingMode === 'group' && groupGuests.length < 2) return
    if (clientName.trim().length < 2 || clientPhone.replace(/\D/g, '').length < 10) {
      setSlotConflictMsg('Por favor ingresa tu nombre completo y teléfono válido (10 dígitos).')
      return
    }
    setSpeiBusy(true)
    setSlotConflictMsg(null)
    try {
      const stillFree = await verifySlotStillAvailable(selectedTime)
      if (!stillFree) {
        setSlotConflictMsg('Este horario acaba de ser apartado. Elige otro disponible.')
        setSelectedTime(null)
        setStep('step3')
        return
      }

      let uploadedReceiptUrl = speiReceiptUrl
      // Only upload if user selected a file AND we haven't already uploaded this exact attempt
      if (speiFile && !uploadedReceiptUrl && UUID_REGEX.test(biz.id)) {
        const ext = speiFile.name.split('.').pop()?.toLowerCase() || 'jpg'
        const path = `spei-receipts/${biz.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
        const { error: upErr } = await supabase.storage
          .from('elevate-media')
          .upload(path, speiFile, { contentType: speiFile.type || 'image/jpeg', upsert: false })
        if (upErr) {
          reportPaymentError({
            stage: 'spei_receipt_upload',
            paymentMethod: 'spei_direct',
            amount: speiAmountToPay,
            businessId: biz.id,
            businessName: biz.name,
            errorMessage: upErr.message || 'Storage upload error',
            errorCode: (upErr as any)?.statusCode ? String((upErr as any).statusCode) : null,
          })
          throw new Error('No se pudo subir el comprobante. Intenta con otra imagen.')
        }
        const { data: pub } = supabase.storage.from('elevate-media').getPublicUrl(path)
        uploadedReceiptUrl = pub.publicUrl
        setSpeiReceiptUrl(uploadedReceiptUrl)
      }

      try {
        const cleanDigits = clientPhone.replace(/\D/g, '')
        localStorage.setItem('elevate_b2c_phone', cleanDigits.length >= 10 ? cleanDigits.slice(-10) : cleanDigits)
      } catch {
        // ignore storage errors
      }

      const promoRes = await resolvePromoVerificationPayload()
      if (!promoRes.ok) return
      const promoApp = buildPromoApplicationPayload()

      if (bookingMode === 'group') {
        const res = await insertGroupAppointment({
          businessId: biz.id,
          organizerName: clientName,
          organizerPhone: clientPhone,
          organizerEmail: clientEmail,
          appointmentDate: selectedSlot.fullDateStr,
          timeSlot: selectedTime,
          paymentMode: 'spei_direct',
          guests: groupGuests,
          speiOption: effectiveSpeiPlan,
          speiReceiptUrl: uploadedReceiptUrl,
          promoVerification: promoRes.payload,
          promoApplication: promoApp,
        })
        if (res) {
          setConfirmedMethodLabel(
            uploadedReceiptUrl
              ? `Grupo (${res.groupSize}) · SPEI enviado · En validación`
              : `Grupo (${res.groupSize}) · Apartado SPEI (${speiHoldMinutes} min)`
          )
          setStep('step5')
        }
        return
      }

      const holdExpires = new Date(
        Date.now() + (uploadedReceiptUrl ? 24 * 60 : speiHoldMinutes) * 60 * 1000
      ).toISOString()
      const token = await insertAppointment({
        businessId: biz.id,
        businessSlug: biz.slug,
        serviceId: selectedService!.id,
        specialistId: anyStaffSelected ? null : (selectedStaff?.id || null),
        clientId: userId,
        clientName,
        clientPhone,
        clientEmail,
        appointmentDate: selectedSlot.fullDateStr,
        timeSlot: selectedTime,
        totalPrice: selectedService!.price,
        depositPaidAmount: speiAmountToPay,
        serviceFeeAmount: 0,
        remainingBalance: speiRemainingAmount,
        paymentMethod: 'spei_direct',
        paymentCaptureMode: 'none',
        speiPaymentOption: effectiveSpeiPlan,
        paymentStatus: 'pending_spei',
        speiReceiptUrl: uploadedReceiptUrl,
        speiHoldExpiresAt: holdExpires,
        promoVerification: promoRes.payload,
        promoApplication: promoApp,
      })

      if (token) {
        setConfirmedMethodLabel(
          uploadedReceiptUrl
            ? (effectiveSpeiPlan === 'deposit'
                ? 'Anticipo SPEI enviado · En validación'
                : 'Pago completo SPEI enviado · En validación')
            : `Apartado temporal SPEI (${speiHoldMinutes} min para subir comprobante)`
        )
        setStep('step5')
      }
    } catch (err: any) {
      reportPaymentError({
        stage: 'spei_booking_submit',
        paymentMethod: 'spei_direct',
        amount: speiAmountToPay,
        businessId: biz.id,
        businessName: biz.name,
        errorMessage: err?.message || 'Error apartando cita SPEI',
      })
      setSlotConflictMsg(translateUserError(err?.message, 'No pudimos apartar tu cita por transferencia.'))
    } finally {
      setSpeiBusy(false)
    }
  }

  const handleCopyClabe = async () => {
    const clabe = biz.speiClabe || ''
    if (!clabe) return
    try {
      await navigator.clipboard.writeText(clabe)
      setCopiedClabe(true)
      setTimeout(() => setCopiedClabe(false), 2500)
    } catch {
      window.prompt('Copia la CLABE interbancaria:', clabe)
    }
  }

  const handleCopyConcept = async () => {
    const concept = clientName.trim()
    if (!concept) return
    try {
      await navigator.clipboard.writeText(concept)
      setCopiedConcept(true)
      setTimeout(() => setCopiedConcept(false), 2500)
    } catch {
      window.prompt('Copia el concepto de transferencia:', concept)
    }
  }

  const handleInstallAppFromReceipt = async () => {
    if (iosState.needsIOSInstallForPush) {
      setShowIOSModal(true)
      return
    }
    const deferred = installPrompt || (window as any).__elevateInstallPrompt
    if (deferred) {
      deferred.prompt()
      await deferred.userChoice
      ;(window as any).__elevateInstallPrompt = null
      setInstallPrompt(null)
      setInstallHint(null)
    } else {
      setInstallHint('En Chrome/Edge toca el menú (⋮) → "Instalar aplicación". En iPhone Safari toca Compartir → "Agregar a inicio".')
    }
  }

  const handleEnablePushPostBooking = async () => {
    setIosPushBusy(true)
    const res = await subscribeClientWebPush(userId)
    setIosPushBusy(false)
    setInstallHint(res.message)
    iosState.refreshPermission()
  }

  const handleGoogleLoginPostBooking = async () => {
    try {
      await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.href },
      })
    } catch {
      // ignore
    }
  }

  /* ── LOADING / NOT FOUND (SIN FLASH NI FALLBACK HARDCODEADO) ── */
  if (bizLoading && !liveBiz) {
    return (
      <div className="min-h-screen pearl-bg flex flex-col items-center justify-center p-6 text-center">
        <Loader2 className="w-8 h-8 animate-spin text-[#0A1628] mb-3" />
        <p className="text-sm font-semibold text-[#0A1628]">Cargando negocio...</p>
        <p className="text-xs text-[#5C6D85] mt-1">Consultando servicios y disponibilidad real</p>
      </div>
    )
  }

  if (!liveBiz) {
    return (
      <div className="min-h-screen pearl-bg flex flex-col items-center justify-center p-6">
        <div className="glass-card-light rounded-3xl p-8 max-w-sm w-full text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#0A1628]/[0.06] text-[#0A1628] flex items-center justify-center mx-auto">
            <Store className="w-7 h-7" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-[#0A1628]">Negocio no encontrado</h2>
            <p className="text-xs text-[#5C6D85] mt-1">
              Este enlace no corresponde a un negocio activo o fue pausado temporalmente.
            </p>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="btn-cta w-full py-3 rounded-xl text-sm cursor-pointer"
          >
            Explorar negocios disponibles
          </button>
        </div>
      </div>
    )
  }

  /* ── BOOKING FLOW ───────────────────────────────── */
  const renderServiceGridCard = (svc: Service, keyPrefix: string) => {
    const gallery = getServiceGallery(svc)
    const cover = gallery[0]
    const hasRetouches = getRetouchChildren(svc.id).length > 0
    const tileEl = (
      <div
        onClick={() => openServiceExpress(svc, null)}
        className={`group overflow-hidden cursor-pointer flex flex-col h-full transition active:scale-[0.98] ${
          svc.isVip
            ? 'bg-white rounded-[15.5px]'
            : 'bg-white/90 hover:bg-white border border-[#0A1628]/10 hover:border-[#0A1628]/30 rounded-2xl shadow-sm'
        }`}
      >
        <div className="relative aspect-[4/5] w-full overflow-hidden bg-[#0A1628]/[0.05]">
          {cover ? (
            cover.mediaType === 'video' ? (
              <video
                src={cover.url}
                autoPlay
                muted
                loop
                playsInline
                controls={false}
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
            ) : (
              <img
                src={cover.url}
                alt={svc.name}
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
            )
          ) : (
            <div
              className="w-full h-full flex flex-col items-center justify-center gap-2 p-3 text-center"
              style={{
                background: `linear-gradient(145deg, ${primaryCol}18, ${accentCol}22)`,
                color: primaryCol,
              }}
            >
              <div
                className="w-11 h-11 rounded-2xl flex items-center justify-center shadow-sm"
                style={{ backgroundColor: 'rgba(255,255,255,0.85)', color: svc.isVip ? accentCol : primaryCol }}
              >
                {svc.isVip ? <Crown className="w-5 h-5" /> : <CategoryIcon iconKey={catInfo?.iconKey || 'store'} className="w-5 h-5" />}
              </div>
              <span className="text-[10px] font-semibold opacity-65">Ver detalle</span>
            </div>
          )}

          {/* Top-left badges */}
          <div className="absolute top-2 left-2 flex flex-col gap-1 items-start">
            {svc.isVip && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold shadow-sm"
                style={{ backgroundColor: accentCol, color: accentTextCol }}
              >
                <Crown className="w-2.5 h-2.5" /> VIP
              </span>
            )}
            {gallery.length > 1 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-sm text-white text-[9px] font-bold tabular-nums">
                <Images className="w-2.5 h-2.5" /> {gallery.length}
              </span>
            )}
          </div>

          {/* Enlarge button */}
          {cover && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                openServiceExpress(svc, 0)
              }}
              aria-label={`Agrandar foto de ${svc.name}`}
              title="Agrandar foto"
              className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-sm text-white flex items-center justify-center transition cursor-pointer shadow-sm"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="p-2.5 sm:p-3 flex flex-col justify-between flex-1 gap-1.5">
          <div>
            <p className="text-xs sm:text-[13px] font-bold text-[#0A1628] leading-snug line-clamp-2">
              {svc.name}
            </p>
            {hasRetouches && (
              <span className="inline-block mt-1 px-1.5 py-0.5 rounded-md text-[9px] font-semibold bg-[#0A1628]/[0.06] text-[#5C6D85]">
                Con retoques
              </span>
            )}
          </div>
          <div className="flex items-end justify-between gap-1 pt-1 border-t border-[#0A1628]/6 tabular-nums">
            <span className="text-sm font-bold text-[#0A1628]">${svc.price.toLocaleString()}</span>
            <span className="text-[10px] font-medium text-[#7D8DA3]">{svc.durationMinutes} min</span>
          </div>
        </div>
      </div>
    )
    return svc.isVip ? (
      <div key={`${keyPrefix}-${svc.id}`} className="fx-vip-border shadow-sm h-full">{tileEl}</div>
    ) : (
      <React.Fragment key={`${keyPrefix}-${svc.id}`}>{tileEl}</React.Fragment>
    )
  }

  const expressModalEl = (
    <ServiceExpressModal
      service={expressService}
      initialZoomIndex={expressZoomIndex}
      onClose={() => {
        setExpressService(null)
        setExpressZoomIndex(null)
      }}
      onBookService={handleBookFromExpress}
      onBookGroup={biz.isOpen ? startGroupBooking : undefined}
      businessName={biz.name}
      primaryCol={primaryCol}
      primaryTextCol={primaryTextCol}
      accentCol={accentCol}
      accentTextCol={accentTextCol}
      categoryIconKey={catInfo?.iconKey || 'store'}
      retouchChildren={expressService ? getRetouchChildren(expressService.id) : []}
      clientPhone={clientPhone}
      onClientPhoneChange={setClientPhone}
      checkingElig={checkingElig}
      eligibility={eligibility}
      claimExistingSet={claimExistingSet}
      onToggleClaimExistingSet={() => setClaimExistingSet(v => !v)}
    />
  )

  const reviewsModalEl = (
    <ReviewsModal
      open={reviewsOpen}
      onClose={() => setReviewsOpen(false)}
      businessName={biz.name}
      summary={reviewsHook.summary}
      staffRatings={reviewsHook.staffRatings}
      allReviews={reviewsHook.allReviews}
      reviews={reviewsHook.reviews}
      filteredCount={reviewsHook.filteredCount}
      filters={reviewsHook.filters}
      activeFilterCount={reviewsHook.activeFilterCount}
      loading={reviewsHook.loading}
      onUpdateFilters={reviewsHook.updateFilters}
      onSetSort={reviewsHook.setSort}
      onResetFilters={reviewsHook.resetFilters}
      fallbackRating={biz.rating}
      fallbackReviewCount={biz.reviewCount}
    />
  )

  const effectiveDisplayRating = reviewsHook.summary.totalCount > 0 ? reviewsHook.summary.averageRating : 0
  const effectiveDisplayReviewCount = reviewsHook.summary.totalCount
  const effectiveSatisfactionPct = effectiveDisplayRating > 0
    ? Math.round((Math.min(5, Math.max(0, effectiveDisplayRating)) / 5) * 100)
    : null

  if (step !== 'home') {
    const eligStatus = eligibility?.status || 'new_client'
    const isRenewalRequired = eligStatus === 'renewal_required'
    const retouchUnlocked = eligStatus === 'eligible_retouch' || (eligStatus === 'new_client' && claimExistingSet)

    return (
      <div className="min-h-screen pearl-bg flex flex-col pb-28">
        <header className="glass-header-light px-5 pt-5 pb-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 max-w-3xl mx-auto">
            <button
              type="button"
              onClick={() => step === 'mode' || step === 'step5' ? resetBooking() : setStep(s => {
                const idx = activeSteps.indexOf(s)
                return idx > 0 ? activeSteps[idx - 1] : 'mode'
              })}
              aria-label="Volver"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-[#0A1628]/[0.06] active:scale-95 transition shrink-0 cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-5 h-5 text-[#0A1628]" />
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                {biz.logoUrl && (
                  <img
                    src={biz.logoUrl}
                    alt={biz.name}
                    className="w-6 h-6 rounded-lg object-cover bg-white border border-[#0A1628]/10 shrink-0"
                  />
                )}
                <p className="text-xs font-bold text-[#5C6D85] uppercase tracking-wider truncate">
                  {(() => {
                    if (step === 'mode') return biz.name
                    const visualSteps = activeSteps.filter(s => s !== 'mode')
                    const num = Math.max(1, visualSteps.indexOf(step) + 1)
                    if (step === 'step1') return bookingMode === 'group' ? `${num}. Grupo y servicios` : `${num}. Elige tu servicio`
                    if (step === 'step2') return bookingMode === 'group' ? `${num}. ${staffPluralLabel} del grupo` : `${num}. Elige a tu ${staffTerm.toLowerCase()}`
                    if (step === 'step3') return `${num}. Fecha y hora`
                    if (step === 'step4') return `${num}. Resumen y pago`
                    return `${num}. Cita confirmada`
                  })()}
                </p>
              </div>
              {step !== 'mode' && (
                <div className="flex gap-1.5 mt-2">
                  {activeSteps.filter(s => s !== 'mode').map((s, i) => (
                    <div
                      key={s}
                      className="h-1 flex-1 rounded-full transition-colors"
                      style={{
                        backgroundColor: activeSteps.filter(st => st !== 'mode').indexOf(step) >= i
                          ? primaryCol
                          : '#DCE2EC',
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-3xl mx-auto w-full px-5 py-6">
          {/* SELECTOR DE MODO: Individual vs Grupo */}
          {step === 'mode' && (
            <BookingModeSelector
              business={biz}
              locationText={formatLocation(biz.address, biz.city)}
              categoryIconKey={catInfo?.iconKey || 'store'}
              primaryCol={primaryCol}
              accentCol={accentCol}
              accentTextCol={accentTextCol}
              onSelectIndividual={() => {
                setBookingMode('individual')
                setStep('step1')
              }}
              onSelectGroup={() => startGroupBooking()}
            />
          )}

          {/* STEP 1 (GRUPO) */}
          {step === 'step1' && bookingMode === 'group' && (
            <GroupBookingBuilder
              guests={groupGuests}
              services={baseServices.length > 0 ? baseServices : biz.services}
              isMultiStaff={isMultiStaff}
              primaryCol={primaryCol}
              primaryTextCol={primaryTextCol}
              maxGuests={6}
              onChangeGuests={setGroupGuests}
              onContinue={() => {
                setSelectedTime(null)
                if (isMultiStaff && biz.staff.length > 0) {
                  setStep('step2')
                } else {
                  setStep('step3')
                }
              }}
            />
          )}

          {/* STEP 1 (INDIVIDUAL) */}
          {step === 'step1' && bookingMode === 'individual' && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-[#0A1628]">Elige tu servicio</h2>
                  <p className="text-xs text-[#5C6D85] mt-0.5">
                    {hasAnyRetouches
                      ? 'Toca cualquier servicio para ver sus fotos, modelos y opciones de retoque.'
                      : 'Toca un servicio para ver fotos, detalles y reservar.'}
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0A1628]/[0.06] shrink-0">
                  <button
                    type="button"
                    onClick={() => setCatalogLayout('grid')}
                    aria-label="Vista cuadrícula"
                    title="Vista cuadrícula"
                    className={`p-1.5 rounded-lg transition cursor-pointer ${
                      catalogLayout === 'grid' ? 'bg-white text-[#0A1628] shadow-sm' : 'text-[#5C6D85] hover:text-[#0A1628]'
                    }`}
                  >
                    <LayoutGrid className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCatalogLayout('list')}
                    aria-label="Vista lista"
                    title="Vista lista"
                    className={`p-1.5 rounded-lg transition cursor-pointer ${
                      catalogLayout === 'list' ? 'bg-white text-[#0A1628] shadow-sm' : 'text-[#5C6D85] hover:text-[#0A1628]'
                    }`}
                  >
                    <List className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {hasAnyRetouches && (
                <div className="glass-card-light rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-[#0A1628]">
                      Tu teléfono celular (10 dígitos)
                    </label>
                    {checkingElig && (
                      <span className="text-[11px] font-medium text-[#5C6D85] flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" /> Consultando historial...
                      </span>
                    )}
                    {!checkingElig && eligibility && (
                      <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                        eligibility.status === 'eligible_retouch'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : eligibility.status === 'renewal_required'
                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}>
                        {eligibility.status === 'eligible_retouch'
                          ? 'Cliente frecuente · Retoques activos'
                          : eligibility.status === 'renewal_required'
                            ? `${eligibility.days_since_full_set}d · Requiere renovación`
                            : 'Primera visita'}
                      </span>
                    )}
                  </div>
                  <input
                    type="tel"
                    placeholder="Tu número a 10 dígitos"
                    value={clientPhone}
                    onChange={e => setClientPhone(e.target.value)}
                    className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-sm text-[#0A1628] placeholder:text-[#8E9DB3] outline-none"
                  />
                </div>
              )}

              {serviceCategories.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                  <button
                    type="button"
                    onClick={() => setSelectedServiceCategory('all')}
                    style={selectedServiceCategory === 'all' ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                    className={`shrink-0 px-3.5 py-2 rounded-full text-xs font-bold border transition cursor-pointer ${
                      selectedServiceCategory === 'all'
                        ? 'shadow-sm'
                        : 'bg-white/80 text-[#0A1628] border-[#0A1628]/12 hover:border-[#0A1628]/30'
                    }`}
                  >
                    Todas ({baseServices.length})
                  </button>
                  {serviceCategories.map(cat => (
                    <button
                      key={cat.name}
                      type="button"
                      onClick={() => setSelectedServiceCategory(cat.name)}
                      style={selectedServiceCategory === cat.name ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                      className={`shrink-0 px-3.5 py-2 rounded-full text-xs font-bold border transition cursor-pointer whitespace-nowrap ${
                        selectedServiceCategory === cat.name
                          ? 'shadow-sm'
                          : 'bg-white/80 text-[#0A1628] border-[#0A1628]/12 hover:border-[#0A1628]/30'
                      }`}
                    >
                      {cat.name} ({cat.count})
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-5">
                {groupedBaseServices.map(group => (
                  <div key={group.category} className="space-y-2.5">
                    <div className="flex items-center gap-2.5 pt-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#0A1628]">
                        {group.category}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#0A1628]/[0.07] text-[#5C6D85] tabular-nums">
                        {group.items.length}
                      </span>
                      <div className="flex-1 h-px bg-[#0A1628]/10" />
                    </div>
                    <div className={catalogLayout === 'grid' ? 'grid grid-cols-2 sm:grid-cols-3 gap-3' : 'space-y-3'}>
                      {catalogLayout === 'grid'
                        ? group.items.map(svc => renderServiceGridCard(svc, 's1-grid'))
                        : group.items.map(svc => {
                  const children = getRetouchChildren(svc.id)

                  const btnEl = (
                    <button
                      type="button"
                      onClick={() => openServiceExpress(svc, null)}
                      className={`card-hover ${svc.isVip ? 'bg-white/95 rounded-[15.5px]' : 'glass-card-light rounded-2xl'} w-full p-4 text-left flex items-center gap-3.5 transition cursor-pointer active:scale-[0.99] ${
                        !svc.isVip && selectedService?.id === svc.id ? 'border-[#0A1628]/40' : ''
                      }`}
                    >
                      {svc.mediaUrl ? (
                        svc.mediaType === 'video' ? (
                          <video
                            src={svc.mediaUrl}
                            autoPlay muted loop playsInline controls={false}
                            className="w-14 h-14 rounded-xl object-cover shrink-0 border border-[#0A1628]/10"
                          />
                        ) : (
                          <img
                            src={svc.mediaUrl}
                            alt={svc.name}
                            className="w-14 h-14 rounded-xl object-cover shrink-0 border border-[#0A1628]/10"
                          />
                        )
                      ) : (
                        <div
                          className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0"
                          style={{ backgroundColor: `${primaryCol}12`, color: primaryCol }}
                        >
                          {svc.isVip ? <Crown className="w-5 h-5" /> : <CategoryIcon iconKey={catInfo?.iconKey || 'store'} className="w-5 h-5" />}
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-bold text-[#0A1628]">{svc.name}</p>
                          {svc.isVip && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold"
                              style={{ backgroundColor: accentCol, color: accentTextCol }}
                            >
                              <Crown className="w-3 h-3" /> VIP
                            </span>
                          )}
                          {children.length > 0 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#0A1628]/[0.06] text-[#132238]">
                              Opciones de retoque
                            </span>
                          )}
                        </div>
                        {svc.description && <p className="text-xs text-[#5C6D85] mt-0.5">{svc.description}</p>}
                        <p className="text-xs text-[#7D8DA3] mt-1 tabular-nums">
                          {svc.durationMinutes} min
                        </p>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <p className="text-base font-bold text-[#0A1628]">${svc.price.toLocaleString()} MXN</p>
                        <p className="text-[11px] font-semibold mt-0.5" style={{ color: '#9E7312' }}>
                          {children.length > 0 ? 'Ver opciones →' : 'Elegir →'}
                        </p>
                      </div>
                    </button>
                  )

                  return (
                    <div key={svc.id}>
                      {svc.isVip ? <div className="fx-vip-border shadow-sm">{btnEl}</div> : btnEl}
                    </div>
                  )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* STEP 2 (GRUPO) */}
          {step === 'step2' && bookingMode === 'group' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold text-[#0A1628]">
                  Elige {staffPluralLabel.toLowerCase()} para tu grupo
                </h2>
                <p className="text-xs text-[#5C6D85] mt-0.5">
                  Puedes dejar &ldquo;Cualquier disponible&rdquo; para que asignemos automáticamente sillas libres simultáneas.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setGroupGuests(prev => prev.map(g => ({ ...g, specialistId: null })))
                  setSelectedTime(null)
                  setStep('step3')
                }}
                className="card-hover glass-card-light rounded-2xl p-4 w-full flex items-center justify-center gap-3 text-left transition cursor-pointer"
              >
                <div
                  className="w-11 h-11 rounded-full flex items-center justify-center shrink-0"
                  style={{ backgroundColor: primaryCol, color: accentCol }}
                >
                  <Users className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#0A1628]">
                    Cualquier {staffTerm.toLowerCase()} disponible para todos
                  </p>
                  <p className="text-[11px] text-[#5C6D85]">
                    La opción más rápida para encontrar horario simultáneo
                  </p>
                </div>
              </button>

              <div className="space-y-3">
                {groupGuests.map((guest, idx) => {
                  const svc = biz.services.find(s => s.id === guest.serviceId)
                  return (
                    <div key={idx} className="glass-card-light rounded-2xl p-4 space-y-2.5 border border-[#0A1628]/10">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-bold text-[#0A1628]">
                          {idx + 1}. {guest.guestName.trim() || `Invitado ${idx + 1}`}
                        </p>
                        {svc && (
                          <span className="text-[11px] font-semibold text-[#5C6D85] truncate">
                            {svc.name}
                          </span>
                        )}
                      </div>
                      <select
                        value={guest.specialistId || ''}
                        onChange={e => {
                          const val = e.target.value || null
                          setGroupGuests(prev => prev.map((g, i) => (i === idx ? { ...g, specialistId: val } : g)))
                        }}
                        className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#0A1628] outline-none cursor-pointer"
                      >
                        <option value="">Cualquier {staffTerm.toLowerCase()} disponible</option>
                        {biz.staff.map(sp => (
                          <option key={sp.id} value={sp.id}>
                            {sp.name} · {sp.role}
                          </option>
                        ))}
                      </select>
                    </div>
                  )
                })}
              </div>

              <button
                type="button"
                onClick={() => { setSelectedTime(null); setStep('step3') }}
                style={{ backgroundColor: primaryCol, color: primaryTextCol }}
                className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                Continuar a fecha y hora →
              </button>
            </div>
          )}

          {/* STEP 2 (INDIVIDUAL) */}
          {step === 'step2' && bookingMode === 'individual' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-[#0A1628]">Elige a tu {staffTerm.toLowerCase()}</h2>
              {biz.staff.length === 0 ? (
                <div className="glass-card-light rounded-2xl p-6 text-center space-y-3">
                  <AlertTriangle className="w-8 h-8 text-amber-600 mx-auto" />
                  <p className="text-sm font-bold text-[#0A1628]">
                    Sin {staffPluralLabel.toLowerCase()} disponibles en este momento
                  </p>
                  <p className="text-xs text-[#5C6D85]">
                    Aún no hay {staffPluralLabel.toLowerCase()} disponibles para reservar en línea.
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep('step1')}
                    className="px-5 py-2.5 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold cursor-pointer"
                  >
                    Volver a servicios
                  </button>
                </div>
              ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {isMultiStaff && (
                  <button
                    type="button"
                    onClick={() => { setAnyStaffSelected(true); setSelectedStaff(null); setSelectedTime(null); setStep('step3') }}
                    className={`card-hover glass-card-light rounded-2xl p-4 text-center transition cursor-pointer col-span-2 sm:col-span-3 flex flex-col sm:flex-row items-center justify-center gap-3 ${
                      anyStaffSelected ? 'border-[#0A1628] ring-2 ring-[#D8B25A]/50' : ''
                    }`}
                  >
                    <div
                      className="w-12 h-12 rounded-full flex items-center justify-center shrink-0 shadow-sm"
                      style={{ backgroundColor: primaryCol, color: accentCol }}
                    >
                      <Users className="w-5 h-5" />
                    </div>
                    <div className="text-center sm:text-left">
                      <p className="text-sm font-bold text-[#0A1628] leading-tight">
                        Cualquier {staffTerm.toLowerCase()} disponible
                      </p>
                      <p className="text-[11px] text-[#5C6D85] mt-0.5">
                        Asignación automática al próximo turno libre
                      </p>
                    </div>
                  </button>
                )}
                {biz.staff.map(sp => {
                  const st = statusConfig[sp.status] || statusConfig.disponible
                  return (
                    <button
                      key={sp.id}
                      onClick={() => { setAnyStaffSelected(false); setSelectedStaff(sp); setSelectedTime(null); setStep('step3') }}
                      className={`card-hover glass-card-light rounded-2xl p-4 text-center transition cursor-pointer ${
                        !anyStaffSelected && selectedStaff?.id === sp.id ? 'border-[#0A1628]' : ''
                      }`}
                    >
                      {sp.avatarUrl ? (
                        <img
                          src={sp.avatarUrl}
                          alt={sp.name}
                          className="w-16 h-16 rounded-full object-cover mx-auto mb-2.5 border-2 border-white shadow-sm"
                        />
                      ) : (
                        <div
                          className="w-16 h-16 rounded-full mx-auto mb-2.5 border-2 border-white shadow-sm flex items-center justify-center text-base font-bold"
                          style={{ backgroundColor: primaryCol, color: accentCol }}
                        >
                          {getInitials(sp.name)}
                        </div>
                      )}
                      <p className="text-sm font-bold text-[#0A1628] leading-tight">{sp.name}</p>
                      <p className="text-[11px] text-[#5C6D85] mt-0.5">{sp.role}</p>
                      <div className={`flex items-center justify-center gap-1.5 mt-2 text-[11px] font-semibold ${st.text}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                        {st.label}
                      </div>
                    </button>
                  )
                })}
              </div>
              )}
            </div>
          )}

          {/* STEP 3 */}
          {step === 'step3' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-bold text-[#0A1628]">Selecciona fecha y hora</h2>
                {bookingMode === 'group' && (
                  <p className="text-xs text-[#5C6D85] mt-0.5 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#C89624]" />
                    <span>
                      Grupo de <strong>{groupGuests.length} personas</strong> ·{' '}
                      {isMultiStaff
                        ? 'Mostrando horarios con sillas simultáneas libres'
                        : `Bloque consecutivo estimado de ~${groupTotalDuration} min`}
                    </span>
                  </p>
                )}
              </div>

              {slotConflictMsg && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-800 font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{slotConflictMsg}</span>
                </div>
              )}

              <div className="glass-card-light rounded-2xl p-4">
                <p className="text-xs font-bold text-[#0A1628] uppercase tracking-wider mb-3">Fecha</p>
                <BookingCalendar
                  selectedDateStr={selectedSlot.fullDateStr}
                  onSelectDate={(dateStr) => {
                    setSelectedDateStr(dateStr)
                    setSelectedTime(null)
                    setShowWaitlistForm(false)
                    setWlSuccess(false)
                  }}
                  workingHours={biz.workingHours}
                  maxAdvanceBookingDays={biz.maxAdvanceBookingDays || 45}
                  primaryCol={primaryCol}
                  primaryTextCol={primaryTextCol}
                  accentCol={accentCol}
                />
              </div>

              <div className="glass-card-light rounded-2xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-bold text-[#0A1628] uppercase tracking-wider">Horarios disponibles</p>
                  {!availLoading && (
                    <span className="text-xs font-medium text-[#5C6D85] tabular-nums">
                      {availableCount} {availableCount === 1 ? 'espacio libre' : 'espacios libres'}
                    </span>
                  )}
                </div>

                {availLoading ? (
                  <div className="space-y-3 py-1" aria-label="Buscando horarios disponibles">
                    <div className="grid grid-cols-4 gap-2">
                      {Array.from({ length: 8 }).map((_, idx) => (
                        <div key={idx} className="fx-skeleton-light h-10 rounded-xl" />
                      ))}
                    </div>
                  </div>
                ) : isClosedDay || availableCount === 0 ? (
                  <div className="py-5 text-center space-y-4">
                    <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                      <BellRing className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-[#0A1628]">
                        {isClosedDay ? 'Día sin atención habitual' : 'Horarios completos para esta fecha'}
                      </p>
                      <p className="text-xs text-[#5C6D85] mt-1">
                        Anota tus datos en la lista de espera y te avisaremos dentro de la app si se libera un espacio.
                      </p>
                    </div>

                    {wlSuccess ? (
                      <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold space-y-1">
                        <p className="flex items-center justify-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          <span>Te anotamos en la lista de espera para el {selectedSlot.fullDateStr}.</span>
                        </p>
                        <p className="font-normal">Te contactaremos si se abre un lugar.</p>
                      </div>
                    ) : !showWaitlistForm ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (!wlPhone.trim() && clientPhone.trim()) setWlPhone(clientPhone.trim())
                          setShowWaitlistForm(true)
                        }}
                        className="w-full py-3.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-[#0A1628] font-bold text-sm flex items-center justify-center gap-2 transition shadow-sm cursor-pointer"
                      >
                        <BellRing className="w-4 h-4" />
                        <span>Anotarme en lista de espera</span>
                      </button>
                    ) : (
                      <form onSubmit={handleJoinWaitlist} className="text-left bg-white/75 border border-[#0A1628]/10 rounded-2xl p-4 space-y-3">
                        <p className="text-xs font-bold text-[#0A1628]">
                          Lista de espera · {selectedSlot.fullDateStr}
                        </p>
                        <input
                          type="text"
                          placeholder="Tu nombre"
                          value={wlName}
                          onChange={e => setWlName(e.target.value)}
                          required
                          className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-sm text-[#0A1628] outline-none"
                        />
                        <input
                          type="tel"
                          placeholder="Tu teléfono celular (10 dígitos)"
                          value={wlPhone}
                          onChange={e => setWlPhone(e.target.value)}
                          required
                          className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-sm text-[#0A1628] outline-none"
                        />
                        {wlError && <p className="text-xs text-rose-600 font-semibold">{wlError}</p>}
                        <button
                          type="submit"
                          disabled={wlSaving}
                          className="btn-cta w-full py-3 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                        >
                          {wlSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellRing className="w-4 h-4" />}
                          <span>Confirmar lista de espera</span>
                        </button>
                      </form>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-4 gap-2">
                      {timeSlots.map(slot => {
                        const active = selectedTime === slot.time
                        const showLaser = slot.available && (slot.isRecommended || active)

                        const slotBadge = slot.available && slot.isExtra ? (
                          <span className={`text-[8px] font-bold uppercase tracking-wide ${active ? 'opacity-95' : 'text-amber-600'}`}>
                            Extra
                          </span>
                        ) : slot.available && slot.isRecommended ? (
                          <span
                            className="text-[8px] font-extrabold uppercase tracking-wide"
                            style={{ color: active ? primaryTextCol : 'var(--b2c-accent)' }}
                          >
                            {slot.recommendReason === 'ajuste_exacto' ? 'Exacto' : 'Ideal'}
                          </span>
                        ) : !slot.available && slot.reason ? (
                          <span className="text-[8px] font-medium no-underline uppercase opacity-80">
                            {slot.reason === 'sin_tiempo'
                              ? 'No cabe'
                              : slot.reason === 'bloqueado'
                                ? 'Bloq.'
                                : slot.reason === 'ocupado'
                                  ? 'Ocup.'
                                  : 'Pas.'}
                          </span>
                        ) : null

                        if (showLaser) {
                          return (
                            <div
                              key={slot.time}
                              className={`fx-laser-slot ${active ? 'fx-laser-slot-selected' : ''}`}
                            >
                              <button
                                onClick={() => setSelectedTime(slot.time)}
                                style={active ? { backgroundColor: primaryCol, color: primaryTextCol } : undefined}
                                className={`min-h-[48px] w-full py-2 px-1 text-xs font-bold transition flex flex-col items-center justify-center tabular-nums cursor-pointer ${
                                  active ? 'shadow-sm' : 'fx-laser-slot-inner hover:opacity-95'
                                }`}
                              >
                                <span>{slot.time}</span>
                                {slotBadge}
                              </button>
                            </div>
                          )
                        }

                        return (
                          <button
                            key={slot.time}
                            disabled={!slot.available}
                            onClick={() => slot.available && setSelectedTime(slot.time)}
                            className={`min-h-[48px] py-2 px-1 rounded-xl text-xs font-semibold border transition flex flex-col items-center justify-center tabular-nums ${
                              !slot.available
                                ? 'bg-slate-100 text-slate-300 border-transparent line-through cursor-not-allowed'
                                : 'bg-white/80 text-[#0A1628] border-[#0A1628]/10 hover:border-[#0A1628]/35 cursor-pointer'
                            }`}
                          >
                            <span>{slot.time}</span>
                            {slotBadge}
                          </button>
                        )
                      })}
                    </div>
                    {timeSlots.some(s => s.available && s.isRecommended) && (
                      <p className="text-[11px] text-[#5C6D85] text-center leading-snug px-1 flex items-center justify-center gap-1.5">
                        <span
                          className="inline-block w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: 'var(--b2c-accent)', boxShadow: '0 0 8px var(--b2c-accent)' }}
                        />
                        <span>
                          Los horarios con marco brillante (<strong className="text-[#0A1628]">Ideal</strong>) se ajustan mejor a la duración de tu servicio sin dejar huecos.
                        </span>
                      </p>
                    )}
                    {timeSlots.some(s => s.reason === 'sin_tiempo') && (() => {
                      const mins = bookingMode === 'group' && !isMultiStaff && groupTotalDuration
                        ? Math.max(15, groupTotalDuration)
                        : Math.max(15, selectedService?.durationMinutes || 45)
                      const h = Math.floor(mins / 60)
                      const m = mins % 60
                      const durLabel = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${mins} min`
                      return (
                        <p className="text-[11px] text-[#5C6D85] text-center leading-snug px-1">
                          Tu servicio dura <strong className="text-[#0A1628]">{durLabel}</strong>: los horarios «No cabe» terminarían después de un horario ocupado o bloqueado.
                        </p>
                      )
                    })()}
                  </div>
                )}
              </div>

              {availableCount > 0 && (
                <button
                  onClick={() => selectedTime && setStep('step4')}
                  disabled={!selectedTime}
                  style={selectedTime ? { backgroundColor: primaryCol, color: primaryTextCol } : undefined}
                  className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
                >
                  Continuar →
                </button>
              )}
            </div>
          )}

          {/* STEP 4 */}
          {step === 'step4' && (
            <div className="space-y-4">
              <h2 className="text-lg font-bold text-[#0A1628] scroll-mt-24">Confirma tu reserva</h2>

              <div className="glass-card-light rounded-2xl p-4 space-y-2">
                <p className="text-xs font-bold text-[#5C6D85] uppercase tracking-wider">
                  {bookingMode === 'group' ? `Resumen de grupo (${groupGuests.length} personas)` : 'Resumen de tu cita'}
                </p>
                {bookingMode === 'group' ? (
                  <div className="space-y-2 py-1">
                    {groupGuests.map((guest, idx) => {
                      const svc = biz.services.find(s => s.id === guest.serviceId)
                      const sp = guest.specialistId ? biz.staff.find(st => st.id === guest.specialistId) : null
                      return (
                        <div key={idx} className="flex items-start justify-between gap-2 text-xs bg-[#0A1628]/[0.03] rounded-xl px-3 py-2">
                          <div className="min-w-0">
                            <p className="font-bold text-[#0A1628] truncate">
                              {idx + 1}. {guest.guestName.trim() || `Invitado ${idx + 1}`}
                            </p>
                            <p className="text-[#5C6D85] truncate">
                              {svc?.name || 'Servicio'} · {sp ? sp.name : `Cualquier ${staffTerm.toLowerCase()} disponible`}
                            </p>
                          </div>
                          <span className="font-bold text-[#0A1628] tabular-nums shrink-0">
                            ${(svc?.price || 0).toLocaleString()}
                          </span>
                        </div>
                      )
                    })}
                    <p className="text-[11px] text-[#5C6D85] pt-0.5">
                      {isMultiStaff
                        ? 'Atención simultánea al llegar (según disponibilidad de sillas).'
                        : 'Turnos consecutivos uno tras otro comenzando en tu horario elegido.'}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">{staffTerm}</span><span className="font-bold text-[#0A1628]">{selectedStaffDisplay}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">Servicio</span><span className="font-bold text-[#0A1628]">{selectedService?.name}</span></div>
                  </>
                )}
                <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">Fecha</span><span className="font-bold text-[#0A1628]">{selectedSlot.dayName} {selectedSlot.dayNumber} {selectedSlot.monthName} · {selectedTime} hrs</span></div>
                <div className="h-px bg-[#0A1628]/8 my-1" />
                <div className="flex justify-between text-sm tabular-nums">
                  <span className="text-[#5C6D85]">{bookingMode === 'group' ? 'Total del grupo' : 'Precio del servicio'}</span>
                  <span className="font-bold text-[#0A1628]">${fullPrice.toLocaleString()} MXN</span>
                </div>

                {(payMode === 'stripe' || payMode === 'spei_direct') && (hasRequiredDeposit || serviceFeeAmount > 0 || payMode === 'spei_direct') && (
                  <div className="mt-2 pt-2 border-t border-dashed border-[#0A1628]/12 space-y-1.5 text-xs tabular-nums">
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>
                        {payMode === 'spei_direct'
                          ? (effectiveSpeiPlan === 'deposit' ? 'Anticipo SPEI a transferir hoy' : 'Pago completo SPEI hoy')
                          : 'Anticipo para apartar tu lugar'}
                      </span>
                      <span>
                        ${(payMode === 'spei_direct' ? speiAmountToPay : (hasRequiredDeposit ? depositAmount : fullPrice)).toLocaleString()} MXN
                      </span>
                    </div>
                    {payMode === 'stripe' && serviceFeeAmount > 0 && (
                      <div className="flex justify-between text-[#5C6D85]">
                        <span>Tarifa de reservación en línea</span>
                        <span>${serviceFeeAmount.toLocaleString()} MXN</span>
                      </div>
                    )}
                    <div className="flex justify-between text-base font-bold text-[#0A1628] pt-1 border-t border-[#0A1628]/8">
                      <span>Total a {payMode === 'spei_direct' ? 'transferir' : 'pagar'} hoy</span>
                      <span className="text-[#9E7312]">
                        ${(payMode === 'spei_direct' ? speiAmountToPay : totalChargeToday).toLocaleString()} MXN
                      </span>
                    </div>
                    {(payMode === 'spei_direct' ? speiRemainingAmount : remainingBalance) > 0 && (
                      <div className="flex justify-between text-[#0A1628] font-semibold bg-[#0A1628]/[0.04] rounded-xl px-3 py-2">
                        <span>Saldo restante al finalizar tu sesión</span>
                        <span>${(payMode === 'spei_direct' ? speiRemainingAmount : remainingBalance).toLocaleString()} MXN</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-2 p-3 rounded-xl bg-[#0A1628]/[0.03] border border-[#0A1628]/8 text-[11px] text-[#5C6D85] flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#C89624] shrink-0 mt-0.5" />
                  <span>
                    Puedes cambiar tu horario sin costo hasta <strong>{cancelWindowHours} horas antes</strong>. Cancelaciones de última hora liberan el espacio pero el anticipo no es reembolsable.
                  </span>
                </div>
              </div>

              <div className="glass-card-light rounded-2xl p-4 space-y-3">
                <p className="text-xs font-bold text-[#5C6D85] uppercase tracking-wider">Tus datos para la cita</p>
                <label htmlFor="b2c-client-name" className="sr-only">Nombre completo</label>
                <input
                  id="b2c-client-name"
                  name="name"
                  autoComplete="name"
                  type="text"
                  placeholder="Tu nombre completo *"
                  value={clientName}
                  onChange={e => setClientName(e.target.value)}
                  required
                  className="w-full glass-input-light rounded-xl px-4 py-3 text-sm text-[#0A1628] placeholder:text-[#8E9DB3] outline-none"
                />
                <label htmlFor="b2c-client-phone" className="sr-only">Teléfono celular</label>
                <input
                  id="b2c-client-phone"
                  name="tel"
                  autoComplete="tel"
                  type="tel"
                  placeholder="Teléfono celular (10 dígitos) *"
                  value={clientPhone}
                  onChange={e => setClientPhone(e.target.value)}
                  required
                  className="w-full glass-input-light rounded-xl px-4 py-3 text-sm text-[#0A1628] placeholder:text-[#8E9DB3] outline-none"
                />
                {clientPhone.length > 0 && clientPhone.replace(/\D/g, '').length < 10 && (
                  <p className="text-[11px] font-semibold text-amber-700 -mt-1.5 px-1">
                    Faltan {10 - clientPhone.replace(/\D/g, '').length} dígito(s) para completar tu número de 10 dígitos.
                  </p>
                )}
                {biz.depositNewClientsOnly && checkingStep4Client && (
                  <p className="text-[11px] font-medium text-[#5C6D85] -mt-1 px-1 flex items-center gap-1.5">
                    <Loader2 className="w-3 h-3 animate-spin" /> {isFemaleClientVertical ? 'Verificando tu historial de clienta...' : 'Verificando tu historial de cliente...'}
                  </p>
                )}
                <label htmlFor="b2c-client-email" className="sr-only">Correo electrónico</label>
                <input
                  id="b2c-client-email"
                  name="email"
                  autoComplete="email"
                  type="email"
                  placeholder="Correo electrónico (opcional)"
                  value={clientEmail}
                  onChange={e => setClientEmail(e.target.value)}
                  className="w-full glass-input-light rounded-xl px-4 py-3 text-sm text-[#0A1628] placeholder:text-[#8E9DB3] outline-none"
                />
              </div>

              {biz.depositNewClientsOnly && hasRequiredDeposit && (
                <div className={`rounded-2xl p-3.5 text-xs flex items-start gap-2.5 border ${
                  canBookWithoutDeposit
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50/90 border-amber-200 text-amber-950'
                }`}>
                  {canBookWithoutDeposit ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5 leading-snug">
                    {isSelectedServiceRetouch ? (
                      <>
                        <p className="font-bold">Retoque detectado · Puedes agendar sin anticipo</p>
                        <p className="text-[11px] opacity-90">
                          Elige <strong>Pago al asistir</strong> ($0 hoy) o adelanta por transferencia SPEI si lo prefieres.
                        </p>
                      </>
                    ) : isVerifiedExistingClient ? (
                      <>
                        <p className="font-bold">{isFemaleClientVertical ? 'Clienta frecuente verificada' : 'Cliente frecuente verificado'} · Sin anticipo obligatorio</p>
                        <p className="text-[11px] opacity-90">
                          {isFemaleClientVertical
                            ? 'Por ser clienta registrada puedes agendar tu renovación o servicio pagando al asistir, o adelantar por SPEI.'
                            : 'Por ser cliente registrado puedes agendar tu servicio pagando al asistir, o adelantar por SPEI.'}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="font-bold">
                          {isFemaleClientVertical ? 'Clienta nueva' : 'Cliente nuevo'} · Anticipo obligatorio (${depositAmount.toLocaleString()} MXN)
                        </p>
                        <p className="text-[11px] opacity-90">
                          {retouchModuleEnabled
                            ? 'Para tu primera aplicación o renovación se solicita anticipo por SPEI. En tus retoques podrás agendar sin anticipo.'
                            : 'Para tu primera visita se solicita anticipo por SPEI. En tus siguientes visitas podrás agendar sin anticipo.'}
                          {clientPhone.replace(/\D/g, '').length < 10 && ' ¿Ya nos visitaste antes? Ingresa tu celular de 10 dígitos arriba para validar tu beneficio.'}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Premios desbloqueados y código de referida */}
              {(availableRewards.length > 0 || claimedReferrerBanner || activePromotions.some(p => p.promoType === 'referral')) && (
                <div className="glass-card-light rounded-2xl p-4 space-y-2.5 border border-[#D8B25A]/30">
                  {availableRewards.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                        <Gift className="w-4 h-4 text-emerald-600" />
                        <span>¡Tienes {availableRewards.length} premio{availableRewards.length === 1 ? '' : 's'} disponible{availableRewards.length === 1 ? '' : 's'}!</span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedRewardId(null)}
                          className={`px-3 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer ${
                            !selectedRewardId
                              ? 'bg-[#0A1628] text-white border-[#0A1628]'
                              : 'bg-white text-[#5C6D85] border-[#0A1628]/15'
                          }`}
                        >
                          Sin premio
                        </button>
                        {availableRewards.map(rw => (
                          <button
                            key={rw.id}
                            type="button"
                            onClick={() => setSelectedRewardId(rw.id)}
                            className={`px-3 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer ${
                              selectedRewardId === rw.id
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {rw.reward_title}
                            {rw.reward_type === 'free_service'
                              ? ' (Gratis)'
                              : rw.reward_type === 'percent'
                                ? ` (-${rw.reward_value}%)`
                                : ` (-$${rw.reward_value})`}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {claimedReferrerBanner && (
                    <div className="px-3 py-2 rounded-xl bg-fuchsia-50 border border-fuchsia-200 text-[11px] font-semibold text-fuchsia-900">
                      {claimedReferrerBanner}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={referralCodeInput}
                      onChange={e => setReferralCodeInput(e.target.value.toUpperCase())}
                      placeholder="¿Te recomendó una amiga? Código (ej. DARY-8K2P)"
                      className="flex-1 glass-input-light rounded-xl px-3 py-2 text-xs text-[#0A1628] font-mono uppercase outline-none"
                    />
                    {referralCodeInput.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setReferralCodeInput('')
                          setClaimedReferrerBanner(null)
                        }}
                        className="px-2.5 py-2 rounded-xl text-[11px] font-semibold text-[#5C6D85] hover:text-[#0A1628] cursor-pointer"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Promoción de cumpleaños / con validación privada de identificación */}
              {idVerificationPromos.length > 0 && (
                <div className="glass-card-light rounded-2xl p-4 space-y-3 border border-[#D8B25A]/35">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Gift className="w-4 h-4 text-[#C89624] shrink-0" />
                      <div>
                        <p className="text-xs font-bold text-[#0A1628]">¿Aplicas promoción de cumpleaños?</p>
                        <p className="text-[10px] text-[#5C6D85]">Opcional · Requiere foto privada de identificación oficial</p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPromoIdKey(null)
                        setPromoIdError(null)
                      }}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                        !selectedPromoIdKey
                          ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628]'
                          : 'bg-white/80 text-[#5C6D85] border-[#0A1628]/15 hover:border-[#0A1628]/35'
                      }`}
                    >
                      Sin promoción
                    </button>
                    {idVerificationPromos.map(promo => (
                      <button
                        key={promo.key}
                        type="button"
                        onClick={() => {
                          setSelectedPromoIdKey(promo.key)
                          setPromoIdError(null)
                        }}
                        className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition cursor-pointer inline-flex items-center gap-1.5 ${
                          selectedPromoIdKey === promo.key
                            ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628]'
                            : 'bg-white/80 text-[#0A1628] border-[#D8B25A]/45 hover:border-[#C89624]'
                        }`}
                      >
                        <Gift className="w-3 h-3" />
                        <span className="truncate max-w-[180px]">{promo.label}</span>
                      </button>
                    ))}
                  </div>

                  {selectedPromoIdKey && (
                    <div className="rounded-xl bg-amber-50/70 border border-amber-200/80 p-3 space-y-2.5">
                      <p className="text-[11px] text-[#0A1628] leading-snug">
                        Para validar tu fecha de cumpleaños, toma una foto o súbela desde tu galería. Solo <strong>{biz.name}</strong> podrá verla de forma privada para validar tu promoción.
                      </p>

                      {promoIdPreviewUrl && promoIdFile ? (
                        <div className="flex items-center gap-3 bg-white rounded-xl p-2 border border-[#0A1628]/10">
                          <img
                            src={promoIdPreviewUrl}
                            alt="Vista previa de identificación"
                            className="w-16 h-16 rounded-lg object-cover shrink-0 border border-[#0A1628]/10"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-[11px] font-bold text-[#0A1628] truncate">{promoIdFile.name}</p>
                            <p className="text-[10px] text-emerald-700 font-semibold flex items-center gap-1">
                              <Lock className="w-3 h-3" /> Guardado privado (solo para validación)
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setPromoIdFile(null)
                                setUploadedPromoIdPath(null)
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-bold cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                              <span>Quitar</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          <label className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-dashed border-[#0A1628]/25 bg-white hover:border-[#0A1628]/45 text-[11px] font-bold text-[#0A1628] cursor-pointer transition">
                            <Camera className="w-3.5 h-3.5 text-[#C89624]" />
                            <span>Tomar foto</span>
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              className="hidden"
                              onChange={async e => {
                                const raw = e.target.files?.[0] || null
                                e.target.value = ''
                                await handleSelectPromoIdFile(raw)
                              }}
                            />
                          </label>
                          <label className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-dashed border-[#0A1628]/25 bg-white hover:border-[#0A1628]/45 text-[11px] font-bold text-[#0A1628] cursor-pointer transition">
                            <Upload className="w-3.5 h-3.5 text-[#C89624]" />
                            <span>Subir de galería</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={async e => {
                                const raw = e.target.files?.[0] || null
                                e.target.value = ''
                                await handleSelectPromoIdFile(raw)
                              }}
                            />
                          </label>
                        </div>
                      )}

                      {promoIdError && (
                        <p className="text-[11px] text-rose-600 font-semibold flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>{promoIdError}</span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!cardEnabled && speiEnabled && !allowVenueForThisBooking ? (
                <div className="flex items-center justify-between gap-2 px-4 py-3 rounded-2xl border border-[#0A1628]/15 bg-white/80">
                  <div className="flex items-center gap-2.5">
                    <Landmark className="w-4 h-4 shrink-0" style={{ color: accentCol }} />
                    <div>
                      <p className="text-xs font-bold text-[#0A1628]">Transferencia SPEI directa · Sin comisiones</p>
                      <p className="text-[11px] text-[#5C6D85]">
                        {canSplitSpeiDeposit
                          ? 'Elige pagar solo el anticipo o liquidar el total del servicio'
                          : `Pago completo directo a la cuenta ${venueDel}`}
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                    $0 comisión
                  </span>
                </div>
              ) : (
                <div className={`grid gap-2.5 ${
                  [cardEnabled && bookingMode === 'individual', speiEnabled, allowVenueForThisBooking].filter(Boolean).length === 3
                    ? 'grid-cols-3'
                    : [cardEnabled && bookingMode === 'individual', speiEnabled, allowVenueForThisBooking].filter(Boolean).length === 2
                      ? 'grid-cols-2'
                      : 'grid-cols-1'
                }`}>
                  {cardEnabled && bookingMode === 'individual' && (
                    <button
                      type="button"
                      onClick={() => setPayMode('stripe')}
                      style={payMode === 'stripe' ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                      className={`p-3.5 rounded-2xl border text-left transition flex flex-col gap-1 cursor-pointer ${
                        payMode === 'stripe'
                          ? 'shadow-md'
                          : 'glass-card-light text-[#0A1628]'
                      }`}
                    >
                      <CreditCard className="w-4 h-4" style={{ color: payMode === 'stripe' ? accentOnPrimary : accentCol }} />
                      <span className="text-xs font-bold leading-tight">
                        Pago con tarjeta
                      </span>
                      <span className="text-[10px] opacity-80 tabular-nums">
                        ${totalChargeToday.toLocaleString()} {captureModePreview === 'manual' ? '· Respaldo' : '· Anticipo'}
                      </span>
                    </button>
                  )}

                  {speiEnabled && (
                    <button
                      type="button"
                      onClick={() => setPayMode('spei_direct')}
                      style={payMode === 'spei_direct' ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                      className={`p-3.5 rounded-2xl border text-left transition flex flex-col gap-1 cursor-pointer ${
                        payMode === 'spei_direct'
                          ? 'shadow-md'
                          : 'glass-card-light text-[#0A1628]'
                      }`}
                    >
                      <Landmark className="w-4 h-4" style={{ color: payMode === 'spei_direct' ? accentOnPrimary : accentCol }} />
                      <span className="text-xs font-bold leading-tight">Transferencia SPEI</span>
                      <span className="text-[10px] opacity-80 tabular-nums">
                        {canBookWithoutDeposit
                          ? 'Opcional · Adelantar hoy'
                          : (canSplitSpeiDeposit ? `Desde $${depositAmount.toLocaleString()} · $0 comisión` : 'Total · Sin comisiones')}
                      </span>
                    </button>
                  )}

                  {allowVenueForThisBooking && (
                    <button
                      type="button"
                      onClick={() => setPayMode('venue')}
                      style={payMode === 'venue' ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                      className={`p-3.5 rounded-2xl border text-left transition flex flex-col gap-1 cursor-pointer ${
                        payMode === 'venue'
                          ? 'shadow-md'
                          : 'glass-card-light text-[#0A1628]'
                      }`}
                    >
                      <Store className="w-4 h-4" style={{ color: payMode === 'venue' ? accentOnPrimary : accentCol }} />
                      <span className="text-xs font-bold leading-tight">Pago al asistir</span>
                      <span className="text-[10px] opacity-80">Sin anticipo hoy</span>
                    </button>
                  )}
                </div>
              )}

              {(bookingError || slotConflictMsg) && (
                <div className="w-full p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold flex items-center justify-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{slotConflictMsg || translateUserError(bookingError)}</span>
                </div>
              )}

              {payMode === 'spei_direct' && speiEnabled ? (
                <div className="glass-card-light rounded-2xl p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#0A1628]">
                      Datos para tu transferencia
                    </p>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      {speiFile ? 'Protegido 24h al validar' : `Apartado ${speiHoldMinutes} min`}
                    </span>
                  </div>

                  {canSplitSpeiDeposit && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setSpeiPlan('deposit')}
                        style={effectiveSpeiPlan === 'deposit' ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          effectiveSpeiPlan === 'deposit'
                            ? 'shadow-sm'
                            : 'bg-white/80 text-[#0A1628] border-[#0A1628]/12'
                        }`}
                      >
                        <p className="text-[11px] font-bold">Solo anticipo</p>
                        <p className="text-sm font-bold tabular-nums mt-0.5">${depositAmount.toLocaleString()} MXN</p>
                        <p className="text-[10px] opacity-80 tabular-nums mt-0.5">
                          Restan ${remainingBalance.toLocaleString()} al finalizar
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpeiPlan('full')}
                        style={effectiveSpeiPlan === 'full' ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          effectiveSpeiPlan === 'full'
                            ? 'shadow-sm'
                            : 'bg-white/80 text-[#0A1628] border-[#0A1628]/12'
                        }`}
                      >
                        <p className="text-[11px] font-bold">Liquidar total</p>
                        <p className="text-sm font-bold tabular-nums mt-0.5">${fullPrice.toLocaleString()} MXN</p>
                        <p className="text-[10px] opacity-80 mt-0.5">Servicio 100% pagado hoy</p>
                      </button>
                    </div>
                  )}

                  <div className="bg-[#0A1628]/[0.03] border border-[#0A1628]/8 rounded-xl p-3 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#5C6D85]">Banco</span>
                      <span className="font-semibold text-[#0A1628]">{biz.speiBankName || 'Por confirmar'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#5C6D85]">Beneficiario</span>
                      <span className="font-semibold text-[#0A1628]">{biz.speiBeneficiary || biz.name}</span>
                    </div>
                    <div className="flex justify-between items-center gap-2 pt-1 border-t border-[#0A1628]/8">
                      <div>
                        <span className="text-[10px] text-[#5C6D85] block">CLABE interbancaria</span>
                        <span className="font-mono font-bold text-[#0A1628] tracking-wider">
                          {biz.speiClabe || 'Solicita la CLABE directamente al negocio'}
                        </span>
                      </div>
                      {biz.speiClabe && (
                        <button
                          type="button"
                          onClick={handleCopyClabe}
                          className="px-3 py-2 rounded-xl bg-[#0A1628] text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiedClabe ? 'Copiada' : 'Copiar'}</span>
                        </button>
                      )}
                    </div>
                    <div className="bg-amber-50/90 border border-amber-200/90 rounded-lg p-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold text-amber-900 uppercase tracking-wider block">
                          Concepto de transferencia (nombre y apellido)
                        </span>
                        <span className={`block text-xs mt-0.5 break-words ${
                          clientName.trim() ? 'font-bold text-[#0A1628]' : 'italic text-amber-700'
                        }`}>
                          {clientName.trim() || 'Escribe tu nombre y apellido arriba'}
                        </span>
                        <span className="text-[10px] text-[#5C6D85] block mt-0.5 leading-snug">
                          Pon tu nombre y apellido exacto en el concepto de tu banco para identificar tu pago al instante.
                        </span>
                      </div>
                      {clientName.trim() && (
                        <button
                          type="button"
                          onClick={handleCopyConcept}
                          className="px-3 py-2 rounded-xl bg-[#0A1628] text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiedConcept ? 'Copiado' : 'Copiar'}</span>
                        </button>
                      )}
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#0A1628]/8 text-sm tabular-nums">
                      <span className="font-semibold text-[#0A1628]">
                        {effectiveSpeiPlan === 'deposit' ? 'Anticipo a transferir hoy' : 'Total a transferir hoy'}
                      </span>
                      <span className="font-bold text-[#9E7312]">${speiAmountToPay.toLocaleString()} MXN</span>
                    </div>
                    {speiRemainingAmount > 0 && (
                      <div className="flex justify-between text-[11px] text-[#5C6D85] tabular-nums">
                        <span>Saldo restante al terminar tu sesión</span>
                        <span className="font-semibold text-[#0A1628]">${speiRemainingAmount.toLocaleString()} MXN</span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#0A1628] block">
                      Comprobante de transferencia (tienes {speiHoldMinutes} min para enviarlo)
                    </p>
                    <label className="flex items-center justify-center gap-2 w-full py-3 px-4 rounded-xl border-2 border-dashed border-[#0A1628]/20 bg-white/70 hover:border-[#0A1628]/40 cursor-pointer text-xs font-semibold text-[#0A1628] transition">
                      <Upload className="w-4 h-4 text-[#C89624]" />
                      <span className="truncate">{speiFile ? speiFile.name : 'Adjuntar captura o PDF (recomendado)'}</span>
                      <input
                        id="b2c-spei-receipt"
                        name="spei_receipt"
                        type="file"
                        accept="image/*,.pdf"
                        onChange={async e => {
                          const raw = e.target.files?.[0] || null
                          if (!raw) {
                            setSpeiFile(null)
                            setSpeiReceiptUrl(null)
                            return
                          }
                          const isImg = raw.type.startsWith('image/')
                          const isPdf = raw.type === 'application/pdf'
                          if ((!isImg && !isPdf) || raw.size > (isImg ? 15 : 5) * 1024 * 1024) {
                            setSlotConflictMsg(isImg ? 'Sube una imagen válida de máximo 15 MB.' : 'Sube una imagen o PDF válido de máximo 5 MB.')
                            e.target.value = ''
                            return
                          }
                          const processed = isImg ? await compressReceiptImageIfNeeded(raw) : raw
                          if (processed.size > 5 * 1024 * 1024) {
                            setSlotConflictMsg('El archivo es demasiado pesado incluso optimizado (máximo 5 MB).')
                            e.target.value = ''
                            return
                          }
                          setSlotConflictMsg(null)
                          setSpeiFile(processed)
                          setSpeiReceiptUrl(null)
                        }}
                        className="hidden"
                      />
                    </label>
                    {speiPreviewUrl && (
                      <div className="rounded-xl overflow-hidden border border-[#0A1628]/10 bg-white p-2 flex items-center gap-3">
                        <img src={speiPreviewUrl} alt="Vista previa comprobante" className="w-12 h-12 rounded-lg object-cover shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-bold text-[#0A1628] truncate">{speiFile?.name}</p>
                          <p className="text-[10px] text-emerald-700">Lista para enviarse {venueAl}</p>
                        </div>
                      </div>
                    )}
                    <p className="text-[11px] text-[#5C6D85] leading-snug">
                      Incluye tu <strong>nombre y apellido</strong> en el concepto del banco, sube la captura de tu transferencia y <strong>{biz.name}</strong> recibirá un aviso para confirmar tu depósito y validar tu reserva.
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={speiBusy || uploadingPromoId || bookingState === 'loading'}
                    onClick={handleConfirmSpeiDirect}
                    className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {(speiBusy || bookingState === 'loading') ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Apartando horario...
                      </>
                    ) : (
                      <span>
                        {speiFile
                          ? `Enviar comprobante y apartar ($${speiAmountToPay.toLocaleString()} MXN) →`
                          : `Apartar horario y transferir $${speiAmountToPay.toLocaleString()} MXN →`}
                      </span>
                    )}
                  </button>
                </div>
              ) : payMode === 'venue' && allowVenueForThisBooking ? (
                <button
                  type="button"
                  onClick={handleConfirmPayAtVenue}
                  disabled={bookingState === 'loading' || uploadingPromoId}
                  className="btn-cta w-full py-4 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {bookingState === 'loading' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Confirmando {bookingMode === 'group' ? 'grupo' : 'cita'}...
                    </>
                  ) : (
                    <span>Apartar sin anticipo y pagar al asistir (${fullPrice.toLocaleString()} MXN) →</span>
                  )}
                </button>
              ) : stripePromise && selectedService ? (
                <Elements stripe={stripePromise}>
                  <StripePaymentForm
                    amount={totalChargeToday}
                    clientName={clientName}
                    clientEmail={clientEmail}
                    captureModePreview={captureModePreview}
                    appointmentDetails={{
                      businessId: biz.id,
                      serviceId: selectedService.id,
                      specialistId: anyStaffSelected ? undefined : selectedStaff?.id,
                      clientId: userId,
                      clientName,
                      clientPhone,
                      clientEmail,
                      appointmentDate: selectedSlot.fullDateStr,
                      timeSlot: selectedTime,
                      manageToken: pendingManageToken,
                      promoApplication: buildPromoApplicationPayload(),
                    }}
                    onPreparePayment={async () => {
                      const promoRes = await resolvePromoVerificationPayload()
                      if (!promoRes.ok) return { ok: false }
                      return {
                        ok: true,
                        promoVerification: promoRes.payload,
                        promoApplication: buildPromoApplicationPayload(),
                      }
                    }}
                    isSubmitting={bookingState === 'loading'}
                    onError={(err) => setSlotConflictMsg(err)}
                    onSuccess={async (paymentIntentId, actualCaptureMode: PaymentCaptureMode) => {
                      if ((!selectedStaff && !anyStaffSelected) || !selectedTime) return
                      const paidAmt = hasRequiredDeposit ? depositAmount : selectedService.price
                      const remAmt = hasRequiredDeposit ? remainingBalance : 0
                      const nextPayStatus = actualCaptureMode === 'manual' ? 'authorized' : 'captured'
                      const promoRes = await resolvePromoVerificationPayload()
                      const token = await insertAppointment({
                        businessId: biz.id,
                        businessSlug: biz.slug,
                        serviceId: selectedService.id,
                        specialistId: anyStaffSelected ? null : (selectedStaff?.id || null),
                        clientId: userId,
                        clientName,
                        clientPhone,
                        clientEmail,
                        appointmentDate: selectedSlot.fullDateStr,
                        timeSlot: selectedTime,
                        totalPrice: selectedService.price,
                        depositPaidAmount: paidAmt,
                        serviceFeeAmount,
                        remainingBalance: remAmt,
                        paymentMethod: 'card',
                        paymentCaptureMode: actualCaptureMode,
                        paymentStatus: nextPayStatus,
                        stripePaymentIntentId: paymentIntentId,
                        stripeSessionId: paymentIntentId,
                        manageToken: pendingManageToken,
                        promoVerification: promoRes.ok ? promoRes.payload : undefined,
                        promoApplication: buildPromoApplicationPayload(),
                      })
                      if (token) {
                        setConfirmedMethodLabel(
                          actualCaptureMode === 'manual'
                            ? 'Respaldo temporal hasta confirmar llegada'
                            : 'Anticipo pagado en línea'
                        )
                        setStep('step5')
                      }
                    }}
                  />
                </Elements>
              ) : (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium text-center">
                  El pago con tarjeta en línea no está disponible por el momento. Selecciona otra opción de pago.
                </div>
              )}

              <p className="text-[11px] text-center text-[#7D8DA3] leading-relaxed">
                Al apartar tu cita aceptas el{' '}
                <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline hover:text-[#0A1628]">
                  Aviso de Privacidad
                </a>{' '}
                y los{' '}
                <a href="/terminos" target="_blank" rel="noopener noreferrer" className="underline hover:text-[#0A1628]">
                  Términos de Uso
                </a>
                .
              </p>
            </div>
          )}

          {/* STEP 5 */}
          {step === 'step5' && (
            <div className="flex flex-col items-center text-center py-6 space-y-5 overflow-hidden">
              <div className="relative w-24 h-24 flex items-center justify-center">
                {Array.from({ length: 16 }).map((_, idx) => {
                  const angle = (Math.PI * 2 * idx) / 16
                  const dist = 48 + (idx % 3) * 14
                  const size = 5 + (idx % 3) * 1.5
                  const palette = ['#D8B25A', '#FCE6A6', '#0A1628', '#22C55E']
                  return (
                    <span
                      key={idx}
                      aria-hidden="true"
                      className="fx-confetti-dot"
                      style={{
                        width: size,
                        height: idx % 2 === 0 ? size : size * 1.6,
                        backgroundColor: palette[idx % palette.length],
                        '--tx': `${Math.round(Math.cos(angle) * dist)}px`,
                        '--ty': `${Math.round(Math.sin(angle) * dist)}px`,
                        '--rot': `${idx * 42}deg`,
                      } as React.CSSProperties}
                    />
                  )
                })}
                <div
                  className="fx-check-circle relative z-10 w-20 h-20 rounded-full flex items-center justify-center shadow-lg"
                  style={{ backgroundColor: primaryCol, color: accentOnPrimary }}
                >
                  <svg width="38" height="38" viewBox="0 0 36 36" fill="none" aria-hidden="true">
                    <path
                      className="fx-check-path"
                      d="M8 19L15 26L28 11"
                      stroke="currentColor"
                      strokeWidth="3.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              </div>
              <div>
                <h2 className="text-2xl font-bold text-[#0A1628]">
                  {payMode === 'spei_direct'
                    ? (bookingMode === 'group' ? 'Grupo apartado · Validando depósito' : 'Lugar apartado · Validando depósito')
                    : (bookingMode === 'group' ? 'Cita de grupo confirmada' : 'Cita confirmada')}
                </h2>
                <p className="text-[#5C6D85] text-sm mt-1">
                  {payMode === 'spei_direct'
                    ? `${biz.name} recibió tu aviso. En cuanto confirme tu transferencia recibirás una notificación de confirmación.`
                    : (bookingMode === 'group' && groupResult
                        ? `Se reservaron ${groupResult.groupSize} lugares (${groupResult.schedulingMode === 'simultaneous' ? 'atención simultánea' : 'turnos consecutivos'})`
                        : 'Tu horario ya quedó reservado en la agenda')}
                </p>
              </div>

              <div className="w-full glass-card-light rounded-2xl p-5 text-left space-y-3">
                {bookingMode === 'group' && groupResult ? (
                  <>
                    <div className="flex items-center gap-2 flex-wrap pb-2 border-b border-[#0A1628]/8">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#0A1628] text-[#F4D584]">
                        <Users className="w-3 h-3" />
                        Grupo · {groupResult.groupSize} personas
                      </span>
                      {groupResult.clientFolio && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[#D8B25A]/15 text-[#9E7312] border border-[#D8B25A]/35">
                          Tu # cliente {groupResult.clientFolio}
                        </span>
                      )}
                    </div>
                    <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">Negocio</span><span className="font-bold text-[#0A1628]">{biz.name}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">Fecha</span><span className="font-bold text-[#0A1628]">{selectedSlot.dayName} {selectedSlot.dayNumber} {selectedSlot.monthName}</span></div>
                    <div className="space-y-2 pt-1">
                      {groupResult.appointments.map((item, idx) => (
                        <div key={item.appointmentId || idx} className="rounded-xl bg-[#0A1628]/[0.03] border border-[#0A1628]/8 px-3 py-2 text-xs flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-[#0A1628] truncate">
                              {item.guestName} {item.appointmentFolio ? <span className="font-mono text-[10px] text-[#9E7312]">· {item.appointmentFolio}</span> : null}
                            </p>
                            <p className="text-[#5C6D85] truncate">
                              {item.serviceName} · {item.specialistName}
                            </p>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <p className="font-bold text-[#0A1628]">{item.timeSlot} hrs</p>
                            <p className="text-[#5C6D85]">${item.price.toLocaleString()}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    {(appointmentFolio || clientFolio) && (
                      <div className="flex items-center gap-2 flex-wrap pb-2 border-b border-[#0A1628]/8">
                        {appointmentFolio && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[#0A1628] text-[#F4D584]">
                            Folio cita {appointmentFolio}
                          </span>
                        )}
                        {clientFolio && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[#D8B25A]/15 text-[#9E7312] border border-[#D8B25A]/35">
                            Tu # cliente {clientFolio}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">Negocio</span><span className="font-bold text-[#0A1628]">{biz.name}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">{staffTerm}</span><span className="font-bold text-[#0A1628]">{selectedStaffDisplay}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">Servicio</span><span className="font-bold text-[#0A1628]">{selectedService?.name}</span></div>
                    <div className="flex justify-between text-sm"><span className="text-[#5C6D85]">Fecha</span><span className="font-bold text-[#0A1628]">{selectedSlot.dayName} {selectedSlot.dayNumber} {selectedSlot.monthName} · {selectedTime} hrs</span></div>
                  </>
                )}
                <div className="flex justify-between items-start gap-4 text-sm">
                  <span className="text-[#5C6D85] shrink-0">Modalidad</span>
                  <span className="font-semibold text-emerald-700 text-right">{confirmedMethodLabel}</span>
                </div>
                <div className="h-px bg-[#0A1628]/8" />
                <div className="flex justify-between text-base tabular-nums">
                  <span className="font-bold text-[#0A1628]">{bookingMode === 'group' ? 'Total del grupo' : 'Precio del servicio'}</span>
                  <span className="font-bold text-[#9E7312]">${(bookingMode === 'group' && groupResult ? groupResult.totalPrice : (selectedService?.price || 0)).toLocaleString()} MXN</span>
                </div>
                {(payMode === 'stripe' || payMode === 'spei_direct') && (hasRequiredDeposit || serviceFeeAmount > 0 || payMode === 'spei_direct') && (
                  <div className="space-y-1 text-xs text-[#5C6D85] tabular-nums">
                    <div className="flex justify-between items-center gap-3 flex-wrap">
                      <span>
                        {payMode === 'spei_direct'
                          ? `Monto a validar por SPEI: $${speiAmountToPay.toLocaleString()} MXN`
                          : `Anticipo aplicado: $${depositAmount.toLocaleString()} MXN`}
                      </span>
                      {payMode === 'stripe' && serviceFeeAmount > 0 && <span>Tarifa en línea: ${serviceFeeAmount.toLocaleString()} MXN</span>}
                    </div>
                    {(payMode === 'spei_direct' ? speiRemainingAmount : remainingBalance) > 0 ? (
                      <div className="flex justify-between font-semibold text-[#0A1628]">
                        <span>Saldo restante al terminar tu sesión:</span>
                        <span>${(payMode === 'spei_direct' ? speiRemainingAmount : remainingBalance).toLocaleString()} MXN</span>
                      </div>
                    ) : payMode === 'spei_direct' && (
                      <div className="flex justify-between font-semibold text-emerald-700">
                        <span>Estado de liquidación:</span>
                        <span>Servicio 100% liquidado al validar</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {payMode === 'spei_direct' && !speiReceiptUrl && (confirmedCreditToken || manageToken) && onManageAppointment && (
                <div className="w-full rounded-2xl bg-amber-50 border border-amber-300 p-4 text-left space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <Upload className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-amber-950">
                        Falta subir tu captura de transferencia · tienes {speiHoldMinutes} min
                      </p>
                      <p className="text-[11px] text-amber-900 mt-0.5 leading-snug">
                        Sube tu comprobante para que {biz.name} pueda verificar tu depósito y confirmar tu horario definitivamente.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onManageAppointment((confirmedCreditToken || manageToken)!)}
                    className="w-full py-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Subir captura de transferencia ahora</span>
                  </button>
                </div>
              )}

              <div className="w-full glass-card-light rounded-2xl p-4 space-y-3 text-left">
                {biz.logoUrl && (
                  <div className="flex items-center gap-2.5 pb-2 border-b border-[#0A1628]/8">
                    <img src={biz.logoUrl} alt={biz.name} className="w-8 h-8 rounded-xl object-cover bg-white border border-[#0A1628]/10 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#0A1628] truncate">{biz.name}</p>
                      <p className="text-[11px] text-[#5C6D85] truncate">{formatLocation(biz.address, biz.city)}</p>
                    </div>
                  </div>
                )}
                <p className="text-xs font-semibold text-[#132238] leading-relaxed">
                  Tu cita ya quedó guardada dentro de la app. Puedes reprogramar o cancelar (hasta {cancelWindowHours}h antes) directo desde la pestaña <strong className="text-[#0A1628]">Citas</strong>.
                </p>

                <IOSPushGuide
                  variant="post-booking"
                  businessName={biz.name}
                  cancelWindowHours={cancelWindowHours}
                  userId={userId}
                  onRequestGoogleLogin={handleGoogleLoginPostBooking}
                  onEnablePush={handleEnablePushPostBooking}
                  busy={iosPushBusy}
                />

                {((selectedService && selectedTime) || (bookingMode === 'group' && groupResult && selectedTime)) && (
                  <button
                    type="button"
                    onClick={() => {
                      const isGroup = bookingMode === 'group' && groupResult
                      const primaryToken = confirmedCreditToken || manageToken || groupResult?.appointments?.[0]?.manageToken
                      downloadAppointmentICS({
                        businessName: biz.name,
                        serviceName: isGroup
                          ? `Cita de grupo (${groupResult.groupSize} personas)`
                          : (selectedService?.name || 'Servicio'),
                        specialistName: isGroup
                          ? (groupResult.appointments.map(a => a.specialistName).filter((v, i, arr) => arr.indexOf(v) === i).join(', ') || 'Equipo')
                          : selectedStaffDisplay,
                        dateStr: selectedSlot.fullDateStr,
                        timeSlot: selectedTime,
                        durationMinutes: isGroup ? Math.max(30, groupTotalDuration) : (selectedService?.durationMinutes || 45),
                        address: biz.address,
                        city: biz.city,
                        manageUrl: primaryToken
                          ? `${window.location.origin}/?manage=${primaryToken}`
                          : window.location.href,
                      })
                    }}
                    className="w-full py-2.5 px-3 rounded-xl border border-[#0A1628]/15 bg-white hover:bg-[#0A1628]/[0.03] text-[#0A1628] text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Calendar className="w-4 h-4 text-[#C89624]" />
                    <span>Agregar a mi Calendario (Apple / Google)</span>
                  </button>
                )}

                <DirectionsButton
                  destination={{
                    name: biz.name,
                    address: biz.address,
                    city: biz.city,
                    latitude: biz.latitude,
                    longitude: biz.longitude,
                    mapsUrl: biz.mapsUrl,
                  }}
                  label="Cómo llegar"
                  className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                />

                <div className="flex flex-col sm:flex-row gap-2">
                  {(confirmedCreditToken || manageToken) && onManageAppointment && (
                    <button
                      type="button"
                      onClick={() => onManageAppointment((confirmedCreditToken || manageToken)!)}
                      className="flex-1 py-3 px-4 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold flex items-center justify-center gap-2 hover:opacity-95 transition cursor-pointer"
                    >
                      <Settings2 className="w-4 h-4" />
                      <span>Gestionar mi cita</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleInstallAppFromReceipt}
                    className="flex-1 py-3 px-4 rounded-xl bg-[#0A1628]/[0.06] hover:bg-[#0A1628]/[0.11] text-[#0A1628] text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-[#C89624]" />
                    <span>Descargar aplicación</span>
                  </button>
                </div>

                {installHint && (
                  <p className="text-[11px] text-[#5C6D85] font-medium pt-0.5">{installHint}</p>
                )}
              </div>

              {showIOSModal && (
                <IOSPushGuide
                  forceOpenModal
                  businessName={biz.name}
                  cancelWindowHours={cancelWindowHours}
                  onCloseModal={() => setShowIOSModal(false)}
                />
              )}

              <button
                onClick={resetBooking}
                className="btn-cta w-full py-3.5 rounded-xl text-sm transition cursor-pointer"
              >
                Volver al negocio
              </button>
            </div>
          )}
        </main>
        {expressModalEl}
        {reviewsModalEl}
        {showWelcomeSplash && !bizLoading && biz.name && (
          <StudioWelcomeSplash
            slug={biz.slug}
            businessName={biz.name}
            logoUrl={biz.logoUrl}
            tagline={catInfo?.label || 'Tu espacio, tu momento'}
            verticalKey={biz.verticalKey || biz.category}
            primaryColor={primaryCol}
            accentColor={accentCol}
            onFinish={() => setShowWelcomeSplash(false)}
          />
        )}
      </div>
    )
  }

  /* ── MAIN BUSINESS PAGE (Frosted Pearl Glass + Brand Chameleon) ── */
  const locationText = formatLocation(biz.address, biz.city)
  const cleanCtaText = (biz.ctaText || 'Agendar cita').replace(/^✦\s*/, '')

  return (
    <div className="min-h-screen pearl-bg flex flex-col">
      <header className="glass-header-light px-4 sm:px-6 py-3 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Volver"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-[#0A1628]/[0.06] active:scale-95 transition shrink-0 cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-5 h-5 text-[#0A1628]" />
            </button>
            <span className="hidden sm:inline-flex items-center gap-2 shrink-0">
              <ElevateLogo variant="light" size="sm" showTagline={false} />
              <span className="text-[#CBD5E1] font-light">|</span>
            </span>
            {biz.logoUrl && (
              <img
                src={biz.logoUrl}
                alt={biz.name}
                className="w-8 h-8 rounded-xl object-cover bg-white border border-[#0A1628]/10 shadow-sm shrink-0"
              />
            )}
            <div className="text-sm sm:text-base font-bold text-[#0A1628] truncate">{biz.name}</div>
            {biz.isOpen && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                <span className="relative flex h-2 w-2">
                  <span className="fx-live-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                Abierto
              </span>
            )}
          </div>
          {effectiveDisplayReviewCount > 0 && effectiveDisplayRating > 0 && (
            <button
              type="button"
              onClick={() => setReviewsOpen(true)}
              aria-label="Ver reseñas"
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-200/80 text-xs font-bold text-[#9E7312] shrink-0 tabular-nums transition cursor-pointer"
            >
              <Star className="w-3.5 h-3.5 fill-[#D8B25A] text-[#D8B25A]" />
              <span>{formatRatingComma(effectiveDisplayRating)}</span>
              {effectiveSatisfactionPct !== null && (
                <span className="text-[#0A1628]/70 font-semibold">· {effectiveSatisfactionPct}%</span>
              )}
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-3xl mx-auto w-full px-4 sm:px-6 pt-4 pb-32 space-y-5">
        {/* Carrusel Unificado: Portada Principal (10s) → Flyers (5s c/u) → Portada (10s) · Toca para pausar */}
        <section className="cinema-hero-stage overflow-hidden bg-white/95">
          <div
            className="relative group"
            onMouseEnter={() => setCarouselPaused(true)}
            onMouseLeave={() => setCarouselPaused(false)}
            onTouchStart={() => setCarouselPaused(true)}
            onTouchEnd={() => setCarouselPaused(false)}
          >
            {heroTotalSlides > 1 && carouselLockedPaused && (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation()
                  setCarouselLockedPaused(false)
                }}
                className="absolute top-3 left-3 z-20 px-2.5 py-1 rounded-full bg-black/65 hover:bg-black/80 backdrop-blur-md text-white text-[11px] font-semibold flex items-center gap-1.5 shadow-md cursor-pointer transition"
              >
                <Pause className="w-3 h-3 text-[#F4D584]" />
                <span>Pausado · Toca para seguir</span>
                <Play className="w-3 h-3 text-[#F4D584]" />
              </button>
            )}
            <div
              ref={bannerScrollRef}
              onScroll={e => {
                const el = e.currentTarget
                if (el.clientWidth > 0) {
                  const nextIdx = Math.min(
                    heroTotalSlides - 1,
                    Math.max(0, Math.round(el.scrollLeft / el.clientWidth))
                  )
                  setBannerIdx(prev => (prev === nextIdx ? prev : nextIdx))
                }
              }}
              className="flex overflow-x-auto scrollbar-none snap-x snap-mandatory scroll-smooth"
            >
              {/* Slide 0: Portada Principal (sin zoom recortado: imagen completa object-contain + fondo ambiente) */}
              <div
                onClick={() => {
                  if (heroTotalSlides > 1) setCarouselLockedPaused(prev => !prev)
                }}
                className={`snap-start shrink-0 w-full relative h-[300px] sm:h-[380px] flex flex-col justify-end p-5 sm:p-6 overflow-hidden ${heroTotalSlides > 1 ? 'cursor-pointer' : ''}`}
                style={{ backgroundColor: primaryCol, color: primaryTextCol }}
              >
                {biz.bannerUrl && biz.bannerMediaType !== 'video' && (
                  <img
                    src={biz.bannerUrl}
                    alt=""
                    aria-hidden="true"
                    className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 pointer-events-none"
                  />
                )}
                {biz.bannerUrl && (
                  biz.bannerMediaType === 'video' ? (
                    <video
                      src={biz.bannerUrl}
                      autoPlay
                      muted
                      loop
                      playsInline
                      preload="metadata"
                      className="absolute inset-0 w-full h-full object-contain object-center opacity-100"
                    />
                  ) : (
                    <img
                      src={biz.bannerUrl}
                      alt={biz.name}
                      className="absolute inset-0 w-full h-full object-contain object-center opacity-100"
                    />
                  )
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent pointer-events-none" />
                <div className="relative z-10 flex items-end gap-3.5">
                  {biz.logoUrl ? (
                    <img src={biz.logoUrl} alt={biz.name} className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl object-cover bg-white/95 p-0.5 shadow-md shrink-0" />
                  ) : (
                    <div
                      className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center shadow-md shrink-0"
                      style={{ backgroundColor: accentCol, color: accentTextCol }}
                    >
                      <CategoryIcon iconKey={catInfo?.iconKey || 'store'} className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <h1 className="text-white font-bold text-xl sm:text-2xl leading-tight truncate drop-shadow-sm">{biz.name}</h1>
                    <p className="text-white/90 text-xs sm:text-sm mt-0.5 truncate drop-shadow-sm">{catInfo?.label || 'Reservas en línea'}</p>
                  </div>
                </div>
              </div>

              {/* Slides 1..N: Flyers del Carrusel (toca la imagen para pausar/reanudar; botón inferior activa promoción) */}
              {biz.banners.map((banner) => {
                const mediaUrl = banner.imageUrl || biz.bannerUrl
                const isVideo = banner.mediaType === 'video' || (!banner.imageUrl && biz.bannerMediaType === 'video')
                return (
                  <div
                    key={banner.id}
                    className="snap-start shrink-0 w-full relative h-[300px] sm:h-[380px] overflow-hidden flex items-center justify-center cursor-pointer"
                    style={{ backgroundColor: primaryCol }}
                    onClick={() => setCarouselLockedPaused(prev => !prev)}
                  >
                    {mediaUrl && !isVideo && (
                      <img
                        src={mediaUrl}
                        alt=""
                        aria-hidden="true"
                        className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45 pointer-events-none"
                      />
                    )}
                    {mediaUrl && (
                      isVideo ? (
                        <video
                          src={mediaUrl}
                          autoPlay
                          muted
                          loop
                          playsInline
                          controls={false}
                          className="relative z-10 w-full h-full object-contain opacity-100"
                        />
                      ) : (
                        <img
                          src={mediaUrl}
                          alt={banner.title || biz.name}
                          className="relative z-10 w-full h-full object-contain opacity-100"
                        />
                      )
                    )}
                    {mediaUrl && (
                      <button
                        type="button"
                        aria-label="Ampliar aviso"
                        onClick={e => {
                          e.stopPropagation()
                          setZoomBanner({
                            url: mediaUrl,
                            title: banner.title || biz.name,
                            subtitle: banner.subtitle || undefined,
                            isVideo,
                            banner,
                          })
                        }}
                        className="absolute top-3 right-3 z-20 w-8 h-8 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            {heroTotalSlides > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Slide anterior"
                  onClick={() => goToBanner(bannerIdx - 1)}
                  className="absolute left-2.5 top-[150px] sm:top-[190px] -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Siguiente slide"
                  onClick={() => goToBanner(bannerIdx + 1)}
                  className="absolute right-2.5 top-[150px] sm:top-[190px] -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                {/* Barra sutil de progreso (10s portada / 5s cada flyer) */}
                <div className="h-[2.5px] w-full bg-[#0A1628]/8 overflow-hidden">
                  {step === 'home' && !showWelcomeSplash && !zoomBanner && !isCarouselFrozen ? (
                    <div
                      key={`hero-prog-${bannerIdx}-${heroTotalSlides}`}
                      className="h-full"
                      style={{
                        background: `linear-gradient(90deg, ${primaryCol}, ${accentCol})`,
                        animation: `splashBarFill ${bannerIdx === 0 ? 10 : 5}s linear forwards`,
                      }}
                    />
                  ) : (
                    <div
                      className="h-full w-full opacity-40"
                      style={{ backgroundColor: accentCol }}
                    />
                  )}
                </div>

                {/* Pie limpio para el flyer activo (sin tapar la imagen) */}
                {bannerIdx > 0 && (() => {
                  const activeFlyer = biz.banners[bannerIdx - 1]
                  if (!activeFlyer) {
                    return null
                  }
                  return (
                    <div className="px-4 py-3 sm:px-5 sm:py-3.5 bg-white/95 border-b border-[#0A1628]/6">
                      {activeFlyer.tag && (
                        <span
                          className="inline-block px-2.5 py-0.5 text-[10px] font-bold rounded-full mb-1.5"
                          style={{ backgroundColor: accentCol, color: accentTextCol }}
                        >
                          {activeFlyer.tag}
                        </span>
                      )}
                      {activeFlyer.title && (
                        <h2 className="text-[#0A1628] font-bold text-base leading-snug whitespace-pre-line">{activeFlyer.title}</h2>
                      )}
                      {activeFlyer.subtitle && (
                        <p className="text-[#5C6D85] text-xs mt-0.5 leading-relaxed">{activeFlyer.subtitle}</p>
                      )}
                      {activeFlyer.price && (
                        <p className="font-bold text-sm mt-1 tabular-nums text-[#0A1628]">
                          {activeFlyer.price}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => handleActivateCarouselBanner(activeFlyer, bannerIdx - 1)}
                        className="mt-2.5 w-full py-2 px-3 rounded-xl bg-[#0A1628] hover:opacity-95 text-[#F4D584] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                      >
                        <Gift className="w-3.5 h-3.5" />
                        <span>Hacer válida esta promoción →</span>
                      </button>
                    </div>
                  )
                })()}

                <div className="flex justify-center gap-1.5 py-2.5 bg-white/95">
                  {Array.from({ length: heroTotalSlides }).map((_, i) => (
                    <button
                      key={i === 0 ? 'hero-cover-dot' : (biz.banners[i - 1]?.id || `banner-dot-${i}`)}
                      type="button"
                      aria-label={i === 0 ? 'Ver portada principal' : `Ver aviso ${i}`}
                      onClick={() => goToBanner(i)}
                      className="h-1.5 rounded-full transition-all cursor-pointer"
                      style={{
                        width: i === bannerIdx ? 22 : 6,
                        backgroundColor: i === bannerIdx ? primaryCol : '#CBD5E1',
                      }}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        </section>

        {/* Lightbox para ver flyers del carrusel en pantalla completa */}
        {zoomBanner && (
          <div
            className="fixed inset-0 z-[95] bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-4"
            onClick={() => setZoomBanner(null)}
          >
            <button
              type="button"
              aria-label="Cerrar vista ampliada"
              onClick={() => setZoomBanner(null)}
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="max-w-3xl w-full flex flex-col items-center gap-3" onClick={e => e.stopPropagation()}>
              {zoomBanner.isVideo ? (
                <video
                  src={zoomBanner.url}
                  controls
                  autoPlay
                  playsInline
                  className="max-w-full max-h-[82vh] object-contain rounded-2xl"
                />
              ) : (
                <img
                  src={zoomBanner.url}
                  alt={zoomBanner.title}
                  className="max-w-full max-h-[82vh] object-contain rounded-2xl"
                />
              )}
              {(zoomBanner.title || zoomBanner.subtitle) && (
                <div className="text-center max-w-lg px-2">
                  {zoomBanner.title && <p className="text-white font-bold text-base">{zoomBanner.title}</p>}
                  {zoomBanner.subtitle && <p className="text-white/80 text-xs mt-0.5">{zoomBanner.subtitle}</p>}
                </div>
              )}
              {zoomBanner.banner && (
                <button
                  type="button"
                  onClick={() => {
                    const b = zoomBanner.banner!
                    setZoomBanner(null)
                    handleActivateCarouselBanner(b, Math.max(0, biz.banners.indexOf(b)))
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#D8B25A] hover:bg-[#E5C470] text-[#0A1628] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Gift className="w-4 h-4" />
                  <span>Hacer válida esta promoción →</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Información del Negocio */}
        <section className="glass-card-light rounded-3xl p-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="flex items-start gap-2.5 text-[#132238]">
              <MapPin className="w-4 h-4 shrink-0 mt-0.5" style={{ color: accentCol }} />
              <span className="font-medium leading-snug">{locationText}</span>
            </div>
            <div className="flex items-center justify-between sm:justify-end gap-2 flex-wrap">
              <DirectionsButton
                destination={{
                  name: biz.name,
                  address: biz.address,
                  city: biz.city,
                  latitude: biz.latitude,
                  longitude: biz.longitude,
                  mapsUrl: biz.mapsUrl,
                }}
                label="Cómo llegar"
                className="px-3 py-1.5 rounded-lg bg-[#0A1628] text-[#F4D584] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              />
            </div>
            <div className="flex items-center gap-2.5 text-[#132238]">
              <Clock className="w-4 h-4 shrink-0" style={{ color: accentCol }} />
              <span className="font-medium">{biz.schedule}</span>
            </div>
            <div className="sm:text-right">
              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${biz.isOpen ? 'text-emerald-700' : 'text-amber-700'}`}>
                <span className="relative flex h-2 w-2">
                  {biz.isOpen && <span className="fx-live-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" />}
                  <span className={`relative inline-flex rounded-full h-2 w-2 ${biz.isOpen ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                </span>
                {biz.isOpen ? 'Disponible para reservas' : 'Temporalmente en pausa'}
              </span>
            </div>
          </div>
        </section>

        {/* Banner compacto para completar WhatsApp si entró con Google sin teléfono */}
        {userId && clientPhone.replace(/\D/g, '').length < 10 && (
          <form onSubmit={handleSaveQuickPhone} className="glass-card-light rounded-2xl p-3.5 border border-[#D8B25A]/35 flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-[#0A1628]">Agrega tu WhatsApp para reconocerte</p>
              <p className="text-[11px] text-[#5C6D85]">
                {retouchModuleEnabled
                  ? `Así ${venueTerm} activa tus retoques y beneficios de ${isFemaleClientVertical ? 'clienta' : 'cliente'} frecuente.`
                  : `Así ${venueTerm} activa tu seguimiento y beneficios de cliente frecuente.`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="tel"
                inputMode="numeric"
                placeholder="10 dígitos"
                value={quickPhoneInput}
                onChange={e => setQuickPhoneInput(e.target.value)}
                className="w-36 glass-input-light rounded-xl px-3 py-2 text-xs text-[#0A1628] outline-none"
              />
              <button
                type="submit"
                disabled={savingQuickPhone}
                className="px-3.5 py-2 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
              >
                {savingQuickPhone ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
            {quickPhoneMsg && <p className="text-[11px] font-semibold text-emerald-700 sm:hidden">{quickPhoneMsg}</p>}
          </form>
        )}
        {quickPhoneMsg && (
          <p className="hidden sm:block text-[11px] font-semibold text-emerald-700 -mt-2 px-2">{quickPhoneMsg}</p>
        )}

        {/* Selector de pestaña: Servicios vs Promociones activas (solo si hay promos vigentes) */}
        {activePromotions.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#0A1628]/[0.06] border border-[#0A1628]/8">
            <button
              type="button"
              onClick={() => setHomeTab('servicios')}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                homeTab === 'servicios'
                  ? 'bg-white text-[#0A1628] shadow-sm'
                  : 'text-[#5C6D85] hover:text-[#0A1628]'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Servicios</span>
            </button>
            <button
              type="button"
              onClick={() => setHomeTab('promociones')}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                homeTab === 'promociones'
                  ? 'bg-white text-[#0A1628] shadow-sm'
                  : 'text-[#5C6D85] hover:text-[#0A1628]'
              }`}
            >
              <Tag className="w-3.5 h-3.5 text-[#C89624]" />
              <span>Promociones activas ({activePromotions.length})</span>
            </button>
          </div>
        )}

        {/* Pestaña dedicada: Promociones activas */}
        {activePromotions.length > 0 && homeTab === 'promociones' && (
          <section id="b2c-promociones-section" className="glass-card-light rounded-3xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#0A1628] uppercase tracking-wider flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#C89624]" />
                <span>Promociones activas</span>
              </h3>
              <span className="text-xs font-semibold text-[#9E7312]">{activePromotions.length} vigente{activePromotions.length === 1 ? '' : 's'}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {activePromotions.map(promo => (
                <div
                  key={promo.id}
                  onClick={() => handleActivatePromo(promo)}
                  className={`rounded-2xl border border-[#0A1628]/10 bg-white/85 overflow-hidden transition shadow-sm ${biz.isOpen || promo.promoType === 'referral' || promo.promoType === 'loyalty' ? 'cursor-pointer hover:border-[#0A1628]/30' : 'opacity-70 cursor-not-allowed'}`}
                >
                  {promo.mediaUrl && (
                    <div className="h-36 w-full overflow-hidden bg-slate-900">
                      {promo.mediaType === 'video' ? (
                        <video src={promo.mediaUrl} autoPlay muted loop playsInline preload="metadata" controls={false} className="w-full h-full object-cover" />
                      ) : (
                        <img src={promo.mediaUrl} alt={promo.title} className="w-full h-full object-cover" />
                      )}
                    </div>
                  )}
                  <div className="p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-[#0A1628] truncate">{promo.title}</p>
                      {promo.discountLabel && (
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0"
                          style={{ backgroundColor: accentCol, color: accentTextCol }}
                        >
                          {promo.discountLabel}
                        </span>
                      )}
                    </div>
                    {promo.description && <p className="text-xs text-[#5C6D85] line-clamp-2">{promo.description}</p>}
                    <div className="flex items-center justify-between pt-1.5 border-t border-[#0A1628]/6 tabular-nums">
                      {promo.promoPrice !== null && promo.promoPrice !== undefined ? (
                        <span className="text-sm font-bold text-[#9E7312]">${promo.promoPrice.toLocaleString()} MXN</span>
                      ) : (
                        <span className="text-[11px] font-semibold text-[#9E7312]">Promoción especial</span>
                      )}
                      {promo.validUntil ? (
                        <span className="text-[10px] text-[#7D8DA3]">Vence {promo.validUntil}</span>
                      ) : (
                        <span className="text-[10px] text-emerald-700 font-semibold">Vigente</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Servicios */}
        {(activePromotions.length === 0 || homeTab === 'servicios') && (
        <section className="glass-card-light rounded-3xl p-5 space-y-3">
          {lastCompletedResolved && biz.isOpen && (
            <div className="rounded-2xl bg-gradient-to-r from-[#0A1628]/[0.04] via-[#D8B25A]/[0.10] to-[#0A1628]/[0.03] border border-[#D8B25A]/35 px-3.5 py-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#9E7312]">
                  Tu último servicio · {lastCompletedResolved.agoLabel}
                </p>
                <p className="text-xs sm:text-sm font-bold text-[#0A1628] truncate">
                  {lastCompletedResolved.previousName}
                  <span className="font-semibold text-[#5C6D85] ml-1.5 tabular-nums">
                    ${lastCompletedResolved.service.price.toLocaleString()}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (lastCompletedResolved.hasRetouches) {
                    openServiceExpress(lastCompletedResolved.service)
                  } else {
                    handleBookFromExpress(lastCompletedResolved.service)
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-[#0A1628] hover:opacity-90 text-[#F4D584] text-[11px] font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{lastCompletedResolved.hasRetouches ? 'Agendar retoque / repetir' : 'Repetir servicio'}</span>
              </button>
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-[#0A1628] uppercase tracking-wider">Servicios disponibles</h3>
              <p className="text-[11px] text-[#5C6D85]">Toca un servicio para ver fotos, modelos y agendar</p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0A1628]/[0.06] shrink-0">
              <button
                type="button"
                onClick={() => setCatalogLayout('grid')}
                aria-label="Vista cuadrícula"
                title="Vista cuadrícula"
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  catalogLayout === 'grid' ? 'bg-white text-[#0A1628] shadow-sm' : 'text-[#5C6D85] hover:text-[#0A1628]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCatalogLayout('list')}
                aria-label="Vista lista"
                title="Vista lista"
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  catalogLayout === 'list' ? 'bg-white text-[#0A1628] shadow-sm' : 'text-[#5C6D85] hover:text-[#0A1628]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          {serviceCategories.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
              <button
                type="button"
                onClick={() => setSelectedServiceCategory('all')}
                style={selectedServiceCategory === 'all' ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                className={`shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                  selectedServiceCategory === 'all'
                    ? 'shadow-sm'
                    : 'bg-white/75 text-[#0A1628] border-[#0A1628]/12 hover:border-[#0A1628]/30'
                }`}
              >
                Todas ({baseServices.length})
              </button>
              {serviceCategories.map(cat => (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => setSelectedServiceCategory(cat.name)}
                  style={selectedServiceCategory === cat.name ? { backgroundColor: primaryCol, color: primaryTextCol, borderColor: primaryCol } : undefined}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold border transition cursor-pointer whitespace-nowrap ${
                    selectedServiceCategory === cat.name
                      ? 'shadow-sm'
                      : 'bg-white/75 text-[#0A1628] border-[#0A1628]/12 hover:border-[#0A1628]/30'
                  }`}
                >
                  {cat.name} ({cat.count})
                </button>
              ))}
            </div>
          )}
          <div className="space-y-4">
            {groupedBaseServices.map(group => (
              <div key={group.category} className="space-y-2">
                <div className="flex items-center gap-2 pt-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#0A1628]">
                    {group.category}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#0A1628]/[0.07] text-[#5C6D85] tabular-nums">
                    {group.items.length}
                  </span>
                  <div className="flex-1 h-px bg-[#0A1628]/10" />
                </div>
                <div className={catalogLayout === 'grid' ? 'grid grid-cols-2 sm:grid-cols-3 gap-3' : 'space-y-2.5'}>
                  {catalogLayout === 'grid'
                    ? group.items.map(svc => renderServiceGridCard(svc, 'home-grid'))
                    : group.items.map(svc => {
              const hasRetouches = getRetouchChildren(svc.id).length > 0
              const cardEl = (
                <div
                  onClick={() => openServiceExpress(svc, null)}
                  className={`flex items-center gap-3 text-sm cursor-pointer p-3 transition active:scale-[0.99] ${
                    svc.isVip
                      ? 'bg-white/95 rounded-[15.5px]'
                      : 'bg-white/75 hover:bg-white border border-[#0A1628]/8 hover:border-[#0A1628]/25 rounded-2xl'
                  }`}
                >
                  {svc.mediaUrl ? (
                    svc.mediaType === 'video' ? (
                      <video src={svc.mediaUrl} autoPlay muted loop playsInline preload="metadata" controls={false} className="w-10 h-10 rounded-xl object-cover shrink-0" />
                    ) : (
                      <img src={svc.mediaUrl} alt={svc.name} className="w-10 h-10 rounded-xl object-cover shrink-0" />
                    )
                  ) : (
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${primaryCol}12`, color: primaryCol }}
                    >
                      {svc.isVip ? <Crown className="w-4 h-4" /> : <CategoryIcon iconKey={catInfo?.iconKey || 'store'} className="w-4 h-4" />}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-[#0A1628]">{svc.name}</span>
                      {svc.isVip && (
                        <span
                          className="px-2 py-0.5 rounded-full text-[9px] font-bold"
                          style={{ backgroundColor: accentCol, color: accentTextCol }}
                        >
                          VIP
                        </span>
                      )}
                      {hasRetouches && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-[#0A1628]/[0.06] text-[#5C6D85]">
                          Opciones de retoque
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#5C6D85] tabular-nums">{svc.durationMinutes} min</p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <span className="font-bold text-[#0A1628]">${svc.price.toLocaleString()} MXN</span>
                  </div>
                </div>
              )
              return svc.isVip ? (
                <div key={svc.id} className="fx-vip-border shadow-sm">{cardEl}</div>
              ) : (
                <React.Fragment key={svc.id}>{cardEl}</React.Fragment>
              )
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
        )}

        {/* Equipo */}
        {biz.staff.length > 0 && (
          <section className="glass-card-light rounded-3xl p-5 space-y-3">
            <h3 className="text-xs font-bold text-[#0A1628] uppercase tracking-wider">
              Nuestro equipo
            </h3>
            <div className="flex gap-3 overflow-x-auto pb-1 scrollbar-none">
              {biz.staff.map(sp => {
                const st = statusConfig[sp.status] || statusConfig.disponible
                return (
                  <div key={sp.id} className="shrink-0 bg-white/75 border border-[#0A1628]/8 rounded-2xl p-3 flex flex-col items-center gap-1.5 w-32 text-center">
                    <div className="relative">
                      {sp.avatarUrl ? (
                        <img
                          src={sp.avatarUrl}
                          alt={sp.name}
                          className="w-14 h-14 rounded-full object-cover object-[50%_20%] border-2 border-white shadow-sm"
                        />
                      ) : (
                        <div
                          className="w-14 h-14 rounded-full border-2 border-white shadow-sm flex items-center justify-center text-sm font-bold"
                          style={{ backgroundColor: primaryCol, color: accentOnPrimary }}
                        >
                          {getInitials(sp.name)}
                        </div>
                      )}
                      <span className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-white ${st.dot}`} />
                    </div>
                    <p className="text-xs font-bold text-[#0A1628] truncate w-full">{sp.name}</p>
                    <p className="text-[10px] text-[#5C6D85] line-clamp-2 leading-tight w-full">{sp.role}</p>
                    <span className={`text-[10px] font-semibold ${st.text}`}>{st.label}</span>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {/* Reseñas preview */}
        <section className="glass-card-light rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-[#0A1628] uppercase tracking-wider">Reseñas</h3>
              <p className="text-[11px] text-[#5C6D85]">
                {reviewsHook.summary.totalCount > 0
                  ? `${reviewsHook.summary.totalCount} ${reviewsHook.summary.totalCount === 1 ? 'opinión verificada' : 'opiniones verificadas'}`
                  : 'Conoce la experiencia de nuestros clientes'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReviewsOpen(true)}
              className="px-3 py-1.5 rounded-full bg-[#0A1628]/[0.06] hover:bg-[#0A1628]/[0.11] text-[#0A1628] text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Ver y filtrar</span>
            </button>
          </div>

          {reviewsHook.summary.totalCount > 0 ? (
            <>
              <div className="flex items-center gap-5">
                <div className="shrink-0">
                  <p className="text-4xl font-bold text-[#0A1628] leading-none tabular-nums">
                    {formatRatingComma(reviewsHook.summary.averageRating)}
                  </p>
                  <div className="mt-1.5">
                    <PartialStars rating={reviewsHook.summary.averageRating} size="sm" />
                  </div>
                  {effectiveSatisfactionPct !== null && (
                    <span className="inline-block mt-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums">
                      {effectiveSatisfactionPct}% de calificación
                    </span>
                  )}
                </div>
                <div className="flex-1 space-y-1">
                  {([5, 4, 3, 2, 1] as const).map(star => {
                    const count = reviewsHook.summary.distribution[star] || 0
                    const pct = (count / Math.max(1, reviewsHook.summary.totalCount)) * 100
                    return (
                      <div key={star} className="flex items-center gap-2">
                        <span className="w-3 text-[11px] font-semibold text-[#5C6D85] tabular-nums">{star}</span>
                        <div className="flex-1 h-1.5 rounded-full bg-[#ECEFF4] overflow-hidden">
                          <div className="h-full rounded-full bg-[#FBBF24]" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="w-8 text-right text-[10px] font-semibold text-[#5C6D85] tabular-nums">{Math.round(pct)}%</span>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-3 pt-1">
                {reviewsHook.allReviews.slice(0, 2).map(rv => (
                  <div key={rv.id} className="bg-white/80 border border-[#0A1628]/8 rounded-2xl p-3.5 space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      {rv.authorAvatarUrl ? (
                        <img src={rv.authorAvatarUrl} alt={rv.authorName} className="w-8 h-8 rounded-full object-cover shrink-0" />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-indigo-50 text-indigo-700 flex items-center justify-center text-[11px] font-bold shrink-0">
                          {getAuthorInitials(rv.authorName)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-[#0A1628] truncate">{rv.authorName}</p>
                        <PartialStars rating={rv.rating} size="sm" />
                      </div>
                      <span className="text-[10px] text-[#7D8DA3] shrink-0">{formatRelativeDateEs(rv.createdAt)}</span>
                    </div>
                    {rv.comment && <p className="text-xs text-[#334155] line-clamp-2 leading-relaxed">{rv.comment}</p>}
                    {rv.photoUrl && (
                      <button
                        type="button"
                        onClick={() => setReviewsOpen(true)}
                        className="inline-block rounded-xl overflow-hidden border border-[#0A1628]/10 cursor-pointer hover:opacity-90 transition"
                        aria-label={`Ver foto de muestra de ${rv.authorName}`}
                      >
                        <img
                          src={rv.photoUrl}
                          alt={`Foto de muestra de ${rv.authorName}`}
                          className="w-20 h-20 object-cover block"
                          loading="lazy"
                        />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setReviewsOpen(true)}
                className="w-full py-2.5 rounded-xl border border-[#0A1628]/14 bg-white hover:bg-[#0A1628]/[0.03] text-[#0A1628] text-xs font-bold transition cursor-pointer"
              >
                Ver todas las reseñas ({reviewsHook.summary.totalCount})
              </button>
            </>
          ) : effectiveDisplayRating > 0 && effectiveSatisfactionPct !== null ? (
            <button
              type="button"
              onClick={() => setReviewsOpen(true)}
              className="w-full p-4 rounded-2xl bg-white/80 hover:bg-white border border-[#0A1628]/10 text-left flex items-center gap-4 transition cursor-pointer"
            >
              <div className="shrink-0">
                <p className="text-3xl font-bold text-[#0A1628] leading-none tabular-nums">
                  {formatRatingComma(effectiveDisplayRating)}
                </p>
                <div className="mt-1.5">
                  <PartialStars rating={effectiveDisplayRating} size="sm" />
                </div>
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 tabular-nums">
                    {effectiveSatisfactionPct}% de calificación
                  </span>
                  <span className="text-[11px] text-[#5C6D85] tabular-nums">
                    {effectiveDisplayReviewCount} {effectiveDisplayReviewCount === 1 ? 'referencia' : 'referencias'}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[#ECEFF4] overflow-hidden">
                  <div className="h-full rounded-full bg-[#FBBF24]" style={{ width: `${effectiveSatisfactionPct}%` }} />
                </div>
                <p className="text-[11px] text-[#5C6D85]">Calificación {venueDel} · Toca para abrir sección</p>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setReviewsOpen(true)}
              className="w-full py-3 rounded-2xl bg-white/75 hover:bg-white border border-[#0A1628]/10 text-xs font-semibold text-[#5C6D85] flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Star className="w-4 h-4 text-[#D8B25A]" />
              <span>Aún sin reseñas verificadas · Sé el primero en calificar</span>
            </button>
          )}
        </section>

        {/* CTA Principal */}
        <div>
          <button
            type="button"
            disabled={!biz.isOpen}
            onClick={() => { if (biz.isOpen) setStep('mode') }}
            style={biz.isOpen ? { backgroundColor: primaryCol, color: primaryTextCol } : undefined}
            className={`w-full py-4 rounded-2xl text-sm font-bold flex items-center justify-center gap-2.5 shadow-lg transition ${
              biz.isOpen
                ? 'hover:opacity-95 active:scale-[0.99] cursor-pointer'
                : 'bg-slate-200 text-slate-500 cursor-not-allowed shadow-none'
            }`}
          >
            <Calendar className="w-4 h-4" style={biz.isOpen ? { color: accentOnPrimary } : undefined} />
            <span>{biz.isOpen ? cleanCtaText : 'Temporalmente en pausa'}</span>
          </button>
        </div>

        <div className="text-center pt-2 space-y-1">
          <p className="text-[11px] text-[#7D8DA3]">
            Elevate Node · Reservas en línea
          </p>
          <p className="text-[10px] text-[#7D8DA3] flex items-center justify-center gap-2 flex-wrap">
            <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="hover:text-[#0A1628] underline">
              Aviso de Privacidad
            </a>
            <span>·</span>
            <a href="/terminos" target="_blank" rel="noopener noreferrer" className="hover:text-[#0A1628] underline">
              Términos de Uso
            </a>
          </p>
        </div>
      </main>
      {expressModalEl}
      {reviewsModalEl}
      {promoActionModal?.open && (
        <PromoActionModal
          open={promoActionModal.open}
          mode={promoActionModal.mode}
          businessId={biz.id}
          businessSlug={biz.slug}
          businessName={biz.name}
          promotion={promoActionModal.promotion}
          loyaltyCompletedVisits={loyaltyProgress[0]?.completed_visits || 0}
          loyaltyRequiredVisits={loyaltyProgress[0]?.required_visits || promoActionModal.promotion?.rulesConfig?.requiredVisits || 5}
          userId={userId}
          onClose={() => setPromoActionModal(null)}
          onUseReward={rwId => {
            if (rwId) setSelectedRewardId(rwId)
            setPromoActionModal(null)
            if (biz.isOpen) setStep('mode')
          }}
          onBookNow={() => {
            setPromoActionModal(null)
            if (biz.isOpen) setStep('mode')
          }}
        />
      )}
      {showWelcomeSplash && !bizLoading && biz.name && (
        <StudioWelcomeSplash
          slug={biz.slug}
          businessName={biz.name}
          logoUrl={biz.logoUrl}
          tagline={catInfo?.label || 'Tu espacio, tu momento'}
          verticalKey={biz.verticalKey || biz.category}
          primaryColor={primaryCol}
          accentColor={accentCol}
          onFinish={() => setShowWelcomeSplash(false)}
        />
      )}
    </div>
  )
}
