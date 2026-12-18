import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import { DEFAULT_WORKING_HOURS, type DepositType, type MediaType, type VerticalKey, type WorkingHours } from '../types'
import { getVerticalPersonality } from '../data/verticalPersonalities'
import { translateUserError } from '../lib/uiUtils'
import { DEMO_BUSINESS } from '../data/demoSandbox'

export interface PromoBanner {
  id: string
  title: string
  subtitle: string
  tag?: string
  price?: string
  imageUrl?: string
  mediaType?: MediaType
  bgStyle?: 'gold' | 'navy' | 'teal'
}

export interface BusinessConfig {
  id: string
  name: string
  slug: string
  type: string
  verticalKey?: VerticalKey
  subtitle?: string
  address: string
  schedule: string
  isOpen: boolean
  clabePayout?: string
  bannerUrl?: string
  bannerMediaType?: MediaType
  logoUrl?: string
  primaryColor?: string
  accentColor?: string
  ctaText?: string
  promoBanners?: PromoBanner[]
  workingHours: WorkingHours
  allowPayAtVenue: boolean
  depositType: DepositType
  depositValue: number
  cancellationWindowHours: number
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
}

function mapRowToBusinessConfig(data: any): BusinessConfig {
  const theme = data.theme_config || {}
  const personality = getVerticalPersonality(data.type, theme.vertical_key)
  return {
    id: data.id,
    name: data.name,
    slug: data.slug,
    type: data.type,
    verticalKey: personality.id,
    subtitle: data.subtitle,
    address: data.address,
    schedule: data.schedule,
    isOpen: Boolean(data.is_open),
    clabePayout: data.clabe_payout,
    bannerUrl: theme.banner_url || undefined,
    bannerMediaType: (theme.banner_media_type || 'image') as MediaType,
    logoUrl: theme.logo_url || undefined,
    primaryColor: theme.primary_color || undefined,
    accentColor: theme.accent_color || undefined,
    ctaText: theme.cta_text || undefined,
    promoBanners: Array.isArray(theme.banners) ? theme.banners : [],
    workingHours: data.working_hours || DEFAULT_WORKING_HOURS,
    allowPayAtVenue: data.allow_pay_at_venue !== false,
    depositType: (data.deposit_type || 'none') as DepositType,
    depositValue: Number(data.deposit_value || 0),
    cancellationWindowHours: Number(data.cancellation_window_hours ?? 24),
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
  }
}

