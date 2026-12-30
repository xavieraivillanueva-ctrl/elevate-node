import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Download, FileSpreadsheet, Package, RefreshCw, Search, TrendingUp,
  Wallet, Clock, CheckCircle2, AlertTriangle, Landmark, CreditCard,
  BarChart3, Users, Sparkles, Filter, Loader2, Check, Calendar, BookOpen, Percent,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { BusinessConfig } from '../hooks/useBusinessConfig'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import type { StaffSpecialist } from '../hooks/useManageStaff'
import type { BusinessAnalytics, InventoryItem } from '../types'
import { CommissionsSection } from './CommissionsSection'
import { SaasBillingSection } from './SaasBillingSection'
import { DEMO_APPOINTMENTS } from '../data/demoSandbox'
import {
  exportAccountingLedgerCsv,
  exportAccountingSummaryCsv,
  exportInventoryValuationCsv,
  type AccountingLedgerCsvRow,
} from '../lib/csvExport'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type RangePreset = 'today' | '7' | '30' | '90' | 'all' | 'custom'
type FinanceTab = 'metricas' | 'libro' | 'excel' | 'comisiones' | 'suscripcion'
type StatusFilter = 'all' | 'completada' | 'confirmada' | 'en_curso' | 'cancelled_noshow'
type MethodFilter = 'all' | 'spei' | 'cash' | 'card'

interface LedgerRecord {
  id: string
  appointmentDate: string
  timeSlot: string
  clientName: string
  clientPhone: string
  serviceName: string
  specialistName: string
  status: string
  paymentMethod: string
  paymentStatus: string
  finalPaymentMethod: string | null
  finalPaymentStatus: string
  totalPrice: number
  depositPaidAmount: number
  finalAmountPaid: number
  serviceFeeAmount: number
  remainingBalance: number
  speiPaymentOption: string
}

export interface FinanceAccountingSectionProps {
  business: BusinessConfig | null
  analytics: BusinessAnalytics
  periodDays: 7 | 30 | 90
  onChangePeriodDays: (days: 7 | 30 | 90) => void
  inventoryItems: InventoryItem[]
  staff?: StaffSpecialist[]
  personality: VerticalPersonality
  isDemoMode?: boolean
  onOpenBankConfig: () => void
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatShortDate(iso: string): string {
  if (!iso || iso.length < 10) return iso
  const [, m, d] = iso.slice(0, 10).split('-')
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
  const idx = Math.max(0, Math.min(11, Number(m) - 1))
  return `${d} ${months[idx]}`
}

function mxn(n: number): string {
  return `$${Math.round(Number.isFinite(n) ? n : 0).toLocaleString('es-MX')}`
}

function statusLabel(status: string): string {
  switch (status) {
    case 'completada': return 'Completada'
    case 'confirmada': return 'Confirmada'
    case 'en_curso': return 'En curso'
    case 'cancelada': return 'Cancelada'
    case 'no_show': return 'Inasistencia'
    default: return status || '—'
  }
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'completada': return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
    case 'confirmada': return 'bg-sky-500/15 text-sky-300 border-sky-400/35'
    case 'en_curso': return 'bg-[#D8B25A]/15 text-[#E8C875] border-[#D8B25A]/40'
    case 'cancelada': return 'bg-rose-500/15 text-rose-300 border-rose-400/35'
    case 'no_show': return 'bg-amber-500/15 text-amber-300 border-amber-400/35'
    default: return 'bg-white/[0.06] text-[#9AA3B8] border-white/10'
  }
}

function depositMethodLabel(method: string): string {
  if (method === 'spei_direct') return 'SPEI'
  if (method === 'card') return 'Tarjeta'
  if (method === 'credit') return 'Saldo a favor'
  return 'En sitio / Efectivo'
}

function paymentStatusLabel(status: string): string {
  switch (status) {
    case 'pending_spei': return 'SPEI por validar'
    case 'spei_confirmed': return 'SPEI confirmado'
    case 'pagado':
    case 'captured': return 'Pagado'
    case 'authorized': return 'Pre-autorizado'
    case 'refunded':
    case 'reembolsado': return 'Reembolsado'
    case 'credit_issued': return 'Saldo emitido'
    case 'cancelled_hold': return 'Retención cancelada'
    case 'en_local': return 'Pago en local'
    default: return 'Pendiente'
  }
}

function finalMethodLabel(method: string | null, status: string): string {
  if (status === 'paid' || status === 'cash_selected' || status === 'spei_submitted') {
    if (method === 'cash') return 'Efectivo'
    if (method === 'spei_direct') return 'SPEI'
  }
  return '—'
}

const CONFIRMED_DEPOSIT_STATUSES = new Set(['pagado', 'captured', 'spei_confirmed'])

function isDepositConfirmed(r: LedgerRecord): boolean {
  if (r.depositPaidAmount <= 0) return false
  return CONFIRMED_DEPOSIT_STATUSES.has(r.paymentStatus)
}

function getRealCollected(r: LedgerRecord): number {
  const dep = isDepositConfirmed(r) ? r.depositPaidAmount : 0
  const fin = r.finalPaymentStatus === 'paid' ? r.finalAmountPaid : 0
  return dep + fin
}

function getOutstanding(r: LedgerRecord): number {
  if (r.status === 'cancelada' || r.status === 'no_show') return 0
  return Math.max(0, r.totalPrice - getRealCollected(r))
}

