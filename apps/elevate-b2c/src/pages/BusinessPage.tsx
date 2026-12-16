import React, { useState, useMemo, useEffect } from 'react'
import {
  ArrowLeft, MapPin, Clock, Star, ChevronRight, Check, Calendar,
  Loader2, Crown, BellRing, MessageCircle, CreditCard, Store, AlertTriangle, Copy
} from 'lucide-react'
import { BUSINESSES } from '../data/businesses'
import { ElevateLogo } from '../components/ElevateLogo'
import type { Service, StaffMember } from '../types'
import { useBooking } from '../hooks/useBooking'
import { useLiveBusiness } from '../hooks/useLiveBusiness'
import { useAvailability, getDaySchedule, registerWaitlist } from '../hooks/useAvailability'
import { loadStripe } from '@stripe/stripe-js'
import { Elements } from '@stripe/react-stripe-js'
import { StripePaymentForm } from '../components/StripePaymentForm'

// Solo consumir la clave desde variable de entorno (sin pk_test hardcodeada)
const stripeKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined
const stripePromise = stripeKey && stripeKey.startsWith('pk_') ? loadStripe(stripeKey) : null

type Step = 'home' | 'step1' | 'step2' | 'step3' | 'step4' | 'step5'
type PayMode = 'venue' | 'stripe'

const statusConfig = {
  disponible: { label: 'Disponible', dot: 'bg-emerald-500', text: 'text-emerald-600' },
  ocupado:    { label: 'En Cita',    dot: 'bg-red-500',     text: 'text-red-500' },
  descanso:   { label: 'Descanso',   dot: 'bg-amber-500',   text: 'text-amber-600' },
}

const bgStyles = {
  gold:  'from-amber-700 via-amber-800 to-slate-900',
  navy:  'from-slate-800 via-blue-900 to-slate-950',
  teal:  'from-teal-800 via-teal-900 to-slate-900',
}

interface DateSlot {
  dayNumber: number
  dayName: string
  monthName: string
  fullDateStr: string // YYYY-MM-DD
  isAvailable: boolean
}

function generateDateSlots(workingHours?: any): DateSlot[] {
  const daysShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
  const slots: DateSlot[] = []
  const today = new Date()

  for (let i = 0; i < 14; i++) {
    const d = new Date(today)
    d.setDate(today.getDate() + i)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const fullDateStr = `${yyyy}-${mm}-${dd}`
    const daySched = getDaySchedule(fullDateStr, workingHours)

    slots.push({
      dayNumber: d.getDate(),
      dayName: i === 0 ? 'Hoy' : i === 1 ? 'Mañ' : daysShort[d.getDay()],
      monthName: months[d.getMonth()],
      fullDateStr,
      isAvailable: daySched.active,
    })
  }
  return slots
}

interface BusinessPageProps {
  businessId: string
  onBack: () => void
  tab: 'inicio' | 'citas' | 'perfil' | 'ajustes'
  onTabChange: (t: 'inicio' | 'citas' | 'perfil' | 'ajustes') => void
  userId?: string
  userName: string
}

