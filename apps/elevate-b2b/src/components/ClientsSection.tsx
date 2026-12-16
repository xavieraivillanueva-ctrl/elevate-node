import React, { useState, useMemo, useEffect } from 'react'
import {
  Users, Search, Sparkles, MessageCircle, Save, Plus,
  Calendar, Clock, FileText, Loader2, X, AlertTriangle, CheckCircle2
} from 'lucide-react'
import type { ClientProfile } from '../types'
import {
  isClientDueForRetouch,
  getDaysSinceLastVisit,
  type ClientVisitItem,
} from '../hooks/useManageClients'

interface ClientsSectionProps {
  clients: ClientProfile[]
  loading: boolean
  saving: boolean
  error: string | null
  businessName: string
  businessSlug: string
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
  onFetchHistory: (clientPhone: string) => Promise<ClientVisitItem[]>
}

export const ClientsSection: React.FC<ClientsSectionProps> = ({
  clients,
  loading,
  saving,
  error,
  businessName,
  businessSlug,
  initialSelectedPhone,
  onClearInitialPhone,
  onUpsertClient,
  onUpdateNotes,
  onFetchHistory,
}) => {
  const [search, setSearch] = useState('')
  const [filterMode, setFilterMode] = useState<'all' | 'retouch'>('all')
  const [selectedClient, setSelectedClient] = useState<ClientProfile | null>(null)
  const [notesInput, setNotesInput] = useState('')
  const [cycleInput, setCycleInput] = useState('21')
  const [existingClientInput, setExistingClientInput] = useState(false)
  const [notesSaved, setNotesSaved] = useState(false)
  const [history, setHistory] = useState<ClientVisitItem[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)

  // Modal/Form nuevo cliente manual
  const [showAdd, setShowAdd] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [newNotes, setNewNotes] = useState('')
  const [newCycle, setNewCycle] = useState('21')
  const [newIsExisting, setNewIsExisting] = useState(true)

  const retouchDueClients = useMemo(() => clients.filter(isClientDueForRetouch), [clients])

  const filtered = useMemo(() => {
    const base = filterMode === 'retouch' ? retouchDueClients : clients
    const q = search.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      c =>
        c.clientName.toLowerCase().includes(q) ||
        c.clientPhone.toLowerCase().includes(q) ||
        (c.technicalNotes || '').toLowerCase().includes(q)
    )
  }, [clients, retouchDueClients, filterMode, search])

  const openClientDetail = async (c: ClientProfile) => {
    setSelectedClient(c)
    setNotesInput(c.technicalNotes || '')
    setCycleInput(String(c.retouchCycleDays || 21))
    setExistingClientInput(Boolean(c.isExistingClient))
    setNotesSaved(false)
    setLoadingHistory(true)
    const items = await onFetchHistory(c.clientPhone)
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

  const handleSaveNotes = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedClient) return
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
    if (!newName.trim() || !newPhone.trim()) return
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

  const directBookingUrl = `https://elevate-b2c.vercel.app/?b=${encodeURIComponent(businessSlug || 'dary-lashes')}`

  const openRetouchWhatsApp = (client: ClientProfile) => {
    const clean = client.clientPhone.replace(/\D/g, '')
    const phone = clean.length === 10 ? `52${clean}` : clean
    const days = getDaysSinceLastVisit(client.lastVisitAt)
    const msg = `¡Hola ${client.clientName}! ✨ Te escribimos de ${businessName}. ${
      days !== null ? `Ya pasaron ${days} días desde tu última visita y ` : ''
    }es momento ideal para tu retoque. Agenda tu espacio directo aquí: ${directBookingUrl}`
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-[#00F0FF]" />
            <span>CRM & Ficha Técnica de Clientas</span>
          </h2>
          <p className="text-xs text-[#8CA4C0] mt-0.5">
            Habilita retoques para clientas habituales, controla su ciclo de renovación (90d) y guarda su ficha técnica.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd(v => !v)}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase tracking-wider cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Nueva Clienta
        </button>
      </div>

      {/* Buscador + Filtros */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="flex-1 flex items-center gap-2 bg-[#0D1B2E] border border-[#1C2F4A] rounded-xl px-3.5 py-2.5">
          <Search className="w-4 h-4 text-[#8CA4C0]" />
          <input
            type="text"
            placeholder="Buscar por nombre, WhatsApp o nota técnica..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="bg-transparent text-xs text-white outline-none w-full placeholder:text-[#4F6580]"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-3.5 py-2 rounded-xl text-xs font-black border transition cursor-pointer ${
              filterMode === 'all'
                ? 'bg-[#00F0FF] text-[#070E1A] border-[#00F0FF]'
                : 'bg-[#0D1B2E] text-[#8CA4C0] border-[#1C2F4A]'
            }`}
          >
            Todas ({clients.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('retouch')}
            className={`px-3.5 py-2 rounded-xl text-xs font-black border flex items-center gap-1.5 transition cursor-pointer ${
              filterMode === 'retouch'
                ? 'bg-amber-400 text-[#070E1A] border-amber-400'
                : 'bg-[#0D1B2E] text-amber-300 border-amber-500/30'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Por retocar ({retouchDueClients.length})</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300 font-bold">
          ⚠️ {error}
        </div>
      )}

      {showAdd && (
        <form onSubmit={handleCreateManual} className="bg-[#0D1B2E] border border-[#00F0FF]/40 rounded-2xl p-4 space-y-3">
          <p className="text-xs font-black text-[#00F0FF] uppercase tracking-wider">Registrar Ficha de Clienta</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              placeholder="Nombre completo *"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              className="bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none"
            />
            <input
              type="tel"
              required
              placeholder="WhatsApp (10 dígitos) *"
              value={newPhone}
              onChange={e => setNewPhone(e.target.value)}
              className="bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none"
            />
            <input
              type="number"
              min={1}
              placeholder="Ciclo retoque (días)"
              value={newCycle}
              onChange={e => setNewCycle(e.target.value)}
              className="bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none"
              title="Días para alerta de retoque"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-emerald-300 font-bold cursor-pointer">
            <input
              type="checkbox"
              checked={newIsExisting}
              onChange={e => setNewIsExisting(e.target.checked)}
              className="accent-emerald-400 w-4 h-4"
            />
            <span>Clienta activa (habilitar botones de retoque desde el Menú B2C)</span>
          </label>
          <textarea
            rows={2}
            placeholder="Notas técnicas (curvatura, largos, fórmula, alergias...)"
            value={newNotes}
            onChange={e => setNewNotes(e.target.value)}
            className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none"
          />
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black cursor-pointer">
              {saving ? 'Guardando...' : 'Guardar Ficha'}
            </button>
            <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 rounded-xl border border-[#1C2F4A] text-[#8CA4C0] text-xs font-bold cursor-pointer">
              Cancelar
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Lista de clientas */}
        <div className={`${selectedClient ? 'lg:col-span-6' : 'lg:col-span-12'} space-y-2.5`}>
          {loading ? (
            <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-10 flex flex-col items-center text-[#8CA4C0]">
              <Loader2 className="w-6 h-6 animate-spin text-[#00F0FF] mb-2" />
              <span className="text-xs">Cargando fichas técnicas...</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-8 text-center space-y-2">
              <Users className="w-8 h-8 text-[#3A4F6A] mx-auto" />
              <p className="text-sm font-bold text-white">Sin clientas en esta vista</p>
              <p className="text-xs text-[#8CA4C0]">
                Cada nueva reserva en B2C crea automáticamente la ficha CRM de la clienta.
              </p>
            </div>
          ) : (
            filtered.map(c => {
              const due = isClientDueForRetouch(c)
              const daysAgo = getDaysSinceLastVisit(c.lastVisitAt)
              const daysSinceFullSet = getDaysSinceLastVisit(c.lastFullSetAt)
              const needsRenewal = daysSinceFullSet !== null && daysSinceFullSet >= 90
              const nearRenewal = daysSinceFullSet !== null && daysSinceFullSet >= 75 && daysSinceFullSet < 90
              const isSelected = selectedClient?.id === c.id
              return (
                <div
                  key={c.id}
                  onClick={() => openClientDetail(c)}
                  className={`bg-[#0D1B2E] border rounded-2xl p-4 transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isSelected ? 'border-[#00F0FF]' : 'border-[#1C2F4A] hover:border-[#00F0FF]/50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-black text-white">{c.clientName}</span>
                      {c.isExistingClient && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          Retoques activos
                        </span>
                      )}
                      {needsRenewal ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40">
                          Renovación 90d ({daysSinceFullSet}d)
                        </span>
                      ) : nearRenewal ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-500/40">
                          Set: {daysSinceFullSet}d / 90d
                        </span>
                      ) : due ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400/20 text-amber-300 border border-amber-400/40">
                          Por retocar ({daysAgo}d)
                        </span>
                      ) : null}
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#111D35] text-[#00F0FF] border border-[#1C2F4A]">
                        {c.totalVisits} {c.totalVisits === 1 ? 'visita' : 'visitas'}
                      </span>
                    </div>
                    <p className="text-xs text-[#8CA4C0] mt-0.5">
                      📱 {c.clientPhone} · Ciclo: {c.retouchCycleDays}d
                      {daysSinceFullSet !== null ? ` · Set completo hace ${daysSinceFullSet}d` : ''}
                    </p>
                    {c.technicalNotes && (
                      <p className="text-[11px] text-[#9FB0C4] mt-1 line-clamp-1">📝 {c.technicalNotes}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation()
                      openRetouchWhatsApp(c)
                    }}
                    className="px-3 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Invitar a retoque</span>
                  </button>
                </div>
              )
            })
          )}
        </div>

        {/* Panel de Detalle & Notas Técnicas */}
        {selectedClient && (
          <div className="lg:col-span-6 bg-[#0D1B2E] border border-[#00F0FF]/40 rounded-2xl p-5 space-y-4 h-fit">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-black text-[#00F0FF] uppercase tracking-wider">Ficha Técnica</p>
                <h3 className="text-base font-black text-white">{selectedClient.clientName}</h3>
                <p className="text-xs text-[#8CA4C0]">📱 {selectedClient.clientPhone}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedClient(null)}
                className="p-1.5 rounded-lg bg-[#111D35] text-[#8CA4C0] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Indicador ciclo de renovación 90 días */}
            {(() => {
              const daysFull = getDaysSinceLastVisit(selectedClient.lastFullSetAt)
              if (daysFull === null) return null
              const pct = Math.min(100, Math.round((daysFull / 90) * 100))
              return (
                <div className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                  daysFull >= 90
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                    : daysFull >= 75
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                      : 'bg-[#111D35] border-[#1C2F4A] text-[#9FB0C4]'
                }`}>
                  <div className="flex items-center justify-between font-bold">
                    <span className="flex items-center gap-1.5">
                      {daysFull >= 75 ? <AlertTriangle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5 text-[#00F0FF]" />}
                      <span>Días desde último set completo</span>
                    </span>
                    <span className="font-black text-white">{daysFull} / 90 días</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-black/30 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${daysFull >= 90 ? 'bg-rose-400' : daysFull >= 75 ? 'bg-amber-400' : 'bg-[#00F0FF]'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )
            })()}

            <form onSubmit={handleSaveNotes} className="space-y-3">
              {/* Switch habilitador manual de retoques para clientas previas */}
              <label className="flex items-center justify-between gap-3 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-2.5 cursor-pointer">
                <div>
                  <p className="text-xs font-black text-white">Clienta activa (habilitar retoques)</p>
                  <p className="text-[10px] text-[#8CA4C0]">Permite elegir retoques 2s/3s en el menú inteligente</p>
                </div>
                <input
                  type="checkbox"
                  checked={existingClientInput}
                  onChange={e => setExistingClientInput(e.target.checked)}
                  className="w-4 h-4 accent-[#00F0FF]"
                />
              </label>

              <div>
                <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1 flex items-center gap-1">
                  <FileText className="w-3 h-3 text-[#00F0FF]" /> Notas Técnicas (curvatura, largos, adhesivo, alergias)
                </label>
                <textarea
                  rows={4}
                  value={notesInput}
                  onChange={e => setNotesInput(e.target.value)}
                  placeholder="Ej: Mapping Cat Eye, curvatura CC, largos 9-12mm, adhesivo sensitivo, sin alergias..."
                  className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-[#00F0FF]"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex-1">
                  <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">
                    Ciclo de retoque (días)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    value={cycleInput}
                    onChange={e => setCycleInput(e.target.value)}
                    className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="mt-4 px-4 py-2.5 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{notesSaved ? '¡Guardado!' : 'Guardar Ficha'}</span>
                </button>
              </div>
            </form>

            <div className="pt-3 border-t border-[#1C2F4A] space-y-2">
              <p className="text-[10px] font-black text-[#8CA4C0] uppercase tracking-wider">Historial de Citas</p>
              {loadingHistory ? (
                <div className="py-4 flex justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[#00F0FF]" />
                </div>
              ) : history.length === 0 ? (
                <p className="text-xs text-[#7D90A8]">Sin citas registradas aún para este teléfono.</p>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {history.map(h => (
                    <div key={h.id} className="bg-[#111D35] border border-[#1C2F4A] rounded-xl p-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold text-white">{h.serviceName}</p>
                        <p className="text-[11px] text-[#8CA4C0] flex items-center gap-2">
                          <span className="flex items-center gap-1"><Calendar className="w-3 h-3" /> {h.appointmentDate}</span>
                          <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {h.timeSlot}</span>
                          <span>· {h.specialistName}</span>
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-black text-[#E5A93C]">${h.totalPrice.toLocaleString()}</p>
                        <p className="text-[10px] text-[#8CA4C0] uppercase">{h.status}</p>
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
