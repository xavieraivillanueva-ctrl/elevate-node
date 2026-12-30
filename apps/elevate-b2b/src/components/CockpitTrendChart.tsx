import React, { useEffect, useMemo, useState } from 'react'
import { TrendingUp, Calendar, Loader2 } from 'lucide-react'
import { supabase } from '../lib/supabase'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface CockpitTrendChartProps {
  businessId?: string
  periodDays: 7 | 30 | 90
  isDemoMode?: boolean
  currency?: string
}

interface RawPointRow {
  appointment_date: string
  total_price: number | null
  status: string | null
  payment_status: string | null
}

interface ChartBucket {
  key: string
  label: string
  fullLabel: string
  revenue: number
  appointments: number
}

function toMexicoDateISO(offsetDays = 0): string {
  const now = new Date()
  const local = new Date(now.getTime() + offsetDays * 86400000)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(local)
}

function formatShortDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  if (!y || !m || !d) return isoDate
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return dt.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('.', '')
}

function buildDemoBuckets(periodDays: 7 | 30 | 90): ChartBucket[] {
  const count = periodDays === 7 ? 7 : periodDays === 30 ? 30 : 13
  const out: ChartBucket[] = []
  for (let i = count - 1; i >= 0; i--) {
    const stepDays = periodDays === 90 ? i * 7 : i
    const iso = toMexicoDateISO(-stepDays)
    const seed = (i * 17 + periodDays) % 11
    const baseAppts = periodDays === 90 ? 12 + seed : 2 + (seed % 5)
    const rev = baseAppts * (620 + (seed % 4) * 80)
    out.push({
      key: iso,
      label: formatShortDay(iso),
      fullLabel: periodDays === 90 ? `Semana del ${formatShortDay(iso)}` : formatShortDay(iso),
      revenue: rev,
      appointments: baseAppts,
    })
  }
  return out
}