export function useBusinessConfig(businessId?: string, options?: { isDemoMode?: boolean }) {
  const isDemoMode = Boolean(options?.isDemoMode)
  const [business, setBusiness] = useState<BusinessConfig | null>(() => (isDemoMode ? DEMO_BUSINESS : null))
  const [linkedBusinesses, setLinkedBusinesses] = useState<BusinessConfig[]>(() => (isDemoMode ? [DEMO_BUSINESS] : []))
  const [selectedBusinessId, setSelectedBusinessId] = useState<string | undefined>(businessId)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [loading, setLoading] = useState(!isDemoMode)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const demoGuard = () => {
    if (!isDemoMode) return false
    setError('Estás en la vista de demostración. Inicia sesión con tu cuenta para guardar cambios.')
    return true
  }

  const fetchConfig = useCallback(async (overrideId?: string) => {
    if (isDemoMode) {
      setBusiness(DEMO_BUSINESS)
      setLinkedBusinesses([DEMO_BUSINESS])
      setNeedsSetup(false)
      setLoading(false)
      setError(null)
      return
    }

    setLoading(true)
    setError(null)
    setNeedsSetup(false)

    try {
      const { data: userData } = await supabase.auth.getUser()
      const userId = userData?.user?.id

      if (!userId) {
        setBusiness(null)
        setLinkedBusinesses([])
        setLoading(false)
        return
      }

      const { data: ownerRows, error: ownerError } = await supabase
        .from('business_owners')
        .select('business_id')
        .eq('user_id', userId)

      if (ownerError) throw ownerError

      const ownedIds = (ownerRows || []).map((r: any) => r.business_id).filter(Boolean)

      if (ownedIds.length === 0) {
        setBusiness(null)
        setLinkedBusinesses([])
        setNeedsSetup(true)
        setLoading(false)
        return
      }

      const { data: rows, error: sbError } = await supabase
        .from('businesses')
        .select('*')
        .in('id', ownedIds)
        .order('created_at', { ascending: false })

      if (sbError) throw sbError

      const mapped = (rows || []).map(mapRowToBusinessConfig)
      setLinkedBusinesses(mapped)

      const targetId = overrideId || selectedBusinessId || businessId
      const chosen = (targetId && mapped.find(b => b.id === targetId)) || mapped[0] || null
      setBusiness(chosen)
      if (!chosen) setNeedsSetup(true)
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos cargar la información de tu negocio.'))
    } finally {
      setLoading(false)
    }
  }, [isDemoMode, selectedBusinessId, businessId])

  useEffect(() => {
    fetchConfig()
  }, [fetchConfig])

  const selectBusiness = (id: string) => {
    setSelectedBusinessId(id)
    const found = linkedBusinesses.find(b => b.id === id)
    if (found) setBusiness(found)
  }

  const createInitialBusiness = async (payload: { name: string; verticalKey: VerticalKey }) => {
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

      const personality = getVerticalPersonality(payload.verticalKey, payload.verticalKey)
      const slugBase = cleanName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'negocio'
      const slug = `${slugBase}-${userId.slice(0, 6)}`

      const { data: created, error: createErr } = await supabase
        .from('businesses')
        .insert({
          name: cleanName,
          slug,
          type: personality.dbType,
          subtitle: personality.description,
          address: 'Dirección por configurar',
          schedule: 'Lun a Sáb: 10:00 – 20:00',
          is_open: false,
          theme_config: {
            vertical_key: personality.id,
            primary_color: personality.primaryColor,
            accent_color: personality.accentColor,
            cta_text: personality.defaultCtaText,
          },
        })
        .select('*')
        .single()

      if (createErr) throw createErr

      const { error: linkErr } = await supabase
        .from('business_owners')
        .insert({
          user_id: userId,
          business_id: created.id,
          role: 'owner',
        })

      if (linkErr) throw linkErr

      const mapped = mapRowToBusinessConfig(created)
      setBusiness(mapped)
      setLinkedBusinesses(prev => [mapped, ...prev])
      setNeedsSetup(false)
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
      const { error: updateError } = await supabase
        .from('businesses')
        .update({ working_hours: workingHours, updated_at: new Date().toISOString() })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => prev ? { ...prev, workingHours } : null)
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
    ctaText?: string
    logoUrl?: string
    bannerUrl?: string
    bannerMediaType?: MediaType
    promoBanners?: PromoBanner[]
  }) => {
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
        ...(config.primaryColor ? { primary_color: config.primaryColor } : {}),
        ...(config.accentColor ? { accent_color: config.accentColor } : {}),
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
        ctaText: config.ctaText ?? prev.ctaText,
        logoUrl: config.logoUrl ?? prev.logoUrl,
        bannerUrl: config.bannerUrl ?? prev.bannerUrl,
        bannerMediaType: config.bannerMediaType ?? prev.bannerMediaType,
        promoBanners: config.promoBanners ?? prev.promoBanners,
      } : null)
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
    if (cleanClabe.length !== 18) {
      setError('La CLABE interbancaria debe tener exactamente 18 dígitos numéricos.')
      return false
    }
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
          spei_enabled: payload.speiEnabled,
          spei_bank_name: payload.speiBankName.trim() || null,
          spei_beneficiary: payload.speiBeneficiary.trim() || null,
          spei_clabe: cleanClabe,
          clabe_payout: cleanClabe,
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
              speiEnabled: payload.speiEnabled,
              speiBankName: payload.speiBankName.trim() || null,
              speiBeneficiary: payload.speiBeneficiary.trim() || null,
              speiClabe: cleanClabe,
              clabePayout: cleanClabe,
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
      const minH = Math.max(0, Math.min(24, Math.round(Number(rules.minAdvanceBookingHours || 2))))
      const maxD = Math.max(1, Math.min(90, Math.round(Number(rules.maxAdvanceBookingDays || 45))))
      const graceM = Math.max(5, Math.min(60, Math.round(Number(rules.noshowGraceMinutes || 20))))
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

  return {
    business,
    linkedBusinesses,
    selectBusiness,
    needsSetup,
    createInitialBusiness,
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
