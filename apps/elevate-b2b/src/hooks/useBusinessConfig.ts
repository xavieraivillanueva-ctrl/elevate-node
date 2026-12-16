import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { DEFAULT_WORKING_HOURS, type DepositType, type MediaType, type WorkingHours } from '../types'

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
  speiEnabled: boolean
  speiBankName?: string | null
  speiClabe?: string | null
  speiBeneficiary?: string | null
  platformBalanceDue: number
  whatsappPhone?: string
}

export function useBusinessConfig(businessId?: string, initialFallback?: Partial<BusinessConfig>) {
  const [business, setBusiness] = useState<BusinessConfig | null>(() => {
    if (initialFallback?.name) {
      return {
        id: initialFallback.id || 'temp-local-tenant',
        name: initialFallback.name,
        slug: initialFallback.slug || initialFallback.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        type: initialFallback.type || 'barberia',
        subtitle: initialFallback.subtitle || 'Personaliza el subtítulo y servicios de tu negocio',
        address: initialFallback.address || 'Ingresa tu dirección en Ajustes',
        schedule: initialFallback.schedule || 'Lun a Sáb: 10:00 – 20:00',
        isOpen: false,
        clabePayout: initialFallback.clabePayout,
        primaryColor: initialFallback.primaryColor,
        accentColor: initialFallback.accentColor,
        ctaText: initialFallback.ctaText,
        promoBanners: initialFallback.promoBanners || [],
        workingHours: initialFallback.workingHours || DEFAULT_WORKING_HOURS,
        allowPayAtVenue: initialFallback.allowPayAtVenue !== false,
        depositType: initialFallback.depositType || 'none',
        depositValue: initialFallback.depositValue ?? 0,
        cancellationWindowHours: initialFallback.cancellationWindowHours ?? 24,
        bookingFeeAmount: initialFallback.bookingFeeAmount ?? 15,
        bookingFeePayer: initialFallback.bookingFeePayer || 'client',
        maintenancePlan: initialFallback.maintenancePlan || 'flexible',
        maintenanceFeePerBooking: initialFallback.maintenanceFeePerBooking ?? 15,
        monthlyFixedFee: initialFallback.monthlyFixedFee ?? 0,
        setupTotalAmount: initialFallback.setupTotalAmount ?? 2500,
        setupPaidAmount: initialFallback.setupPaidAmount ?? 0,
        setupInstallmentPerBooking: initialFallback.setupInstallmentPerBooking ?? 25,
        minAdvanceBookingHours: initialFallback.minAdvanceBookingHours ?? 2,
        maxAdvanceBookingDays: initialFallback.maxAdvanceBookingDays ?? 45,
        noshowGraceMinutes: initialFallback.noshowGraceMinutes ?? 20,
        speiEnabled: initialFallback.speiEnabled !== false,
        speiBankName: initialFallback.speiBankName || null,
        speiClabe: initialFallback.speiClabe || initialFallback.clabePayout || null,
        speiBeneficiary: initialFallback.speiBeneficiary || null,
        platformBalanceDue: initialFallback.platformBalanceDue ?? 0,
        whatsappPhone: initialFallback.whatsappPhone,
      }
    }
    return null
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchConfig = async () => {
    setLoading(true)
    setError(null)
    try {
      let query = supabase.from('businesses').select('*')
      if (businessId) {
        query = query.eq('id', businessId)
      } else {
        const { data: userData } = await supabase.auth.getUser()
        if (userData?.user?.id) {
          const { data: ownerRecord } = await supabase
            .from('business_owners')
            .select('business_id')
            .eq('user_id', userData.user.id)
            .maybeSingle()

          if (ownerRecord?.business_id) {
            query = query.eq('id', ownerRecord.business_id)
          } else {
            // Cuenta autenticada (ej. Google OAuth nuevo) aún sin negocio asignado en business_owners
            setError('Tu cuenta aún no está vinculada a un estudio. Solicita al administrador vincular tu user_id en business_owners.')
            setLoading(false)
            return
          }
        }
      }
      const { data, error: sbError } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle()

      if (sbError) throw sbError
      if (data) {
        setBusiness({
          id: data.id,
          name: data.name,
          slug: data.slug,
          type: data.type,
          subtitle: data.subtitle,
          address: data.address,
          schedule: data.schedule,
          isOpen: data.is_open,
          clabePayout: data.clabe_payout,
          bannerUrl: data.theme_config?.banner_url || undefined,
          bannerMediaType: (data.theme_config?.banner_media_type || 'image') as MediaType,
          logoUrl: data.theme_config?.logo_url || undefined,
          primaryColor: data.theme_config?.primary_color || undefined,
          accentColor: data.theme_config?.accent_color || undefined,
          ctaText: data.theme_config?.cta_text || undefined,
          promoBanners: data.theme_config?.banners || [],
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
          speiEnabled: data.spei_enabled !== false,
          speiBankName: data.spei_bank_name || null,
          speiClabe: data.spei_clabe || data.clabe_payout || null,
          speiBeneficiary: data.spei_beneficiary || null,
          platformBalanceDue: Number(data.platform_balance_due ?? 0),
          whatsappPhone: data.theme_config?.whatsapp_phone || undefined,
        })
      }
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchConfig()
  }, [businessId])

  const updateBusinessHours = async (schedule: string) => {
    if (!business?.id) return false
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
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateWorkingHours = async (workingHours: WorkingHours) => {
    if (!business?.id) return false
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
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleAllowPayAtVenue = async (allowPayAtVenue: boolean) => {
    if (!business?.id) return false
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
      setError(err.message)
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
    if (!business?.id) return false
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
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const toggleBusinessOpen = async (isOpen: boolean) => {
    if (!business?.id) return false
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
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateBusinessProfile = async (updates: { name?: string; address?: string; subtitle?: string; whatsappPhone?: string }) => {
    if (!business?.id) return false
    setSaving(true)
    try {
      const { whatsappPhone, ...dbUpdates } = updates
      let themeUpdate: Record<string, any> | undefined
      if (whatsappPhone !== undefined) {
        const { data: currentData } = await supabase
          .from('businesses')
          .select('theme_config')
          .eq('id', business.id)
          .single()
        themeUpdate = { ...(currentData?.theme_config || {}), whatsapp_phone: whatsappPhone }
      }

      const { error: updateError } = await supabase
        .from('businesses')
        .update({
          ...dbUpdates,
          ...(themeUpdate ? { theme_config: themeUpdate } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => prev ? { ...prev, ...updates } : null)
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateClabePayout = async (clabePayout: string) => {
    if (!business?.id) return false
    setSaving(true)
    try {
      const { error: updateError } = await supabase
        .from('businesses')
        .update({ clabe_payout: clabePayout, updated_at: new Date().toISOString() })
        .eq('id', business.id)
      if (updateError) throw updateError
      setBusiness(prev => prev ? { ...prev, clabePayout } : null)
      return true
    } catch (err: any) {
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  const updateBannerUrl = async (bannerUrl: string, bannerMediaType: MediaType = 'image') => {
    if (!business?.id) return false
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
      setError(err.message)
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
    if (!business?.id) return false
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
        ...(config.logoUrl ? { logo_url: config.logoUrl } : {}),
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
      setError(err.message)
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
  }) => {
    if (!business?.id) return false
    const cleanClabe = payload.speiClabe.replace(/\D/g, '')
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
          spei_enabled: payload.speiEnabled,
          spei_bank_name: payload.speiBankName.trim() || null,
          spei_beneficiary: payload.speiBeneficiary.trim() || null,
          spei_clabe: cleanClabe,
          clabe_payout: cleanClabe,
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
            }
          : null
      )
      return true
    } catch (err: any) {
      setError(err.message)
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
    if (!business?.id) return false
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
      setError(err.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    business,
    loading,
    saving,
    error,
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