export const CockpitTrendChart: React.FC<CockpitTrendChartProps> = ({
  businessId,
  periodDays,
  isDemoMode = false,
  currency = 'MXN',
}) => {
  const [metric, setMetric] = useState<'revenue' | 'appointments'>('revenue')
  const [rows, setRows] = useState<RawPointRow[]>([])
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null)

  useEffect(() => {
    setSelectedIdx(null)
    if (isDemoMode || !businessId || !UUID_REGEX.test(businessId)) {
      setRows([])
      setLoading(false)
      setErrorMsg(null)
      return
    }
    let active = true
    setLoading(true)
    setErrorMsg(null)
    const startIso = toMexicoDateISO(-(periodDays - 1))
    supabase
      .from('appointments')
      .select('appointment_date, total_price, status, payment_status')
      .eq('business_id', businessId)
      .gte('appointment_date', startIso)
      .order('appointment_date', { ascending: true })
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          setErrorMsg('No se pudo cargar el histórico en este momento.')
          setRows([])
        } else {
          setRows((data as RawPointRow[]) || [])
        }
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [businessId, periodDays, isDemoMode])

  const buckets: ChartBucket[] = useMemo(() => {
    if (isDemoMode || businessId === 'demo-sandbox') {
      return buildDemoBuckets(periodDays)
    }

    const dailyMap = new Map<string, { revenue: number; appointments: number }>()
    for (let i = periodDays - 1; i >= 0; i--) {
      const iso = toMexicoDateISO(-i)
      dailyMap.set(iso, { revenue: 0, appointments: 0 })
    }

    for (const r of rows) {
      const dateKey = (r.appointment_date || '').slice(0, 10)
      if (!dateKey || !dailyMap.has(dateKey)) continue
      const entry = dailyMap.get(dateKey)!
      entry.appointments += 1
      if (
        r.status !== 'cancelada' &&
        r.status !== 'no_show' &&
        r.payment_status !== 'pending_spei'
      ) {
        entry.revenue += Number(r.total_price || 0)
      }
    }

    const dailyArr = Array.from(dailyMap.entries()).map(([iso, vals]) => ({
      iso,
      ...vals,
    }))

    if (periodDays <= 30) {
      return dailyArr.map(d => ({
        key: d.iso,
        label: formatShortDay(d.iso),
        fullLabel: formatShortDay(d.iso),
        revenue: Math.round(d.revenue),
        appointments: d.appointments,
      }))
    }

    // 90 días -> bloques semanales (7 días) para lectura limpia
    const grouped: ChartBucket[] = []
    for (let i = 0; i < dailyArr.length; i += 7) {
      const slice = dailyArr.slice(i, i + 7)
      if (slice.length === 0) continue
      const rev = slice.reduce((sum, x) => sum + x.revenue, 0)
      const appts = slice.reduce((sum, x) => sum + x.appointments, 0)
      const first = slice[0].iso
      const last = slice[slice.length - 1].iso
      grouped.push({
        key: first,
        label: formatShortDay(first),
        fullLabel: `${formatShortDay(first)} – ${formatShortDay(last)}`,
        revenue: Math.round(rev),
        appointments: appts,
      })
    }
    return grouped
  }, [rows, periodDays, isDemoMode, businessId])

  const values = buckets.map(b => (metric === 'revenue' ? b.revenue : b.appointments))
  const totalVal = values.reduce((a, b) => a + b, 0)
  const avgVal = buckets.length > 0 ? totalVal / buckets.length : 0
  const maxVal = Math.max(1, ...values)
  const bestIdx = values.reduce((best, val, i) => (val > values[best] ? i : best), 0)
  const activeIdx = selectedIdx !== null && selectedIdx < buckets.length ? selectedIdx : bestIdx
  const activeBucket = buckets[activeIdx]

  const W = 720
  const H = 250
  const PAD_L = 58
  const PAD_R = 18
  const PAD_T = 22
  const PAD_B = 42
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B

  const pts = buckets.map((b, i) => {
    const val = metric === 'revenue' ? b.revenue : b.appointments
    const x = buckets.length > 1 ? PAD_L + (i / (buckets.length - 1)) * plotW : PAD_L + plotW / 2
    const y = PAD_T + plotH - (val / maxVal) * plotH
    return { x, y, val, b }
  })

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
  const areaPath =
    pts.length > 0
      ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(PAD_T + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(PAD_T + plotH).toFixed(1)} Z`
      : ''

  const tickStep = periodDays === 7 ? 1 : periodDays === 30 ? 5 : 2
  const yTicks = [0, 0.5, 1]
  const strokeColor = metric === 'revenue' ? '#34D399' : '#E8C875'
  const gradId = `elevate-trend-grad-${metric}`

  return (
    <div className="glass-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#D8B25A]" />
            <span>
              Evolución de {metric === 'revenue' ? 'ingresos' : 'citas'} ({periodDays} días)
            </span>
          </h2>
          <p className="text-[11px] text-[#8B93A7] mt-0.5">
            {periodDays === 90
              ? 'Agrupado por semana para ver con claridad tu crecimiento trimestral.'
              : 'Toca cualquier punto para ver el detalle exacto de ese día.'}
          </p>
        </div>

        <div className="inline-flex glass-subcard p-1 rounded-xl w-fit shrink-0">
          <button
            type="button"
            onClick={() => setMetric('revenue')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center gap-1 ${
              metric === 'revenue'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35'
                : 'text-[#8B93A7] hover:text-white border border-transparent'
            }`}
          >
            <TrendingUp className="w-3 h-3" />
            <span>Ingresos</span>
          </button>
          <button
            type="button"
            onClick={() => setMetric('appointments')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer flex items-center gap-1 ${
              metric === 'appointments'
                ? 'bg-[#D8B25A]/20 text-[#F4D584] border border-[#D8B25A]/40'
                : 'text-[#8B93A7] hover:text-white border border-transparent'
            }`}
          >
            <Calendar className="w-3 h-3" />
            <span>Citas</span>
          </button>
        </div>
      </div>

      {/* Summary mini KPIs */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="glass-subcard rounded-xl p-3">
          <p className="text-[10px] text-[#8B93A7] font-semibold uppercase tracking-wide">
            Total {periodDays}d
          </p>
          <p className={`text-sm sm:text-base font-bold mt-0.5 tabular-nums ${metric === 'revenue' ? 'text-emerald-400' : 'text-[#F4D584]'}`}>
            {metric === 'revenue'
              ? `$${Math.round(totalVal).toLocaleString('es-MX')} ${currency}`
              : totalVal}
          </p>
        </div>
        <div className="glass-subcard rounded-xl p-3">
          <p className="text-[10px] text-[#8B93A7] font-semibold uppercase tracking-wide">
            {periodDays === 90 ? 'Prom. / sem' : 'Prom. / día'}
          </p>
          <p className="text-sm sm:text-base font-bold text-white mt-0.5 tabular-nums">
            {metric === 'revenue'
              ? `$${Math.round(avgVal).toLocaleString('es-MX')}`
              : avgVal.toFixed(1)}
          </p>
        </div>
        <div className="glass-subcard rounded-xl p-3">
          <p className="text-[10px] text-[#8B93A7] font-semibold uppercase tracking-wide">
            {periodDays === 90 ? 'Mejor sem.' : 'Mejor día'}
          </p>
          <p className="text-sm sm:text-base font-bold text-sky-300 mt-0.5 tabular-nums truncate">
            {activeBucket ? buckets[bestIdx]?.label : '—'}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="h-[240px] flex items-center justify-center gap-2 text-xs text-[#8B93A7]">
          <Loader2 className="w-4 h-4 animate-spin text-[#D8B25A]" />
          <span>Calculando gráfica de {periodDays} días...</span>
        </div>
      ) : errorMsg ? (
        <div className="h-[180px] flex items-center justify-center text-xs text-rose-300 bg-rose-500/10 rounded-xl border border-rose-400/25 px-4 text-center">
          {errorMsg}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="w-full overflow-x-auto">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[320px] h-auto block select-none">
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={strokeColor} stopOpacity="0.34" />
                  <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {yTicks.map(ratio => {
                const y = PAD_T + plotH - ratio * plotH
                const tickVal = Math.round(maxVal * ratio)
                return (
                  <g key={ratio}>
                    <line
                      x1={PAD_L}
                      y1={y}
                      x2={W - PAD_R}
                      y2={y}
                      stroke="rgba(255,255,255,0.08)"
                      strokeDasharray={ratio === 0 ? undefined : '4 4'}
                    />
                    <text
                      x={PAD_L - 8}
                      y={y + 4}
                      textAnchor="end"
                      fill="#8B93A7"
                      fontSize="11"
                    >
                      {metric === 'revenue'
                        ? tickVal >= 1000
                          ? `$${(tickVal / 1000).toFixed(tickVal % 1000 === 0 ? 0 : 1)}k`
                          : `$${tickVal}`
                        : String(tickVal)}
                    </text>
                  </g>
                )
              })}

              {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {pts.map((p, i) => {
                const isActive = i === activeIdx
                const showLabel = i % tickStep === 0 || i === pts.length - 1
                return (
                  <g key={p.b.key} onClick={() => setSelectedIdx(i)} className="cursor-pointer">
                    <circle cx={p.x} cy={p.y} r="14" fill="transparent" />
                    {isActive && (
                      <line
                        x1={p.x}
                        y1={PAD_T}
                        x2={p.x}
                        y2={PAD_T + plotH}
                        stroke={strokeColor}
                        strokeOpacity="0.32"
                        strokeDasharray="3 3"
                      />
                    )}
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={isActive ? 6 : periodDays <= 7 ? 4.5 : 3}
                      fill={isActive ? '#FFFFFF' : strokeColor}
                      stroke={isActive ? strokeColor : '#0B0E17'}
                      strokeWidth={isActive ? 3 : 1.5}
                    />
                    {showLabel && (
                      <text
                        x={p.x}
                        y={H - 12}
                        textAnchor="middle"
                        fill={isActive ? '#F8FAFC' : '#8B93A7'}
                        fontSize="11"
                        fontWeight={isActive ? '700' : '500'}
                      >
                        {p.b.label}
                      </text>
                    )}
                  </g>
                )
              })}
            </svg>
          </div>

          {activeBucket && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-xs">
              <span className="font-semibold text-[#C7CFDF]">
                {activeBucket.fullLabel}
              </span>
              <div className="flex items-center gap-3 tabular-nums">
                <span className="text-emerald-300 font-bold">
                  ${activeBucket.revenue.toLocaleString('es-MX')} {currency}
                </span>
                <span className="text-[#E8C875] font-bold">
                  {activeBucket.appointments} {activeBucket.appointments === 1 ? 'cita' : 'citas'}
                </span>
              </div>
            </div>
          )}

          {totalVal === 0 && (
            <p className="text-center text-[11px] text-[#8B93A7]">
              Aún no hay movimientos registrados en estos {periodDays} días. Conforme recibas reservas aparecerán aquí en tiempo real.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
