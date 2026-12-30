import React, { useState, useEffect } from 'react'
import { Calendar, Clock, User, Users, CheckCircle2, AlertCircle, ArrowRight, Loader2, Settings2, X, RotateCcw, Eye, EyeOff } from 'lucide-react'
import { useClientAppointments } from '../hooks/useClientAppointments'
import { ElevateLogo } from '../components/ElevateLogo'
import { DirectionsButton } from '../components/DirectionsButton'
import { translateUserError } from '../lib/uiUtils'
import { supabase } from '../lib/supabase'

interface AppointmentsPageProps {
  onExplore: () => void
  onManageAppointment?: (manageToken: string) => void
  onRepeatService?: (businessSlugOrId: string, serviceId?: string | null) => void
}

function getPaymentBadge(
  status: string,
  remainingBalance: number,
  apptStatus?: string,
  finalPaymentStatus?: string
) {
  if (apptStatus === 'en_curso') {
    if (finalPaymentStatus === 'spei_submitted') {
      return {
        label: 'Saldo SPEI en revisión',
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
        paid: false,
      }
    }
    if (finalPaymentStatus === 'cash_selected') {
      return {
        label: 'Efectivo por confirmar',
        cls: 'bg-sky-50 text-sky-700 border-sky-200',
        paid: false,
      }
    }
    if (finalPaymentStatus === 'requested' && remainingBalance > 0) {
      return {
        label: `En sesión · Pagar $${remainingBalance.toLocaleString()}`,
        cls: 'bg-amber-50 text-amber-900 border-amber-300',
        paid: false,
      }
    }
    if (remainingBalance <= 0) {
      return {
        label: 'En sesión · 100% pagado',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        paid: true,
      }
    }
    return {
      label: `En sesión · Restan $${remainingBalance.toLocaleString()}`,
      cls: 'bg-sky-50 text-sky-700 border-sky-200',
      paid: true,
    }
  }
  if (apptStatus === 'completada') {
    return {
      label: 'Completada · Liquidado',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      paid: true,
    }
  }
  switch (status) {
    case 'pagado':
    case 'captured':
    case 'spei_confirmed':
      return {
        label: remainingBalance > 0 ? 'Anticipo confirmado' : 'Pagado',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        paid: true,
      }
    case 'authorized':
      return {
        label: 'Respaldo con tarjeta',
        cls: 'bg-sky-50 text-sky-700 border-sky-200',
        paid: true,
      }
    case 'pending_spei':
      return {
        label: 'Transferencia en revisión',
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
        paid: false,
      }
    case 'credit_issued':
      return {
        label: 'Saldo a favor aplicado',
        cls: 'bg-violet-50 text-violet-700 border-violet-200',
        paid: true,
      }
    case 'refunded':
      return {
        label: 'Reembolsado',
        cls: 'bg-slate-100 text-slate-600 border-slate-200',
        paid: false,
      }
    case 'cancelled_hold':
      return {
        label: 'Retención liberada',
        cls: 'bg-slate-100 text-slate-600 border-slate-200',
        paid: false,
      }
    default:
      return {
        label: 'Pago al asistir',
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
        paid: false,
      }
  }
}

