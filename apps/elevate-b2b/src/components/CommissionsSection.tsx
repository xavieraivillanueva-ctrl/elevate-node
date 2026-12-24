import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { Calendar, Check, Download, Loader2, Percent, RefreshCw, Scissors, TrendingUp, Users, Wallet } from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { StaffSpecialist } from '../hooks/useManageStaff'
import { exportCommissionsCsv } from '../lib/csvExport'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type CutPreset = 'this_week' | 'last_week' | '7' | '30' | 'custom'

interface CommissionsSectionProps {
  businessId?: string
  businessName: string
  businessSlug?: string
  staff: StaffSpecialist[]
  staffSingular: string
  staffPlural: string
  isDemoMode?: boolean
}

interface CommissionRuleRow {
  specialist_id: string
  service_commission_pct: number
  product_commission_pct: number
}

interface ApptRow {
  id: string
  specialist_id: string | null
  appointment_date: string
  status: string
  payment_status: string
  total_price: number
  deposit_paid_amount: number
  final_payment_status: string
  final_amount_paid: number
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function mxn(n: number): string {
  return `$${Math.round(Number.isFinite(n) ? n : 0).toLocaleString('es-MX')}`
}

function getMonday(date: Date): Date {
  const d = new Date(date)
  const day = d.getDay()
  const diff = day === 0 ? -6 : 1 - day
  d.setDate(d.getDate() + diff)
  d.setHours(0, 0, 0, 0)
  return d
}

const CONFIRMED_DEPOSITS = new Set(['pagado', 'captured', 'spei_confirmed'])

export const CommissionsSection: React.FC<CommissionsSectionProps> = ({
  businessId,
  businessName,
  businessSlug,
  staff,
  staffSingular,
  staffPlural,
  isDemoMode = false,
}) => {
  const [preset, setPreset] = useState<CutPreset>('this_week')
  const [customStart, setCustomStart] = useState<string>(() => toIsoDate(getMonday(new Date())))
  const [customEnd, setCustomEnd] = useState<string>(() => toIsoDate(new Date()))
  const [rules, setRules] = useState<Record<string, CommissionRuleRow>>({})
  const [draftPct, setDraftPct] = useState<Record<string, string>>({})
  const [appointments, setAppointments] = useState<ApptRow[]>([])
  const [loading, setLoading] = useState(false)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savedId, setSavedId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const bounds = useMemo(() => {
    const today = new Date()
    if (preset === 'this_week') {
      const mon = getMonday(today)
      const sun = new Date(mon)
      sun.setDate(mon.getDate() + 6)
      return { start: toIsoDate(mon), end: toIsoDate(sun), label: `Esta semana (${toIsoDate(mon)} al ${toIsoDate(sun)})` }
    }
    if (preset === 'last_week') {
      const mon = getMonday(today)
      mon.setDate(mon.getDate() - 7)
      const sun = new Date(mon)
      sun.setDate(mon.getDate() + 6)
      return { start: toIsoDate(mon), end: toIsoDate(sun), label: `Semana pasada (${toIsoDate(mon)} al ${toIsoDate(sun)})` }
    }
    if (preset === '7' || preset === '30') {
      const start = new Date(today)
      start.setDate(today.getDate() - (Number(preset) - 1))
      return { start: toIsoDate(start), end: toIsoDate(today), label: `Últimos ${preset} días` }
    }
    return { start: customStart || toIsoDate(today), end: customEnd || toIsoDate(today), label: `${customStart} al ${customEnd}` }
  }, [preset, customStart, customEnd])

  const loadData = useCallback(async () => {
    if (isDemoMode || !businessId || !UUID_REGEX.test(businessId)) {
      setRules({})
      setAppointments([])
      return
    }
    setLoading(true)
    setErrorMsg(null)
    try {
      const [rulesRes, apptsRes] = await Promise.all([
        supabase
          .from('staff_commission_rules')
          .select('specialist_id, service_commission_pct, product_commission_pct')
          .eq('business_id', businessId),
        supabase
          .from('appointments')
          .select('id, specialist_id, appointment_date, status, payment_status, total_price, deposit_paid_amount, final_payment_status, final_amount_paid')
          .eq('business_id', businessId)
          .gte('appointment_date', bounds.start)
          .lte('appointment_date', bounds.end)
          .not('status', 'in', '(cancelada,no_show)'),
      ])
      if (rulesRes.error) throw rulesRes.error
      if (apptsRes.error) throw apptsRes.error

      const nextRules: Record<string, CommissionRuleRow> = {}
      const nextDraft: Record<string, string> = {}
      for (const r of rulesRes.data || []) {
        nextRules[r.specialist_id] = {
          specialist_id: r.specialist_id,
          service_commission_pct: Number(r.service_commission_pct ?? 50),
          product_commission_pct: Number(r.product_commission_pct ?? 10),
        }
        nextDraft[r.specialist_id] = String(Number(r.service_commission_pct ?? 50))
      }
      setRules(nextRules)
      setDraftPct(nextDraft)
      setAppointments((apptsRes.data || []) as ApptRow[])
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudieron cargar las comisiones.')
    } finally {
      setLoading(false)
    }
  }, [businessId, bounds.start, bounds.end, isDemoMode])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handleSaveRule = async (specialistId: string) => {
    if (isDemoMode || !businessId || !UUID_REGEX.test(businessId)) return
    const raw = Number(draftPct[specialistId] ?? rules[specialistId]?.service_commission_pct ?? 50)
    const clamped = Math.max(0, Math.min(100, Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 50))
    setSavingId(specialistId)
    setErrorMsg(null)
    try {
      const { error } = await supabase
        .from('staff_commission_rules')
        .upsert(
          {
            business_id: businessId,
            specialist_id: specialistId,
            service_commission_pct: clamped,
            product_commission_pct: rules[specialistId]?.product_commission_pct ?? 10,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'business_id,specialist_id' }
        )
      if (error) throw error
      setRules(prev => ({
        ...prev,
        [specialistId]: {
          specialist_id: specialistId,
          service_commission_pct: clamped,
          product_commission_pct: prev[specialistId]?.product_commission_pct ?? 10,
        },
      }))
      setDraftPct(prev => ({ ...prev, [specialistId]: String(clamped) }))
      setSavedId(specialistId)
      window.setTimeout(() => setSavedId(prev => (prev === specialistId ? null : prev)), 2000)
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo guardar el porcentaje de comisión.')
    } finally {
      setSavingId(null)
    }
  }

  const rows = useMemo(() => {
    const bySpec = new Map<string, { count: number; gross: number; collected: number }>()
    for (const a of appointments) {
      if (!a.specialist_id) continue
      if (a.payment_status === 'pending_spei') continue
      const entry = bySpec.get(a.specialist_id) || { count: 0, gross: 0, collected: 0 }
      const gross = Number(a.total_price || 0)
      const dep = CONFIRMED_DEPOSITS.has(a.payment_status) ? Number(a.deposit_paid_amount || 0) : 0
      const fin = a.final_payment_status === 'paid' ? Number(a.final_amount_paid || 0) : 0
      const realCollected = Math.min(gross, dep + fin > 0 ? dep + fin : (a.status === 'completada' ? gross : 0))
      entry.count += 1
      entry.gross += gross
      entry.collected += realCollected
      bySpec.set(a.specialist_id, entry)
    }

    return staff.map(sp => {
      const stats = bySpec.get(sp.id) || { count: 0, gross: 0, collected: 0 }
      const pct = rules[sp.id]?.service_commission_pct ?? 50
      const baseAmount = stats.collected > 0 ? stats.collected : stats.gross
      const payout = (baseAmount * pct) / 100
      const shopMargin = Math.max(0, baseAmount - payout)
      return {
        specialistId: sp.id,
        specialistName: sp.name,
        role: sp.role,
        appointmentsCount: stats.count,
        grossRevenue: stats.gross,
        collectedRevenue: stats.collected,
        commissionPct: pct,
        commissionPayout: payout,
        shopMargin,
      }
    }).sort((a, b) => b.grossRevenue - a.grossRevenue)
  }, [staff, appointments, rules])

  const totals = useMemo(
    () => rows.reduce(
      (acc, r) => ({
        count: acc.count + r.appointmentsCount,
        gross: acc.gross + r.grossRevenue,
        payout: acc.payout + r.commissionPayout,
        margin: acc.margin + r.shopMargin,
      }),
      { count: 0, gross: 0, payout: 0, margin: 0 }
    ),
    [rows]
  )

  const handleExport = () => {
    exportCommissionsCsv({
      businessName,
      businessSlug,
      dateRangeLabel: bounds.label,
      staffLabel: staffSingular,
      rows,
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Percent className="w-4 h-4 text-[#D8B25A]" />
            <span>Liquidación de comisiones ({staffPlural.toLowerCase()})</span>
          </h3>
          <p className="text-xs text-[#8B93A7] mt-0.5">
            Corte: {bounds.label} · Split base 50/50 editable por {staffSingular.toLowerCase()}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 glass-subcard p-1 rounded-xl">
            {([
              { id: 'this_week', label: 'Esta sem.' },
              { id: 'last_week', label: 'Sem. pasada' },
              { id: '7', label: '7d' },
              { id: '30', label: '30d' },
              { id: 'custom', label: 'Rango' },
            ] as const).map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreset(opt.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  preset === opt.id ? 'bg-[#D8B25A] text-[#0B0C10]' : 'text-[#8B93A7] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="p-2 rounded-xl btn-glass text-[#C7CFDF] hover:text-white cursor-pointer"
            title="Actualizar corte"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleExport}
            className="px-3.5 py-2 rounded-xl btn-gold text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {preset === 'custom' && (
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

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/30 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Citas del corte</span>
            <Scissors className="w-4 h-4 text-[#D8B25A]" />
          </div>
          <p className="text-xl font-bold text-white tabular-nums">{totals.count}</p>
        </div>
        <div className="glass-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Volumen bruto</span>
            <TrendingUp className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-xl font-bold text-white tabular-nums">{mxn(totals.gross)}</p>
        </div>
        <div className="glass-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Por liquidar ({staffPlural.toLowerCase()})</span>
            <Users className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-xl font-bold text-[#F4D584] tabular-nums">{mxn(totals.payout)}</p>
        </div>
        <div className="glass-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#8B93A7]">
            <span>Margen establecimiento</span>
            <Wallet className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-xl font-bold text-emerald-400 tabular-nums">{mxn(totals.margin)}</p>
        </div>
      </div>

      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[10px] uppercase tracking-wider text-[#8B93A7]">
                <th className="py-3 px-4">{staffSingular}</th>
                <th className="py-3 px-3 text-right">Citas</th>
                <th className="py-3 px-3 text-right">Volumen bruto</th>
                <th className="py-3 px-3 text-center">% Comisión</th>
                <th className="py-3 px-3 text-right">A liquidar</th>
                <th className="py-3 px-4 text-right">Margen local</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#8B93A7]">
                    No hay {staffPlural.toLowerCase()} activos registrados.
                  </td>
                </tr>
              ) : rows.map(r => (
                <tr key={r.specialistId} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4">
                    <p className="font-bold text-white">{r.specialistName}</p>
                    <p className="text-[10px] text-[#8B93A7]">{r.role}</p>
                  </td>
                  <td className="py-3 px-3 text-right text-[#C7CFDF] tabular-nums">{r.appointmentsCount}</td>
                  <td className="py-3 px-3 text-right text-white font-semibold tabular-nums">{mxn(r.grossRevenue)}</td>
                  <td className="py-3 px-3">
                    <div className="flex items-center justify-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={draftPct[r.specialistId] ?? String(r.commissionPct)}
                        onChange={e => setDraftPct(prev => ({ ...prev, [r.specialistId]: e.target.value }))}
                        className="w-16 glass-input rounded-lg px-2 py-1 text-center text-xs tabular-nums"
                      />
                      <span className="text-[#8B93A7]">%</span>
                      <button
                        type="button"
                        disabled={savingId === r.specialistId || isDemoMode}
                        onClick={() => void handleSaveRule(r.specialistId)}
                        className="p-1.5 rounded-lg bg-[#D8B25A]/15 hover:bg-[#D8B25A]/25 border border-[#D8B25A]/35 text-[#F4D584] cursor-pointer disabled:opacity-50"
                        title="Guardar regla"
                      >
                        {savingId === r.specialistId
                          ? <Loader2 className="w-3 h-3 animate-spin" />
                          : savedId === r.specialistId
                            ? <Check className="w-3 h-3 text-emerald-400" />
                            : <Check className="w-3 h-3" />}
                      </button>
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-bold text-[#F4D584] tabular-nums">{mxn(r.commissionPayout)}</td>
                  <td className="py-3 px-4 text-right font-bold text-emerald-400 tabular-nums">{mxn(r.shopMargin)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
