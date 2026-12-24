import React, { useState } from 'react'
import { ArrowLeft, ArrowRight, Banknote, Check, Loader2, UserCheck, X, Zap } from 'lucide-react'
import type { ServiceItem } from '../hooks/useManageServices'
import type { StaffSpecialist } from '../hooks/useManageStaff'

interface WalkInModalProps {
  services: ServiceItem[]
  staff: StaffSpecialist[]
  staffSingular: string
  saving: boolean
  onClose: () => void
  onSubmit: (payload: {
    clientName: string
    clientPhone?: string
    serviceId: string
    specialistId: string
    price: number
    paymentMethod: 'cash' | 'venue'
    markPaidNow: boolean
  }) => Promise<boolean>
}

export const WalkInModal: React.FC<WalkInModalProps> = ({
  services,
  staff,
  staffSingular,
  saving,
  onClose,
  onSubmit,
}) => {
  const activeServices = services.filter(s => s.isActive !== false)
  const activeStaff = staff.filter(s => s.isActive !== false)

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [clientName, setClientName] = useState('')
  const [clientPhone, setClientPhone] = useState('')
  const [serviceId, setServiceId] = useState<string>(activeServices[0]?.id || '')
  const [specialistId, setSpecialistId] = useState<string>(activeStaff[0]?.id || '')
  const [markPaidNow, setMarkPaidNow] = useState<boolean>(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const selectedService = activeServices.find(s => s.id === serviceId) || activeServices[0]
  const selectedStaff = activeStaff.find(s => s.id === specialistId) || activeStaff[0]

  const goStep2 = () => {
    if (!selectedService) {
      setErrorMsg('Agrega al menos un servicio activo antes de registrar un turno express.')
      return
    }
    setErrorMsg(null)
    setStep(2)
  }

  const goStep3 = () => {
    if (!selectedStaff) {
      setErrorMsg(`Agrega al menos un ${staffSingular.toLowerCase()} activo.`)
      return
    }
    setErrorMsg(null)
    setStep(3)
  }

  const handleConfirm = async () => {
    if (!selectedService || !selectedStaff) return
    setErrorMsg(null)
    const ok = await onSubmit({
      clientName: clientName.trim() || 'Cliente Walk-in',
      clientPhone: clientPhone.trim() || undefined,
      serviceId: selectedService.id,
      specialistId: selectedStaff.id,
      price: Number(selectedService.price || 0),
      paymentMethod: markPaidNow ? 'cash' : 'venue',
      markPaidNow,
    })
    if (ok) onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-md glass-card-gold rounded-3xl p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#D8B25A]" />
              <span>Walk-in / Turno Express</span>
            </h3>
            <p className="text-[11px] text-[#9AA3B8] mt-0.5">
              Paso {step} de 3 · Sin anticipo SPEI ni cancelación automática por inasistencia.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg bg-white/[0.06] text-[#9AA3B8] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {[1, 2, 3].map(n => (
            <div
              key={n}
              className={`h-1 rounded-full transition ${step >= n ? 'bg-[#D8B25A]' : 'bg-white/10'}`}
            />
          ))}
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-400/35 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-3">
            <div>
              <label className="text-[11px] font-semibold text-[#C7CFDF] block mb-1">
                Nombre o identificador (opcional)
              </label>
              <input
                type="text"
                value={clientName}
                onChange={e => setClientName(e.target.value)}
                placeholder="Ej. Carlos (mostrador)"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#C7CFDF] block mb-1">
                Teléfono (opcional)
              </label>
              <input
                type="tel"
                value={clientPhone}
                onChange={e => setClientPhone(e.target.value)}
                placeholder="10 dígitos para historial CRM"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#C7CFDF] block mb-1.5">
                Servicio *
              </label>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {activeServices.length === 0 ? (
                  <p className="text-xs text-[#8B93A7] py-3 text-center">No hay servicios activos.</p>
                ) : activeServices.map(svc => {
                  const active = (selectedService?.id || '') === svc.id
                  return (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => setServiceId(svc.id)}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                        active
                          ? 'bg-[#D8B25A]/15 border-[#D8B25A]/55 text-white'
                          : 'bg-white/[0.03] border-white/[0.08] text-[#C7CFDF] hover:border-white/20'
                      }`}
                    >
                      <span className="text-xs font-semibold truncate">{svc.name}</span>
                      <span className="text-xs font-bold text-[#E8C875] tabular-nums shrink-0">
                        ${Number(svc.price || 0).toLocaleString('es-MX')} MXN
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={goStep2}
              className="w-full py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Elegir {staffSingular.toLowerCase()}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <label className="text-[11px] font-semibold text-[#C7CFDF] block">
              Asigna al {staffSingular.toLowerCase()} *
            </label>
            <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto pr-1">
              {activeStaff.length === 0 ? (
                <p className="text-xs text-[#8B93A7] py-4 text-center">No hay personal activo.</p>
              ) : activeStaff.map(sp => {
                const active = (selectedStaff?.id || '') === sp.id
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setSpecialistId(sp.id)}
                    className={`w-full px-3.5 py-3 rounded-xl border text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                      active
                        ? 'bg-[#D8B25A]/15 border-[#D8B25A]/55 text-white'
                        : 'bg-white/[0.03] border-white/[0.08] text-[#C7CFDF] hover:border-white/20'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserCheck className={`w-4 h-4 shrink-0 ${active ? 'text-[#D8B25A]' : 'text-[#8B93A7]'}`} />
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{sp.name}</p>
                        <p className="text-[10px] text-[#9AA3B8] truncate">{sp.role}</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/[0.06] text-[#C7CFDF] capitalize">
                      {sp.status}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="py-2.5 rounded-xl btn-glass text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Atrás</span>
              </button>
              <button
                type="button"
                onClick={goStep3}
                className="py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
              >
                <span>Confirmar cobro</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-white/[0.04] border border-white/[0.08] p-3.5 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[#9AA3B8]">Cliente</span>
                <span className="font-bold text-white">{clientName.trim() || 'Cliente Walk-in'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9AA3B8]">Servicio</span>
                <span className="font-semibold text-white">{selectedService?.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#9AA3B8]">{staffSingular}</span>
                <span className="font-semibold text-white">{selectedStaff?.name}</span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-white/[0.08]">
                <span className="text-[#C7CFDF] font-semibold">Total</span>
                <span className="text-sm font-bold text-[#E8C875] tabular-nums">
                  ${Number(selectedService?.price || 0).toLocaleString('es-MX')} MXN
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setMarkPaidNow(true)}
                className={`w-full p-3 rounded-xl border text-left transition cursor-pointer ${
                  markPaidNow
                    ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-100'
                    : 'bg-white/[0.03] border-white/[0.08] text-[#C7CFDF]'
                }`}
              >
                <p className="text-xs font-bold flex items-center gap-1.5">
                  <Banknote className="w-4 h-4 text-emerald-400" />
                  <span>Cobrado en caja / efectivo ahora</span>
                </p>
                <p className="text-[10px] opacity-80 mt-0.5">
                  Registra como completada y suma al corte de comisiones e inventario BOM.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setMarkPaidNow(false)}
                className={`w-full p-3 rounded-xl border text-left transition cursor-pointer ${
                  !markPaidNow
                    ? 'bg-[#D8B25A]/15 border-[#D8B25A]/45 text-[#F4D584]'
                    : 'bg-white/[0.03] border-white/[0.08] text-[#C7CFDF]'
                }`}
              >
                <p className="text-xs font-bold">Iniciar en sillón · Cobrar al terminar</p>
                <p className="text-[10px] opacity-80 mt-0.5">
                  Registra en curso con saldo pendiente en sucursal.
                </p>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="py-2.5 rounded-xl btn-glass text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Atrás</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirm()}
                className="py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>{saving ? 'Guardando...' : 'Registrar'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
