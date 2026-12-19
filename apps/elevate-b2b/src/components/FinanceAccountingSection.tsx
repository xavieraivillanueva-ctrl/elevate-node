import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  Download, FileSpreadsheet, Package, RefreshCw, Search, TrendingUp,
  Wallet, Clock, CheckCircle2, AlertTriangle, Landmark, Pencil,
  BarChart3, Users, Sparkles, Filter, Loader2, Check, Calendar,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { BusinessConfig } from '../hooks/useBusinessConfig'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import type { BusinessAnalytics, InventoryItem } from '../types'
import { DEMO_APPOINTMENTS } from '../data/demoSandbox'
import {
  exportAccountingLedgerCsv,
  exportAccountingSummaryCsv,
  exportInventoryValuationCsv,
  type AccountingLedgerCsvRow,
} from '../lib/csvExport'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type RangePreset = 'today' | '7' | '30' | '90' | 'all' | 'custom'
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
  personality: VerticalPersonality
  isDemoMode?: boolean
  editingClabe: boolean
  setEditingClabe: (v: boolean) => void
  clabeInput: string
  setClabeInput: (v: string) => void
  savingConfig: boolean
  clabeSaved: boolean
  onSaveClabe: () => void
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
    case 'completada':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
    case 'confirmada':
      return 'bg-sky-500/15 text-sky-300 border-sky-400/35'
    case 'en_curso':
      return 'bg-[#D8B25A]/15 text-[#E8C875] border-[#D8B25A]/40'
    case 'cancelada':
      return 'bg-rose-500/15 text-rose-300 border-rose-400/35'
    case 'no_show':
      return 'bg-amber-500/15 text-amber-300 border-amber-400/35'
    default:
      return 'bg-white/[0.06] text-[#9AA3B8] border-white/10'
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

function isDepositConfirmed(r: LedgerRecord): boolean {
  if (r.depositPaidAmount <= 0) return false
  return !['pending_spei', 'pendiente', 'refunded', 'reembolsado', 'cancelled_hold'].includes(r.paymentStatus)
}

function getRealCollected(r: LedgerRecord): number {
  const dep = isDepositConfirmed(r) ? r.depositPaidAmount : 0
  const fin = r.finalPaymentStatus === 'paid' ? r.finalAmountPaid : 0
  return dep + fin
}

function getOutstanding(r: LedgerRecord): number {
  if (r.status === 'cancelada' || r.status === 'no_show') return 0
  const collected = getRealCollected(r)
  return Math.max(0, r.totalPrice - collected)
}

function matchesMethodFilter(r: LedgerRecord, method: MethodFilter): boolean {
  if (method === 'all') return true
  if (method === 'spei') {
    return r.paymentMethod === 'spei_direct' || r.finalPaymentMethod === 'spei_direct'
  }
  if (method === 'card') {
    return r.paymentMethod === 'card'
  }
  if (method === 'cash') {
    return r.finalPaymentMethod === 'cash' || (r.paymentMethod !== 'spei_direct' && r.paymentMethod !== 'card')
  }
  return true
}

