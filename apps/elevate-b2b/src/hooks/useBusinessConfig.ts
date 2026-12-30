import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { DEFAULT_WORKING_HOURS, getDefaultVerticalModules, type BusinessModulesEnabled, type BusinessUiLabels, type DepositType, type MediaType, type PlanTier, type VerticalKey, type VerticalModulesConfig, type WorkingHours } from '../types'
import { getVerticalPersonality } from '../data/verticalPersonalities'
import { translateUserError } from '../lib/uiUtils'
import { DEMO_BUSINESS } from '../data/demoSandbox'
import { reportElevateEvent } from '../lib/elevateTelemetry'

export interface PromoBanner {
  id: string
  title: string
  subtitle: string
  tag?: string
  price?: string
  imageUrl?: string
  mediaType?: MediaType
  bgStyle?: 'gold' | 'navy' | 'teal'
  linkedPromotionId?: string | null
}

export interface BusinessConfig {
  id: string
  clientNumber?: number
  clientFolio?: string
  name: string
  slug: string
  type: string
  verticalKey?: VerticalKey
  subtitle?: string
  address: string
  city?: string | null
  latitude?: number | null
  longitude?: number | null
  mapsUrl?: string | null
  locationVerified: boolean
  locationVerifiedAt?: string | null
  archivedAt?: string | null
  enabledModules?: Partial<VerticalModulesConfig>
  modulesEnabled?: BusinessModulesEnabled
  uiLabels?: BusinessUiLabels
  planTier?: PlanTier
  planUpgradedAt?: string | null
  planAcceptedPriceMxn?: number | null
  googleReviewsUrl?: string | null
  schedule: string
  isOpen: boolean
  clabePayout?: string
  bannerUrl?: string
  bannerMediaType?: MediaType
  logoUrl?: string
  primaryColor?: string
  accentColor?: string
  b2bTheme?: string
  ctaText?: string
  promoBanners?: PromoBanner[]
  workingHours: WorkingHours
  allowPayAtVenue: boolean
  depositType: DepositType
  depositValue: number
  depositNewClientsOnly?: boolean
  cancellationWindowHours: number
  autoReturnRemindersEnabled?: boolean
  defaultReturnReminderDays?: number | null
  bookingFeeAmount: number
  bookingFeePayer: 'client' | 'business'
  maintenancePlan: 'flexible' | 'fixed'
  maintenanceFeePerBooking: number
  monthlyFixedFee: number
  setupTotalAmount: number
  setupPaidAmount: number
  setupInstallmentPerBooking: number
  minAdvanceBookingHours: number
  maxAdvanceBookingDays: number
  noshowGraceMinutes: number
  cardEnabled: boolean
  speiHoldMinutes: number
  speiEnabled: boolean
  speiBankName?: string | null
  speiClabe?: string | null
  speiBeneficiary?: string | null
  platformBalanceDue: number
  whatsappPhone?: string
  rating?: number
  reviewCount?: number
  legalAcceptedAt?: string | null
  legalAcceptedVersion?: string | null
}

const B2B_BUSINESS_COLS =
  'id, client_number, name, slug, type, subtitle, address, city, latitude, longitude, maps_url, location_verified, location_verified_at, archived_at, ' +
  'enabled_modules, modules_enabled, ui_labels, plan_tier, plan_upgraded_at, plan_accepted_price_mxn, google_reviews_url, schedule, is_open, platform_suspended, clabe_payout, theme_config, working_hours, ' +
  'allow_pay_at_venue, deposit_type, deposit_value, deposit_new_clients_only, cancellation_window_hours, ' +
  'auto_return_reminders_enabled, default_return_reminder_days, ' +
  'booking_fee_amount, booking_fee_payer, maintenance_plan, maintenance_fee_per_booking, ' +
  'monthly_fixed_fee, setup_total_amount, setup_paid_amount, setup_installment_per_booking, ' +
  'min_advance_booking_hours, max_advance_booking_days, noshow_grace_minutes, ' +
  'card_enabled, spei_hold_minutes, spei_enabled, spei_bank_name, spei_clabe, spei_beneficiary, ' +
  'platform_balance_due, legal_accepted_at, legal_accepted_version'

