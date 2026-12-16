import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabase'
import type { BusinessAnalytics } from '../types'
import { DEMO_ANALYTICS } from '../data/demoSandbox'
import { translateUserError } from '../lib/uiUtils'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const EMPTY_ANALYTICS: BusinessAnalytics = {
  period_days: 30,
  total_revenue: 0,
  today_revenue: 0,
  stripe_revenue: 0,
  venue_revenue: 0,
  deposits_received: 0,
  gross_deposits: 0,
  remaining_receivable: 0,
  total_service_fees: 0,
  total_maintenance_fees: 0,
  total_setup_installments: 0,
  net_business_deposits: 0,
  authorized_deposits_pending: 0,
  platform_balance_due: 0,
  pending_spei_count: 0,
  total_appointments: 0,
  today_appointments: 0,
  confirmed_count: 0,
  in_progress_count: 0,
  completed_count: 0,
  cancelled_count: 0,
  no_show_count: 0,
  avg_ticket: 0,
  occupancy_rate: 0,
  retention_rate: 0,
  low_stock_count: 0,
  setup_total_amount: 2500,
  setup_paid_amount: 0,
  setup_progress_pct: 0,
  maintenance_plan: 'flexible',
  maintenance_fee_per_booking: 15,
  setup_installment_per_booking: 25,
  current_net_per_deposit: 160,
}

export function useBusinessAnalytics(businessId?: string, days: number = 30) {
  const [analytics, setAnalytics] = useState<BusinessAnalytics>(EMPTY_ANALYTICS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchAnalytics = useCallback(async () => {
    if (businessId === 'demo-sandbox') {
      setAnalytics({ ...DEMO_ANALYTICS, period_days: days })
      setLoading(false)
      return
    }
    if (!businessId || !UUID_REGEX.test(businessId)) {
      setAnalytics(EMPTY_ANALYTICS)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const { data, error: rpcError } = await supabase.rpc('get_business_analytics', {
        p_business_id: businessId,
        p_days: days,
      })
      if (rpcError) throw rpcError
      if (data) {
        setAnalytics({
          ...EMPTY_ANALYTICS,
          ...(data as Partial<BusinessAnalytics>),
        })
      }
    } catch (err: any) {
      setError(translateUserError(err?.message, 'No se pudieron cargar las métricas.'))
    } finally {
      setLoading(false)
    }
  }, [businessId, days])

  useEffect(() => {
    fetchAnalytics()

    if (!businessId || !UUID_REGEX.test(businessId)) return

    const channel = supabase
      .channel(`b2b-analytics-${businessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments', filter: `business_id=eq.${businessId}` }, () => fetchAnalytics())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_stock', filter: `business_id=eq.${businessId}` }, () => fetchAnalytics())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'businesses', filter: `id=eq.${businessId}` }, () => fetchAnalytics())
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [businessId, fetchAnalytics])

  return { analytics, loading, error, refetch: fetchAnalytics }
}