export const FinanceAccountingSection: React.FC<FinanceAccountingSectionProps> = ({
  business,
  analytics,
  periodDays,
  onChangePeriodDays,
  inventoryItems,
  personality,
  isDemoMode = false,
  editingClabe,
  setEditingClabe,
  clabeInput,
  setClabeInput,
  savingConfig,
  clabeSaved,
  onSaveClabe,
  onOpenBankConfig,
}) => {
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
  const [loadingLedger, setLoadingLedger] = useState(false)
  const [ledgerError, setLedgerError] = useState<string | null>(null)
  const [exportFeedback, setExportFeedback] = useState<'ledger' | 'summary' | 'inventory' | null>(null)

  const businessId = business?.id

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
      setLedgerError(null)
      setLoadingLedger(false)
      return
    }

    if (!businessId || !UUID_REGEX.test(businessId)) {
      setRecords([])
      setLoadingLedger(false)
      return
    }

    setLoadingLedger(true)
    setLedgerError(null)
    try {
      const { data, error } = await supabase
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

      if (error) throw error

      const mapped: LedgerRecord[] = (data || []).map((row: any) => ({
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
      }))

      setRecords(mapped)
    } catch (err: any) {
      setLedgerError(err?.message || 'No se pudieron cargar los movimientos contables.')
    } finally {
      setLoadingLedger(false)
    }
  }, [businessId, isDemoMode])

  useEffect(() => {
    void fetchLedger()
  }, [fetchLedger])

  useEffect(() => {
    if (!exportFeedback) return
    const t = window.setTimeout(() => setExportFeedback(null), 2600)
    return () => window.clearTimeout(t)
  }, [exportFeedback])

  const dateBounds = useMemo(() => {
    const today = new Date()
    const todayStr = toIsoDate(today)
    if (rangePreset === 'today') {
      return { start: todayStr, end: todayStr, label: `Hoy (${todayStr})` }
    }
    if (rangePreset === '7' || rangePreset === '30' || rangePreset === '90') {
      const days = Number(rangePreset)
      const startDate = new Date(today)
      startDate.setDate(today.getDate() - (days - 1))
      return {
        start: toIsoDate(startDate),
        end: todayStr,
        label: `Últimos ${days} días`,
      }
    }
    if (rangePreset === 'custom') {
      return {
        start: customStart || '1900-01-01',
        end: customEnd || '2999-12-31',
        label: `${customStart || 'Inicio'} a ${customEnd || 'Hoy'}`,
      }
    }
    return { start: '1900-01-01', end: '2999-12-31', label: 'Histórico completo' }
  }, [rangePreset, customStart, customEnd])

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

    const dayMap = new Map<string, { date: string; collected: number; gross: number; count: number }>()
    const serviceMap = new Map<string, { name: string; appointments: number; grossAmount: number; collectedAmount: number }>()
    const staffMap = new Map<string, { name: string; appointments: number; grossAmount: number; collectedAmount: number }>()

    for (const r of filteredRecords) {
      const isCancelled = r.status === 'cancelada'
      const isNoShow = r.status === 'no_show'
      const depOk = isDepositConfirmed(r)
      const depAmt = depOk ? r.depositPaidAmount : 0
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
        if (r.paymentMethod === 'spei_direct') {
          speiAmount += depAmt
          speiTx += 1
        } else if (r.paymentMethod === 'card') {
          cardAmount += depAmt
          cardTx += 1
        } else {
          cashAmount += depAmt
          cashTx += 1
        }
      }
      if (finAmt > 0) {
        if (r.finalPaymentMethod === 'spei_direct') {
          speiAmount += finAmt
          speiTx += 1
        } else {
          cashAmount += finAmt
          cashTx += 1
        }
      }

      if (!isCancelled && !isNoShow) {
        const dEntry = dayMap.get(r.appointmentDate) || { date: r.appointmentDate, collected: 0, gross: 0, count: 0 }
        dEntry.collected += col
        dEntry.gross += r.totalPrice
        dEntry.count += 1
        dayMap.set(r.appointmentDate, dEntry)

        const svEntry = serviceMap.get(r.serviceName) || { name: r.serviceName, appointments: 0, grossAmount: 0, collectedAmount: 0 }
        svEntry.appointments += 1
        svEntry.grossAmount += r.totalPrice
        svEntry.collectedAmount += col
        serviceMap.set(r.serviceName, svEntry)

        const stEntry = staffMap.get(r.specialistName) || { name: r.specialistName, appointments: 0, grossAmount: 0, collectedAmount: 0 }
        stEntry.appointments += 1
        stEntry.grossAmount += r.totalPrice
        stEntry.collectedAmount += col
        staffMap.set(r.specialistName, stEntry)
      }
    }

    const totalChannel = speiAmount + cashAmount + cardAmount
    const byPaymentMethod = [
      { channel: 'SPEI Directo', transactions: speiTx, amount: speiAmount, sharePct: totalChannel > 0 ? (speiAmount / totalChannel) * 100 : 0, color: '#38BDF8' },
      { channel: 'Efectivo / Sitio', transactions: cashTx, amount: cashAmount, sharePct: totalChannel > 0 ? (cashAmount / totalChannel) * 100 : 0, color: '#10B981' },
      { channel: 'Tarjeta (Stripe)', transactions: cardTx, amount: cardAmount, sharePct: totalChannel > 0 ? (cardAmount / totalChannel) * 100 : 0, color: '#C084FC' },
    ]

    const byService = Array.from(serviceMap.values())
      .sort((a, b) => b.grossAmount - a.grossAmount)
      .slice(0, 6)
      .map(s => ({ ...s, sharePct: grossBooked > 0 ? (s.grossAmount / grossBooked) * 100 : 0 }))

    const bySpecialist = Array.from(staffMap.values())
      .sort((a, b) => b.grossAmount - a.grossAmount)
      .map(s => ({ ...s, sharePct: grossBooked > 0 ? (s.grossAmount / grossBooked) * 100 : 0 }))

    const dailySeries = Array.from(dayMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14)

    const avgTicket = activeCount > 0 ? grossBooked / activeCount : 0
    const completionRate = filteredRecords.length > 0 ? (completedCount / filteredRecords.length) * 100 : 0
    const netBusiness = Math.max(0, collectedReal - platformFees)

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
      netBusiness,
      avgTicket,
      completionRate,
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
        const out = getOutstanding(r)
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
          remainingBalance: out,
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
    <div className="space-y-5">
      {/* Header + Period Selector */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[#D8B25A]" />
            <span>Contabilidad, métricas y reportes Excel</span>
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
                  rangePreset === opt.id
                    ? 'bg-[#D8B25A] text-[#0B0C10]'
                    : 'text-[#8B93A7] hover:text-white'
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

      {/* Custom Date Range Picker */}
      {rangePreset === 'custom' && (
        <div className="glass-card rounded-2xl p-4 flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#D8B25A]">
            <Calendar className="w-4 h-4" />
            <span>Rango personalizado:</span>
          </div>
          <div>
            <label className="text-[11px] text-[#8B93A7] block mb-1">Desde</label>
            <input
              type="date"
              value={customStart}
              onChange={e => setCustomStart(e.target.value)}
              className="glass-input rounded-lg px-3 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] text-[#8B93A7] block mb-1">Hasta</label>
            <input
              type="date"
              value={customEnd}
              onChange={e => setCustomEnd(e.target.value)}
              className="glass-input rounded-lg px-3 py-1.5 text-xs"
            />
          </div>
        </div>
      )}

      {/* Excel Export Toolbar */}
      <div className="glass-card-gold rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#D8B25A]/15 border border-[#D8B25A]/35 flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-5 h-5 text-[#E8C875]" />
          </div>
          <div>
            <p className="text-sm font-bold text-white">Exportación directa para Microsoft Excel (.csv)</p>
            <p className="text-xs text-[#8B93A7] mt-0.5 leading-snug">
              Codificación UTF-8 con acentos y columnas numéricas puras listas para fórmulas, cortes fiscales y tablas dinámicas.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportLedger}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl btn-gold text-xs cursor-pointer"
          >
            {exportFeedback === 'ledger' ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
            <span>{exportFeedback === 'ledger' ? 'Descargado' : 'Libro Contable (.csv)'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportSummary}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl btn-glass text-xs font-semibold cursor-pointer"
          >
            {exportFeedback === 'summary' ? <Check className="w-4 h-4 text-emerald-400" /> : <BarChart3 className="w-4 h-4" />}
            <span>{exportFeedback === 'summary' ? 'Descargado' : 'Resumen y Métricas (.csv)'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportInventory}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl btn-glass text-xs font-semibold cursor-pointer"
          >
            {exportFeedback === 'inventory' ? <Check className="w-4 h-4 text-emerald-400" /> : <Package className="w-4 h-4" />}
            <span>{exportFeedback === 'inventory' ? 'Descargado' : 'Inventario (.csv)'}</span>
          </button>
        </div>
      </div>

      {/* 6 Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        <div className="glass-card rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#8B93A7]">
            <span>Cobrado real del periodo</span>
            <Wallet className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-bold text-emerald-400 tabular-nums">{mxn(metrics.collectedReal)} <span className="text-xs font-semibold text-[#8B93A7]">MXN</span></p>
          <p className="text-[11px] text-[#8B93A7] tabular-nums">
            Anticipos {mxn(metrics.depositsConfirmed)} · Liquidaciones {mxn(metrics.finalPaymentsCollected)}
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#8B93A7]">
            <span>Ingresos brutos agendados</span>
            <TrendingUp className="w-4 h-4 text-[#E8C875]" />
          </div>
          <p className="text-2xl font-bold text-white tabular-nums">{mxn(metrics.grossBooked)} <span className="text-xs font-semibold text-[#8B93A7]">MXN</span></p>
          <p className="text-[11px] text-[#8B93A7] tabular-nums">
            {metrics.activeCount} citas activas en el rango
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#8B93A7]">
            <span>Saldo pendiente por cobrar</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-2xl font-bold text-white tabular-nums">{mxn(metrics.outstanding)} <span className="text-xs font-semibold text-[#8B93A7]">MXN</span></p>
          <p className="text-[11px] text-[#8B93A7]">
            Por liquidar en {personality.venueNoun.toLowerCase()} o SPEI
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#8B93A7]">
            <span>Neto estimado del negocio</span>
            <Sparkles className="w-4 h-4 text-[#D8B25A]" />
          </div>
          <p className="text-2xl font-bold text-[#E8C875] tabular-nums">{mxn(metrics.netBusiness)} <span className="text-xs font-semibold text-[#8B93A7]">MXN</span></p>
          <p className="text-[11px] text-[#8B93A7] tabular-nums">
            Cuota plataforma periodo: {mxn(metrics.platformFees)} MXN
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#8B93A7]">
            <span>Ticket promedio y cierre</span>
            <CheckCircle2 className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-2xl font-bold text-white tabular-nums">{mxn(metrics.avgTicket)} <span className="text-xs font-semibold text-[#8B93A7]">MXN</span></p>
          <p className="text-[11px] text-[#8B93A7] tabular-nums">
            {metrics.completionRate.toFixed(1)}% completadas ({metrics.completedCount}/{metrics.totalMovements})
          </p>
        </div>

        <div className="glass-card rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[#8B93A7]">
            <span>Alertas y riesgo</span>
            <AlertTriangle className="w-4 h-4 text-rose-400" />
          </div>
          <p className="text-2xl font-bold text-white tabular-nums">
            {metrics.pendingSpeiCount} <span className="text-xs font-semibold text-amber-300">SPEI por validar</span>
          </p>
          <p className="text-[11px] text-[#8B93A7] tabular-nums">
            {metrics.cancelledCount} canceladas · {metrics.noShowCount} inasistencias
          </p>
        </div>
      </div>

      {/* Charts Row: Daily Revenue + Payment Channel Split */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="glass-card rounded-2xl p-5 lg:col-span-2 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">Tendencia de ingresos por día</h3>
              <p className="text-xs text-[#8B93A7]">Comparativo entre monto agendado y cobrado real</p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[#8B93A7]">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-white/20 inline-block" /> Agendado
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#D8B25A] inline-block" /> Cobrado
              </span>
            </div>
          </div>

          {metrics.dailySeries.length === 0 ? (
            <div className="h-44 rounded-xl glass-subcard flex flex-col items-center justify-center text-center px-4">
              <BarChart3 className="w-7 h-7 text-[#8B93A7]/60 mb-2" />
              <p className="text-xs font-semibold text-white">Sin ingresos registrados en este periodo</p>
              <p className="text-[11px] text-[#8B93A7] mt-0.5">
                En cuanto recibas reservas o confirmes depósitos SPEI verás la gráfica aquí.
              </p>
            </div>
          ) : (
            <div className="h-48 flex items-end gap-2 pt-4 pb-1 overflow-x-auto scrollbar-none">
              {metrics.dailySeries.map(day => {
                const grossPct = Math.max(6, (day.gross / maxDailyGross) * 100)
                const colPct = day.collected > 0 ? Math.max(6, (day.collected / maxDailyGross) * 100) : 0
                return (
                  <div
                    key={day.date}
                    className="flex-1 min-w-[42px] flex flex-col items-center gap-1.5 h-full justify-end group"
                    title={`${day.date} · ${day.count} citas · Agendado ${mxn(day.gross)} · Cobrado ${mxn(day.collected)}`}
                  >
                    <span className="text-[10px] font-semibold text-[#C7CFDF] tabular-nums opacity-80 group-hover:opacity-100">
                      {mxn(day.collected > 0 ? day.collected : day.gross)}
                    </span>
                    <div className="relative w-full max-w-[34px] h-[120px] rounded-t-lg overflow-hidden bg-white/[0.04] flex items-end justify-center">
                      <div
                        className="absolute bottom-0 inset-x-0 bg-white/15 rounded-t-md transition-all duration-300"
                        style={{ height: `${grossPct}%` }}
                      />
                      {colPct > 0 && (
                        <div
                          className="relative w-full bg-[#D8B25A] rounded-t-md transition-all duration-300"
                          style={{ height: `${colPct}%` }}
                        />
                      )}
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
            <h3 className="text-sm font-bold text-white">Ingresos por método de pago</h3>
            <p className="text-xs text-[#8B93A7]">Distribución real cobrada en el periodo</p>
          </div>

          <div className="h-3 rounded-full bg-white/[0.06] overflow-hidden flex">
            {metrics.totalChannel > 0 ? (
              metrics.byPaymentMethod.map(c => (
                c.sharePct > 0 ? (
                  <div
                    key={c.channel}
                    style={{ width: `${c.sharePct}%`, backgroundColor: c.color }}
                    className="h-full transition-all duration-500"
                    title={`${c.channel}: ${mxn(c.amount)} (${c.sharePct.toFixed(1)}%)`}
                  />
                ) : null
              ))
            ) : (
              <div className="w-full h-full bg-white/[0.04]" />
            )}
          </div>

          <div className="space-y-3">
            {metrics.byPaymentMethod.map(c => (
              <div key={c.channel} className="glass-subcard rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{c.channel}</p>
                    <p className="text-[10px] text-[#8B93A7]">{c.transactions} {c.transactions === 1 ? 'pago' : 'pagos'}</p>
                  </div>
                </div>
                <div className="text-right tabular-nums shrink-0">
                  <p className="text-xs font-bold text-white">{mxn(c.amount)} MXN</p>
                  <p className="text-[10px] text-[#8B93A7]">{c.sharePct.toFixed(1)}%</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Rankings: Top Services + Staff Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#D8B25A]" />
            <span>Servicios con mayores ingresos</span>
          </h3>
          {metrics.byService.length === 0 ? (
            <p className="text-xs text-[#8B93A7] py-4 text-center">Sin datos de servicios en este rango.</p>
          ) : (
            <div className="space-y-2.5">
              {metrics.byService.map(sv => (
                <div key={sv.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-semibold text-white truncate">{sv.name}</span>
                    <span className="text-[#C7CFDF] font-bold tabular-nums shrink-0">
                      {mxn(sv.grossAmount)} <span className="text-[10px] font-normal text-[#8B93A7]">({sv.appointments} citas)</span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#D8B25A] transition-all duration-500"
                      style={{ width: `${Math.min(100, sv.sharePct)}%` }}
                    />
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
                    <span className="text-[#C7CFDF] font-bold tabular-nums shrink-0">
                      {mxn(sp.grossAmount)} <span className="text-[10px] font-normal text-[#8B93A7]">· Cobrado {mxn(sp.collectedAmount)}</span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-400 transition-all duration-500"
                      style={{ width: `${Math.min(100, sp.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Operational Blocks Preserved: CLABE + Setup Plan + SPEI Balance */}
      <div className="glass-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-white">Cuenta bancaria receptora (CLABE)</p>
            <p className="text-xs text-[#8B93A7]">
              {business?.speiBankName || 'Banco por configurar'} · {business?.speiBeneficiary || business?.name}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenBankConfig}
              className="px-3 py-1.5 rounded-xl btn-glass text-xs font-semibold cursor-pointer"
            >
              Configurar banco y reglas SPEI
            </button>
            {!editingClabe && (
              <button
                type="button"
                onClick={() => setEditingClabe(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl btn-glass text-xs font-semibold text-[#E8C875] cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" /> Editar CLABE
              </button>
            )}
          </div>
        </div>

        {editingClabe ? (
          <div className="flex flex-wrap items-center gap-2.5 glass-input p-3 rounded-xl">
            <input
              type="text"
              inputMode="numeric"
              maxLength={18}
              value={clabeInput}
              onChange={e => setClabeInput(e.target.value.replace(/\D/g, '').slice(0, 18))}
              placeholder="Ingresa los 18 dígitos de tu CLABE"
              className="bg-transparent text-sm font-mono text-white outline-none flex-1 min-w-[200px]"
            />
            <button
              type="button"
              onClick={onSaveClabe}
              disabled={savingConfig}
              className="px-3.5 py-1.5 rounded-lg btn-gold text-xs cursor-pointer"
            >
              Guardar
            </button>
            <button
              type="button"
              onClick={() => setEditingClabe(false)}
              className="px-3.5 py-1.5 rounded-lg btn-glass text-xs font-semibold cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <div className="glass-subcard p-3.5 rounded-xl flex items-center justify-between">
            <span className="font-mono text-white text-sm tracking-wider">
              {business?.speiClabe || business?.clabePayout || 'Sin CLABE configurada'}
            </span>
            {clabeSaved && <span className="text-xs text-emerald-400 font-semibold">Actualizado</span>}
          </div>
        )}
      </div>

      {Number(analytics.setup_total_amount ?? 0) > 0 && (
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold text-[#D8B25A] uppercase tracking-wider">
                Plan {analytics.maintenance_plan === 'fixed' ? 'Fijo mensual' : 'Flexible por reserva'}
              </p>
              <h3 className="text-base font-bold text-white">
                Activación de plataforma (${Number(analytics.setup_total_amount ?? 0).toLocaleString()} MXN)
              </h3>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#D8B25A]/15 text-[#E8C875] border border-[#D8B25A]/35 tabular-nums">
              {Number(analytics.setup_progress_pct ?? 0)}% cubierto
            </span>
          </div>

          <div className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#D8B25A] to-emerald-400 transition-all duration-500"
              style={{ width: `${Math.min(100, Number(analytics.setup_progress_pct ?? 0))}%` }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs tabular-nums">
            <div className="glass-subcard rounded-xl p-3">
              <p className="text-[#8B93A7]">Abonado (${Number(analytics.setup_installment_per_booking ?? 0)}/cita)</p>
              <p className="text-base font-bold text-emerald-400 mt-0.5">${Number(analytics.setup_paid_amount ?? 0).toLocaleString()} MXN</p>
            </div>
            <div className="glass-subcard rounded-xl p-3">
              <p className="text-[#8B93A7]">Saldo pendiente</p>
              <p className="text-base font-bold text-[#E8C875] mt-0.5">
                ${Math.max(0, Number(analytics.setup_total_amount ?? 0) - Number(analytics.setup_paid_amount ?? 0)).toLocaleString()} MXN
              </p>
            </div>
            <div className="glass-subcard rounded-xl p-3">
              <p className="text-[#8B93A7]">Neto actual por anticipo</p>
              <p className="text-base font-bold text-white mt-0.5">${Number(analytics.current_net_per_deposit ?? 0).toLocaleString()} MXN</p>
            </div>
          </div>
        </div>
      )}

      <div className="glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center shrink-0">
            <Landmark className="w-5 h-5 text-amber-300" />
          </div>
          <div>
            <p className="text-[11px] font-semibold text-amber-300 uppercase tracking-wider">
              Balance por transferencias directas
            </p>
            <h3 className="text-sm font-bold text-white tabular-nums mt-0.5">
              Saldo en cuenta: ${Number(analytics.platform_balance_due ?? business?.platformBalanceDue ?? 0).toLocaleString()} MXN
            </h3>
            <p className="text-xs text-[#8B93A7] mt-0.5 leading-snug">
              {business?.cardEnabled === false
                ? 'En modo Solo SPEI recibes el 100% directo en tu banco; aquí se registra el saldo de comisiones de plataforma para tu corte semanal.'
                : `Cuando tus ${personality.clientPlural.toLowerCase()} pagan por transferencia directa a tu cuenta, la cuota correspondiente se compensa automáticamente en los siguientes anticipos con tarjeta.`}
            </p>
          </div>
        </div>
        <div className="text-left sm:text-right shrink-0 tabular-nums">
          <span className="text-[11px] font-medium text-[#8B93A7] block">Por validar</span>
          <span className="text-base font-bold text-[#E8C875]">{analytics.pending_spei_count ?? 0} citas</span>
        </div>
      </div>

      {/* Interactive Accounting Ledger Table */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Filter className="w-4 h-4 text-[#D8B25A]" />
              <span>Libro contable detallado</span>
            </h3>
            <p className="text-xs text-[#8B93A7]">
              Cada fila coincide 1:1 con la descarga <span className="font-semibold text-[#C7CFDF]">Libro Contable (.csv)</span> para Excel.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8B93A7] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Buscar clienta, servicio..."
                className="glass-input rounded-xl pl-8 pr-3 py-1.5 text-xs w-44 sm:w-52"
              />
            </div>

            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value as StatusFilter)}
              className="glass-input rounded-xl px-3 py-1.5 text-xs"
            >
              <option value="all" className="bg-[#12141A]">Todos los estados</option>
              <option value="completada" className="bg-[#12141A]">Completadas</option>
              <option value="confirmada" className="bg-[#12141A]">Confirmadas</option>
              <option value="en_curso" className="bg-[#12141A]">En curso</option>
              <option value="cancelled_noshow" className="bg-[#12141A]">Canceladas / No-show</option>
            </select>

            <select
              value={methodFilter}
              onChange={e => setMethodFilter(e.target.value as MethodFilter)}
              className="glass-input rounded-xl px-3 py-1.5 text-xs"
            >
              <option value="all" className="bg-[#12141A]">Todos los métodos</option>
              <option value="spei" className="bg-[#12141A]">SPEI</option>
              <option value="cash" className="bg-[#12141A]">Efectivo / Sitio</option>
              <option value="card" className="bg-[#12141A]">Tarjeta</option>
            </select>
          </div>
        </div>

        {ledgerError && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 text-rose-300 text-xs">
            {ledgerError}
          </div>
        )}

        {loadingLedger ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#8B93A7]">
            <Loader2 className="w-4 h-4 animate-spin" /> Cargando libro contable...
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="py-10 text-center glass-subcard rounded-xl px-4">
            <FileSpreadsheet className="w-7 h-7 text-[#8B93A7]/60 mx-auto mb-2" />
            <p className="text-sm font-bold text-white">Sin movimientos en este filtro</p>
            <p className="text-xs text-[#8B93A7] mt-1">
              Tus próximas reservas, anticipos SPEI y liquidaciones aparecerán aquí listas para auditar y exportar a Excel.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-left text-xs min-w-[820px]">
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
                  const col = depOk + finOk
                  const out = getOutstanding(r)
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
                      <td className="py-3 px-2 text-right font-bold text-emerald-400">{mxn(col)}</td>
                      <td className="py-3 px-2 text-right font-semibold text-white">{mxn(out)}</td>
                      <td className="py-3 pl-2 text-right whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClass(r.status)}`}>
                          {statusLabel(r.status)}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-white/[0.12] font-bold text-white tabular-nums">
                  <td colSpan={5} className="py-3 pr-3 text-xs uppercase tracking-wider text-[#D8B25A]">
                    Totales del periodo ({filteredRecords.length} mov.)
                  </td>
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
    </div>
  )
}
