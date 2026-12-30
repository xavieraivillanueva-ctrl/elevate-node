import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type { MediaType, PromoRulesConfig, PromoType, Promotion } from '../types'
import { DEMO_PROMOTIONS } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function useManagePromotions(businessId?: string) {
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const fetchPromotions = useCallback(async (silent = false) => {
    if (businessId === 'demo-sandbox') {
      setPromotions(DEMO_PROMOTIONS)
      setLoading(false)
      return
    }
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setPromotions([])
      setLoading(false)
      return
    }
    if (!silent) setLoading(true)
    setError(null)
    try {
      const { data, error: sbError } = await supabase
        .from('promotions')
        .select('*')
        .eq('business_id', businessId)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: false })

      if (sbError) throw sbError
      setPromotions(
        (data || []).map((p: any) => ({
          id: p.id,
          businessId: p.business_id,
          title: p.title,
          description: p.description || '',
          promoPrice: p.promo_price !== null && p.promo_price !== undefined ? Number(p.promo_price) : null,
          discountLabel: p.discount_label || '',
          mediaUrl: p.media_url || undefined,
          mediaType: (p.media_type || 'image') as MediaType,
          validUntil: p.valid_until || null,
          requiresIdVerification: Boolean(p.requires_id_verification),
          promoType: (p.promo_type || 'discount') as PromoType,
          rulesConfig: (p.rules_config && typeof p.rules_config === 'object') ? {
            requiredReferrals: p.rules_config.required_referrals ?? p.rules_config.requiredReferrals,
            requiredVisits: p.rules_config.required_visits ?? p.rules_config.requiredVisits,
            rewardType: p.rules_config.reward_type ?? p.rules_config.rewardType,
            rewardValue: p.rules_config.reward_value ?? p.rules_config.rewardValue,
            rewardServiceIds: p.rules_config.reward_service_ids ?? p.rules_config.rewardServiceIds,
            rewardServiceNames: p.rules_config.reward_service_names ?? p.rules_config.rewardServiceNames,
            rewardExpiryDays: p.rules_config.reward_expiry_days ?? p.rules_config.rewardExpiryDays,
            friendBenefitLabel: p.rules_config.friend_benefit_label ?? p.rules_config.friendBenefitLabel,
            discountPercent: p.rules_config.discount_percent ?? p.rules_config.discountPercent,
            discountFixed: p.rules_config.discount_fixed ?? p.rules_config.discountFixed,
          } : {},
          isActive: Boolean(p.is_active),
          sortOrder: Number(p.sort_order ?? 0),
          createdAt: p.created_at,
        }))
      )
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos cargar las promociones.'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [businessId])

  useEffect(() => {
    void fetchPromotions(false)
  }, [fetchPromotions])

  useEffect(() => {
    if (!businessId || businessId === 'demo-sandbox' || !UUID_REGEX.test(businessId)) return
    const channel = supabase
      .channel(`b2b-promotions-${businessId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'promotions', filter: `business_id=eq.${businessId}` },
        () => {
          void fetchPromotions(true)
        }
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [businessId, fetchPromotions])

  const createPromotion = async (payload: {
    title: string
    description?: string
    promoPrice?: number | null
    discountLabel?: string
    mediaUrl?: string
    mediaType?: MediaType
    validUntil?: string | null
    requiresIdVerification?: boolean
    promoType?: PromoType
    rulesConfig?: PromoRulesConfig
  }) => {
    if (!businessId || !UUID_REGEX.test(businessId)) return false
    setSaving(true)
    setError(null)
    try {
      const rules = payload.rulesConfig || {}
      const dbRules: Record<string, any> = {}
      if (rules.requiredReferrals !== undefined) dbRules.required_referrals = Number(rules.requiredReferrals)
      if (rules.requiredVisits !== undefined) dbRules.required_visits = Number(rules.requiredVisits)
      if (rules.rewardType !== undefined) dbRules.reward_type = rules.rewardType
      if (rules.rewardValue !== undefined) dbRules.reward_value = Number(rules.rewardValue)
      if (rules.rewardServiceIds && rules.rewardServiceIds.length > 0) dbRules.reward_service_ids = rules.rewardServiceIds
      if (rules.rewardServiceNames && rules.rewardServiceNames.length > 0) dbRules.reward_service_names = rules.rewardServiceNames
      if (rules.rewardExpiryDays !== undefined && rules.rewardExpiryDays !== null) dbRules.reward_expiry_days = Number(rules.rewardExpiryDays)
      if (rules.friendBenefitLabel?.trim()) dbRules.friend_benefit_label = rules.friendBenefitLabel.trim()
      if (rules.discountPercent !== undefined && rules.discountPercent !== null) dbRules.discount_percent = Number(rules.discountPercent)
      if (rules.discountFixed !== undefined && rules.discountFixed !== null) dbRules.discount_fixed = Number(rules.discountFixed)

      const { data, error: err } = await supabase
        .from('promotions')
        .insert({
          business_id: businessId,
          title: payload.title.trim(),
          description: payload.description?.trim() || null,
          promo_price: payload.promoPrice ?? null,
          discount_label: payload.discountLabel?.trim() || null,
          media_url: payload.mediaUrl || null,
          media_type: payload.mediaType || 'image',
          valid_until: payload.validUntil || null,
          requires_id_verification: Boolean(payload.requiresIdVerification || payload.promoType === 'birthday'),
          promo_type: payload.promoType || 'discount',
          rules_config: dbRules,
          is_active: true,
        })
        .select('*')
        .single()

      if (err) throw err
      if (data) await fetchPromotions(true)
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos crear la promoción.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const updatePromotion = async (
    promoId: string,
    payload: {
      title: string
      description?: string
      promoPrice?: number | null
      discountLabel?: string
      mediaUrl?: string | null
      mediaType?: MediaType
      validUntil?: string | null
      requiresIdVerification?: boolean
      promoType?: PromoType
      rulesConfig?: PromoRulesConfig
    }
  ) => {
    const cleanTitle = payload.title.trim()
    if (!cleanTitle) {
      setError('Ingresa un título para la promoción.')
      return false
    }
    setSaving(true)
    setError(null)
    try {
      const updates: Record<string, any> = {
        title: cleanTitle,
        description: payload.description?.trim() || null,
        promo_price: payload.promoPrice ?? null,
        discount_label: payload.discountLabel?.trim() || null,
        valid_until: payload.validUntil || null,
      }
      if (payload.requiresIdVerification !== undefined) {
        updates.requires_id_verification = Boolean(payload.requiresIdVerification)
      }
      if (payload.promoType !== undefined) {
        updates.promo_type = payload.promoType
      }
      if (payload.rulesConfig !== undefined) {
        const rules = payload.rulesConfig
        const dbRules: Record<string, any> = {}
        if (rules.requiredReferrals !== undefined) dbRules.required_referrals = Number(rules.requiredReferrals)
        if (rules.requiredVisits !== undefined) dbRules.required_visits = Number(rules.requiredVisits)
        if (rules.rewardType !== undefined) dbRules.reward_type = rules.rewardType
        if (rules.rewardValue !== undefined) dbRules.reward_value = Number(rules.rewardValue)
        if (rules.rewardServiceIds && rules.rewardServiceIds.length > 0) dbRules.reward_service_ids = rules.rewardServiceIds
        if (rules.rewardServiceNames && rules.rewardServiceNames.length > 0) dbRules.reward_service_names = rules.rewardServiceNames
        if (rules.rewardExpiryDays !== undefined && rules.rewardExpiryDays !== null) dbRules.reward_expiry_days = Number(rules.rewardExpiryDays)
        if (rules.friendBenefitLabel?.trim()) dbRules.friend_benefit_label = rules.friendBenefitLabel.trim()
        if (rules.discountPercent !== undefined && rules.discountPercent !== null) dbRules.discount_percent = Number(rules.discountPercent)
        if (rules.discountFixed !== undefined && rules.discountFixed !== null) dbRules.discount_fixed = Number(rules.discountFixed)
        updates.rules_config = dbRules
      }
      if (payload.mediaUrl !== undefined) {
        updates.media_url = payload.mediaUrl || null
        updates.media_type = payload.mediaUrl ? (payload.mediaType || 'image') : 'image'
      }
      const { error: err } = await supabase
        .from('promotions')
        .update(updates)
        .eq('id', promoId)
      if (err) throw err
      await fetchPromotions(true)
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos actualizar la promoción.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const togglePromotionActive = async (promoId: string, isActive: boolean) => {
    setSaving(true)
    try {
      const { error: err } = await supabase
        .from('promotions')
        .update({ is_active: isActive })
        .eq('id', promoId)
      if (err) throw err
      setPromotions(prev => prev.map(p => p.id === promoId ? { ...p, isActive } : p))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos cambiar el estado de la promoción.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  const deletePromotion = async (promoId: string) => {
    setSaving(true)
    setError(null)
    try {
      const { error: err } = await supabase
        .from('promotions')
        .delete()
        .eq('id', promoId)
      if (err) throw err
      setPromotions(prev => prev.filter(p => p.id !== promoId))
      return true
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No pudimos eliminar la promoción.'))
      return false
    } finally {
      setSaving(false)
    }
  }

  return {
    promotions,
    loading,
    saving,
    error,
    createPromotion,
    updatePromotion,
    togglePromotionActive,
    deletePromotion,
    refetch: () => fetchPromotions(true),
  }
}