export const AppointmentsPage: React.FC<AppointmentsPageProps> = ({
  onExplore,
  onManageAppointment,
  onRepeatService,
}) => {
  const { appointments, loading, error, setAppointmentHidden } = useClientAppointments()
  const [isSignedIn, setIsSignedIn] = useState<boolean | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setIsSignedIn(Boolean(data?.user?.id)))
  }, [])

  const visibleAppointments = appointments.filter(a => !a.clientHiddenAt)
  const hiddenAppointments = appointments.filter(a => Boolean(a.clientHiddenAt))

  const handleToggleHidden = async (appointmentId: string, hidden: boolean) => {
    setActionError(null)
    setTogglingId(appointmentId)
    const res = await setAppointmentHidden(appointmentId, hidden)
    setTogglingId(null)
    if (!res.ok) {
      setActionError(res.error || 'No se pudo actualizar la cita.')
    }
  }

  return (
    <div className="min-h-screen pearl-bg flex flex-col pb-28">
      <header className="glass-header-light px-5 pt-5 pb-4 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <ElevateLogo variant="light" size="md" showTagline tagline="MIS CITAS" />
        </div>
      </header>

      <main className="flex-1 max-w-3xl mx-auto w-full px-5 py-6">
        <div className="mb-5">
          <h1 className="text-xl font-bold text-[#0A1628]">Mis citas agendadas</h1>
          <p className="text-xs text-[#5C6D85] mt-0.5">Consulta tus próximas citas, pagos realizados, repite servicios o limpia tu historial.</p>
        </div>

        {actionError && (
          <div className="mb-4 glass-card-light border-rose-200 rounded-2xl px-4 py-3 text-xs text-rose-600 font-semibold flex items-center justify-between gap-2">
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} className="text-rose-500 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-[#5C6D85]">
            <Loader2 className="w-7 h-7 animate-spin text-[#0A1628] mb-3" />
            <p className="text-xs font-semibold">Cargando tus citas...</p>
          </div>
        ) : error ? (
          <div className="glass-card-light border-rose-200 rounded-2xl p-4 text-center text-xs text-rose-600 font-semibold">
            <AlertCircle className="w-5 h-5 mx-auto mb-1" />
            {translateUserError(error, 'No pudimos cargar tus citas por ahora.')}
          </div>
        ) : appointments.length === 0 ? (
          <div className="glass-card-light rounded-3xl p-8 text-center space-y-4 my-4">
            <div className="w-16 h-16 rounded-2xl bg-[#0A1628]/[0.06] flex items-center justify-center mx-auto text-[#0A1628]">
              <Calendar className="w-8 h-8" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#0A1628]">
                {isSignedIn === false ? 'Inicia sesión para ver tu historial de citas' : 'Aún no tienes citas registradas'}
              </h3>
              <p className="text-xs text-[#5C6D85] mt-1 max-w-xs mx-auto">
                {isSignedIn === false
                  ? 'Si reservaste como invitada, abre el enlace único de tu cita que guardaste. Al iniciar sesión podrás consultar todas tus citas y avisos desde aquí.'
                  : 'Explora los negocios disponibles y agenda tu próxima cita en segundos.'}
              </p>
            </div>
            <button
              onClick={onExplore}
              className="btn-cta w-full max-w-xs mx-auto py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Explorar negocios</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleAppointments.length === 0 ? (
              <div className="glass-card-light rounded-3xl p-7 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-[#0A1628]/[0.06] flex items-center justify-center mx-auto text-[#0A1628]">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#0A1628]">Tu lista está limpia</h3>
                  <p className="text-xs text-[#5C6D85] mt-1 max-w-xs mx-auto">
                    Puedes ver o restaurar tus citas ocultas abajo cuando quieras. Tu historial de visitas y recordatorios sigue intacto.
                  </p>
                </div>
                <button
                  onClick={onExplore}
                  className="btn-cta w-full max-w-xs mx-auto py-3 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Explorar negocios</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="space-y-3.5">
                {visibleAppointments.map((appt) => {
                  const payBadge = getPaymentBadge(
                    appt.paymentStatus,
                    appt.remainingBalance,
                    appt.status,
                    appt.finalPaymentStatus
                  )
                  const isCancelled = appt.status === 'cancelada' || appt.status === 'no_show'
                  const canHide = appt.status === 'completada' || appt.status === 'cancelada' || appt.status === 'no_show'
                  const canRepeat = (appt.status === 'completada' || appt.status === 'cancelada') && Boolean(onRepeatService)
                  const isInSessionPayable = appt.status === 'en_curso' && appt.remainingBalance > 0
                  const needsSpeiReceipt = appt.status === 'confirmada' && appt.paymentStatus === 'pending_spei' && !appt.speiReceiptUrl
                  return (
                    <div
                      key={appt.id}
                      className="glass-card-light rounded-2xl p-5 space-y-3 transition"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          {appt.businessLogoUrl && (
                            <img
                              src={appt.businessLogoUrl}
                              alt={appt.businessName}
                              className="w-10 h-10 rounded-xl object-cover bg-white border border-[#0A1628]/10 shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h3 className="text-sm font-bold text-[#0A1628] truncate">{appt.businessName}</h3>
                              {appt.appointmentFolio && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#0A1628]/[0.07] text-[#0A1628] border border-[#0A1628]/15 shrink-0">
                                  {appt.appointmentFolio}
                                </span>
                              )}
                              {(appt.groupSize ?? 1) > 1 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D8B25A]/18 text-[#9E7312] border border-[#D8B25A]/35 shrink-0">
                                  <Users className="w-3 h-3" />
                                  Grupo · {appt.groupSize}
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-[#9E7312] truncate">
                              {appt.serviceName}
                              {appt.guestName && (appt.groupSize ?? 1) > 1 ? ` · ${appt.guestName}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border shrink-0 ${
                              isCancelled
                                ? 'bg-rose-50 text-rose-600 border-rose-200'
                                : payBadge.cls
                            }`}
                          >
                            {payBadge.paid && !isCancelled ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                            {appt.status === 'cancelada'
                              ? 'Cancelada'
                              : appt.status === 'no_show'
                                ? 'Inasistencia'
                                : payBadge.label}
                          </span>
                          {canHide && (
                            <button
                              type="button"
                              disabled={togglingId === appt.id}
                              onClick={() => handleToggleHidden(appt.id, true)}
                              aria-label="Ocultar cita"
                              title="Ocultar de mi lista"
                              className="w-7 h-7 rounded-full bg-[#0A1628]/[0.06] hover:bg-[#0A1628]/[0.12] text-[#5C6D85] hover:text-[#0A1628] flex items-center justify-center transition cursor-pointer disabled:opacity-40"
                            >
                              {togglingId === appt.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <X className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="h-px bg-[#0A1628]/8" />

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="flex items-center gap-2 text-[#132238]">
                          <Calendar className="w-4 h-4 text-[#C89624] shrink-0" />
                          <span className="font-semibold">{appt.appointmentDate}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[#132238]">
                          <Clock className="w-4 h-4 text-[#C89624] shrink-0" />
                          <span className="font-semibold">{appt.timeSlot} hrs</span>
                        </div>
                        <div className="flex items-center gap-2 text-[#132238] col-span-2 mt-0.5">
                          <User className="w-4 h-4 text-[#C89624] shrink-0" />
                          <span>Atiende: <strong className="text-[#0A1628]">{appt.specialistName}</strong></span>
                        </div>
                      </div>

                      <div className="pt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#0A1628]/8 text-xs">
                        <div className="tabular-nums">
                          <span className="text-[#5C6D85]">Total: </span>
                          <span className="font-bold text-sm text-[#0A1628]">${appt.totalPrice.toLocaleString()} MXN</span>
                          {appt.remainingBalance > 0 && appt.depositPaidAmount > 0 && (
                            <span className="text-[11px] text-[#5C6D85] ml-2">
                              (Restan ${appt.remainingBalance.toLocaleString()} al finalizar)
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          {canRepeat && (
                            <button
                              type="button"
                              onClick={() => onRepeatService?.(appt.businessSlug || appt.businessId, appt.serviceId)}
                              className="px-3 py-2 rounded-xl bg-[#D8B25A]/18 hover:bg-[#D8B25A]/30 border border-[#D8B25A]/40 text-[#7A580D] text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Repetir servicio</span>
                            </button>
                          )}
                          {!isCancelled && (
                            <DirectionsButton
                              destination={{
                                name: appt.businessName,
                                address: appt.businessAddress,
                                city: appt.businessCity,
                                latitude: appt.businessLatitude,
                                longitude: appt.businessLongitude,
                                mapsUrl: appt.businessMapsUrl,
                              }}
                              label="Cómo llegar"
                              className="px-3 py-2 rounded-xl bg-[#0A1628]/[0.06] hover:bg-[#0A1628]/[0.11] text-[#0A1628] text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer"
                              showSwitchHint={false}
                            />
                          )}
                          {appt.manageToken && !isCancelled && onManageAppointment && (
                            <button
                              type="button"
                              onClick={() => onManageAppointment(appt.manageToken!)}
                              className={`px-3.5 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer ${
                                isInSessionPayable
                                  ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm'
                                  : 'bg-[#0A1628] text-[#F4D584] hover:opacity-90'
                              }`}
                            >
                              <Settings2 className="w-3.5 h-3.5" />
                              <span>
                                {isInSessionPayable
                                  ? (appt.finalPaymentStatus === 'spei_submitted' || appt.finalPaymentStatus === 'cash_selected'
                                      ? 'Ver estado de liquidación'
                                      : `Pagar saldo ($${appt.remainingBalance.toLocaleString()})`)
                                  : appt.status === 'completada'
                                    ? 'Ver recibo'
                                    : needsSpeiReceipt
                                      ? 'Subir comprobante'
                                      : 'Gestionar o cambiar'}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {hiddenAppointments.length > 0 && (
              <div className="pt-2 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowHidden(prev => !prev)}
                  className="mx-auto flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#0A1628]/[0.05] hover:bg-[#0A1628]/[0.1] text-[#5C6D85] text-[11px] font-semibold transition cursor-pointer"
                >
                  {showHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>
                    {showHidden
                      ? 'Ocultar historial'
                      : `${hiddenAppointments.length} cita${hiddenAppointments.length === 1 ? '' : 's'} oculta${hiddenAppointments.length === 1 ? '' : 's'} · Ver historial`}
                  </span>
                </button>

                {showHidden && (
                  <div className="space-y-2">
                    {hiddenAppointments.map(appt => (
                      <div
                        key={appt.id}
                        className="rounded-2xl bg-white/60 border border-[#0A1628]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs opacity-85"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-[#0A1628] truncate">
                            {appt.businessName} · <span className="text-[#9E7312] font-semibold">{appt.serviceName}</span>
                          </p>
                          <p className="text-[11px] text-[#5C6D85] mt-0.5">
                            {appt.appointmentDate} · {appt.timeSlot} hrs ·{' '}
                            {appt.status === 'completada'
                              ? 'Completada'
                              : appt.status === 'cancelada'
                                ? 'Cancelada'
                                : 'Inasistencia'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {(appt.status === 'completada' || appt.status === 'cancelada') && onRepeatService && (
                            <button
                              type="button"
                              onClick={() => onRepeatService(appt.businessSlug || appt.businessId, appt.serviceId)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#D8B25A]/20 hover:bg-[#D8B25A]/30 text-[#7A580D] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Repetir</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={togglingId === appt.id}
                            onClick={() => handleToggleHidden(appt.id, false)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0A1628]/[0.07] hover:bg-[#0A1628]/[0.13] text-[#0A1628] text-[11px] font-bold cursor-pointer disabled:opacity-40"
                          >
                            {togglingId === appt.id ? 'Restaurando...' : 'Restaurar'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
