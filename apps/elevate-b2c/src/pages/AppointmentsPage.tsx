import React from 'react'
import { Calendar, Clock, User, CheckCircle2, AlertCircle, ArrowRight, Loader2, Settings2 } from 'lucide-react'
import { useClientAppointments } from '../hooks/useClientAppointments'
import { ElevateLogo } from '../components/ElevateLogo'

interface AppointmentsPageProps {
  onExplore: () => void
  onManageAppointment?: (manageToken: string) => void
}

export const AppointmentsPage: React.FC<AppointmentsPageProps> = ({ onExplore, onManageAppointment }) => {
  const { appointments, loading, error, refetch } = useClientAppointments()

  return (
    <div className="min-h-screen bg-[#F0F2F5] flex flex-col pb-24">
      <header className="bg-white border-b border-[#E2E6EC] px-5 pt-5 pb-4 sticky top-0 z-30 shadow-sm">
        <div className="max-w-2xl mx-auto flex items-center justify-between">
          <ElevateLogo variant="light" size="md" showTagline tagline="HISTORIAL DE RESERVAS" />
          <button
            onClick={refetch}
            className="text-xs font-bold text-[#0A1628] hover:text-[#D4A017] transition"
          >
            Actualizar
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-2xl mx-auto w-full px-5 py-6">
        <div className="mb-6">
          <h1 className="text-xl font-black text-[#0A1628]">Mis Citas Agendadas</h1>
          <p className="text-xs text-[#6B7B8F] mt-1">Revisa el estado de tus citas, anticipos o reprograma si lo necesitas</p>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-[#6B7B8F]">
            <Loader2 className="w-8 h-8 animate-spin text-[#0A1628] mb-3" />
            <p className="text-xs font-bold">Consultando tus citas en la nube...</p>
          </div>
        ) : error ? (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-4 text-center text-xs text-red-600 font-bold">
            <AlertCircle className="w-5 h-5 mx-auto mb-1" />
            {error}
          </div>
        ) : appointments.length === 0 ? (
          <div className="bg-white rounded-3xl border border-[#E2E6EC] p-8 text-center shadow-sm space-y-4 my-6">
            <div className="w-16 h-16 rounded-full bg-[#0A1628]/5 flex items-center justify-center mx-auto text-[#0A1628]">
              <Calendar className="w-8 h-8" />
            </div>
            <div>
              <h3 className="text-base font-black text-[#0A1628]">Aún no tienes citas activas</h3>
              <p className="text-xs text-[#6B7B8F] mt-1 max-w-xs mx-auto">
                Agenda tu próximo servicio con los mejores especialistas.
              </p>
            </div>
            <button
              onClick={onExplore}
              className="btn-cta w-full max-w-xs mx-auto py-3.5 rounded-xl text-sm flex items-center justify-center gap-2"
            >
              <span>Explorar Negocios</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {appointments.map((appt) => {
              const isPaid = appt.paymentStatus === 'pagado'
              return (
                <div
                  key={appt.id}
                  className="bg-white rounded-2xl border border-[#E2E6EC] p-5 shadow-sm space-y-3 transition hover:border-[#0A1628]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-[#0A1628]">{appt.businessName}</h3>
                      <p className="text-xs font-semibold text-[#D4A017]">{appt.serviceName}</p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                        appt.status === 'cancelada' || appt.status === 'no_show'
                          ? 'bg-red-50 text-red-600 border border-red-200'
                          : isPaid
                            ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                            : 'bg-amber-50 text-amber-600 border border-amber-200'
                      }`}
                    >
                      {isPaid ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                      {appt.status === 'cancelada'
                        ? 'Cancelada'
                        : appt.status === 'no_show'
                          ? 'No Asistió'
                          : isPaid
                            ? (appt.remainingBalance > 0 ? 'Anticipo Pagado' : 'Pagado')
                            : 'Pago en Local'}
                    </span>
                  </div>

                  <div className="h-px bg-[#E2E6EC]" />

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[#1A2B45]">
                      <Calendar className="w-4 h-4 text-[#6B7B8F] shrink-0" />
                      <span className="font-bold">{appt.appointmentDate}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[#1A2B45]">
                      <Clock className="w-4 h-4 text-[#6B7B8F] shrink-0" />
                      <span className="font-bold">{appt.timeSlot} hrs</span>
                    </div>
                    <div className="flex items-center gap-2 text-[#1A2B45] col-span-2 mt-1">
                      <User className="w-4 h-4 text-[#6B7B8F] shrink-0" />
                      <span>Especialista: <strong className="text-[#0A1628]">{appt.specialistName}</strong></span>
                    </div>
                  </div>

                  <div className="pt-2 flex items-center justify-between border-t border-[#F0F2F5] text-xs">
                    <div>
                      <span className="text-[#6B7B8F]">Total: </span>
                      <span className="font-black text-sm text-[#0A1628]">${appt.totalPrice.toLocaleString()} MXN</span>
                      {appt.remainingBalance > 0 && appt.depositPaidAmount > 0 && (
                        <span className="text-[11px] text-[#6B7B8F] ml-2">
                          (Resta ${appt.remainingBalance.toLocaleString()} en local)
                        </span>
                      )}
                    </div>

                    {appt.manageToken && appt.status === 'confirmada' && onManageAppointment && (
                      <button
                        type="button"
                        onClick={() => onManageAppointment(appt.manageToken!)}
                        className="px-3 py-1.5 rounded-xl bg-[#0A1628] text-white text-[11px] font-bold flex items-center gap-1 hover:bg-[#1A2B45] transition"
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                        <span>Gestionar / Reprogramar</span>
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}