function matchesMethodFilter(r: LedgerRecord, method: MethodFilter): boolean {
  if (method === 'all') return true
  if (method === 'spei') return r.paymentMethod === 'spei_direct' || r.finalPaymentMethod === 'spei_direct'
  if (method === 'card') return r.paymentMethod === 'card'
  if (method === 'cash') {
    return (
      r.finalPaymentMethod === 'cash' ||
      (r.paymentMethod !== 'spei_direct' && r.paymentMethod !== 'card' && r.paymentMethod !== 'credit')
    )
  }
  return true
}

export const FinanceAccountingSection: React.FC<FinanceAccountingSectionProps> = ({
  business,
  analytics,
  periodDays,
  onChangePeriodDays,
  inventoryItems,
  staff = [],
  personality,
  isDemoMode = false,
  onOpenBankConfig,
}) => {
  const [activeTab, setActiveTab] = useState<FinanceTab>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      if (sp.get('subtab') === 'suscripcion') return 'suscripcion'
    }
    return 'metricas'
  })
  const [pendingReceiptCount, setPendingReceiptCount] = useState(0)
  const [rangePreset, setRangePreset] = useState<RangePreset>(String(periodDays) as RangePreset)
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date()
    d.setDate(d.getDate() - 30)
    return toIsoDate(d)
  })
  const [customEnd, setCustomEnd] = useState<string>(() => toIsoDate(new Date()))
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [methodFilter, setMethodFilter] = useState<MethodFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [records, setRecords] = useState<LedgerRecord[]>([])
  const [rowCapHit, setRowCapHit] = useState(false)
  const [loadingLedger, setLoadingLedger] = useState(false)
  const [ledgerError, setLedgerError] = useState<string | null>(null)
  const [exportFeedback, setExportFeedback] = useState<'ledger' | 'summary' | 'inventory' | null>(null)

  const businessId = business?.id

  const dateBounds = useMemo(() => {
    const today = new Date()
    const todayStr = toIsoDate(today)
    if (rangePreset === 'today') return { start: todayStr, end: todayStr, label: `Hoy (${todayStr})` }
    if (rangePreset === '7' || rangePreset === '30' || rangePreset === '90') {
      const days = Number(rangePreset)
      const startDate = new Date(today)
      startDate.setDate(today.getDate() - (days - 1))
      // Include upcoming confirmed deposits (SPEI / card) so ledger aligns with Cockpit KPIs
      return { start: toIsoDate(startDate), end: '2999-12-31', label: `Desde hace ${days} días (incl. próximas)` }
    }
    if (rangePreset === 'custom') {
      return { start: customStart || '1900-01-01', end: customEnd || '2999-12-31', label: `${customStart || 'Inicio'} a ${customEnd || 'Hoy'}` }
    }
    return { start: '1900-01-01', end: '2999-12-31', label: 'Histórico completo' }
  }, [rangePreset, customStart, customEnd])

  const fetchLedger = useCallback(async () => {
    if (isDemoMode || businessId === 'demo-sandbox') {
      setRecords(
        DEMO_APPOINTMENTS.map(a => ({
          id: a.id,
          appointmentDate: a.appointmentDate,
          timeSlot: a.timeSlot,
          clientName: a.clientName,
          clientPhone: a.clientPhone,
          serviceName: a.serviceName,
          specialistName: a.specialistName,
          status: a.status,
          paymentMethod: a.paymentMethod,
          paymentStatus: a.paymentStatus,
          finalPaymentMethod: a.finalPaymentMethod || null,
          finalPaymentStatus: a.finalPaymentStatus || 'none',
          totalPrice: Number(a.totalPrice || 0),
          depositPaidAmount: Number(a.depositPaidAmount || 0),
          finalAmountPaid: Number(a.finalAmountPaid || 0),
          serviceFeeAmount: Number(a.serviceFeeAmount || 0),
          remainingBalance: Number(a.remainingBalance || 0),
          speiPaymentOption: a.speiPaymentOption || 'deposit',
        })),
      )
      setRowCapHit(false)
      setLedgerError(null)
      setLoadingLedger(false)
      return
    }

    if (!businessId || !UUID_REGEX.test(businessId)) {
      setRecords([])
      setRowCapHit(false)
      setLoadingLedger(false)
      return
    }

    setLoadingLedger(true)
    setLedgerError(null)
    try {
      let query = supabase
        .from('appointments')
        .select(`
          id, client_name, client_phone, appointment_date, time_slot,
          total_price, deposit_paid_amount, service_fee_amount, remaining_balance,
          payment_method, payment_status, spei_payment_option,
          final_payment_status, final_payment_method, final_amount_paid,
          status,
          services ( name ),
          staff_specialists ( name )
        `)
        .eq('business_id', businessId)
        .order('appointment_date', { ascending: false })
        .order('time_slot', { ascending: false })
        .limit(1000)

      if (rangePreset !== 'all') {
        query = query.gte('appointment_date', dateBounds.start)
      }

      const { data, error } = await query

      if (error) throw error
      setRowCapHit(Array.isArray(data) && data.length >= 1000)

      setRecords(
        (data || []).map((row: any) => ({
          id: row.id,
          appointmentDate: String(row.appointment_date || ''),
          timeSlot: String(row.time_slot || '').slice(0, 5),
          clientName: row.client_name || 'Sin nombre',
          clientPhone: row.client_phone || '',
          serviceName: row.services?.name || 'Servicio',
          specialistName: row.staff_specialists?.name || 'Sin asignar',
          status: row.status || 'confirmada',
          paymentMethod: row.payment_method || 'spei_direct',
          paymentStatus: row.payment_status || 'pendiente',
          finalPaymentMethod: row.final_payment_method || null,
          finalPaymentStatus: row.final_payment_status || 'none',
          totalPrice: Number(row.total_price || 0),
          depositPaidAmount: Number(row.deposit_paid_amount || 0),
          finalAmountPaid: Number(row.final_amount_paid || 0),
          serviceFeeAmount: Number(row.service_fee_amount || 0),
          remainingBalance: Number(row.remaining_balance || 0),
          speiPaymentOption: row.spei_payment_option || 'deposit',
        })),
      )
    } catch (err: any) {
      setLedgerError(err?.message || 'No se pudieron cargar los movimientos contables.')
    } finally {
      setLoadingLedger(false)
    }
  }, [businessId, isDemoMode, rangePreset, dateBounds.start])

  useEffect(() => {
    void fetchLedger()

    if (isDemoMode || !businessId || !UUID_REGEX.test(businessId)) return
    const channel = supabase
      .channel(`b2b-finance-${businessId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments', filter: `business_id=eq.${businessId}` },
        () => { void fetchLedger() }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [fetchLedger, businessId, isDemoMode])

  useEffect(() => {
    if (!exportFeedback) return
    const t = window.setTimeout(() => setExportFeedback(null), 2600)
    return () => window.clearTimeout(t)
  }, [exportFeedback])

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return records.filter(r => {
      if (r.appointmentDate < dateBounds.start || r.appointmentDate > dateBounds.end) return false
      if (statusFilter === 'cancelled_noshow') {
        if (r.status !== 'cancelada' && r.status !== 'no_show') return false
      } else if (statusFilter !== 'all' && r.status !== statusFilter) {
        return false
      }
      if (!matchesMethodFilter(r, methodFilter)) return false
      if (q) {
        const hay = `${r.clientName} ${r.serviceName} ${r.specialistName} ${r.clientPhone} ${r.appointmentDate}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [records, dateBounds, statusFilter, methodFilter, searchQuery])

  const metrics = useMemo(() => {
    let grossBooked = 0
    let collectedReal = 0
    let depositsConfirmed = 0
    let finalPaymentsCollected = 0
    let outstanding = 0
    let platformFees = 0
    let activeCount = 0
    let completedCount = 0
    let cancelledCount = 0
    let noShowCount = 0
    let pendingSpeiCount = 0
    let speiAmount = 0
    let speiTx = 0
    let cashAmount = 0
    let cashTx = 0
    let cardAmount = 0
    let cardTx = 0
    let creditAmount = 0
    let creditTx = 0

    const dayMap = new Map<string, { date: string; collected: number; gross: number; count: number }>()
    const serviceMap = new Map<string, { name: string; appointments: number; grossAmount: number; collectedAmount: number }>()
    const staffMap = new Map<string, { name: string; appointments: number; grossAmount: number; collectedAmount: number }>()

    for (const r of filteredRecords) {
      const isCancelled = r.status === 'cancelada'
      const isNoShow = r.status === 'no_show'
      const depAmt = isDepositConfirmed(r) ? r.depositPaidAmount : 0
      const finAmt = r.finalPaymentStatus === 'paid' ? r.finalAmountPaid : 0
      const col = depAmt + finAmt
      const out = getOutstanding(r)

      if (r.paymentStatus === 'pending_spei') pendingSpeiCount += 1
      if (r.status === 'completada') completedCount += 1
      if (isCancelled) cancelledCount += 1
      if (isNoShow) noShowCount += 1

      if (!isCancelled && !isNoShow) {
        activeCount += 1
        grossBooked += r.totalPrice
        outstanding += out
        platformFees += r.serviceFeeAmount
      }

      depositsConfirmed += depAmt
      finalPaymentsCollected += finAmt
      collectedReal += col

      if (depAmt > 0) {
        if (r.paymentMethod === 'spei_direct') { speiAmount += depAmt; speiTx += 1 }
        else if (r.paymentMethod === 'card') { cardAmount += depAmt; cardTx += 1 }
        else if (r.paymentMethod === 'credit') { creditAmount += depAmt; creditTx += 1 }
        else { cashAmount += depAmt; cashTx += 1 }
      }
      if (finAmt > 0) {
        if (r.finalPaymentMethod === 'spei_direct') { speiAmount += finAmt; speiTx += 1 }
        else { cashAmount += finAmt; cashTx += 1 }
      }

      if (!isCancelled && !isNoShow) {
        const dEntry = dayMap.get(r.appointmentDate) || { date: r.appointmentDate, collected: 0, gross: 0, count: 0 }
        dEntry.collected += col; dEntry.gross += r.totalPrice; dEntry.count += 1
        dayMap.set(r.appointmentDate, dEntry)

        const svEntry = serviceMap.get(r.serviceName) || { name: r.serviceName, appointments: 0, grossAmount: 0, collectedAmount: 0 }
        svEntry.appointments += 1; svEntry.grossAmount += r.totalPrice; svEntry.collectedAmount += col
        serviceMap.set(r.serviceName, svEntry)

        const stEntry = staffMap.get(r.specialistName) || { name: r.specialistName, appointments: 0, grossAmount: 0, collectedAmount: 0 }
        stEntry.appointments += 1; stEntry.grossAmount += r.totalPrice; stEntry.collectedAmount += col
        staffMap.set(r.specialistName, stEntry)
      }
    }

    const totalChannel = speiAmount + cashAmount + cardAmount + creditAmount
    const byPaymentMethod = [
      { channel: 'SPEI Directo', transactions: speiTx, amount: speiAmount, sharePct: totalChannel > 0 ? (speiAmount / totalChannel) * 100 : 0, color: '#38BDF8' },
      { channel: 'Efectivo / Sitio', transactions: cashTx, amount: cashAmount, sharePct: totalChannel > 0 ? (cashAmount / totalChannel) * 100 : 0, color: '#10B981' },
      { channel: 'Tarjeta (Stripe)', transactions: cardTx, amount: cardAmount, sharePct: totalChannel > 0 ? (cardAmount / totalChannel) * 100 : 0, color: '#C084FC' },
      ...(creditAmount > 0 ? [{ channel: 'Saldo a favor', transactions: creditTx, amount: creditAmount, sharePct: totalChannel > 0 ? (creditAmount / totalChannel) * 100 : 0, color: '#F59E0B' }] : []),
    ]

    const byService = Array.from(serviceMap.values()).sort((a, b) => b.grossAmount - a.grossAmount).slice(0, 6)
      .map(s => ({ ...s, sharePct: grossBooked > 0 ? (s.grossAmount / grossBooked) * 100 : 0 }))

    const bySpecialist = Array.from(staffMap.values()).sort((a, b) => b.grossAmount - a.grossAmount)
      .map(s => ({ ...s, sharePct: grossBooked > 0 ? (s.grossAmount / grossBooked) * 100 : 0 }))

    const dailySeries = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-14)

    return {
      totalMovements: filteredRecords.length,
      activeCount,
      completedCount,
      cancelledCount,
      noShowCount,
      pendingSpeiCount,
      grossBooked,
      collectedReal,
      depositsConfirmed,
      finalPaymentsCollected,
      outstanding,
      platformFees,
      netBusiness: Math.max(0, collectedReal - platformFees),
      avgTicket: activeCount > 0 ? grossBooked / activeCount : 0,
      completionRate: filteredRecords.length > 0 ? (completedCount / filteredRecords.length) * 100 : 0,
      byPaymentMethod,
      byService,
      bySpecialist,
      dailySeries,
      totalChannel,
    }
  }, [filteredRecords])

  const ledgerCsvRows: AccountingLedgerCsvRow[] = useMemo(
    () =>
      filteredRecords.map(r => {
        const depConfirmed = isDepositConfirmed(r) ? r.depositPaidAmount : 0
        const finConfirmed = r.finalPaymentStatus === 'paid' ? r.finalAmountPaid : 0
        const collected = depConfirmed + finConfirmed
        return {
          appointmentDate: r.appointmentDate,
          timeSlot: r.timeSlot,
          folio: r.id.slice(0, 8).toUpperCase(),
          clientName: r.clientName,
          clientPhone: r.clientPhone,
          serviceName: r.serviceName,
          specialistName: r.specialistName,
          statusLabel: statusLabel(r.status),
          depositMethodLabel: depositMethodLabel(r.paymentMethod),
          paymentStatusLabel: paymentStatusLabel(r.paymentStatus),
          totalPrice: r.totalPrice,
          depositPaidAmount: depConfirmed,
          finalPaymentMethodLabel: finalMethodLabel(r.finalPaymentMethod, r.finalPaymentStatus),
          finalAmountPaid: finConfirmed,
          collectedTotal: collected,
          remainingBalance: getOutstanding(r),
          platformFeeAmount: r.serviceFeeAmount,
          netBusinessAmount: Math.max(0, collected - r.serviceFeeAmount),
        }
      }),
    [filteredRecords],
  )

  const handleSelectRange = (preset: RangePreset) => {
    setRangePreset(preset)
    if (preset === '7' || preset === '30' || preset === '90') {
      onChangePeriodDays(Number(preset) as 7 | 30 | 90)
    }
  }

  const handleExportLedger = () => {
    exportAccountingLedgerCsv({
      businessName: business?.name || 'Elevate Node',
      businessSlug: business?.slug,
      dateRangeLabel: dateBounds.label,
      rows: ledgerCsvRows,
    })
    setExportFeedback('ledger')
  }

  const handleExportSummary = () => {
    exportAccountingSummaryCsv({
      businessName: business?.name || 'Elevate Node',
      businessSlug: business?.slug,
      dateRangeLabel: dateBounds.label,
      summary: [
        { label: 'Movimientos totales', value: metrics.totalMovements, detail: `${metrics.activeCount} activas` },
        { label: 'Ingresos brutos agendados (MXN)', value: metrics.grossBooked },
        { label: 'Cobrado real en periodo (MXN)', value: metrics.collectedReal, detail: `Anticipos: ${metrics.depositsConfirmed} | Liquidaciones: ${metrics.finalPaymentsCollected}` },
        { label: 'Saldo pendiente por cobrar (MXN)', value: metrics.outstanding },
        { label: 'Cuotas plataforma (MXN)', value: metrics.platformFees },
        { label: 'Neto estimado negocio (MXN)', value: metrics.netBusiness },
        { label: 'Ticket promedio (MXN)', value: metrics.avgTicket },
        { label: 'Tasa de citas completadas (%)', value: Math.round(metrics.completionRate * 10) / 10, detail: `${metrics.completedCount} completadas` },
        { label: 'Canceladas / Inasistencias', value: `${metrics.cancelledCount} / ${metrics.noShowCount}` },
        { label: 'SPEI por validar', value: metrics.pendingSpeiCount },
        { label: 'Balance plataforma pendiente (MXN)', value: Number(analytics.platform_balance_due ?? business?.platformBalanceDue ?? 0) },
      ],
      byPaymentMethod: metrics.byPaymentMethod,
      byService: metrics.byService,
      bySpecialist: metrics.bySpecialist,
    })
    setExportFeedback('summary')
  }

  const handleExportInventory = () => {
    exportInventoryValuationCsv({
      businessName: business?.name || 'Elevate Node',
      businessSlug: business?.slug,
      items: inventoryItems,
    })
    setExportFeedback('inventory')
  }

  const maxDailyGross = useMemo(
    () => Math.max(1, ...metrics.dailySeries.map(d => Math.max(d.gross, d.collected))),
    [metrics.dailySeries],
  )

  return (
    <div className="space-y-4">
      {/* Compact Header + Period Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[#D8B25A]" />
            <span>Finanzas</span>
          </h2>
          <p className="text-xs text-[#8B93A7] mt-0.5">
            {dateBounds.label} · {metrics.totalMovements} {metrics.totalMovements === 1 ? 'movimiento' : 'movimientos'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 glass-subcard p-1 rounded-xl">
            {([
              { id: 'today', label: 'Hoy' },
              { id: '7', label: '7d' },
              { id: '30', label: '30d' },
              { id: '90', label: '90d' },
              { id: 'all', label: 'Todo' },
              { id: 'custom', label: 'Rango' },
            ] as const).map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectRange(opt.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  rangePreset === opt.id ? 'bg-[#D8B25A] text-[#0B0C10]' : 'text-[#8B93A7] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void fetchLedger()}
            disabled={loadingLedger}
            title="Actualizar movimientos"
            className="p-2 rounded-xl btn-glass text-[#C7CFDF] hover:text-white cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loadingLedger ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {rowCapHit && (
        <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>Mostrando los 1,000 movimientos más recientes del rango seleccionado. Acota las fechas para ver el detalle completo.</span>
        </div>
      )}

      {rangePreset === 'custom' && (
        <div className="glass-card rounded-2xl p-3.5 flex flex-wrap items-end gap-3">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-[#D8B25A]">
            <Calendar className="w-4 h-4" /> Rango:
          </span>
          <div>
            <label className="text-[10px] text-[#8B93A7] block mb-0.5">Desde</label>
            <input type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} className="glass-input rounded-lg px-2.5 py-1 text-xs" />
          </div>
          <div>
            <label className="text-[10px] text-[#8B93A7] block mb-0.5">Hasta</label>
            <input type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} className="glass-input rounded-lg px-2.5 py-1 text-xs" />
          </div>
        </div>
      )}

      {/* Top 4 Essential KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-card cinema-3d-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Cobrado real</span>
            <Wallet className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-emerald-400 tabular-nums">{mxn(metrics.collectedReal)}</p>
          <p className="text-[10px] text-[#8B93A7] tabular-nums">Ant. {mxn(metrics.depositsConfirmed)} · Liq. {mxn(metrics.finalPaymentsCollected)}</p>
        </div>

        <div className="glass-card cinema-3d-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Agendado</span>
            <TrendingUp className="w-4 h-4 text-[#E8C875]" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-white tabular-nums">{mxn(metrics.grossBooked)}</p>
          <p className="text-[10px] text-[#8B93A7] tabular-nums">{metrics.activeCount} citas activas</p>
        </div>

        <div className="glass-card cinema-3d-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Por cobrar</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-white tabular-nums">{mxn(metrics.outstanding)}</p>
          <p className="text-[10px] text-[#8B93A7]">Saldo en {personality.venueNoun.toLowerCase()}</p>
        </div>

        <div className="glass-card cinema-3d-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Ticket promedio</span>
            <CheckCircle2 className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-white tabular-nums">{mxn(metrics.avgTicket)}</p>
          <p className="text-[10px] text-[#8B93A7] tabular-nums">{metrics.completionRate.toFixed(0)}% completadas</p>
        </div>
      </div>

      {/* Navigation Tabs */}
      {(() => {
        const showCommissions = business?.modulesEnabled?.commissions === true
        const hasBillingAlert =
          Number(analytics.platform_balance_due ?? business?.platformBalanceDue ?? 0) > 0 ||
          pendingReceiptCount > 0
        const tabs = [
          { id: 'metricas' as const, label: 'Gráficos y métricas', shortLabel: 'Métricas', icon: BarChart3, badge: false },
          { id: 'libro' as const, label: `Libro contable (${filteredRecords.length})`, shortLabel: `Libro (${filteredRecords.length})`, icon: BookOpen, badge: false },
          ...(showCommissions
            ? [{ id: 'comisiones' as const, label: 'Comisiones', shortLabel: 'Comis.', icon: Percent, badge: false }]
            : []),
          { id: 'excel' as const, label: 'Reportes Excel (.csv)', shortLabel: 'Excel', icon: FileSpreadsheet, badge: false },
          { id: 'suscripcion' as const, label: 'Suscripción', shortLabel: 'Plan', icon: CreditCard, badge: hasBillingAlert },
        ]
        const gridCols = tabs.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
        return (
          <div className={`grid ${gridCols} gap-1 sm:gap-1.5 glass-subcard p-1.5 rounded-2xl overflow-x-auto scrollbar-none`}>
            {tabs.map(tab => {
              const Icon = tab.icon
              const active = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative flex items-center justify-center gap-1 sm:gap-2 px-1.5 sm:px-3 py-2 rounded-xl text-[11px] sm:text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                    active ? 'bg-[#D8B25A] text-[#0B0C10]' : 'text-[#9AA3B8] hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>
                  {tab.badge && (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        active ? 'bg-[#0B0C10]' : pendingReceiptCount > 0 ? 'bg-sky-400' : 'bg-amber-400'
                      }`}
                      title={pendingReceiptCount > 0 ? `${pendingReceiptCount} comprobante(s) en revisión` : 'Saldo de suscripción pendiente'}
                    />
                  )}
                </button>
              )
            })}
          </div>
        )
      })()}

      {/* TAB 1: Gráficos y métricas */}
      {activeTab === 'metricas' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="glass-card rounded-2xl p-5 lg:col-span-2 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">Ingresos por día</h3>
                  <p className="text-xs text-[#8B93A7]">Comparativo agendado vs cobrado real</p>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-[#8B93A7]">
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-white/20 inline-block" /> Agendado</span>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#D8B25A] inline-block" /> Cobrado</span>
                </div>
              </div>

              {metrics.dailySeries.length === 0 ? (
                <div className="h-44 rounded-xl glass-subcard flex flex-col items-center justify-center text-center px-4">
                  <BarChart3 className="w-7 h-7 text-[#8B93A7]/60 mb-2" />
                  <p className="text-xs font-semibold text-white">Sin ingresos en este periodo</p>
                  <p className="text-[11px] text-[#8B93A7] mt-0.5">Al confirmar depósitos SPEI o reservas verás la gráfica aquí.</p>
                </div>
              ) : (
                <div className="h-48 flex items-end gap-2 pt-4 pb-1 overflow-x-auto scrollbar-none">
                  {metrics.dailySeries.map(day => {
                    const grossPct = Math.max(6, (day.gross / maxDailyGross) * 100)
                    const colPct = day.collected > 0 ? Math.max(6, (day.collected / maxDailyGross) * 100) : 0
                    return (
                      <div
                        key={day.date}
                        className="flex-1 min-w-[42px] flex flex-col items-center gap-1.5 h-full justify-end"
                        title={`${day.date} · ${day.count} citas · Agendado ${mxn(day.gross)} · Cobrado ${mxn(day.collected)}`}
                      >
                        <span className="text-[10px] font-semibold text-[#C7CFDF] tabular-nums">{mxn(day.collected > 0 ? day.collected : day.gross)}</span>
                        <div className="relative w-full max-w-[34px] h-[120px] rounded-t-lg overflow-hidden bg-white/[0.04] flex items-end justify-center">
                          <div className="absolute bottom-0 inset-x-0 bg-white/15 rounded-t-md" style={{ height: `${grossPct}%` }} />
                          {colPct > 0 && <div className="relative w-full bg-[#D8B25A] rounded-t-md" style={{ height: `${colPct}%` }} />}
                        </div>
                        <span className="text-[10px] text-[#8B93A7] whitespace-nowrap">{formatShortDate(day.date)}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="glass-card rounded-2xl p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-white">Métodos de pago</h3>
                <p className="text-xs text-[#8B93A7]">Distribución cobrada real</p>
              </div>
              <div className="h-3 rounded-full bg-white/[0.06] overflow-hidden flex">
                {metrics.totalChannel > 0
                  ? metrics.byPaymentMethod.map(c => c.sharePct > 0 ? (
                      <div key={c.channel} style={{ width: `${c.sharePct}%`, backgroundColor: c.color }} className="h-full" />
                    ) : null)
                  : <div className="w-full h-full bg-white/[0.04]" />}
              </div>
              <div className="space-y-2.5">
                {metrics.byPaymentMethod.map(c => (
                  <div key={c.channel} className="glass-subcard rounded-xl p-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{c.channel}</p>
                        <p className="text-[10px] text-[#8B93A7]">{c.transactions} pagos</p>
                      </div>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <p className="text-xs font-bold text-white">{mxn(c.amount)}</p>
                      <p className="text-[10px] text-[#8B93A7]">{c.sharePct.toFixed(0)}%</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#D8B25A]" />
                <span>Top servicios</span>
              </h3>
              {metrics.byService.length === 0 ? (
                <p className="text-xs text-[#8B93A7] py-4 text-center">Sin datos de servicios en este rango.</p>
              ) : (
                <div className="space-y-2.5">
                  {metrics.byService.map(sv => (
                    <div key={sv.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-white truncate">{sv.name}</span>
                        <span className="text-[#C7CFDF] font-bold tabular-nums shrink-0">{mxn(sv.grossAmount)} ({sv.appointments})</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div className="h-full rounded-full bg-[#D8B25A]" style={{ width: `${Math.min(100, sv.sharePct)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-[#D8B25A]" />
                <span>Rendimiento por {personality.staffSingular.toLowerCase()}</span>
              </h3>
              {metrics.bySpecialist.length === 0 ? (
                <p className="text-xs text-[#8B93A7] py-4 text-center">Sin datos de equipo en este rango.</p>
              ) : (
                <div className="space-y-2.5">
                  {metrics.bySpecialist.map(sp => (
                    <div key={sp.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-semibold text-white truncate">{sp.name}</span>
                        <span className="text-[#C7CFDF] font-bold tabular-nums shrink-0">{mxn(sp.grossAmount)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                        <div className="h-full rounded-full bg-emerald-400" style={{ width: `${Math.min(100, sp.sharePct)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Compact single-row operational status */}
          <div className="glass-card rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 tabular-nums">
              <span className="flex items-center gap-1.5 text-amber-300 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5" /> {metrics.pendingSpeiCount} SPEI por validar
              </span>
              <span className="text-[#8B93A7]">
                Canceladas: <strong className="text-white">{metrics.cancelledCount}</strong> · Inasistencias: <strong className="text-white">{metrics.noShowCount}</strong>
              </span>
              <span className="flex items-center gap-1.5 text-[#C7CFDF]">
                <Landmark className="w-3.5 h-3.5 text-[#D8B25A]" />
                Saldo plataforma: <strong className="text-white">${Number(analytics.platform_balance_due ?? business?.platformBalanceDue ?? 0).toLocaleString()} MXN</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveTab('suscripcion')}
                className="text-xs font-bold text-emerald-300 hover:underline cursor-pointer"
              >
                Pagar / Subir comprobante →
              </button>
              <button
                type="button"
                onClick={onOpenBankConfig}
                className="text-xs font-semibold text-[#D8B25A] hover:underline cursor-pointer"
              >
                Editar CLABE en Mi perfil →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Libro contable */}
      {activeTab === 'libro' && (
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#8B93A7] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder={`Buscar ${personality.clientSingular.toLowerCase()}, servicio...`}
                  className="glass-input rounded-xl pl-8 pr-3 py-1.5 text-xs w-44 sm:w-52"
                />
              </div>
              <select value={statusFilter} onChange={e => setStatusFilter(e.target.value as StatusFilter)} className="glass-input rounded-xl px-3 py-1.5 text-xs">
                <option value="all" className="bg-[#12141A]">Todos los estados</option>
                <option value="completada" className="bg-[#12141A]">Completadas</option>
                <option value="confirmada" className="bg-[#12141A]">Confirmadas</option>
                <option value="en_curso" className="bg-[#12141A]">En curso</option>
                <option value="cancelled_noshow" className="bg-[#12141A]">Canceladas / No-show</option>
              </select>
              <select value={methodFilter} onChange={e => setMethodFilter(e.target.value as MethodFilter)} className="glass-input rounded-xl px-3 py-1.5 text-xs">
                <option value="all" className="bg-[#12141A]">Todos los métodos</option>
                <option value="spei" className="bg-[#12141A]">SPEI</option>
                <option value="cash" className="bg-[#12141A]">Efectivo / Sitio</option>
                <option value="card" className="bg-[#12141A]">Tarjeta</option>
              </select>
            </div>

            <button type="button" onClick={handleExportLedger} className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-gold text-xs cursor-pointer">
              {exportFeedback === 'ledger' ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
              <span>{exportFeedback === 'ledger' ? 'Descargado' : 'Exportar (.csv)'}</span>
            </button>
          </div>

          {ledgerError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 text-rose-300 text-xs">{ledgerError}</div>
          )}

          {loadingLedger ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#8B93A7]">
              <Loader2 className="w-4 h-4 animate-spin" /> Cargando libro contable...
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="py-10 text-center glass-subcard rounded-xl px-4">
              <Filter className="w-7 h-7 text-[#8B93A7]/60 mx-auto mb-2" />
              <p className="text-sm font-bold text-white">Sin movimientos en este filtro</p>
              <p className="text-xs text-[#8B93A7] mt-1">Tus reservas, anticipos SPEI y liquidaciones aparecerán aquí.</p>
            </div>
          ) : (
            <div className="overflow-x-auto -mx-2 px-2">
              <table className="w-full text-left text-xs min-w-[780px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#8B93A7]">
                    <th className="py-2.5 pr-3 font-semibold">Fecha / Hora</th>
                    <th className="py-2.5 px-2 font-semibold">{personality.clientSingular}</th>
                    <th className="py-2.5 px-2 font-semibold">Servicio</th>
                    <th className="py-2.5 px-2 font-semibold">{personality.staffSingular}</th>
                    <th className="py-2.5 px-2 font-semibold">Método</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Anticipo</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Liquidación</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Cobrado</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Pendiente</th>
                    <th className="py-2.5 pl-2 font-semibold text-right">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] tabular-nums">
                  {filteredRecords.map(r => {
                    const depOk = isDepositConfirmed(r) ? r.depositPaidAmount : 0
                    const finOk = r.finalPaymentStatus === 'paid' ? r.finalAmountPaid : 0
                    return (
                      <tr key={r.id} className="hover:bg-white/[0.02] transition">
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <p className="font-semibold text-white">{r.appointmentDate}</p>
                          <p className="text-[10px] text-[#8B93A7]">{r.timeSlot}</p>
                        </td>
                        <td className="py-3 px-2">
                          <p className="font-semibold text-white truncate max-w-[140px]">{r.clientName}</p>
                          <p className="text-[10px] text-[#8B93A7]">{r.clientPhone || '—'}</p>
                        </td>
                        <td className="py-3 px-2 text-[#C7CFDF] truncate max-w-[150px]">{r.serviceName}</td>
                        <td className="py-3 px-2 text-[#8B93A7] truncate max-w-[120px]">{r.specialistName}</td>
                        <td className="py-3 px-2">
                          <p className="text-[#C7CFDF] font-medium">{depositMethodLabel(r.paymentMethod)}</p>
                          <p className="text-[10px] text-[#8B93A7]">{paymentStatusLabel(r.paymentStatus)}</p>
                        </td>
                        <td className="py-3 px-2 text-right text-[#C7CFDF]">{mxn(depOk)}</td>
                        <td className="py-3 px-2 text-right text-[#C7CFDF]">{mxn(finOk)}</td>
                        <td className="py-3 px-2 text-right font-bold text-emerald-400">{mxn(depOk + finOk)}</td>
                        <td className="py-3 px-2 text-right font-semibold text-white">{mxn(getOutstanding(r))}</td>
                        <td className="py-3 pl-2 text-right whitespace-nowrap">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClass(r.status)}`}>{statusLabel(r.status)}</span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-white/[0.12] font-bold text-white tabular-nums">
                    <td colSpan={5} className="py-3 pr-3 text-xs uppercase tracking-wider text-[#D8B25A]">Totales ({filteredRecords.length})</td>
                    <td className="py-3 px-2 text-right">{mxn(metrics.depositsConfirmed)}</td>
                    <td className="py-3 px-2 text-right">{mxn(metrics.finalPaymentsCollected)}</td>
                    <td className="py-3 px-2 text-right text-emerald-400">{mxn(metrics.collectedReal)}</td>
                    <td className="py-3 px-2 text-right">{mxn(metrics.outstanding)}</td>
                    <td className="py-3 pl-2 text-right text-[10px] text-[#8B93A7]">MXN</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB: Comisiones (solo cuando modules_enabled.commissions === true) */}
      {activeTab === 'comisiones' && business?.modulesEnabled?.commissions === true && (
        <CommissionsSection
          businessId={business?.id}
          businessName={business?.name || 'Mi negocio'}
          businessSlug={business?.slug}
          staff={staff}
          staffSingular={business?.uiLabels?.staff_singular || personality.staffSingular}
          staffPlural={business?.uiLabels?.staff_plural || personality.staffPlural}
          isDemoMode={isDemoMode}
        />
      )}

      {/* TAB 3: Reportes Excel (.csv) */}
      {activeTab === 'excel' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="glass-card cinema-3d-card rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-xl bg-[#D8B25A]/15 border border-[#D8B25A]/35 flex items-center justify-center">
                <BookOpen className="w-5 h-5 text-[#E8C875]" />
              </div>
              <h3 className="text-sm font-bold text-white">Libro Contable (.csv)</h3>
              <p className="text-xs text-[#8B93A7] leading-relaxed">
                Cada cita del periodo filtrado con 18 columnas numéricas (anticipo, liquidación, cobrado, pendiente, neto) y fila final de totales lista para Excel.
              </p>
            </div>
            <button type="button" onClick={handleExportLedger} className="w-full py-2.5 rounded-xl btn-gold text-xs flex items-center justify-center gap-2 cursor-pointer">
              {exportFeedback === 'ledger' ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
              <span>{exportFeedback === 'ledger' ? 'Descargado' : 'Descargar Libro'}</span>
            </button>
          </div>

          <div className="glass-card cinema-3d-card rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center">
                <BarChart3 className="w-5 h-5 text-emerald-400" />
              </div>
              <h3 className="text-sm font-bold text-white">Resumen y Métricas (.csv)</h3>
              <p className="text-xs text-[#8B93A7] leading-relaxed">
                Reporte ejecutivo consolidado: KPIs principales, desglose por método de pago, ranking de servicios y rendimiento por {personality.staffSingular.toLowerCase()}.
              </p>
            </div>
            <button type="button" onClick={handleExportSummary} className="w-full py-2.5 rounded-xl btn-glass text-xs font-bold flex items-center justify-center gap-2 cursor-pointer">
              {exportFeedback === 'summary' ? <Check className="w-4 h-4 text-emerald-400" /> : <Download className="w-4 h-4" />}
              <span>{exportFeedback === 'summary' ? 'Descargado' : 'Descargar Resumen'}</span>
            </button>
          </div>

          <div className="glass-card cinema-3d-card rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/35 flex items-center justify-center">
                <Package className="w-5 h-5 text-sky-400" />
              </div>
              <h3 className="text-sm font-bold text-white">Valuación Inventario (.csv)</h3>
              <p className="text-xs text-[#8B93A7] leading-relaxed">
                Lista completa de {inventoryItems.length} insumos con stock actual, mínimo, costo unitario, valor total y alertas de resurtido.
              </p>
            </div>
            <button type="button" onClick={handleExportInventory} className="w-full py-2.5 rounded-xl btn-glass text-xs font-bold flex items-center justify-center gap-2 cursor-pointer">
              {exportFeedback === 'inventory' ? <Check className="w-4 h-4 text-emerald-400" /> : <Download className="w-4 h-4" />}
              <span>{exportFeedback === 'inventory' ? 'Descargado' : 'Descargar Inventario'}</span>
            </button>
          </div>
        </div>
      )}
      {/* TAB 4: Suscripción Elevate Node */}
      {activeTab === 'suscripcion' && business?.id && (
        <SaasBillingSection
          businessId={business.id}
          onPendingChange={setPendingReceiptCount}
        />
      )}
    </div>
  )
}
