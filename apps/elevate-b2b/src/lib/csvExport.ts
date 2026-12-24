import type { InventoryItem } from '../types'

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '0'
  }
  let text = String(value)
  if (FORMULA_PREFIX_RE.test(text)) {
    text = `'${text}`
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

function slugifyFilenamePart(raw?: string | null): string {
  const cleaned = (raw || 'negocio')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || 'negocio'
}

function todayStamp(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function downloadCsvForExcel(
  filename: string,
  headers: string[],
  rows: unknown[][],
): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map(row => row.map(escapeCsvCell).join(',')),
  ]
  // UTF-8 BOM + CRLF guarantees Microsoft Excel opens Spanish accents cleanly.
  const csvContent = `\uFEFF${lines.join('\r\n')}`
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export interface AccountingLedgerCsvRow {
  appointmentDate: string
  timeSlot: string
  folio: string
  clientName: string
  clientPhone: string
  serviceName: string
  specialistName: string
  statusLabel: string
  depositMethodLabel: string
  paymentStatusLabel: string
  totalPrice: number
  depositPaidAmount: number
  finalPaymentMethodLabel: string
  finalAmountPaid: number
  collectedTotal: number
  remainingBalance: number
  platformFeeAmount: number
  netBusinessAmount: number
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
}

export function exportAccountingLedgerCsv(params: {
  businessName: string
  businessSlug?: string
  dateRangeLabel: string
  rows: AccountingLedgerCsvRow[]
}): void {
  const { businessName, businessSlug, dateRangeLabel, rows } = params
  const headers = [
    'Fecha',
    'Hora',
    'Folio',
    'Clienta / Cliente',
    'Teléfono',
    'Servicio',
    'Especialista',
    'Estado Cita',
    'Método Anticipo',
    'Estado Pago',
    'Precio Total (MXN)',
    'Anticipo Pagado (MXN)',
    'Método Liquidación',
    'Liquidación Final (MXN)',
    'Total Cobrado Real (MXN)',
    'Saldo Pendiente (MXN)',
    'Cuota Plataforma (MXN)',
    'Neto Negocio (MXN)',
  ]

  const totals = rows.reduce(
    (acc, r) => ({
      totalPrice: acc.totalPrice + r.totalPrice,
      depositPaidAmount: acc.depositPaidAmount + r.depositPaidAmount,
      finalAmountPaid: acc.finalAmountPaid + r.finalAmountPaid,
      collectedTotal: acc.collectedTotal + r.collectedTotal,
      remainingBalance: acc.remainingBalance + r.remainingBalance,
      platformFeeAmount: acc.platformFeeAmount + r.platformFeeAmount,
      netBusinessAmount: acc.netBusinessAmount + r.netBusinessAmount,
    }),
    {
      totalPrice: 0,
      depositPaidAmount: 0,
      finalAmountPaid: 0,
      collectedTotal: 0,
      remainingBalance: 0,
      platformFeeAmount: 0,
      netBusinessAmount: 0,
    },
  )

  const dataRows: unknown[][] = rows.map(r => [
    r.appointmentDate,
    r.timeSlot,
    r.folio,
    r.clientName,
    r.clientPhone,
    r.serviceName,
    r.specialistName,
    r.statusLabel,
    r.depositMethodLabel,
    r.paymentStatusLabel,
    round2(r.totalPrice),
    round2(r.depositPaidAmount),
    r.finalPaymentMethodLabel,
    round2(r.finalAmountPaid),
    round2(r.collectedTotal),
    round2(r.remainingBalance),
    round2(r.platformFeeAmount),
    round2(r.netBusinessAmount),
  ])

  dataRows.push([
    `TOTALES (${rows.length} mov.)`,
    '',
    dateRangeLabel,
    businessName,
    '',
    '',
    '',
    '',
    '',
    '',
    round2(totals.totalPrice),
    round2(totals.depositPaidAmount),
    '',
    round2(totals.finalAmountPaid),
    round2(totals.collectedTotal),
    round2(totals.remainingBalance),
    round2(totals.platformFeeAmount),
    round2(totals.netBusinessAmount),
  ])

  const slug = slugifyFilenamePart(businessSlug || businessName)
  downloadCsvForExcel(`elevate-contabilidad-${slug}-${todayStamp()}.csv`, headers, dataRows)
}

export interface SummaryMetricRow {
  label: string
  value: string | number
  detail?: string
}

export interface ChannelBreakdownRow {
  channel: string
  transactions: number
  amount: number
  sharePct: number
}

export interface PerformanceBreakdownRow {
  name: string
  appointments: number
  grossAmount: number
  collectedAmount: number
  sharePct: number
}

export function exportAccountingSummaryCsv(params: {
  businessName: string
  businessSlug?: string
  dateRangeLabel: string
  summary: SummaryMetricRow[]
  byPaymentMethod: ChannelBreakdownRow[]
  byService: PerformanceBreakdownRow[]
  bySpecialist: PerformanceBreakdownRow[]
}): void {
  const { businessName, businessSlug, dateRangeLabel, summary, byPaymentMethod, byService, bySpecialist } = params
  const headers = ['Sección', 'Concepto', 'Valor / Cantidad', 'Monto / Porcentaje', 'Detalle']
  const rows: unknown[][] = []

  rows.push(['ENCABEZADO', 'Negocio', businessName, '', dateRangeLabel])
  rows.push(['ENCABEZADO', 'Fecha de exportación', todayStamp(), '', 'Formato Excel UTF-8'])

  for (const s of summary) {
    rows.push(['KPI EJECUTIVO', s.label, typeof s.value === 'number' ? round2(s.value) : s.value, '', s.detail || ''])
  }

  for (const c of byPaymentMethod) {
    rows.push(['MÉTODO DE PAGO', c.channel, c.transactions, round2(c.amount), `${round2(c.sharePct)}% del cobrado`])
  }

  for (const sv of byService) {
    rows.push(['POR SERVICIO', sv.name, sv.appointments, round2(sv.grossAmount), `Cobrado: ${round2(sv.collectedAmount)} MXN (${round2(sv.sharePct)}%)`])
  }

  for (const sp of bySpecialist) {
    rows.push(['POR ESPECIALISTA', sp.name, sp.appointments, round2(sp.grossAmount), `Cobrado: ${round2(sp.collectedAmount)} MXN (${round2(sp.sharePct)}%)`])
  }

  const slug = slugifyFilenamePart(businessSlug || businessName)
  downloadCsvForExcel(`elevate-resumen-metricas-${slug}-${todayStamp()}.csv`, headers, rows)
}

export function exportInventoryValuationCsv(params: {
  businessName: string
  businessSlug?: string
  items: InventoryItem[]
}): void {
  const { businessName, businessSlug, items } = params
  const headers = [
    'Insumo',
    'Prioridad',
    'Unidad',
    'Stock Actual',
    'Stock Mínimo',
    'Costo Unitario (MXN)',
    'Valor Total Inventario (MXN)',
    'Estado',
  ]

  let totalValue = 0
  const rows: unknown[][] = items.map(item => {
    const qty = Number(item.currentStock ?? 0)
    const min = Number(item.minStock ?? 0)
    const unitCost = Number(item.unitCost ?? 0)
    const lineValue = round2(qty * unitCost)
    totalValue += lineValue
    const status = qty <= 0 ? 'Agotado' : qty <= min ? 'Por surtir' : 'Óptimo'
    return [
      item.itemName,
      item.severity === 'critica' ? 'Crítica' : 'Sugerida',
      item.unitLabel || 'pza',
      round2(qty),
      round2(min),
      round2(unitCost),
      lineValue,
      status,
    ]
  })

  rows.push([
    `TOTAL VALOR INVENTARIO (${items.length} insumos)`,
    businessName,
    '',
    '',
    '',
    '',
    round2(totalValue),
    todayStamp(),
  ])

  const slug = slugifyFilenamePart(businessSlug || businessName)
  downloadCsvForExcel(`elevate-inventario-valuacion-${slug}-${todayStamp()}.csv`, headers, rows)
}

export interface CommissionCsvRow {
  specialistName: string
  appointmentsCount: number
  grossRevenue: number
  collectedRevenue: number
  commissionPct: number
  commissionPayout: number
  shopMargin: number
}

export function exportCommissionsCsv(params: {
  businessName: string
  businessSlug?: string
  dateRangeLabel: string
  staffLabel: string
  rows: CommissionCsvRow[]
}): void {
  const { businessName, businessSlug, dateRangeLabel, staffLabel, rows } = params
  const headers = [
    staffLabel,
    'Citas Atendidas',
    'Volumen Bruto (MXN)',
    'Cobrado Real (MXN)',
    '% Comisión',
    `Pago al ${staffLabel} (MXN)`,
    'Margen Establecimiento (MXN)',
  ]

  const totals = rows.reduce(
    (acc, r) => ({
      count: acc.count + r.appointmentsCount,
      gross: acc.gross + r.grossRevenue,
      collected: acc.collected + r.collectedRevenue,
      payout: acc.payout + r.commissionPayout,
      margin: acc.margin + r.shopMargin,
    }),
    { count: 0, gross: 0, collected: 0, payout: 0, margin: 0 },
  )

  const body: unknown[][] = rows.map(r => [
    r.specialistName,
    r.appointmentsCount,
    round2(r.grossRevenue),
    round2(r.collectedRevenue),
    round2(r.commissionPct),
    round2(r.commissionPayout),
    round2(r.shopMargin),
  ])

  body.push([
    `TOTAL (${dateRangeLabel})`,
    totals.count,
    round2(totals.gross),
    round2(totals.collected),
    '',
    round2(totals.payout),
    round2(totals.margin),
  ])

  const slug = slugifyFilenamePart(businessSlug || businessName)
  downloadCsvForExcel(`elevate-comisiones-${slug}-${todayStamp()}.csv`, headers, body)
}

export interface ComplianceLogCsvRow {
  completedAt: string
  taskTitle: string
  category: string
  frequency: string
  completedByName: string
  notes?: string | null
}

export function exportComplianceLogsCsv(params: {
  businessName: string
  businessSlug?: string
  rows: ComplianceLogCsvRow[]
}): void {
  const { businessName, businessSlug, rows } = params
  const headers = [
    'Fecha / Hora',
    'Tarea Sanitaria',
    'Categoría',
    'Frecuencia',
    'Realizado Por',
    'Observaciones',
  ]
  const body: unknown[][] = rows.map(r => [
    r.completedAt,
    r.taskTitle,
    r.category,
    r.frequency,
    r.completedByName,
    r.notes || '',
  ])
  const slug = slugifyFilenamePart(businessSlug || businessName)
  downloadCsvForExcel(`elevate-bitacora-cofepris-${slug}-${todayStamp()}.csv`, headers, body)
}
