import React, { useState, useEffect, useCallback } from 'react'
import {
  Building2, Plus, MapPin, Users, Calendar, DollarSign,
  Archive, CheckCircle2, X, Loader2, ArrowRightLeft, AlertTriangle, Power
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { VERTICAL_LIST, MODULE_META, getVerticalPersonality } from '../data/verticalPersonalities'
import type { VerticalKey, VerticalModulesConfig } from '../types'
import { getDefaultVerticalModules } from '../types'
import { VerifiedLocationPicker } from './VerifiedLocationPicker'
import { isValidCoords } from '../lib/locationParser'

interface LiveBranchRow {
  id: string
  client_number?: number
  client_folio?: string
  name: string
  slug: string
  type: string
  vertical_key?: string
  logo_url?: string | null
  address: string
  city?: string | null
  is_open: boolean
  staff_count: number
  today_appointments: number
  month_revenue: number
  pending_spei_count: number
}

interface BranchesSectionProps {
  activeBusinessId: string
  currentVerticalKey?: VerticalKey
  isDemoMode?: boolean
  onSelectBranch: (branchId: string) => void
  onCreateBranch: (payload: {
    name: string
    verticalKey: VerticalKey
    address: string
    city?: string
    latitude?: number | null
    longitude?: number | null
    mapsUrl?: string | null
    locationVerified?: boolean
    enabledModules: VerticalModulesConfig
  }) => Promise<any>
  onArchiveBranch: (branchId: string) => Promise<boolean>
  onToggleBranchOpen: (isOpen: boolean) => Promise<boolean>
}

export const BranchesSection: React.FC<BranchesSectionProps> = ({
  activeBusinessId,
  currentVerticalKey,
  isDemoMode,
  onSelectBranch,
  onCreateBranch,
  onArchiveBranch,
  onToggleBranchOpen,
}) => {
  const [branches, setBranches] = useState<LiveBranchRow[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const [newName, setNewName] = useState('')
  const [newAddress, setNewAddress] = useState('')
  const [newCity, setNewCity] = useState('')
  const [newLat, setNewLat] = useState('')
  const [newLng, setNewLng] = useState('')
  const [newMapsUrl, setNewMapsUrl] = useState('')
  const [newLocationVerified, setNewLocationVerified] = useState(false)
  const [newLocError, setNewLocError] = useState<string | null>(null)
  const [newVertical, setNewVertical] = useState<VerticalKey>(currentVerticalKey || 'general')
  const [creating, setCreating] = useState(false)

  const fetchSummary = useCallback(async () => {
    if (isDemoMode) {
      setBranches([])
      setLoading(false)
      return
    }
    setLoading(true)
    const { data, error } = await supabase.rpc('get_group_branches_summary')
    if (!error && Array.isArray(data)) {
      setBranches(data as LiveBranchRow[])
    }
    setLoading(false)
  }, [isDemoMode])

  useEffect(() => {
    void fetchSummary()
  }, [fetchSummary, activeBusinessId])

  const notify = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(prev => (prev === msg ? null : prev)), 3500)
  }

  const totalRevenue = branches.reduce((acc, b) => acc + Number(b.month_revenue || 0), 0)
  const totalTodayAppts = branches.reduce((acc, b) => acc + Number(b.today_appointments || 0), 0)
  const totalStaff = branches.reduce((acc, b) => acc + Number(b.staff_count || 0), 0)
  const totalPendingSpei = branches.reduce((acc, b) => acc + Number(b.pending_spei_count || 0), 0)

  const selectedPersonality = getVerticalPersonality(newVertical, newVertical)
  const previewModules = getDefaultVerticalModules(newVertical)

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newName.trim() || creating) return
    const trimmedAddress = newAddress.trim()
    const hasCustomAddress = trimmedAddress.length > 0 && trimmedAddress.toLowerCase() !== 'dirección por configurar'
    const parsedLat = newLat.trim() ? Number(newLat) : null
    const parsedLng = newLng.trim() ? Number(newLng) : null
    const validPin = isValidCoords(parsedLat, parsedLng)

    if (hasCustomAddress && (!validPin || !newLocationVerified)) {
      setNewLocError('Verifica el pin exacto de la sucursal en el mapa y marca la casilla de confirmación antes de crearla.')
      document.getElementById('branch-verified-location')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    setNewLocError(null)
    setCreating(true)
    const res = await onCreateBranch({
      name: newName.trim(),
      verticalKey: newVertical,
      address: trimmedAddress || 'Dirección por configurar',
      city: newCity.trim() || undefined,
      latitude: hasCustomAddress && validPin ? parsedLat : null,
      longitude: hasCustomAddress && validPin ? parsedLng : null,
      mapsUrl: hasCustomAddress ? (newMapsUrl.trim() || null) : null,
      locationVerified: hasCustomAddress && validPin && newLocationVerified,
      enabledModules: previewModules,
    })
    setCreating(false)
    if (res) {
      setShowCreate(false)
      setNewName('')
      setNewAddress('')
      setNewCity('')
      setNewLat('')
      setNewLng('')
      setNewMapsUrl('')
      setNewLocationVerified(false)
      setNewLocError(null)
      notify(`Sucursal "${res.name}" creada y activada.`)
      void fetchSummary()
    }
  }

  const handleArchive = async (b: LiveBranchRow) => {
    if (branches.length <= 1) {
      notify('Debes mantener al menos 1 sucursal activa.')
      return
    }
    if (!window.confirm(`¿Archivar "${b.name}"? Se ocultará del directorio público pero conservará su historial.`)) return
    setBusyId(b.id)
    const ok = await onArchiveBranch(b.id)
    setBusyId(null)
    if (ok) {
      notify(`Sucursal "${b.name}" archivada de forma segura.`)
      void fetchSummary()
    }
  }

  return (
    <div className="space-y-5">
      {toast && (
        <div className="glass-card-gold rounded-2xl px-4 py-3 text-xs font-semibold text-white flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Building2 className="w-5 h-5 text-[#D8B25A]" />
            <span>Mis Sucursales</span>
          </h2>
          <p className="text-xs text-[#9AA3B8] mt-0.5">
            Administra varias ubicaciones, compara ingresos consolidados y cambia con 1 clic.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          disabled={isDemoMode}
          className="px-4 py-2.5 rounded-xl btn-gold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          <span>Nueva sucursal</span>
        </button>
      </div>

      {/* KPIs Consolidados del Grupo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Ingresos 30 días (Grupo)', value: `$${totalRevenue.toLocaleString()} MXN`, icon: DollarSign, color: 'text-emerald-400' },
          { label: 'Citas hoy (Grupo)', value: String(totalTodayAppts), icon: Calendar, color: 'text-[#D8B25A]' },
          { label: 'Equipo activo total', value: String(totalStaff), icon: Users, color: 'text-sky-400' },
          { label: 'SPEI por validar', value: String(totalPendingSpei), icon: AlertTriangle, color: totalPendingSpei > 0 ? 'text-amber-400' : 'text-[#8B93A7]' },
        ].map(k => (
          <div key={k.label} className="glass-card rounded-2xl p-4 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8B93A7] font-medium">{k.label}</span>
              <k.icon className={`w-4 h-4 ${k.color}`} />
            </div>
            <p className="text-lg font-bold text-white tabular-nums">{k.value}</p>
          </div>
        ))}
      </div>

      {loading ? (
        <div className="glass-card rounded-2xl p-10 text-center text-xs text-[#9AA3B8] flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#D8B25A]" />
          <span>Cargando resumen de sucursales...</span>
        </div>
      ) : branches.length === 0 ? (
        <div className="glass-card rounded-2xl p-8 text-center text-xs text-[#9AA3B8]">
          {isDemoMode
            ? 'Inicia sesión con tu cuenta real para administrar múltiples sucursales.'
            : 'No hay sucursales registradas todavía.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {branches.map(b => {
            const isActive = b.id === activeBusinessId
            const pers = getVerticalPersonality(b.type, b.vertical_key)
            return (
              <div
                key={b.id}
                className={`glass-card rounded-2xl p-5 space-y-4 border transition ${
                  isActive ? 'border-[#D8B25A]/60 bg-[#D8B25A]/[0.04]' : 'border-white/[0.08]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {b.logo_url ? (
                      <img src={b.logo_url} alt={b.name} className="w-11 h-11 rounded-xl object-cover bg-white p-0.5 shrink-0" />
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-[#D8B25A]/15 text-[#D8B25A] flex items-center justify-center font-bold text-sm shrink-0">
                        {b.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-bold text-white truncate">{b.name}</h3>
                        {b.client_folio && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-white/[0.06] text-[#C7CFDF] border border-white/15 shrink-0">
                            {b.client_folio}
                          </span>
                        )}
                        {isActive && (
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-[#D8B25A]/20 text-[#F4D584] border border-[#D8B25A]/40 shrink-0">
                            En pantalla
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#D8B25A]">{pers.label}</p>
                      <p className="text-[11px] text-[#8B93A7] flex items-center gap-1 truncate mt-0.5">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">{b.address}{b.city ? ` · ${b.city}` : ''}</span>
                      </p>
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                    b.is_open
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  }`}>
                    {b.is_open ? 'Abierta' : 'Pausada'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center bg-white/[0.03] rounded-xl p-2.5">
                  <div>
                    <p className="text-[10px] text-[#8B93A7]">30 días</p>
                    <p className="text-xs font-bold text-emerald-400 tabular-nums">${Number(b.month_revenue || 0).toLocaleString()}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#8B93A7]">Citas hoy</p>
                    <p className="text-xs font-bold text-white tabular-nums">{b.today_appointments}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#8B93A7]">Equipo</p>
                    <p className="text-xs font-bold text-sky-400 tabular-nums">{b.staff_count}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onSelectBranch(b.id)}
                      className="flex-1 py-2 px-3 rounded-xl bg-[#D8B25A]/15 hover:bg-[#D8B25A]/25 border border-[#D8B25A]/40 text-[#F4D584] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>Cambiar a esta</span>
                    </button>
                  )}
                  {isActive && (
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await onToggleBranchOpen(!b.is_open)
                        if (ok) void fetchSummary()
                      }}
                      className="flex-1 py-2 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Power className="w-3.5 h-3.5 text-[#D8B25A]" />
                      <span>{b.is_open ? 'Pausar reservas' : 'Abrir reservas'}</span>
                    </button>
                  )}
                  {branches.length > 1 && (
                    <button
                      type="button"
                      disabled={busyId === b.id}
                      onClick={() => void handleArchive(b)}
                      className="py-2 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Archivar sucursal de forma segura"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      <span>Archivar</span>
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Modal Nueva Sucursal con vista previa de módulos por giro */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setShowCreate(false)}>
          <form
            onSubmit={handleCreate}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md glass-card-gold rounded-3xl p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Registrar nueva sucursal</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="text-[#8B93A7] hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-semibold text-[#9AA3B8] block mb-1">Nombre de la sucursal *</label>
                <input
                  required
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder={`ej. Sucursal Centro · ${selectedPersonality.label}`}
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-[#9AA3B8] block mb-1">Giro del negocio</label>
                <select
                  value={newVertical}
                  onChange={e => setNewVertical(e.target.value as VerticalKey)}
                  className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm bg-[#0F172A]"
                >
                  {VERTICAL_LIST.map(v => (
                    <option key={v.id} value={v.id}>
                      {v.label}{v.availability === 'assisted_pilot' ? ' (Piloto asistido)' : ''} — {v.description}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-[#9AA3B8] block mb-1">Ciudad</label>
                  <input
                    value={newCity}
                    onChange={e => {
                      setNewCity(e.target.value)
                      setNewLocationVerified(false)
                    }}
                    placeholder="ej. Monterrey, N.L."
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[#9AA3B8] block mb-1">Dirección (opcional en borrador)</label>
                  <input
                    value={newAddress}
                    onChange={e => {
                      setNewAddress(e.target.value)
                      setNewLocationVerified(false)
                      setNewLocError(null)
                    }}
                    placeholder="Calle, número y colonia"
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              {newAddress.trim().length > 0 && newAddress.trim().toLowerCase() !== 'dirección por configurar' && (
                <VerifiedLocationPicker
                  id="branch-verified-location"
                  compact
                  businessName={newName}
                  address={newAddress}
                  city={newCity}
                  latitude={newLat}
                  longitude={newLng}
                  mapsUrl={newMapsUrl}
                  verified={newLocationVerified}
                  error={newLocError}
                  onChange={next => {
                    setNewLat(next.latitude)
                    setNewLng(next.longitude)
                    setNewMapsUrl(next.mapsUrl)
                    setNewLocationVerified(next.verified)
                    if (next.verified) setNewLocError(null)
                  }}
                />
              )}

              {/* Congruencia de módulos por giro */}
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/[0.08] space-y-2">
                <p className="text-[11px] font-bold text-[#D8B25A]">
                  Módulos configurados para {selectedPersonality.label}
                </p>
                <div className="space-y-1.5">
                  {MODULE_META.map(m => {
                    const enabled = previewModules[m.key]
                    return (
                      <div key={m.key} className="flex items-center justify-between text-[11px]">
                        <span className={enabled ? 'text-white' : 'text-[#6E778B]'}>{m.label}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                          enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.05] text-[#6E778B]'
                        }`}>
                          {enabled ? 'Activo' : 'Opcional'}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full py-3 rounded-xl btn-gold text-xs uppercase tracking-wider cursor-pointer disabled:opacity-50"
            >
              {creating ? 'Creando sucursal...' : 'Crear sucursal'}
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