function mapRowToBusinessConfig(data: any): BusinessConfig {
  const theme = data.theme_config || {}
  const personality = getVerticalPersonality(data.type, theme.vertical_key)
  return {
    id: data.id,
    clientNumber: data.client_number !== null && data.client_number !== undefined ? Number(data.client_number) : undefined,
    clientFolio: data.client_number !== null && data.client_number !== undefined ? `EN-${data.client_number}` : undefined,
    name: data.name,
    slug: data.slug,
    type: data.type,
    verticalKey: personality.id,
    subtitle: data.subtitle,
    address: data.address,
    city: data.city || theme.city || null,
    latitude: data.latitude !== null && data.latitude !== undefined ? Number(data.latitude) : null,
    longitude: data.longitude !== null && data.longitude !== undefined ? Number(data.longitude) : null,
    mapsUrl: data.maps_url || theme.maps_url || null,
    locationVerified: Boolean(data.location_verified),
    locationVerifiedAt: data.location_verified_at || null,
    archivedAt: data.archived_at || null,
    enabledModules: data.enabled_modules && typeof data.enabled_modules === 'object' ? data.enabled_modules : getDefaultVerticalModules(personality.id),
    modulesEnabled: {
      multi_staff: Boolean(data.modules_enabled?.multi_staff),
      walk_ins: Boolean(data.modules_enabled?.walk_ins),
      retail_pos: Boolean(data.modules_enabled?.retail_pos),
      commissions: Boolean(data.modules_enabled?.commissions),
      tech_notes: data.modules_enabled?.tech_notes !== false,
      compliance_checklists: Boolean(data.modules_enabled?.compliance_checklists),
      reputation_shield: Boolean(data.modules_enabled?.reputation_shield),
      mass_contingency_alert: Boolean(data.modules_enabled?.mass_contingency_alert),
    },
    uiLabels: data.ui_labels && typeof data.ui_labels === 'object' ? data.ui_labels : {},
    planTier: (data.plan_tier === 'pro' ? 'pro' : 'base') as PlanTier,
    planUpgradedAt: data.plan_upgraded_at || null,
    planAcceptedPriceMxn: data.plan_accepted_price_mxn !== null && data.plan_accepted_price_mxn !== undefined ? Number(data.plan_accepted_price_mxn) : null,
    googleReviewsUrl: data.google_reviews_url || null,
    schedule: data.schedule,
    isOpen: Boolean(data.is_open),
    rating: theme.rating !== undefined && theme.rating !== null ? Number(theme.rating) : undefined,
    reviewCount: theme.review_count !== undefined && theme.review_count !== null ? Number(theme.review_count) : undefined,
    clabePayout: data.clabe_payout,
    bannerUrl: theme.banner_url || undefined,
    bannerMediaType: (theme.banner_media_type || 'image') as MediaType,
    logoUrl: theme.logo_url || undefined,
    primaryColor: theme.primary_color || undefined,
    accentColor: theme.accent_color || undefined,
    b2bTheme: typeof theme.b2b_theme === 'string' ? theme.b2b_theme : undefined,
    ctaText: theme.cta_text || undefined,
    promoBanners: Array.isArray(theme.banners) ? theme.banners : [],
    workingHours: data.working_hours || DEFAULT_WORKING_HOURS,
    allowPayAtVenue: data.allow_pay_at_venue !== false,
    depositType: (data.deposit_type || 'none') as DepositType,
    depositValue: Number(data.deposit_value || 0),
    depositNewClientsOnly: Boolean(data.deposit_new_clients_only),
    cancellationWindowHours: Number(data.cancellation_window_hours ?? 24),
    autoReturnRemindersEnabled: Boolean(data.auto_return_reminders_enabled),
    defaultReturnReminderDays: data.default_return_reminder_days !== null && data.default_return_reminder_days !== undefined
      ? Number(data.default_return_reminder_days)
      : null,
    bookingFeeAmount: Number(data.booking_fee_amount ?? 15),
    bookingFeePayer: (data.booking_fee_payer || 'client') as 'client' | 'business',
    maintenancePlan: (data.maintenance_plan || 'flexible') as 'flexible' | 'fixed',
    maintenanceFeePerBooking: Number(data.maintenance_fee_per_booking ?? 15),
    monthlyFixedFee: Number(data.monthly_fixed_fee ?? 0),
    setupTotalAmount: Number(data.setup_total_amount ?? 2500),
    setupPaidAmount: Number(data.setup_paid_amount ?? 0),
    setupInstallmentPerBooking: Number(data.setup_installment_per_booking ?? 25),
    minAdvanceBookingHours: Number(data.min_advance_booking_hours ?? 2),
    maxAdvanceBookingDays: Number(data.max_advance_booking_days ?? 45),
    noshowGraceMinutes: Number(data.noshow_grace_minutes ?? 20),
    cardEnabled: data.card_enabled !== false,
    speiHoldMinutes: Number(data.spei_hold_minutes ?? 60),
    speiEnabled: data.spei_enabled !== false,
    speiBankName: data.spei_bank_name || null,
    speiClabe: data.spei_clabe || data.clabe_payout || null,
    speiBeneficiary: data.spei_beneficiary || null,
    platformBalanceDue: Number(data.platform_balance_due ?? 0),
    whatsappPhone: theme.whatsapp_phone || undefined,
    legalAcceptedAt: data.legal_accepted_at || null,
    legalAcceptedVersion: data.legal_accepted_version || null,
  }
}

const LINKED_BIZ_CACHE_PREFIX = 'elevate_b2b_has_linked_biz_'

