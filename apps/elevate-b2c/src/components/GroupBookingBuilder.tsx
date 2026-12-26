import React from 'react'
import { Plus, Trash2, Users, Clock, ArrowRight } from 'lucide-react'
import type { GroupBookingGuestInput, Service } from '../types'

interface GroupBookingBuilderProps {
  guests: GroupBookingGuestInput[]
  services: Service[]
  isMultiStaff: boolean
  primaryCol: string
  primaryTextCol: string
  maxGuests?: number
  onChangeGuests: (next: GroupBookingGuestInput[]) => void
  onContinue: () => void
}

export const GroupBookingBuilder: React.FC<GroupBookingBuilderProps> = ({
  guests,
  services,
  isMultiStaff,
  primaryCol,
  primaryTextCol,
  maxGuests = 6,
  onChangeGuests,
  onContinue,
}) => {
  const effectiveMax = Math.max(2, Math.min(8, maxGuests))
  const canAddMore = guests.length < effectiveMax

  const serviceById = (id: string) => services.find(s => s.id === id)

  const totalPrice = guests.reduce((acc, g) => acc + (serviceById(g.serviceId)?.price || 0), 0)
  const totalDuration = isMultiStaff
    ? Math.max(0, ...guests.map(g => serviceById(g.serviceId)?.durationMinutes || 0))
    : guests.reduce(
        (acc, g) => {
          const svc = serviceById(g.serviceId)
          return acc + (svc ? svc.durationMinutes + (svc.bufferMinutes ?? 10) : 0)
        },
        0
      )

  const allValid =
    guests.length >= 2 &&
    guests.every(g => Boolean(g.serviceId && serviceById(g.serviceId)))

  const handleAddGuest = () => {
    if (!canAddMore) return
    const defaultSvcId = services[0]?.id || ''
    onChangeGuests([
      ...guests,
      {
        guestName: `Invitado ${guests.length + 1}`,
        serviceId: defaultSvcId,
        specialistId: null,
      },
    ])
  }

  const handleRemoveGuest = (idx: number) => {
    if (guests.length <= 2) return
    onChangeGuests(guests.filter((_, i) => i !== idx))
  }

  const handleUpdateGuest = (idx: number, patch: Partial<GroupBookingGuestInput>) => {
    onChangeGuests(guests.map((g, i) => (i === idx ? { ...g, ...patch } : g)))
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#0A1628] flex items-center gap-2">
            <Users className="w-5 h-5 text-[#C89624]" />
            <span>Arma tu cita de grupo</span>
          </h2>
          <p className="text-xs text-[#5C6D85] mt-0.5">
            {isMultiStaff
              ? 'Elige los servicios para cada persona. Los atenderemos de forma simultánea según disponibilidad.'
              : 'Elige los servicios para cada persona. Los agendaremos en bloques consecutivos sin esperas.'}
          </p>
        </div>
        <span className="shrink-0 px-2.5 py-1 rounded-full bg-[#0A1628]/[0.06] text-[#0A1628] text-xs font-bold tabular-nums">
          {guests.length}/{effectiveMax} personas
        </span>
      </div>

      <div className="space-y-3">
        {guests.map((guest, idx) => {
          const svc = serviceById(guest.serviceId)
          return (
            <div
              key={idx}
              className="glass-card-light rounded-2xl p-4 space-y-3 border border-[#0A1628]/10"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 flex-1 min-w-0">
                  <span
                    className="w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0 tabular-nums"
                    style={{ backgroundColor: primaryCol, color: primaryTextCol }}
                  >
                    {idx + 1}
                  </span>
                  <input
                    type="text"
                    value={guest.guestName}
                    onChange={e => handleUpdateGuest(idx, { guestName: e.target.value })}
                    placeholder={idx === 0 ? 'Tu nombre (ej. Tú)' : `Invitado ${idx + 1}`}
                    aria-label={`Nombre de persona ${idx + 1}`}
                    className="flex-1 min-w-0 bg-transparent text-sm font-bold text-[#0A1628] placeholder:text-[#8E9DB3] outline-none border-b border-transparent focus:border-[#0A1628]/30 py-0.5"
                  />
                </div>
                {guests.length > 2 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveGuest(idx)}
                    aria-label={`Quitar persona ${idx + 1}`}
                    className="w-8 h-8 rounded-full hover:bg-rose-50 text-[#7D8DA3] hover:text-rose-600 flex items-center justify-center transition cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-[#5C6D85] block">
                  Servicio para {guest.guestName.trim() || `persona ${idx + 1}`}
                </label>
                <select
                  value={guest.serviceId}
                  onChange={e => handleUpdateGuest(idx, { serviceId: e.target.value })}
                  className="w-full glass-input-light rounded-xl px-3.5 py-2.5 pr-8 text-sm font-medium text-[#0A1628] outline-none cursor-pointer truncate"
                >
                  <option value="">Selecciona un servicio...</option>
                  {services.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name} · ${s.price.toLocaleString()}
                    </option>
                  ))}
                </select>
                {svc && (
                  <div className="flex items-center justify-between text-[11px] text-[#5C6D85] px-1 pt-0.5 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-[#C89624]" />
                      {svc.durationMinutes} min
                    </span>
                    <span className="font-bold text-[#0A1628]">${svc.price.toLocaleString()} MXN</span>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {canAddMore && (
        <button
          type="button"
          onClick={handleAddGuest}
          className="w-full py-3 rounded-2xl border-2 border-dashed border-[#0A1628]/20 hover:border-[#0A1628]/45 bg-white/60 hover:bg-white text-[#0A1628] text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
        >
          <Plus className="w-4 h-4 text-[#C89624]" />
          <span>Agregar persona</span>
        </button>
      )}

      {/* Group summary footer */}
      <div className="glass-card-light rounded-2xl p-4 space-y-3 border border-[#0A1628]/12">
        <div className="flex items-center justify-between text-xs text-[#5C6D85] tabular-nums">
          <span>
            {guests.length} personas · {isMultiStaff ? 'Atención simultánea' : 'Turnos consecutivos'}
          </span>
          <span className="inline-flex items-center gap-1 font-semibold">
            <Clock className="w-3.5 h-3.5 text-[#C89624]" />
            ~{totalDuration} min
          </span>
        </div>
        <div className="flex items-center justify-between text-base font-bold text-[#0A1628] tabular-nums pt-2 border-t border-[#0A1628]/8">
          <span>Total estimado del grupo</span>
          <span className="text-[#9E7312]">${totalPrice.toLocaleString()} MXN</span>
        </div>
        <button
          type="button"
          disabled={!allValid}
          onClick={onContinue}
          style={allValid ? { backgroundColor: primaryCol, color: primaryTextCol } : undefined}
          className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
        >
          <span>Continuar</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
