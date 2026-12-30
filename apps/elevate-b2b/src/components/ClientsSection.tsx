import React, { useState, useMemo, useEffect } from 'react'
import {
  Users, Search, BellRing, Save, Plus,
  Calendar, Clock, FileText, Loader2, X, AlertTriangle, CheckCircle2, Phone, RefreshCw, Sparkles
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { ClientProfile } from '../types'
import type { VerticalPersonality } from '../data/verticalPersonalities'
import {
  isClientDueForRetouch,
  getDaysSinceLastVisit,
  type ClientVisitItem,
} from '../hooks/useManageClients'

function isPlaceholderPhone(phone?: string | null): boolean {
  return Boolean(phone && phone.startsWith('cuenta:'))
}

interface ClientsSectionProps {
  clients: ClientProfile[]
  loading: boolean
  saving: boolean
  error: string | null
  businessName: string
  businessSlug: string
  personality: VerticalPersonality
  retouchCyclesEnabled?: boolean
  depositNewClientsOnly?: boolean
  isDemoMode?: boolean
  initialSelectedPhone?: string | null
  onClearInitialPhone?: () => void
  onUpsertClient: (payload: {
    clientPhone: string
    clientName: string
    clientEmail?: string
    technicalNotes?: string
    retouchCycleDays?: number
    isExistingClient?: boolean
  }) => Promise<boolean>
  onUpdateNotes: (
    clientId: string,
    updates: { technicalNotes: string; retouchCycleDays: number; clientName?: string; isExistingClient?: boolean }
  ) => Promise<boolean>
  onToggleFrequent?: (clientId: string, nextValue: boolean) => Promise<boolean>
  onFetchHistory: (clientPhone: string, clientUserId?: string | null) => Promise<ClientVisitItem[]>
}

const STATUS_LABELS: Record<string, string> = {
  confirmada: 'Confirmada',
  en_curso: 'En atención',
  completada: 'Completada',
  cancelada: 'Cancelada',
  no_show: 'Inasistencia',
}

export const ClientsSection: React.FC<ClientsSectionProps> = ({
  clients,
  loading,
  saving,
  error,
  businessName,
  businessSlug,
  personality,
  retouchCyclesEnabled,
  depositNewClientsOnly = false,
  isDemoMode = false,
  initialSelectedPhone,
  onClearInitialPhone,
  onUpsertClient,
  onUpdateNotes,
  onToggleFrequent,
  onFetchHistory,
}) => {
  const [search, setSearch] = useState('')
  const [filterMode, setFilterMode] = useState<'all' | 'frequent' | 'new' | 'followup'>('all')
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [selectedClient, setSelectedClient] = useState<ClientProfile | null>(null)
  const [notesInput, setNotesInput] = useState('')
  const [cycleInput, setCycleInput] = useState('21')
  const [existingClientInput, setExistingClientInput] = useState(false)
  const [notesSaved, setNotesSaved] = useState(false)
  const [demoNotice, setDemoNotice] = useState<string | null>(null)
  const [history, setHistory] = useState<ClientVisitItem[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)

  const [showAdd, setShowAdd] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [newNotes, setNewNotes] = useState('')
  const [newCycle, setNewCycle] = useState('21')
  const [newIsExisting, setNewIsExisting] = useState(true)

  const supportsRetouches = retouchCyclesEnabled ?? personality.supportsRetouches
  const isFemaleClient = personality.clientSingular.toLowerCase() === 'clienta'
  const showFrequentToggle = supportsRetouches || depositNewClientsOnly
  const frequentClients = useMemo(() => clients.filter(c => Boolean(c.isExistingClient)), [clients])
  const newClients = useMemo(() => clients.filter(c => !c.isExistingClient), [clients])
  const followupClients = useMemo(() => clients.filter(isClientDueForRetouch), [clients])

  const frequentCheckboxLabel =
    supportsRetouches && depositNewClientsOnly
      ? `${personality.clientSingular} frecuente (agenda sin anticipo y con retoques)`
      : depositNewClientsOnly
        ? `${personality.clientSingular} frecuente (agenda sin anticipo)`
        : `${personality.clientSingular} frecuente (habilitar retoques)`

  const filtered = useMemo(() => {
    const base =
      filterMode === 'followup'
        ? followupClients
        : filterMode === 'frequent'
          ? frequentClients
          : filterMode === 'new'
            ? newClients
            : clients
    const q = search.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      c =>
        c.clientName.toLowerCase().includes(q) ||
        (c.clientEmail || '').toLowerCase().includes(q) ||
        (!isPlaceholderPhone(c.clientPhone) && c.clientPhone.toLowerCase().includes(q)) ||
        (c.clientFolio || '').toLowerCase().includes(q) ||
        String(c.clientNumber || '').includes(q) ||
        (c.technicalNotes || '').toLowerCase().includes(q)
    )
  }, [clients, followupClients, frequentClients, newClients, filterMode, search])

  const openClientDetail = async (c: ClientProfile) => {
    setSelectedClient(c)
    setNotesInput(c.technicalNotes || '')
    setCycleInput(String(c.retouchCycleDays || 21))
    setExistingClientInput(Boolean(c.isExistingClient))
    setNotesSaved(false)
    setLoadingHistory(true)
    const items = isDemoMode ? [] : await onFetchHistory(c.clientPhone, c.userId)
    setHistory(items)
    setLoadingHistory(false)
  }

  useEffect(() => {
    if (!initialSelectedPhone) return
    const match = clients.find(c => c.clientPhone === initialSelectedPhone)
    if (match) {
      openClientDetail(match)
      onClearInitialPhone?.()
    }
  }, [initialSelectedPhone, clients])

  const guardDemo = () => {
    if (!isDemoMode) return false
    setDemoNotice('Estás explorando la demostración. Inicia sesión con tu cuenta para guardar fichas.')
    setTimeout(() => setDemoNotice(null), 4000)
    return true
  }

  const handleSaveNotes = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo() || !selectedClient) return
    const ok = await onUpdateNotes(selectedClient.id, {
      technicalNotes: notesInput,
      retouchCycleDays: Math.max(1, Number(cycleInput) || 21),
      isExistingClient: existingClientInput,
    })
    if (ok) {
      setSelectedClient(prev => prev ? {
        ...prev,
        technicalNotes: notesInput,
        retouchCycleDays: Math.max(1, Number(cycleInput) || 21),
        isExistingClient: existingClientInput,
      } : null)
      setNotesSaved(true)
      setTimeout(() => setNotesSaved(false), 2500)
    }
  }

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo() || !newName.trim() || !newPhone.trim()) return
    const ok = await onUpsertClient({
      clientName: newName,
      clientPhone: newPhone,
      technicalNotes: newNotes,
      retouchCycleDays: Number(newCycle) || 21,
      isExistingClient: newIsExisting,
    })
    if (ok) {
      setNewName('')
      setNewPhone('')
      setNewNotes('')
      setNewCycle('21')
      setNewIsExisting(true)
      setShowAdd(false)
    }
  }

  const [notifToast, setNotifToast] = useState<string | null>(null)

  const handleQuickToggleFrequent = async (client: ClientProfile) => {
    if (guardDemo() || !onToggleFrequent) return
    const nextVal = !client.isExistingClient
    setTogglingId(client.id)
    const ok = await onToggleFrequent(client.id, nextVal)
    setTogglingId(null)
    if (ok) {
      if (selectedClient?.id === client.id) {
        setSelectedClient(prev => (prev ? { ...prev, isExistingClient: nextVal } : null))
        setExistingClientInput(nextVal)
      }
      setNotifToast(
        nextVal
          ? `${client.clientName} ${isFemaleClient ? 'marcada como' : 'marcado como'} ${personality.clientSingular.toLowerCase()} frecuente${depositNewClientsOnly ? ' (ya agenda sin anticipo)' : ''}.`
          : `${client.clientName} ${isFemaleClient ? 'cambiada a' : 'cambiado a'} ${personality.clientSingular.toLowerCase()} ${isFemaleClient ? 'nueva' : 'nuevo'}${depositNewClientsOnly ? ' (requiere anticipo)' : ''}.`
      )
      setTimeout(() => setNotifToast(null), 3500)
    }
  }

  const sendInAppFollowup = async (client: ClientProfile) => {
    if (isDemoMode || !client.businessId) {
      setNotifToast('Aviso simulado en modo demostración.')
      setTimeout(() => setNotifToast(null), 3000)
      return
    }
    const days = getDaysSinceLastVisit(client.lastVisitAt)
    const body = supportsRetouches
      ? `${days !== null ? `Ya pasaron ${days} días desde tu última visita. ` : ''}Es momento ideal para agendar tu retoque en ${businessName}.`
      : `${days !== null ? `Han pasado ${days} días desde tu última visita. ` : ''}Cuando gustes agendar tu siguiente sesión en ${businessName}, entra a tu app.`
    const { data, error } = await supabase.rpc('send_business_notification_to_client', {
      p_business_id: client.businessId,
      p_type: supportsRetouches ? 'retouch_invite' : 'reminder_24h',
      p_title: supportsRetouches ? `Es momento de tu retoque en ${businessName}` : `Te esperamos de vuelta en ${businessName}`,
      p_body: body,
      p_client_phone: isPlaceholderPhone(client.clientPhone) ? '' : client.clientPhone,
      p_client_user_id: client.userId || null,
      p_appointment_id: null,
      p_action_url: businessSlug ? `/?b=${encodeURIComponent(businessSlug)}` : '/?tab=inicio',
    })
    if (error || !data?.ok) {
      setNotifToast(data?.error || error?.message || 'No se pudo enviar el aviso en la app.')
    } else {
      setNotifToast(`Aviso enviado dentro de la app a ${client.clientName}.`)
    }
    setTimeout(() => setNotifToast(null), 3500)
  }

  return (
    <div className="space-y-5">
      {notifToast && (
        <div className="glass-card-gold rounded-2xl px-4 py-3 text-xs font-semibold text-white flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{notifToast}</span>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-[#D8B25A]" />
            <span>Directorio de {personality.clientPlural}</span>
          </h2>
          <p className="text-xs text-[#8B93A7] mt-0.5">
            {supportsRetouches
              ? 'Administra fichas técnicas, ciclos de retoque y seguimiento de visitas.'
              : `Consulta historial de visitas, notas de seguimiento y recordatorios para tus ${personality.clientPlural.toLowerCase()}.`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd(v => !v)}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-gold text-xs cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Registrar {personality.clientSingular.toLowerCase()}
        </button>
      </div>

      {/* Buscador + Filtros */}
      <div className="flex flex-col lg:flex-row gap-2.5">
        <div className="flex-1 flex items-center gap-2 glass-input rounded-xl px-3.5 py-2.5">
          <Search className="w-4 h-4 text-[#8B93A7]" />
          <input
            type="text"
            placeholder="Buscar por nombre, teléfono o notas..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="bg-transparent text-xs text-white outline-none w-full placeholder:text-[#5B728F]"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
              filterMode === 'all'
                ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A]'
                : 'glass-subcard text-[#8B93A7] hover:text-white'
            }`}
          >
            {isFemaleClient ? 'Todas' : 'Todos'} ({clients.length})
          </button>
          {showFrequentToggle && (
            <>
              <button
                type="button"
                onClick={() => setFilterMode('frequent')}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                  filterMode === 'frequent'
                    ? 'bg-emerald-500 text-[#0B0C10] border-emerald-400'
                    : 'glass-subcard text-emerald-300 border-emerald-400/30 hover:text-white'
                }`}
              >
                Frecuentes ({frequentClients.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('new')}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                  filterMode === 'new'
                    ? 'bg-amber-400 text-[#0B0C10] border-amber-300'
                    : 'glass-subcard text-amber-200 border-amber-400/30 hover:text-white'
                }`}
              >
                {isFemaleClient ? 'Nuevas' : 'Nuevos'} ({newClients.length})
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setFilterMode('followup')}
            className={`px-3 py-2 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition cursor-pointer ${
              filterMode === 'followup'
                ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A]'
                : 'glass-subcard text-[#E8C875] border-[#D8B25A]/30'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{supportsRetouches ? 'Por retocar' : 'Por contactar'} ({followupClients.length})</span>
          </button>
        </div>
      </div>

      {(error || demoNotice) && (
        <div className="p-3.5 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{demoNotice || error}</span>
        </div>
      )}

      {showAdd && (
        <form onSubmit={handleCreateManual} className="glass-card-gold rounded-2xl p-4 sm:p-5 space-y-3">
          <p className="text-xs font-bold text-[#D8B25A] uppercase tracking-wider">
            Nueva ficha de {personality.clientSingular.toLowerCase()}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-[#B8C7DC] block">Nombre completo *</span>
              <input
                type="text"
                required
                placeholder="ej. Sofía Ramírez"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-[#B8C7DC] block">Teléfono celular (10 dígitos) *</span>
              <input
                type="tel"
                required
                placeholder="ej. 81 1234 5678"
                value={newPhone}
                onChange={e => setNewPhone(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold text-[#B8C7DC] block">Recordatorio de visita (días)</span>
              <input
                type="number"
                min={1}
                placeholder="ej. 21"
                value={newCycle}
                onChange={e => setNewCycle(e.target.value)}
                className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                title="Frecuencia sugerida de regreso en días"
              />
            </label>
          </div>
          {showFrequentToggle && (
            <label className="flex items-start gap-2 text-xs text-emerald-300 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={newIsExisting}
                onChange={e => setNewIsExisting(e.target.checked)}
                className="accent-emerald-400 w-4 h-4 mt-0.5 shrink-0"
              />
              <span>
                {frequentCheckboxLabel}
                <span className="block text-[11px] font-normal text-[#8B93A7]">
                  La app reconocerá automáticamente su cuenta o teléfono de 10 dígitos.
                </span>
              </span>
            </label>
          )}
          <textarea
            rows={2}
            placeholder={personality.notesPlaceholder}
            value={newNotes}
            onChange={e => setNewNotes(e.target.value)}
            className="w-full glass-input rounded-xl px-3 py-2 text-xs"
          />
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl btn-gold text-xs cursor-pointer">
              {saving ? 'Guardando...' : 'Guardar ficha'}
            </button>
            <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 rounded-xl btn-glass text-[#8B93A7] text-xs font-semibold cursor-pointer">
              Cancelar
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Lista */}
        <div className={`${selectedClient ? 'lg:col-span-6' : 'lg:col-span-12'} space-y-2.5`}>
          {loading ? (
            <div className="glass-card rounded-2xl p-10 flex flex-col items-center text-[#8B93A7]">
              <Loader2 className="w-6 h-6 animate-spin text-[#D8B25A] mb-2" />
              <span className="text-xs">Cargando directorio...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-2">
              <Users className="w-8 h-8 text-[#506684] mx-auto" />
              <p className="text-sm font-bold text-white">Sin {personality.clientPlural.toLowerCase()} en esta vista</p>
              <p className="text-xs text-[#8B93A7]">
                Cada nueva reserva crea automáticamente el perfil de seguimiento en tu directorio.
              </p>
            </div>
          ) : (
            filtered.map(c => {
              const due = isClientDueForRetouch(c)
              const daysAgo = getDaysSinceLastVisit(c.lastVisitAt)
              const daysSinceFullSet = getDaysSinceLastVisit(c.lastFullSetAt)
              const needsRenewal = supportsRetouches && daysSinceFullSet !== null && daysSinceFullSet >= 90
              const nearRenewal = supportsRetouches && daysSinceFullSet !== null && daysSinceFullSet >= 75 && daysSinceFullSet < 90
              const isSelected = selectedClient?.id === c.id
              return (
                <div
                  key={c.id}
                  onClick={() => openClientDetail(c)}
                  className={`glass-card rounded-2xl p-4 transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isSelected ? 'border-[#D8B25A]/70' : 'hover:border-white/20'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-white">{c.clientName}</span>
                      {c.clientFolio && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/35">
                          {c.clientFolio}
                        </span>
                      )}
                      {isPlaceholderPhone(c.clientPhone) && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-400/30">
                          Entró por link
                        </span>
                      )}
                      {showFrequentToggle && (
                        c.isExistingClient ? (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                            {personality.clientSingular} frecuente · {depositNewClientsOnly ? 'Sin anticipo' : 'Retoques'}
                          </span>
                        ) : depositNewClientsOnly ? (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/12 text-amber-200 border border-amber-400/25">
                            {personality.clientSingular} {isFemaleClient ? 'nueva' : 'nuevo'} · Con anticipo
                          </span>
                        ) : null
                      )}
                      {needsRenewal ? (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/18 text-rose-300 border border-rose-400/35">
                          Renovación 90d ({daysSinceFullSet}d)
                        </span>
                      ) : nearRenewal ? (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/18 text-amber-300 border border-amber-400/35">
                          Set: {daysSinceFullSet}d / 90d
                        </span>
                      ) : due ? (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#D8B25A]/15 text-[#E8C875] border border-[#D8B25A]/35">
                          {supportsRetouches ? `Por retocar (${daysAgo}d)` : `Seguimiento (${daysAgo}d)`}
                        </span>
                      ) : null}
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium glass-subcard text-[#C7CFDF]">
                        {c.totalVisits} {c.totalVisits === 1 ? 'visita' : 'visitas'}
                      </span>
                    </div>
                    <p className="text-xs text-[#8B93A7] mt-1 flex items-center gap-2 flex-wrap">
                      {isPlaceholderPhone(c.clientPhone) ? (
                        <span>{c.clientEmail || 'Cuenta vinculada'}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" /> {c.clientPhone}</span>
                      )}
                      <span>· Frecuencia: {c.retouchCycleDays}d</span>
                      {supportsRetouches && daysSinceFullSet !== null && (
                        <span>· Último set hace {daysSinceFullSet}d</span>
                      )}
                    </p>
                    {c.technicalNotes && (
                      <p className="text-[11px] text-[#9AA3B8] mt-1 line-clamp-1">{c.technicalNotes}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {showFrequentToggle && onToggleFrequent && (
                      <button
                        type="button"
                        disabled={togglingId === c.id}
                        onClick={e => {
                          e.stopPropagation()
                          void handleQuickToggleFrequent(c)
                        }}
                        className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition ${
                          c.isExistingClient
                            ? 'bg-white/[0.06] hover:bg-white/[0.12] border-white/15 text-[#C7CFDF]'
                            : 'bg-[#D8B25A]/15 hover:bg-[#D8B25A]/25 border-[#D8B25A]/45 text-[#F4D584]'
                        }`}
                      >
                        {togglingId === c.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        <span>{c.isExistingClient ? 'Quitar frecuente' : 'Hacer frecuente'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation()
                        void sendInAppFollowup(c)
                      }}
                      className="px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <BellRing className="w-3.5 h-3.5" />
                      <span>{supportsRetouches ? 'Invitar a retoque' : 'Enviar aviso'}</span>
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* Panel de Detalle */}
        {selectedClient && (
          <div className="lg:col-span-6 glass-card-gold rounded-2xl p-5 space-y-4 h-fit">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold text-[#D8B25A] uppercase tracking-wider">Ficha de seguimiento</p>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-white">{selectedClient.clientName}</h3>
                  {selectedClient.clientFolio && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/35">
                      Folio {selectedClient.clientFolio}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#8B93A7] flex items-center gap-1 mt-0.5">
                  {isPlaceholderPhone(selectedClient.clientPhone) ? (
                    <span>{selectedClient.clientEmail || 'Cuenta vinculada (sin WhatsApp aún)'}</span>
                  ) : (
                    <>
                      <Phone className="w-3 h-3" /> {selectedClient.clientPhone}
                    </>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedClient(null)}
                className="p-1.5 rounded-lg btn-glass text-[#8B93A7] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {supportsRetouches && (() => {
              const daysFull = getDaysSinceLastVisit(selectedClient.lastFullSetAt)
              if (daysFull === null) return null
              const pct = Math.min(100, Math.round((daysFull / 90) * 100))
              return (
                <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                  daysFull >= 90
                    ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                    : daysFull >= 75
                      ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                      : 'glass-subcard text-[#C7CFDF]'
                }`}>
                  <div className="flex items-center justify-between font-semibold">
                    <span className="flex items-center gap-1.5">
                      {daysFull >= 75 ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5 text-[#D8B25A]" />}
                      <span>Días desde último set completo</span>
                    </span>
                    <span className="font-bold text-white tabular-nums">{daysFull} / 90 días</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-black/30 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${daysFull >= 90 ? 'bg-rose-400' : daysFull >= 75 ? 'bg-amber-400' : 'bg-[#D8B25A]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )
            })()}

            <form onSubmit={handleSaveNotes} className="space-y-3">
              {showFrequentToggle && (
                <label className="flex items-center justify-between gap-3 glass-subcard rounded-xl px-3.5 py-2.5 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-white">{frequentCheckboxLabel}</p>
                    <p className="text-[11px] text-[#8B93A7]">La app la reconoce por su cuenta o teléfono de 10 dígitos al reservar.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={existingClientInput}
                    onChange={e => setExistingClientInput(e.target.checked)}
                    className="w-4 h-4 accent-[#D8B25A]"
                  />
                </label>
              )}

              <div>
                <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1 flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-[#D8B25A]" /> Notas de atención y preferencias
                </label>
                <textarea
                  rows={4}
                  value={notesInput}
                  onChange={e => setNotesInput(e.target.value)}
                  placeholder={personality.notesPlaceholder}
                  className="w-full glass-input rounded-xl px-3 py-2.5 text-xs"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">
                    {supportsRetouches ? 'Ciclo de retoque (días)' : 'Frecuencia recomendada de visita (días)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={cycleInput}
                    onChange={e => setCycleInput(e.target.value)}
                    className="w-full glass-input rounded-xl px-3 py-2 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="mt-5 px-4 py-2.5 rounded-xl btn-gold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{notesSaved ? 'Guardado' : 'Guardar ficha'}</span>
                </button>
              </div>
            </form>

            <div className="pt-3 border-t border-white/[0.08] space-y-2">
              <p className="text-[11px] font-semibold text-[#8B93A7] uppercase tracking-wider">Historial de visitas</p>
              {loadingHistory ? (
                <div className="py-4 flex justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[#D8B25A]" />
                </div>
              ) : history.length === 0 ? (
                <p className="text-xs text-[#8B93A7]">Sin visitas previas registradas.</p>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {history.map(h => (
                    <div key={h.id} className="glass-subcard rounded-xl p-2.5 flex items-center justify-between text-xs">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="font-semibold text-white">{h.serviceName}</p>
                          {h.appointmentFolio && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-white/[0.06] text-[#C7CFDF] border border-white/15">
                              {h.appointmentFolio}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#8B93A7] flex items-center gap-2">
                          <span className="flex items-center gap-1"><Calendar className="w-3 h-3" /> {h.appointmentDate}</span>
                          <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {h.timeSlot}</span>
                          <span>· {h.specialistName}</span>
                        </p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className="font-bold text-[#E8C875]">${h.totalPrice.toLocaleString()}</p>
                        <p className="text-[10px] text-[#8B93A7]">{STATUS_LABELS[h.status] || h.status}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