function isAuthOrJwtError(err: any): boolean {
  const msg = String(err?.message || err?.error_description || err || '').toLowerCase()
  const code = String(err?.code || err?.status || '').toLowerCase()
  return (
    code === 'pgrst301' ||
    code === 'pgrst303' ||
    code === '401' ||
    msg.includes('jwt') ||
    msg.includes('expired') ||
    msg.includes('pgrst301') ||
    msg.includes('pgrst303') ||
    msg.includes('invalid claim') ||
    msg.includes('not authenticated') ||
    msg.includes('session_not_found')
  )
}

export function useBusinessConfig(businessId?: string, options?: { isDemoMode?: boolean }) {
  const isDemoMode = Boolean(options?.isDemoMode)
  const [business, setBusiness] = useState<BusinessConfig | null>(() => (isDemoMode ? DEMO_BUSINESS : null))
  const [linkedBusinesses, setLinkedBusinesses] = useState<BusinessConfig[]>(() => (isDemoMode ? [DEMO_BUSINESS] : []))
  const [selectedBusinessId, setSelectedBusinessId] = useState<string | undefined>(businessId)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [sessionExpired, setSessionExpired] = useState(false)
  const [loading, setLoading] = useState(!isDemoMode)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const businessRef = useRef<BusinessConfig | null>(business)
  businessRef.current = business
  const lastUserIdRef = useRef<string | null>(null)

  const demoGuard = () => {
    if (!isDemoMode) return false
    setError('Estás en la vista de demostración. Inicia sesión con tu cuenta para guardar cambios.')
    return true
  }

  const fetchConfig = useCallback(async (overrideId?: string, attempt = 0): Promise<void> => {
    if (isDemoMode) {
      setBusiness(DEMO_BUSINESS)
      setLinkedBusinesses([DEMO_BUSINESS])
      setNeedsSetup(false)
      setSessionExpired(false)
      setLoading(false)
      setError(null)
      return
    }

    if (attempt === 0) {
      setLoading(true)
      setError(null)
      setSessionExpired(false)
    }

    try {
      let { data: sessionData } = await supabase.auth.getSession()
      let currentSession = sessionData?.session || null

      // Auto-refresh proactively if token is expired or within 60s of expiring
      if (currentSession?.expires_at && currentSession.expires_at * 1000 <= Date.now() + 60_000) {
        try {
          const { data: refData, error: refErr } = await supabase.auth.refreshSession()
          if (!refErr && refData?.session) {
            currentSession = refData.session
          } else if (refErr && isAuthOrJwtError(refErr)) {
            setSessionExpired(true)
            setNeedsSetup(false)
            setError('Tu sesión expiró por inactividad. Vuelve a iniciar sesión para entrar a tu negocio.')
            return
          }
        } catch {
          // Offline during refresh; let subsequent call surface network error cleanly
        }
      }

      const userId = currentSession?.user?.id
      if (!userId) {
        // Double-check with server only if session cache is empty
        const { data: userData, error: userErr } = await supabase.auth.getUser()
        if (userErr || !userData?.user?.id) {
          if (userErr && isAuthOrJwtError(userErr)) {
            setSessionExpired(true)
            setError('Tu sesión expiró por inactividad. Vuelve a iniciar sesión para entrar a tu negocio.')
          }
          setNeedsSetup(false)
          return
        }
      }

      const resolvedUserId = userId || (await supabase.auth.getUser()).data?.user?.id
      if (!resolvedUserId) {
        setNeedsSetup(false)
        return
      }
      lastUserIdRef.current = resolvedUserId

      const { data: ownerRows, error: ownerError } = await supabase
        .from('business_owners')
        .select('business_id')
        .eq('user_id', resolvedUserId)

      if (ownerError) throw ownerError

      const ownedIds = (ownerRows || []).map((r: any) => r.business_id).filter(Boolean)

      if (ownedIds.length === 0) {
        // Never send a previously verified partner straight to onboarding on a suspicious empty read
        setBusiness(null)
        setLinkedBusinesses([])
        setNeedsSetup(true)
        try { localStorage.removeItem(`${LINKED_BIZ_CACHE_PREFIX}${resolvedUserId}`) } catch {}
        return
      }

      const { data: rows, error: sbError } = await supabase
        .from('businesses')
        .select(B2B_BUSINESS_COLS)
        .in('id', ownedIds)
        .is('archived_at', null)
        .order('created_at', { ascending: false })

      if (sbError) throw sbError

      const mapped = (rows || []).map(mapRowToBusinessConfig)
      setLinkedBusinesses(mapped)

      let urlSlug: string | null = null
      try {
        const qs = new URLSearchParams(window.location.search)
        urlSlug = (qs.get('b') || qs.get('negocio') || '').trim().toLowerCase() || null
      } catch {
        urlSlug = null
      }
      const targetId = overrideId || selectedBusinessId || businessId
      const chosen =
        (targetId && mapped.find(b => b.id === targetId)) ||
        (urlSlug && mapped.find(b => (b.slug || '').toLowerCase() === urlSlug)) ||
        mapped[0] ||
        null

      setBusiness(chosen)
      setNeedsSetup(!chosen && ownedIds.length === 0)
      setSessionExpired(false)
      if (chosen) {
        try { localStorage.setItem(`${LINKED_BIZ_CACHE_PREFIX}${resolvedUserId}`, chosen.id) } catch {}
      }
    } catch (err: any) {
      if (attempt === 0 && isAuthOrJwtError(err)) {
        try {
          const { data: refData, error: refErr } = await supabase.auth.refreshSession()
          if (!refErr && refData?.session) {
            await fetchConfig(overrideId, 1)
            return
          }
          setSessionExpired(true)
          setNeedsSetup(false)
          setError('Tu sesión expiró por inactividad. Vuelve a iniciar sesión para entrar a tu negocio.')
          return
        } catch {
          setSessionExpired(true)
          setNeedsSetup(false)
          setError('Tu sesión expiró por inactividad. Vuelve a iniciar sesión para entrar a tu negocio.')
          return
        }
      }
      // On any transient/network/server error: NEVER send the partner to onboarding
      setNeedsSetup(false)
      if (!businessRef.current) {
        setError(translateUserError(err?.message, 'No pudimos cargar la información de tu negocio. Toca "Reintentar conexión".'))
      }
    } finally {
      if (attempt === 0) {
        setLoading(false)
      }
    }
  }, [isDemoMode, selectedBusinessId, businessId])

  useEffect(() => {
    void fetchConfig()
  }, [fetchConfig])

  // Auto-recover automatically when Supabase refreshes the JWT or signs back in
  useEffect(() => {
    if (isDemoMode) return
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        if (lastUserIdRef.current) {
          try { localStorage.removeItem(`${LINKED_BIZ_CACHE_PREFIX}${lastUserIdRef.current}`) } catch {}
        }
        setBusiness(null)
        setLinkedBusinesses([])
        setNeedsSetup(false)
        setSessionExpired(false)
        setError(null)
        return
      }
      if ((event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') && !businessRef.current) {
        void fetchConfig()
      }
    })
    return () => subscription.unsubscribe()
  }, [isDemoMode, fetchConfig])

  const selectBusiness = (id: string) => {
    setSelectedBusinessId(id)
    const found = linkedBusinesses.find(b => b.id === id)
    if (found) setBusiness(found)
  }

  const createInitialBusiness = async (payload: { name: string; verticalKey: VerticalKey; legalAcceptedVersion?: string }) => {
    if (demoGuard()) return false
    const cleanName = payload.name.trim()
    if (!cleanName) {
      setError('Ingresa el nombre comercial de tu negocio.')
      return false
    }
    setSaving(true)
    setError(null)
    try {
      const { data: userData } = await supabase.auth.getUser()
      const userId = userData?.user?.id
      if (!userId) {
        setError('Inicia sesión primero para crear tu negocio.')
        return false
      }

      const { data, error: rpcErr } = await supabase.rpc('register_initial_business', {
        p_name: cleanName,
        p_vertical_key: payload.verticalKey,
        p_legal_accepted_version: payload.legalAcceptedVersion || 'v1.0-2026-12',
      })

      if (rpcErr || !data?.ok || !data?.business) {
        setError(translateUserError(data?.error || rpcErr?.message, 'No se pudo registrar tu negocio. Contacta a soporte para activarlo al instante.'))
        return false
      }

      const mapped = mapRowToBusinessConfig(data.business)
      setBusiness(mapped)
      setLinkedBusinesses(prev => [mapped, ...prev])
      setSelectedBusinessId(mapped.id)
      setNeedsSetup(false)

      // Disparo en background al webhook CEO (Resend + Web Push)
      void reportElevateEvent({
        eventType: 'new_partner_draft',
        severity: 'info',
        sourceApp: 'b2b',
        existingEventId: data.event_id || null,
        businessId: mapped.id,
        businessFolio: data.client_folio || mapped.clientFolio || null,
        businessName: mapped.name,
        verticalKey: payload.verticalKey,
        section: 'onboarding',
        subject: `Nuevo socio en borrador: ${mapped.name}`,
        message: `Se dio de alta ${mapped.name} (${data.client_folio || mapped.clientFolio || 'EN-NUEVO'}) en giro "${payload.verticalKey}" en modo borrador.`,
      })

      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'Tu cuenta está activa, pero aún requiere vinculación de negocio. Contacta a soporte para activarla al instante.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateBusinessHours = async (schedule: string) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    try {
      const { error: updateError } = await supabase
        .from('businesses')
        .update({ schedule, updated_at: new Date().toISOString() })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => prev ? { ...prev, schedule } : null)
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateWorkingHours = async (workingHours: WorkingHours) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    try {
      const order: Array<{ key: keyof WorkingHours; label: string }> = [
        { key: 'mon', label: 'Lun' },
        { key: 'tue', label: 'Mar' },
        { key: 'wed', label: 'Mié' },
        { key: 'thu', label: 'Jue' },
        { key: 'fri', label: 'Vie' },
        { key: 'sat', label: 'Sáb' },
        { key: 'sun', label: 'Dom' },
      ]
      const activeDays = order.filter(d => workingHours[d.key]?.active)
      let scheduleText = 'Cerrado temporalmente'
      if (activeDays.length > 0) {
        const first = activeDays[0]
        const last = activeDays[activeDays.length - 1]
        const hoursStr = `${workingHours[first.key].start} – ${workingHours[first.key].end}`
        scheduleText = activeDays.length === 1 ? `${first.label}: ${hoursStr}` : `${first.label} a ${last.label}: ${hoursStr}`
      }
      const { error: updateError } = await supabase
        .from('businesses')
        .update({ working_hours: workingHours, schedule: scheduleText, updated_at: new Date().toISOString() })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => (prev ? { ...prev, workingHours, schedule: scheduleText } : null))
      setLinkedBusinesses(prev => prev.map(b => (b.id === business.id ? { ...b, workingHours, schedule: scheduleText } : b)))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleAllowPayAtVenue = async (allowPayAtVenue: boolean) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    try {
      const { error: updateError } = await supabase
        .from('businesses')
        .update({ allow_pay_at_venue: allowPayAtVenue, updated_at: new Date().toISOString() })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => prev ? { ...prev, allowPayAtVenue } : null)
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateBookingPolicies = async (policies: {
    depositType: DepositType
    depositValue: number
    cancellationWindowHours: number
  }) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    try {
      const safeVal = Math.max(0, Number(policies.depositValue || 0))
      const safeHours = Math.max(0, Math.round(Number(policies.cancellationWindowHours || 0)))
      const { error: updateError } = await supabase
        .from('businesses')
        .update({
          deposit_type: policies.depositType,
          deposit_value: safeVal,
          cancellation_window_hours: safeHours,
          updated_at: new Date().toISOString(),
        })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev =>
        prev
          ? {
              ...prev,
              depositType: policies.depositType,
              depositValue: safeVal,
              cancellationWindowHours: safeHours,
            }
          : null
      )
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleBusinessOpen = async (isOpen: boolean) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    try {
      const { error: updateError } = await supabase
        .from('businesses')
        .update({ is_open: isOpen, updated_at: new Date().toISOString() })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => prev ? { ...prev, isOpen } : null)
      setLinkedBusinesses(prev => prev.map(b => (b.id === business.id ? { ...b, isOpen } : b)))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateBusinessProfile = async (updates: {
    name?: string
    address?: string
    subtitle?: string
    whatsappPhone?: string
    verticalKey?: VerticalKey
  }) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    try {
      const { whatsappPhone, verticalKey, ...dbUpdates } = updates
      let themeUpdate: Record<string, any> | undefined
      let nextDbType: string | undefined

      if (whatsappPhone !== undefined || verticalKey !== undefined) {
        const { data: currentData } = await supabase
          .from('businesses')
          .select('theme_config')
          .eq('id', business.id)
          .single()
        themeUpdate = {
          ...(currentData?.theme_config || {}),
          ...(whatsappPhone !== undefined ? { whatsapp_phone: whatsappPhone } : {}),
          ...(verticalKey !== undefined ? { vertical_key: verticalKey } : {}),
        }
        if (verticalKey !== undefined) {
          nextDbType = getVerticalPersonality(verticalKey, verticalKey).dbType
        }
      }

      const { error: updateError } = await supabase
        .from('businesses')
        .update({
          ...dbUpdates,
          ...(nextDbType ? { type: nextDbType } : {}),
          ...(themeUpdate ? { theme_config: themeUpdate } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev =>
        prev
          ? {
              ...prev,
              ...updates,
              ...(nextDbType ? { type: nextDbType } : {}),
            }
          : null
      )
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateClabePayout = async (clabePayout: string) => {
    if (demoGuard() || !business?.id) return false
    const cleanClabe = clabePayout.replace(/\D/g, '')
    if (cleanClabe.length !== 18) {
      setError('La CLABE interbancaria debe tener exactamente 18 dígitos numéricos.')
      return false
    }
    setSaving(true)
    setError(null)
    try {
      const { error: updateError } = await supabase
        .from('businesses')
        .update({
          clabe_payout: cleanClabe,
          spei_clabe: cleanClabe,
          updated_at: new Date().toISOString(),
        })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => prev ? { ...prev, clabePayout: cleanClabe, speiClabe: cleanClabe } : null)
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateBannerUrl = async (bannerUrl: string, bannerMediaType: MediaType = 'image') => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    try {
      const { data: currentData } = await supabase
        .from('businesses')
        .select('theme_config')
        .eq('id', business.id)
        .single()
      const updatedTheme = {
        ...(currentData?.theme_config || {}),
        banner_url: bannerUrl,
        banner_media_type: bannerMediaType,
      }
      const { error: updateError } = await supabase
        .from('businesses')
        .update({ theme_config: updatedTheme, updated_at: new Date().toISOString() })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => prev ? { ...prev, bannerUrl, bannerMediaType } : null)
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateStorefrontConfig = async (config: {
    primaryColor?: string
    accentColor?: string
    b2bTheme?: string
    ctaText?: string
    logoUrl?: string
    bannerUrl?: string
    bannerMediaType?: MediaType
    promoBanners?: PromoBanner[]
  }) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    try {
      const { data: currentData, error: readError } = await supabase
        .from('businesses')
        .select('theme_config')
        .eq('id', business.id)
        .single()

      if (readError) throw readError

      const updatedTheme = {
        ...(currentData?.theme_config || {}),
        ...(config.primaryColor ? { primary_color: config.primaryColor } : {}),
        ...(config.accentColor ? { accent_color: config.accentColor } : {}),
        ...(config.b2bTheme ? { b2b_theme: config.b2bTheme } : {}),
        ...(config.ctaText ? { cta_text: config.ctaText } : {}),
        ...(config.logoUrl !== undefined ? { logo_url: config.logoUrl } : {}),
        ...(config.bannerUrl ? { banner_url: config.bannerUrl } : {}),
        ...(config.bannerMediaType ? { banner_media_type: config.bannerMediaType } : {}),
        ...(config.promoBanners ? { banners: config.promoBanners } : {}),
      }

      const { error: updateError } = await supabase
        .from('businesses')
        .update({ theme_config: updatedTheme, updated_at: new Date().toISOString() })
        .eq('id', business.id)

      if (updateError) throw updateError
      setBusiness(prev => prev ? {
        ...prev,
        primaryColor: config.primaryColor ?? prev.primaryColor,
        accentColor: config.accentColor ?? prev.accentColor,
        b2bTheme: config.b2bTheme ?? prev.b2bTheme,
        ctaText: config.ctaText ?? prev.ctaText,
        logoUrl: config.logoUrl ?? prev.logoUrl,
        bannerUrl: config.bannerUrl ?? prev.bannerUrl,
        bannerMediaType: config.bannerMediaType ?? prev.bannerMediaType,
        promoBanners: config.promoBanners ?? prev.promoBanners,
      } : null)
      setLinkedBusinesses(prev => prev.map(b => (b.id === business.id ? {
        ...b,
        primaryColor: config.primaryColor ?? b.primaryColor,
        accentColor: config.accentColor ?? b.accentColor,
        b2bTheme: config.b2bTheme ?? b.b2bTheme,
        ctaText: config.ctaText ?? b.ctaText,
        logoUrl: config.logoUrl ?? b.logoUrl,
        bannerUrl: config.bannerUrl ?? b.bannerUrl,
        bannerMediaType: config.bannerMediaType ?? b.bannerMediaType,
        promoBanners: config.promoBanners ?? b.promoBanners,
      } : b)))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateBankAndSpeiDetails = async (payload: {
    speiEnabled: boolean
    speiBankName: string
    speiBeneficiary: string
    speiClabe: string
    cardEnabled?: boolean
    speiHoldMinutes?: number
  }) => {
    if (demoGuard() || !business?.id) return false
    const cleanClabe = payload.speiClabe.replace(/\D/g, '')
    if (payload.speiEnabled && cleanClabe.length !== 18) {
      setError('La CLABE interbancaria debe tener exactamente 18 dígitos numéricos para habilitar transferencia SPEI.')
      return false
    }
    const validClabe = cleanClabe.length === 18 ? cleanClabe : null
    const nextSpeiEnabled = Boolean(payload.speiEnabled && validClabe)
    const nextHoldMins = payload.speiHoldMinutes !== undefined
      ? Math.max(15, Math.min(240, Math.round(Number(payload.speiHoldMinutes) || 60)))
      : (business.speiHoldMinutes ?? 60)
    const nextCardEnabled = payload.cardEnabled !== undefined
      ? payload.cardEnabled
      : (business.cardEnabled !== false)

    setSaving(true)
    setError(null)
    try {
      const { error: updateError } = await supabase
        .from('businesses')
        .update({
          spei_enabled: nextSpeiEnabled,
          spei_bank_name: payload.speiBankName.trim() || null,
          spei_beneficiary: payload.speiBeneficiary.trim() || null,
          spei_clabe: validClabe,
          clabe_payout: validClabe,
          card_enabled: nextCardEnabled,
          spei_hold_minutes: nextHoldMins,
          updated_at: new Date().toISOString(),
        })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev =>
        prev
          ? {
              ...prev,
              speiEnabled: nextSpeiEnabled,
              speiBankName: payload.speiBankName.trim() || null,
              speiBeneficiary: payload.speiBeneficiary.trim() || null,
              speiClabe: validClabe,
              clabePayout: validClabe || undefined,
              cardEnabled: nextCardEnabled,
              speiHoldMinutes: nextHoldMins,
            }
          : null
      )
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateBookingRules = async (rules: {
    minAdvanceBookingHours: number
    maxAdvanceBookingDays: number
    noshowGraceMinutes: number
  }) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    setError(null)
    try {
      const rawMinH = Number(rules.minAdvanceBookingHours)
      const minH = Math.max(0, Math.min(24, Math.round(Number.isFinite(rawMinH) ? rawMinH : 2)))
      const rawMaxD = Number(rules.maxAdvanceBookingDays)
      const maxD = Math.max(1, Math.min(90, Math.round(Number.isFinite(rawMaxD) ? rawMaxD : 45)))
      const rawGrace = Number(rules.noshowGraceMinutes)
      const graceM = Math.max(5, Math.min(60, Math.round(Number.isFinite(rawGrace) ? rawGrace : 20)))
      const { error: updateError } = await supabase
        .from('businesses')
        .update({
          min_advance_booking_hours: minH,
          max_advance_booking_days: maxD,
          noshow_grace_minutes: graceM,
          updated_at: new Date().toISOString(),
        })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev =>
        prev
          ? {
              ...prev,
              minAdvanceBookingHours: minH,
              maxAdvanceBookingDays: maxD,
              noshowGraceMinutes: graceM,
            }
          : null
      )
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const createBranch = async (payload: {
    name: string
    verticalKey: VerticalKey
    address: string
    city?: string
    latitude?: number | null
    longitude?: number | null
    mapsUrl?: string | null
    locationVerified?: boolean
    enabledModules?: Partial<VerticalModulesConfig>
  }) => {
    if (demoGuard()) return null
    setSaving(true)
    setError(null)
    try {
      const modules = payload.enabledModules || getDefaultVerticalModules(payload.verticalKey)
      const { data, error: rpcErr } = await supabase.rpc('create_partner_branch', {
        p_name: payload.name.trim(),
        p_vertical_key: payload.verticalKey,
        p_address: payload.address.trim() || 'Dirección por configurar',
        p_city: payload.city?.trim() || null,
        p_enabled_modules: modules,
        p_latitude: payload.latitude ?? null,
        p_longitude: payload.longitude ?? null,
        p_maps_url: payload.mapsUrl?.trim() || null,
        p_location_verified: Boolean(payload.locationVerified),
      })
      if (rpcErr || !data?.ok) {
        setError(translateUserError(data?.error || rpcErr?.message, 'No se pudo crear la sucursal.'))
        return null
      }
      const mapped = mapRowToBusinessConfig(data.business)
      setLinkedBusinesses(prev => [...prev, mapped])
      setBusiness(mapped)
      setSelectedBusinessId(mapped.id)
      return mapped
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return null
    } finally {
      setSaving(false)
    }
  }

  const archiveBranch = async (branchId: string) => {
    if (demoGuard()) return false
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('archive_partner_branch', {
        p_business_id: branchId,
      })
      if (rpcErr || !data?.ok) {
        setError(translateUserError(data?.error || rpcErr?.message, 'No se pudo archivar la sucursal.'))
        return false
      }
      await fetchConfig()
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateEnabledModules = async (modules: Partial<VerticalModulesConfig>) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    setError(null)
    try {
      const merged = { ...(business.enabledModules || {}), ...modules }
      const { error: updErr } = await supabase
        .from('businesses')
        .update({ enabled_modules: merged, updated_at: new Date().toISOString() })
        .eq('id', business.id)
      if (updErr) throw updErr
      setBusiness(prev => (prev ? { ...prev, enabledModules: merged } : null))
      setLinkedBusinesses(prev => prev.map(b => (b.id === business.id ? { ...b, enabledModules: merged } : b)))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateLocationDetails = async (loc: {
    city?: string
    address?: string
    latitude?: number | null
    longitude?: number | null
    mapsUrl?: string
    locationVerified?: boolean
  }) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    setError(null)
    try {
      const nowIso = new Date().toISOString()
      const hasVerifiedFlag = loc.locationVerified !== undefined
      const verifiedAt = hasVerifiedFlag ? (loc.locationVerified ? nowIso : null) : undefined
      const { error: updErr } = await supabase
        .from('businesses')
        .update({
          ...(loc.address !== undefined ? { address: loc.address.trim() } : {}),
          ...(loc.city !== undefined ? { city: loc.city.trim() || null } : {}),
          ...(loc.latitude !== undefined ? { latitude: loc.latitude } : {}),
          ...(loc.longitude !== undefined ? { longitude: loc.longitude } : {}),
          ...(loc.mapsUrl !== undefined ? { maps_url: loc.mapsUrl.trim() || null } : {}),
          ...(hasVerifiedFlag ? { location_verified: loc.locationVerified, location_verified_at: verifiedAt } : {}),
          updated_at: nowIso,
        })
        .eq('id', business.id)
      if (updErr) throw updErr
      const patch = (prev: BusinessConfig): BusinessConfig => ({
        ...prev,
        address: loc.address !== undefined ? loc.address.trim() : prev.address,
        city: loc.city !== undefined ? (loc.city.trim() || null) : prev.city,
        latitude: loc.latitude !== undefined ? loc.latitude : prev.latitude,
        longitude: loc.longitude !== undefined ? loc.longitude : prev.longitude,
        mapsUrl: loc.mapsUrl !== undefined ? (loc.mapsUrl.trim() || null) : prev.mapsUrl,
        locationVerified: hasVerifiedFlag ? Boolean(loc.locationVerified) : prev.locationVerified,
        locationVerifiedAt: hasVerifiedFlag ? (verifiedAt ?? null) : prev.locationVerifiedAt,
      })
      setBusiness(prev => (prev ? patch(prev) : null))
      setLinkedBusinesses(prev => prev.map(b => (b.id === business.id ? patch(b) : b)))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message))
      return false
    } finally {
      setSaving(false)
    }
  }

  const acceptLegalTerms = async (version = 'v1.0-2026-12') => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('accept_business_legal_terms', {
        p_business_id: business.id,
        p_version: version,
      })
      if (rpcErr || !data?.ok) throw rpcErr || new Error('No se pudo registrar la aceptación legal.')
      const acceptedAt = data.accepted_at || new Date().toISOString()
      const acceptedVer = data.version || version
      setBusiness(prev => prev ? { ...prev, legalAcceptedAt: acceptedAt, legalAcceptedVersion: acceptedVer } : null)
      setLinkedBusinesses(prev => prev.map(b => b.id === business.id ? { ...b, legalAcceptedAt: acceptedAt, legalAcceptedVersion: acceptedVer } : b))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos registrar la aceptación legal en este momento.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const upgradeToPro = async (termsVersion = 'v1_pro_2026') => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('upgrade_business_to_pro', {
        p_business_id: business.id,
        p_terms_version: termsVersion,
      })
      if (rpcErr || !data?.ok) {
        throw rpcErr || new Error(data?.error || 'No se pudo activar el Plan Pro.')
      }
      await fetchConfig(business.id)
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No se pudo activar el Plan Pro en este momento.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateGoogleReviewsUrl = async (url: string) => {
    if (demoGuard() || !business?.id) return false
    setSaving(true)
    setError(null)
    try {
      const clean = url.trim() || null
      const { error: updErr } = await supabase
        .from('businesses')
        .update({ google_reviews_url: clean })
        .eq('id', business.id)
      if (updErr) throw updErr
      setBusiness(prev => (prev ? { ...prev, googleReviewsUrl: clean } : null))
      setLinkedBusinesses(prev => prev.map(b => (b.id === business.id ? { ...b, googleReviewsUrl: clean } : b)))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No se pudo guardar el enlace de Google Reviews.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateAutoReturnReminders = async (enabled: boolean, defaultDays: number) => {
    if (demoGuard() || !business?.id) return false
    const cleanDays = Math.max(1, Math.round(Number(defaultDays) || 15))
    setSaving(true)
    setError(null)
    try {
      const { error: updErr } = await supabase
        .from('businesses')
        .update({
          auto_return_reminders_enabled: enabled,
          default_return_reminder_days: cleanDays,
          updated_at: new Date().toISOString(),
        })
        .eq('id', business.id)
      if (updErr) throw updErr
      setBusiness(prev => (prev ? { ...prev, autoReturnRemindersEnabled: enabled, defaultReturnReminderDays: cleanDays } : null))
      setLinkedBusinesses(prev =>
        prev.map(b =>
          b.id === business.id
            ? { ...b, autoReturnRemindersEnabled: enabled, defaultReturnReminderDays: cleanDays }
            : b
        )
      )
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No se pudo actualizar la automatización de recordatorios.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    business,
    linkedBusinesses,
    selectBusiness,
    needsSetup,
    sessionExpired,
    createInitialBusiness,
    acceptLegalTerms,
    upgradeToPro,
    updateGoogleReviewsUrl,
    createBranch,
    archiveBranch,
    updateEnabledModules,
    updateLocationDetails,
    updateAutoReturnReminders,
    loading,
    saving,
    error,
    clearError: () => setError(null),
    updateBusinessHours,
    updateWorkingHours,
    toggleAllowPayAtVenue,
    updateBookingPolicies,
    toggleBusinessOpen,
    updateBusinessProfile,
    updateClabePayout,
    updateBankAndSpeiDetails,
    updateBookingRules,
    updateBannerUrl,
    updateStorefrontConfig,
    refetch: fetchConfig,
  }
}