export const BusinessPage: React.FC<BusinessPageProps> = ({ businessId, onBack, userId, userName }) => {
  const { business: liveBiz } = useLiveBusiness(businessId)
  const fallbackBiz = BUSINESSES.find(b => b.id === businessId || b.slug === businessId) || BUSINESSES[0]
  const biz = liveBiz || fallbackBiz

  const dateSlots = useMemo(() => generateDateSlots(biz.workingHours), [biz.workingHours])
  const [step, setStep] = useState<Step>('home')
  const [selectedService, setSelectedService] = useState<Service | null>(null)
  const [selectedStaff, setSelectedStaff] = useState<StaffMember | null>(null)
  const [selectedDateStr, setSelectedDateStr] = useState<string>(() => {
    const initial = generateDateSlots()
    return (initial.find(s => s.isAvailable) || initial[0]).fullDateStr
  })
  const [selectedTime, setSelectedTime] = useState<string | null>(null)
  const [bannerIdx] = useState(0)

  // Modalidad de pago y política de anticipo
  const allowVenue = biz.allowPayAtVenue !== false
  const hasRequiredDeposit = Boolean(
    biz.depositType && biz.depositType !== 'none' && Number(biz.depositValue || 0) > 0
  )
  const [payMode, setPayMode] = useState<PayMode>(hasRequiredDeposit || !allowVenue ? 'stripe' : 'venue')
  const [copiedManageUrl, setCopiedManageUrl] = useState(false)

  useEffect(() => {
    if (hasRequiredDeposit || !allowVenue) {
      setPayMode('stripe')
    } else {
      setPayMode('venue')
    }
  }, [hasRequiredDeposit, allowVenue])

  const fullPrice = selectedService?.price || 0
  const depositAmount = useMemo(() => {
    if (!hasRequiredDeposit || fullPrice <= 0) return fullPrice
    const val = Number(biz.depositValue || 0)
    if (biz.depositType === 'fixed') return Math.min(fullPrice, Math.round(val * 100) / 100)
    if (biz.depositType === 'percent') return Math.round(fullPrice * Math.min(100, Math.max(0, val))) / 100
    return fullPrice
  }, [hasRequiredDeposit, fullPrice, biz.depositType, biz.depositValue])
  const remainingBalance = Math.max(0, Math.round((fullPrice - depositAmount) * 100) / 100)

  // Datos de contacto del cliente (solo Nombre y WhatsApp obligatorios)
  const [clientName, setClientName]   = useState(userName || '')
  const [clientPhone, setClientPhone] = useState('')
  const [clientEmail, setClientEmail] = useState('')
  const [slotConflictMsg, setSlotConflictMsg] = useState<string | null>(null)

  // Estado de Lista de Espera (Waitlist)
  const [showWaitlistForm, setShowWaitlistForm] = useState(false)
  const [wlName, setWlName] = useState(userName || '')
  const [wlPhone, setWlPhone] = useState('')
  const [wlSaving, setWlSaving] = useState(false)
  const [wlSuccess, setWlSuccess] = useState(false)
  const [wlError, setWlError] = useState<string | null>(null)

  const selectedSlot = dateSlots.find(s => s.fullDateStr === selectedDateStr) || dateSlots[0]

  const {
    slots: timeSlots,
    loading: availLoading,
    isClosedDay,
    availableCount,
    verifySlotStillAvailable,
  } = useAvailability({
    businessId: biz.id,
    dateStr: selectedSlot?.fullDateStr,
    specialistId: selectedStaff?.id,
    workingHours: biz.workingHours,
    durationMinutes: selectedService?.durationMinutes || 45,
    bufferMinutes: selectedService?.bufferMinutes ?? 15,
  })

  const { state: bookingState, error: bookingError, manageToken, insertAppointment, reset: resetBooking2 } = useBooking()

  const resetBooking = () => {
    setStep('home')
    setSelectedService(null)
    setSelectedStaff(null)
    setSelectedTime(null)
    setSlotConflictMsg(null)
    setShowWaitlistForm(false)
    setWlSuccess(false)
    setWlError(null)
    resetBooking2()
  }

  const handleJoinWaitlist = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!wlName.trim() || !wlPhone.trim()) {
      setWlError('Ingresa tu nombre y WhatsApp para avisarte.')
      return
    }
    setWlSaving(true)
    setWlError(null)
    const res = await registerWaitlist({
      businessId: biz.id,
      serviceId: selectedService?.id || null,
      clientName: wlName,
      clientPhone: wlPhone,
      desiredDate: selectedSlot.fullDateStr,
    })
    setWlSaving(false)
    if (res.ok) {
      setWlSuccess(true)
    } else {
      setWlError(res.error || 'No se pudo registrar en lista de espera.')
    }
  }

  const handleConfirmPayAtVenue = async () => {
    if (!selectedService || !selectedStaff || !selectedTime) return
    if (!clientName.trim() || !clientPhone.trim()) {
      setSlotConflictMsg('Por favor ingresa tu nombre y número de WhatsApp.')
      return
    }
    setSlotConflictMsg(null)

    // Re-validación anti double-booking contra Supabase justo antes de confirmar
    const stillFree = await verifySlotStillAvailable(selectedTime)
    if (!stillFree) {
      setSlotConflictMsg('Este horario acaba de ser apartado. Por favor elige otro horario disponible.')
      setSelectedTime(null)
      setStep('step3')
      return
    }

    const token = await insertAppointment({
      businessId: biz.id,
      businessSlug: biz.slug,
      serviceId: selectedService.id,
      specialistId: selectedStaff.id,
      clientId: userId,
      clientName,
      clientPhone,
      clientEmail,
      appointmentDate: selectedSlot.fullDateStr,
      timeSlot: selectedTime,
      totalPrice: selectedService.price,
      depositPaidAmount: 0,
      remainingBalance: selectedService.price,
      paymentStatus: 'en_local',
    })
    if (token) setStep('step5')
  }

  const manageUrl = manageToken ? `https://elevate-b2c.vercel.app/?manage=${manageToken}` : ''

  const handleCopyManageUrl = async () => {
    if (!manageUrl) return
    try {
      await navigator.clipboard.writeText(manageUrl)
      setCopiedManageUrl(true)
      setTimeout(() => setCopiedManageUrl(false), 2500)
    } catch {
      window.prompt('Copia el enlace para gestionar tu cita:', manageUrl)
    }
  }

  const buildWhatsAppConfirmationUrl = () => {
    const cleanBizPhone = (biz.whatsappPhone || '').replace(/\D/g, '')
    const msg = [
      `Hola ${biz.name}! Acabo de agendar mi cita desde Elevate Node:`,
      `• Cliente: ${clientName}`,
      `• Servicio: ${selectedService?.name} ($${selectedService?.price.toLocaleString()} MXN)`,
      `• Especialista: ${selectedStaff?.name}`,
      `• Fecha y hora: ${selectedSlot.fullDateStr} a las ${selectedTime} hrs`,
      `• Pago: ${payMode === 'stripe' ? (hasRequiredDeposit && remainingBalance > 0 ? `Anticipo $${depositAmount.toLocaleString()} MXN pagado (Resta $${remainingBalance.toLocaleString()} en local)` : 'Pagado en línea') : 'Pago en local'}`,
      ...(manageUrl ? [`• Gestionar / reprogramar cita: ${manageUrl}`] : []),
      `¡Quedo atenta a mi confirmación!`,
    ].join('\n')
    const base = cleanBizPhone ? `https://wa.me/${cleanBizPhone}` : 'https://wa.me/'
    return `${base}?text=${encodeURIComponent(msg)}`
  }

  /* ── BOOKING MODAL overlay ───────────────────────────────── */
  if (step !== 'home') {
    return (
      <div className="min-h-screen bg-[#F0F2F5] flex flex-col pb-24">
        {/* Progress bar */}
        <header className="bg-white border-b border-[#E2E6EC] px-5 pt-5 pb-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 mb-4 max-w-2xl mx-auto">
            <button
              onClick={() => step === 'step1' ? resetBooking() : setStep(s => {
                const ss = ['step1', 'step2', 'step3', 'step4', 'step5'] as const
                return ss[ss.indexOf(s as any) - 1] as Step
              })}
              className="p-2 rounded-xl hover:bg-[#F0F2F5] transition"
            >
              <ArrowLeft className="w-5 h-5 text-[#0A1628]" />
            </button>
            <div className="flex-1">
              <p className="text-xs font-bold text-[#6B7B8F] uppercase tracking-wider">
                {step === 'step1' ? '1. Selección de Servicio' :
                 step === 'step2' ? '2. Selección de Especialista' :
                 step === 'step3' ? '3. Fecha y Hora' :
                 step === 'step4' ? '4. Datos y Confirmación' :
                 '5. ¡Cita Confirmada!'}
              </p>
              <div className="flex gap-1 mt-1.5">
                {['step1', 'step2', 'step3', 'step4', 'step5'].map((s, i) => (
                  <div
                    key={s}
                    className={`h-1 flex-1 rounded-full ${
                      ['step1', 'step2', 'step3', 'step4', 'step5'].indexOf(step) >= i
                        ? 'bg-[#0A1628]' : 'bg-[#E2E6EC]'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-2xl mx-auto w-full px-5 py-5">

          {/* STEP 1 — Servicio */}
          {step === 'step1' && (
            <div className="space-y-3">
              <h2 className="text-lg font-black text-[#0A1628]">Elige tu Servicio</h2>
              {biz.services.map(svc => (
                <button
                  key={svc.id}
                  onClick={() => { setSelectedService(svc); setStep('step2') }}
                  className={`card-hover w-full rounded-2xl border p-4 text-left flex items-center gap-3 transition ${
                    svc.isVip
                      ? 'bg-gradient-to-r from-amber-50 to-white border-amber-400 shadow-sm'
                      : selectedService?.id === svc.id
                        ? 'bg-white border-[#0A1628] shadow-md'
                        : 'bg-white border-[#E2E6EC]'
                  }`}
                >
                  <span className="text-2xl">{svc.icon || (svc.isVip ? '👑' : '✨')}</span>
                  <div className="flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-black text-[#0A1628]">{svc.name}</p>
                      {svc.isVip && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-[#0A1628] uppercase tracking-wider">
                          <Crown className="w-3 h-3" /> VIP / Urgencia
                        </span>
                      )}
                    </div>
                    {svc.description && <p className="text-xs text-[#6B7B8F] mt-0.5">{svc.description}</p>}
                    <p className="text-xs text-[#A0ADB8] mt-1">
                      {svc.durationMinutes} min{svc.bufferMinutes ? ` · +${svc.bufferMinutes}m prep` : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-base font-black" style={{ color: '#D4A017' }}>${svc.price.toLocaleString()} MXN</p>
                    {selectedService?.id === svc.id && <Check className="w-4 h-4 text-[#0A1628] ml-auto mt-1" />}
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* STEP 2 — Especialista */}
          {step === 'step2' && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-[#0A1628]">Conoce a tus Especialistas</h2>
              <div className="flex overflow-x-auto gap-3 pb-2 scrollbar-none">
                {biz.staff.map(sp => {
                  const st = statusConfig[sp.status] || statusConfig.disponible
                  return (
                    <button
                      key={sp.id}
                      onClick={() => { setSelectedStaff(sp); setSelectedTime(null); setStep('step3') }}
                      className={`card-hover shrink-0 w-44 bg-white rounded-2xl border p-4 text-center transition ${
                        selectedStaff?.id === sp.id ? 'border-[#0A1628] shadow-md' : 'border-[#E2E6EC]'
                      }`}
                    >
                      <img src={sp.avatarUrl} alt={sp.name} className="w-16 h-16 rounded-full object-cover mx-auto mb-2 border-2 border-[#E2E6EC]" />
                      <p className="text-sm font-black text-[#0A1628] leading-tight">{sp.name}</p>
                      <p className="text-[10px] text-[#6B7B8F] mt-0.5">{sp.role}</p>
                      <div className={`flex items-center justify-center gap-1 mt-2 text-[11px] font-bold ${st.text}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                        {st.label}
                      </div>
                    </button>
                  )
                })}
              </div>
              <p className="text-xs text-center text-[#A0ADB8]">Desliza para ver más especialistas →</p>
            </div>
          )}

          {/* STEP 3 — Fecha y Hora (Motor de Disponibilidad Real) */}
          {step === 'step3' && (
            <div className="space-y-5">
              <h2 className="text-lg font-black text-[#0A1628]">Selecciona Fecha y Hora</h2>

              {slotConflictMsg && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-800 font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{slotConflictMsg}</span>
                </div>
              )}

              {/* Selector de Fecha Dinámico */}
              <div className="bg-white rounded-2xl border border-[#E2E6EC] p-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-black text-[#0A1628] uppercase tracking-wider">Fecha de la Cita</p>
                  <span className="text-xs font-bold text-[#D4A017]">
                    {selectedSlot.dayName} {selectedSlot.dayNumber} {selectedSlot.monthName}
                  </span>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none snap-x">
                  {dateSlots.map((slot) => {
                    const isSelected = selectedSlot.fullDateStr === slot.fullDateStr
                    return (
                      <button
                        key={slot.fullDateStr}
                        onClick={() => {
                          setSelectedDateStr(slot.fullDateStr)
                          setSelectedTime(null)
                          setShowWaitlistForm(false)
                          setWlSuccess(false)
                        }}
                        className={`snap-start shrink-0 w-16 py-3 rounded-2xl border text-center transition flex flex-col items-center justify-center gap-0.5 ${
                          isSelected
                            ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-md'
                            : slot.isAvailable
                              ? 'bg-[#F8F9FB] text-[#0A1628] border-[#E2E6EC] hover:border-[#0A1628]'
                              : 'bg-gray-100 text-gray-400 border-gray-200 opacity-75'
                        }`}
                      >
                        <span className="text-[10px] font-black uppercase tracking-wider">{slot.dayName}</span>
                        <span className="text-base font-black leading-none">{slot.dayNumber}</span>
                        <span className="text-[9px] font-bold opacity-80">{slot.monthName}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Horarios Reales */}
              <div className="bg-white rounded-2xl border border-[#E2E6EC] p-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-black text-[#0A1628] uppercase tracking-wider">Horarios Disponibles</p>
                  {!availLoading && (
                    <span className="text-[11px] font-bold text-[#6B7B8F]">
                      {availableCount} {availableCount === 1 ? 'espacio libre' : 'espacios libres'}
                    </span>
                  )}
                </div>

                {availLoading ? (
                  <div className="py-8 flex flex-col items-center justify-center text-[#6B7B8F]">
                    <Loader2 className="w-6 h-6 animate-spin text-[#0A1628] mb-2" />
                    <p className="text-xs font-semibold">Consultando disponibilidad en tiempo real...</p>
                  </div>
                ) : isClosedDay || availableCount === 0 ? (
                  /* Válvula de Escape: Lista de Espera cuando la fecha está llena o cerrada */
                  <div className="py-5 text-center space-y-4">
                    <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
                      <BellRing className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-sm font-black text-[#0A1628]">
                        {isClosedDay ? 'Día cerrado en horario habitual' : 'Agenda llena para esta fecha'}
                      </p>
                      <p className="text-xs text-[#6B7B8F] mt-1">
                        ¿Te urge este día? Anótate en la Lista de Espera y te avisamos por WhatsApp si se libera un espacio.
                      </p>
                    </div>

                    {wlSuccess ? (
                      <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold space-y-1">
                        <p>✅ ¡Listo! Te anotamos en la Lista de Espera para el {selectedSlot.fullDateStr}.</p>
                        <p className="font-normal">Te contactaremos por WhatsApp en cuanto se abra un lugar.</p>
                      </div>
                    ) : !showWaitlistForm ? (
                      <button
                        type="button"
                        onClick={() => setShowWaitlistForm(true)}
                        className="w-full py-3.5 rounded-xl bg-amber-400 hover:bg-amber-500 text-[#0A1628] font-black text-sm flex items-center justify-center gap-2 transition shadow-sm"
                      >
                        <BellRing className="w-4 h-4" />
                        <span>Anotarme en Lista de Espera</span>
                      </button>
                    ) : (
                      <form onSubmit={handleJoinWaitlist} className="text-left bg-[#F8F9FB] border border-[#E2E6EC] rounded-2xl p-4 space-y-3">
                        <p className="text-xs font-black text-[#0A1628] uppercase tracking-wider">
                          Lista de Espera · {selectedSlot.fullDateStr}
                        </p>
                        <input
                          type="text"
                          placeholder="Tu nombre"
                          value={wlName}
                          onChange={e => setWlName(e.target.value)}
                          required
                          className="w-full bg-white border border-[#E2E6EC] rounded-xl px-3.5 py-2.5 text-sm text-[#0A1628] outline-none focus:border-[#0A1628]"
                        />
                        <input
                          type="tel"
                          placeholder="Tu WhatsApp (10 dígitos)"
                          value={wlPhone}
                          onChange={e => setWlPhone(e.target.value)}
                          required
                          className="w-full bg-white border border-[#E2E6EC] rounded-xl px-3.5 py-2.5 text-sm text-[#0A1628] outline-none focus:border-[#0A1628]"
                        />
                        {wlError && <p className="text-xs text-red-600 font-bold">{wlError}</p>}
                        <button
                          type="submit"
                          disabled={wlSaving}
                          className="btn-cta w-full py-3 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                          {wlSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellRing className="w-4 h-4" />}
                          <span>Confirmar Lista de Espera</span>
                        </button>
                      </form>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {timeSlots.map(slot => (
                      <button
                        key={slot.time}
                        disabled={!slot.available}
                        onClick={() => slot.available && setSelectedTime(slot.time)}
                        className={`py-2.5 px-1 rounded-xl text-xs font-bold border transition flex flex-col items-center ${
                          !slot.available
                            ? 'bg-gray-100 text-gray-300 border-transparent line-through cursor-not-allowed'
                            : selectedTime === slot.time
                              ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-sm'
                              : 'bg-[#F0F2F5] text-[#0A1628] border-transparent hover:border-[#0A1628]'
                        }`}
                      >
                        <span>{slot.time}</span>
                        {!slot.available && slot.reason && (
                          <span className="text-[8px] font-semibold no-underline uppercase opacity-80">
                            {slot.reason === 'bloqueado' ? 'Bloq.' : slot.reason === 'ocupado' ? 'Ocup.' : 'Pas.'}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {availableCount > 0 && (
                <button
                  onClick={() => selectedTime && setStep('step4')}
                  disabled={!selectedTime}
                  className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-40"
                >
                  Continuar →
                </button>
              )}
            </div>
          )}

          {/* STEP 4 — Datos sin fricción + Modalidad de Pago */}
          {step === 'step4' && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-[#0A1628]">Confirma tus Datos</h2>

              {/* Resumen */}
              <div className="bg-white rounded-2xl border border-[#E2E6EC] p-4 space-y-2">
                <p className="text-xs font-black text-[#6B7B8F] uppercase tracking-wider">Resumen de tu cita</p>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Especialista</span><span className="font-bold text-[#0A1628]">{selectedStaff?.name}</span></div>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Servicio</span><span className="font-bold text-[#0A1628]">{selectedService?.name}</span></div>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Fecha</span><span className="font-bold text-[#0A1628]">{selectedSlot.dayName} {selectedSlot.dayNumber} {selectedSlot.monthName} · {selectedTime} hrs</span></div>
                <div className="h-px bg-[#E2E6EC] my-1" />
                <div className="flex justify-between text-base"><span className="font-black text-[#0A1628]">Precio total</span><span className="font-black" style={{ color: '#D4A017' }}>${fullPrice.toLocaleString()} MXN</span></div>
                {hasRequiredDeposit && (
                  <div className="mt-2 pt-2 border-t border-dashed border-[#E2E6EC] space-y-1 text-xs">
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>Anticipo requerido hoy (Stripe)</span>
                      <span>${depositAmount.toLocaleString()} MXN</span>
                    </div>
                    <div className="flex justify-between text-[#6B7B8F] font-semibold">
                      <span>Saldo restante a pagar en el local</span>
                      <span>${remainingBalance.toLocaleString()} MXN</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Datos de contacto (Nombre + WhatsApp obligatorios, sin crear cuenta) */}
              <div className="bg-white rounded-2xl border border-[#E2E6EC] p-4 space-y-3">
                <p className="text-xs font-black text-[#6B7B8F] uppercase tracking-wider">Tus Datos (Reserva sin cuenta)</p>
                <input
                  type="text"
                  placeholder="Tu nombre completo *"
                  value={clientName}
                  onChange={e => setClientName(e.target.value)}
                  required
                  className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-4 py-3 text-sm text-[#0A1628] placeholder:text-[#A0ADB8] outline-none focus:border-[#0A1628]"
                />
                <input
                  type="tel"
                  placeholder="WhatsApp (10 dígitos) *"
                  value={clientPhone}
                  onChange={e => setClientPhone(e.target.value)}
                  required
                  className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-4 py-3 text-sm text-[#0A1628] placeholder:text-[#A0ADB8] outline-none focus:border-[#0A1628]"
                />
                <input
                  type="email"
                  placeholder="Email (opcional)"
                  value={clientEmail}
                  onChange={e => setClientEmail(e.target.value)}
                  className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-4 py-3 text-sm text-[#0A1628] placeholder:text-[#A0ADB8] outline-none focus:border-[#0A1628]"
                />
              </div>

              {/* Selector de modalidad de pago (solo cuando no hay anticipo obligatorio) */}
              {allowVenue && !hasRequiredDeposit && stripePromise && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPayMode('venue')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col gap-1 ${
                      payMode === 'venue'
                        ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-md'
                        : 'bg-white text-[#0A1628] border-[#E2E6EC]'
                    }`}
                  >
                    <Store className="w-4 h-4 text-[#D4A017]" />
                    <span className="text-xs font-black">Pagar en local</span>
                    <span className="text-[10px] opacity-75">Aparta sin tarjeta</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayMode('stripe')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col gap-1 ${
                      payMode === 'stripe'
                        ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-md'
                        : 'bg-white text-[#0A1628] border-[#E2E6EC]'
                    }`}
                  >
                    <CreditCard className="w-4 h-4 text-[#D4A017]" />
                    <span className="text-xs font-black">Pagar en línea</span>
                    <span className="text-[10px] opacity-75">Tarjeta via Stripe</span>
                  </button>
                </div>
              )}

              {/* Error de reserva o conflicto */}
              {(bookingError || slotConflictMsg) && (
                <div className="w-full p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-600 font-bold text-center">
                  ⚠️ {slotConflictMsg || bookingError}
                </div>
              )}

              {/* Acción según modalidad */}
              {payMode === 'venue' && allowVenue && !hasRequiredDeposit ? (
                <button
                  type="button"
                  onClick={handleConfirmPayAtVenue}
                  disabled={bookingState === 'loading' || !clientName.trim() || !clientPhone.trim()}
                  className="btn-cta w-full py-4 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {bookingState === 'loading' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Confirmando tu espacio...
                    </>
                  ) : (
                    <>✦ Apartar y Pagar en Local (${selectedService?.price.toLocaleString()} MXN) →</>
                  )}
                </button>
              ) : stripePromise && selectedService ? (
                <Elements stripe={stripePromise}>
                  <StripePaymentForm
                    amount={hasRequiredDeposit ? depositAmount : selectedService.price}
                    clientName={clientName}
                    clientEmail={clientEmail}
                    appointmentDetails={{
                      businessId: biz.id,
                      serviceId: selectedService.id,
                      specialistId: selectedStaff?.id,
                      clientId: userId,
                      clientName,
                      clientPhone,
                      clientEmail,
                      appointmentDate: selectedSlot.fullDateStr,
                      timeSlot: selectedTime,
                    }}
                    isSubmitting={bookingState === 'loading'}
                    onError={(err) => setSlotConflictMsg(`Error en el pago: ${err}`)}
                    onSuccess={async (paymentIntentId) => {
                      if (!selectedStaff || !selectedTime) return
                      const paidAmt = hasRequiredDeposit ? depositAmount : selectedService.price
                      const remAmt = hasRequiredDeposit ? remainingBalance : 0
                      const token = await insertAppointment({
                        businessId: biz.id,
                        businessSlug: biz.slug,
                        serviceId: selectedService.id,
                        specialistId: selectedStaff.id,
                        clientId: userId,
                        clientName,
                        clientPhone,
                        clientEmail,
                        appointmentDate: selectedSlot.fullDateStr,
                        timeSlot: selectedTime,
                        totalPrice: selectedService.price,
                        depositPaidAmount: paidAmt,
                        remainingBalance: remAmt,
                        paymentStatus: 'pagado',
                        stripeSessionId: paymentIntentId,
                      })
                      if (token) setStep('step5')
                    }}
                  />
                </Elements>
              ) : (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold text-center">
                  Pagos con tarjeta en línea pendientes de configuración de clave Stripe.
                </div>
              )}
            </div>
          )}

          {/* STEP 5 — Confirmación + WhatsApp */}
          {step === 'step5' && (
            <div className="flex flex-col items-center text-center py-6 space-y-5">
              <div className="w-20 h-20 rounded-full bg-[#0A1628] flex items-center justify-center shadow-lg">
                <Check className="w-10 h-10 text-[#D4A017]" />
              </div>
              <div>
                <h2 className="text-2xl font-black text-[#0A1628]">¡Cita Confirmada!</h2>
                <p className="text-[#6B7B8F] text-sm mt-1">Tu espacio ya quedó bloqueado en la agenda</p>
              </div>

              <div className="w-full bg-white rounded-2xl border border-[#E2E6EC] p-5 text-left space-y-3">
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Negocio</span><span className="font-bold text-[#0A1628]">{biz.name}</span></div>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Especialista</span><span className="font-bold text-[#0A1628]">{selectedStaff?.name}</span></div>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Servicio</span><span className="font-bold text-[#0A1628]">{selectedService?.name}</span></div>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Fecha</span><span className="font-bold text-[#0A1628]">{selectedSlot.dayName} {selectedSlot.dayNumber} {selectedSlot.monthName} · {selectedTime} hrs</span></div>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Modalidad</span><span className="font-bold text-emerald-600">{payMode === 'stripe' ? (hasRequiredDeposit && remainingBalance > 0 ? 'Anticipo pagado en línea' : 'Pagado en línea') : 'Pago en local'}</span></div>
                <div className="h-px bg-[#E2E6EC]" />
                <div className="flex justify-between text-base"><span className="font-black text-[#0A1628]">Precio total</span><span className="font-black" style={{ color: '#D4A017' }}>${selectedService?.price.toLocaleString()} MXN</span></div>
                {payMode === 'stripe' && hasRequiredDeposit && remainingBalance > 0 && (
                  <div className="flex justify-between text-xs text-[#6B7B8F]">
                    <span>Anticipo: ${depositAmount.toLocaleString()} MXN</span>
                    <span>Resta en local: ${remainingBalance.toLocaleString()} MXN</span>
                  </div>
                )}
              </div>

              {/* Enlace copiable para autogestión (reprogramar / cancelar) */}
              {manageUrl && (
                <div className="w-full bg-white rounded-2xl border border-[#E2E6EC] p-4 space-y-2 text-left">
                  <p className="text-[10px] font-black text-[#6B7B8F] uppercase tracking-wider">
                    Gestionar o reprogramar mi cita
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={manageUrl}
                      className="flex-1 bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-3 py-2 text-[11px] text-[#0A1628] font-mono outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCopyManageUrl}
                      className="px-3 py-2 rounded-xl bg-[#0A1628] text-white text-xs font-bold flex items-center gap-1 shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{copiedManageUrl ? '¡Copiado!' : 'Copiar'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Botón WhatsApp prellenado */}
              <a
                href={buildWhatsAppConfirmationUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm flex items-center justify-center gap-2 shadow-md transition"
              >
                <MessageCircle className="w-5 h-5" />
                <span>Confirmar por WhatsApp</span>
              </a>

              <button
                onClick={resetBooking}
                className="w-full py-3.5 rounded-xl border border-[#E2E6EC] bg-white text-[#0A1628] font-bold text-sm hover:bg-[#F8F9FB] transition"
              >
                Volver al Negocio
              </button>
            </div>
          )}
        </main>
      </div>
    )
  }

  /* ── MAIN BUSINESS PAGE ─────────────────────────────────────── */
  return (
    <div className="min-h-screen bg-[#F0F2F5] flex flex-col">

      {/* ── Fixed Header ────────────────────────────────── */}
      <header className="bg-white border-b border-[#E2E6EC] px-3 sm:px-5 py-3 sticky top-0 z-30 flex items-center justify-between gap-2 shadow-sm">
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={onBack} className="p-1.5 sm:p-2 rounded-xl hover:bg-[#F0F2F5] transition shrink-0">
            <ArrowLeft className="w-5 h-5 text-[#0A1628]" />
          </button>
          <span className="hidden sm:inline-flex items-center gap-2 shrink-0">
            <ElevateLogo variant="light" size="sm" showTagline={false} />
            <span className="text-[#C0C9D6] font-light">|</span>
          </span>
          <div className="text-sm sm:text-base font-black text-[#0A1628] truncate">{biz.name}</div>
          {biz.isOpen && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-600 border border-emerald-200 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Abierto
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 text-xs font-bold text-[#D4A017] shrink-0">
          <Star className="w-3.5 h-3.5 fill-[#D4A017]" />{biz.rating}
        </div>
      </header>

      <main className="flex-1 max-w-2xl mx-auto w-full pb-32">

        {/* ── Banners carousel ──────────────────────────── */}
        <div className="relative overflow-hidden">
          <div className="flex overflow-x-auto scrollbar-none snap-x gap-0">
            {biz.banners.map((banner) => (
              <div
                key={banner.id}
                className={`snap-start shrink-0 w-full min-h-[140px] bg-gradient-to-br ${bgStyles[banner.bgStyle] || bgStyles.gold} relative flex flex-col justify-end p-5`}
              >
                {banner.imageUrl && (
                  <div className="absolute inset-0 overflow-hidden">
                    <img src={banner.imageUrl} alt="" className="w-full h-full object-cover opacity-30" />
                    <div className={`absolute inset-0 bg-gradient-to-br ${bgStyles[banner.bgStyle] || bgStyles.gold} opacity-75`} />
                  </div>
                )}
                <div className="relative z-10">
                  {banner.tag && (
                    <span className="inline-block px-2 py-0.5 bg-[#D4A017] text-[#0A1628] text-[10px] font-black rounded-full uppercase tracking-wider mb-1.5">
                      {banner.tag}
                    </span>
                  )}
                  <h3 className="text-white font-black text-xl leading-tight whitespace-pre-line">{banner.title}</h3>
                  <p className="text-white/75 text-xs mt-1">{banner.subtitle}</p>
                  {banner.price && <p className="text-[#D4A017] font-black text-sm mt-1">{banner.price}</p>}
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-center gap-1.5 py-2 bg-[#F0F2F5]">
            {biz.banners.map((_, i) => (
              <div key={i} className={`w-1.5 h-1.5 rounded-full transition ${i === bannerIdx ? 'bg-[#0A1628]' : 'bg-[#C0C9D6]'}`} />
            ))}
          </div>
        </div>

        {/* ── Información del Negocio ───────────────────── */}
        <section className="px-5 py-4 bg-white border-b border-[#E2E6EC]">
          <div className="grid grid-cols-2 gap-3">
            <h3 className="col-span-2 text-xs font-black text-[#0A1628] uppercase tracking-widest">Información del Negocio</h3>
            <div className="flex items-center gap-2 text-sm text-[#1A2B45]">
              <MapPin className="w-4 h-4 text-[#D4A017] shrink-0" />
              <span className="font-medium">{biz.address} · {biz.city}</span>
            </div>
            <button
              onClick={() => {
                const query = encodeURIComponent(`${biz.name} ${biz.address} ${biz.city}`)
                window.open(`https://www.google.com/maps/search/?api=1&query=${query}`, '_blank')
              }}
              className="text-sm font-bold text-[#D4A017] text-right hover:underline flex items-center justify-end gap-1 cursor-pointer"
            >
              Maps <ChevronRight className="w-3 h-3" />
            </button>
            <div className="flex items-center gap-2 text-sm text-[#1A2B45]">
              <Clock className="w-4 h-4 text-[#D4A017] shrink-0" />
              <span className="font-medium">{biz.schedule}</span>
            </div>
            <span className="text-xs font-bold text-emerald-600 text-right">
              {biz.isOpen ? 'Abierto Ahora' : 'Cerrado'}
            </span>
          </div>
        </section>

        {/* ── Servicios ─────────────────────────────────── */}
        <section className="px-5 py-4 border-b border-[#E2E6EC]">
          <h3 className="text-xs font-black text-[#0A1628] uppercase tracking-widest mb-3">Nuestros Servicios</h3>
          <div className="space-y-2">
            {biz.services.map(svc => (
              <div key={svc.id} className="flex items-center gap-2 text-sm">
                <span>{svc.icon || (svc.isVip ? '👑' : '✨')}</span>
                <span className="font-semibold text-[#1A2B45] flex-1 flex items-center gap-1.5">
                  <span>{svc.name}</span>
                  {svc.isVip && (
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-amber-100 text-amber-700 border border-amber-300">
                      VIP
                    </span>
                  )}
                </span>
                <span className="font-black text-[#D4A017]">${svc.price.toLocaleString()} MXN</span>
                <span className="text-[#A0ADB8] text-xs">({svc.durationMinutes}m)</span>
              </div>
            ))}
          </div>
        </section>

        {/* ── Especialistas ─────────────────────────────── */}
        <section className="px-5 py-4 border-b border-[#E2E6EC]">
          <h3 className="text-xs font-black text-[#0A1628] uppercase tracking-widest mb-3">
            Conoce a tu {biz.category === 'barberia' ? 'Barbero' : 'Especialista'}
          </h3>
          <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-none">
            {biz.staff.map(sp => {
              const st = statusConfig[sp.status] || statusConfig.disponible
              return (
                <div key={sp.id} className="shrink-0 flex flex-col items-center gap-1.5 w-24">
                  <div className="relative">
                    <img src={sp.avatarUrl} alt={sp.name} className="w-16 h-16 rounded-full object-cover border-2 border-[#E2E6EC]" />
                    <span className={`absolute bottom-0 right-0 w-4 h-4 rounded-full border-2 border-white ${st.dot}`} />
                  </div>
                  <p className="text-[11px] font-bold text-[#0A1628] text-center leading-tight">{sp.name}</p>
                  <p className={`text-[10px] font-bold ${st.text}`}>{st.label}</p>
                </div>
              )
            })}
          </div>
        </section>

        {/* ── CTA Agendar ───────────────────────────────── */}
        <div className="px-5 pt-5">
          <button
            onClick={() => setStep('step1')}
            style={{
              backgroundColor: biz.accentColor || '#D4A017',
              color: biz.primaryColor || '#0A1628',
            }}
            className="w-full py-4 rounded-2xl text-base font-black flex items-center justify-center gap-3 shadow-lg hover:brightness-105 active:scale-[0.98] transition cursor-pointer"
          >
            <Calendar className="w-5 h-5" />
            <span>{biz.ctaText}</span>
          </button>
        </div>

        {/* Footer */}
        <div className="text-center pt-6 pb-4">
          <p className="text-[10px] text-[#A0ADB8] tracking-wider uppercase">
            ELEVATE NODE · PLATAFORMA DE GESTIÓN Y RESERVAS · ELEVATENODE.COM
          </p>
        </div>
      </main>
    </div>
  )
}
