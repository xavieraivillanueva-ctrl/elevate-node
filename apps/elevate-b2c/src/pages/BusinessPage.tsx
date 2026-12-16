import React, { useState, useMemo, useEffect } from 'react'
import {
  ArrowLeft, MapPin, Clock, Star, ChevronRight, Check, Calendar,
  Loader2, Crown, BellRing, MessageCircle, CreditCard, Store, AlertTriangle, Copy,
  Sparkles, Lock, ShieldCheck, Tag, Landmark, Upload, Wallet, Zap
} from 'lucide-react'
import { BUSINESSES } from '../data/businesses'
import { ElevateLogo } from '../components/ElevateLogo'
import type { PaymentCaptureMode, SavedCard, Service, ServiceEligibility, StaffMember } from '../types'
import { useBooking } from '../hooks/useBooking'
import { useLiveBusiness } from '../hooks/useLiveBusiness'
import { useAvailability, getDaySchedule, registerWaitlist } from '../hooks/useAvailability'
import { supabase } from '../lib/supabase'
import { loadStripe } from '@stripe/stripe-js'
import { Elements } from '@stripe/react-stripe-js'
import { StripePaymentForm } from '../components/StripePaymentForm'

const stripeKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined
const stripePromise = stripeKey && stripeKey.startsWith('pk_') ? loadStripe(stripeKey) : null
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Step = 'home' | 'step1' | 'step2' | 'step3' | 'step4' | 'step5'
type PayMode = 'venue' | 'stripe' | 'spei_direct' | 'credit'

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
  fullDateStr: string
  isAvailable: boolean
}

function generateDateSlots(workingHours?: any, maxDays = 45): DateSlot[] {
  const daysShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
  const slots: DateSlot[] = []
  const today = new Date()
  const count = Math.max(1, Math.min(90, maxDays || 45))

  for (let i = 0; i < count; i++) {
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

  const dateSlots = useMemo(
    () => generateDateSlots(biz.workingHours, biz.maxAdvanceBookingDays || 45),
    [biz.workingHours, biz.maxAdvanceBookingDays]
  )
  const [step, setStep] = useState<Step>('home')
  const [selectedService, setSelectedService] = useState<Service | null>(null)
  const [expandedBaseService, setExpandedBaseService] = useState<Service | null>(null)
  const [selectedStaff, setSelectedStaff] = useState<StaffMember | null>(null)
  const [selectedDateStr, setSelectedDateStr] = useState<string>(() => {
    const initial = generateDateSlots()
    return (initial.find(s => s.isAvailable) || initial[0]).fullDateStr
  })
  const [selectedTime, setSelectedTime] = useState<string | null>(null)
  const [bannerIdx] = useState(0)

  // Menú Inteligente: teléfono + elegibilidad RPC + transición para clienta que ya trae set puesto
  const [clientName, setClientName] = useState(userName || '')
  const [clientPhone, setClientPhone] = useState(() => {
    try { return localStorage.getItem('elevate_b2c_phone') || '' } catch { return '' }
  })
  const [clientEmail, setClientEmail] = useState('')
  const [eligibility, setEligibility] = useState<ServiceEligibility | null>(null)
  const [checkingElig, setCheckingElig] = useState(false)
  const [claimExistingSet, setClaimExistingSet] = useState(false)
  const [slotConflictMsg, setSlotConflictMsg] = useState<string | null>(null)
  const [availableCredit, setAvailableCredit] = useState(0)
  const [savedCards, setSavedCards] = useState<SavedCard[]>([])
  const [copiedClabe, setCopiedClabe] = useState(false)
  const [speiFile, setSpeiFile] = useState<File | null>(null)
  const [speiReceiptUrl, setSpeiReceiptUrl] = useState<string | null>(null)
  const [speiBusy, setSpeiBusy] = useState(false)
  const [creditBusy, setCreditBusy] = useState(false)
  const [confirmedMethodLabel, setConfirmedMethodLabel] = useState<string>('Confirmado')
  const [confirmedCreditToken, setConfirmedCreditToken] = useState<string | null>(null)

  // Lista de Espera
  const [showWaitlistForm, setShowWaitlistForm] = useState(false)
  const [wlName, setWlName] = useState(userName || '')
  const [wlPhone, setWlPhone] = useState('')
  const [wlSaving, setWlSaving] = useState(false)
  const [wlSuccess, setWlSuccess] = useState(false)
  const [wlError, setWlError] = useState<string | null>(null)

  // Modalidad de pago y Motor Financiero ($200 anticipo + $15 tarifa = $215 MXN)
  const allowVenue = biz.allowPayAtVenue !== false
  const speiEnabled = biz.speiEnabled !== false
  const hasRequiredDeposit = Boolean(
    biz.depositType && biz.depositType !== 'none' && Number(biz.depositValue || 0) > 0
  )
  const [payMode, setPayMode] = useState<PayMode>(hasRequiredDeposit || !allowVenue ? 'stripe' : 'venue')
  const [copiedManageUrl, setCopiedManageUrl] = useState(false)

  useEffect(() => {
    if (hasRequiredDeposit || !allowVenue) {
      setPayMode(prev => (prev === 'spei_direct' ? 'spei_direct' : 'stripe'))
    } else {
      setPayMode('venue')
    }
  }, [hasRequiredDeposit, allowVenue])

  // Cargar tarjetas guardadas del usuario autenticado para Pago en 1 Toque
  useEffect(() => {
    if (!userId) {
      setSavedCards([])
      return
    }
    let active = true
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!active || !session?.access_token) return
      try {
        const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/manage-payment-methods`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': import.meta.env.VITE_SUPABASE_ANON_KEY,
            'Authorization': `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ action: 'list' }),
        })
        const json = await res.json()
        if (active && json?.ok && Array.isArray(json.paymentMethods)) {
          setSavedCards(json.paymentMethods)
        }
      } catch {
        // Silent if Stripe key pending or offline
      }
    })
    return () => { active = false }
  }, [userId])

  // Consultar Saldo a Favor disponible en public.client_credits cuando hay WhatsApp >= 7 dígitos
  useEffect(() => {
    const clean = clientPhone.replace(/\D/g, '')
    if (clean.length >= 7) {
      try { localStorage.setItem('elevate_b2c_phone', clean) } catch {}
    }
    if (clean.length < 7 || !UUID_REGEX.test(biz.id)) {
      setAvailableCredit(0)
      return
    }
    let cancelled = false
    supabase
      .rpc('get_client_available_credit', { p_business_id: biz.id, p_client_phone: clean })
      .then(({ data, error }) => {
        if (cancelled) return
        if (!error && data) {
          setAvailableCredit(Number((data as any).available_amount ?? 0))
        }
      })
    return () => { cancelled = true }
  }, [clientPhone, biz.id])

  // Separación de Servicios Base y Retoques vinculados
  const baseServices = useMemo(
    () => biz.services.filter(s => !s.serviceKind || s.serviceKind === 'base' || s.serviceKind === 'renewal'),
    [biz.services]
  )

  const getRetouchChildren = (baseId: string) =>
    biz.services.filter(s => s.parentServiceId === baseId && (s.serviceKind === 'retouch_2w' || s.serviceKind === 'retouch_3w'))

  // Consultar elegibilidad real cuando hay teléfono >= 10 dígitos y servicio base expandido
  useEffect(() => {
    const clean = clientPhone.replace(/\D/g, '')
    if (!expandedBaseService || clean.length < 10 || !UUID_REGEX.test(biz.id)) {
      if (clean.length < 10) setEligibility(null)
      return
    }
    let cancelled = false
    setCheckingElig(true)
    supabase
      .rpc('get_client_service_eligibility', {
        p_business_id: biz.id,
        p_client_phone: clean,
        p_base_service_id: expandedBaseService.id,
      })
      .then(({ data, error }) => {
        if (cancelled) return
        if (!error && data) {
          setEligibility(data as ServiceEligibility)
          if ((data as ServiceEligibility).status !== 'new_client') {
            setClaimExistingSet(false)
          }
        }
        setCheckingElig(false)
      })
    return () => { cancelled = true }
  }, [clientPhone, expandedBaseService?.id, biz.id])

  const fullPrice = selectedService?.price || 0
  const depositAmount = useMemo(() => {
    if (!hasRequiredDeposit || fullPrice <= 0) return fullPrice
    const val = Number(biz.depositValue || 0)
    if (biz.depositType === 'fixed') return Math.min(fullPrice, Math.round(val * 100) / 100)
    if (biz.depositType === 'percent') return Math.round(fullPrice * Math.min(100, Math.max(0, val))) / 100
    return fullPrice
  }, [hasRequiredDeposit, fullPrice, biz.depositType, biz.depositValue])

  const serviceFeeAmount = useMemo(() => {
    if (payMode !== 'stripe') return 0
    if (biz.bookingFeePayer === 'business') return 0
    return Math.max(0, Math.round(Number(biz.bookingFeeAmount || 0) * 100) / 100)
  }, [payMode, biz.bookingFeeAmount, biz.bookingFeePayer])

  const totalChargeToday = Math.round(((hasRequiredDeposit ? depositAmount : fullPrice) + serviceFeeAmount) * 100) / 100
  const remainingBalance = Math.max(0, Math.round((fullPrice - depositAmount) * 100) / 100)
  const cancelWindowHours = biz.cancellationWindowHours ?? 24

  const selectedSlot = dateSlots.find(s => s.fullDateStr === selectedDateStr) || dateSlots[0]

  const captureModePreview: 'manual' | 'automatic' = useMemo(() => {
    if (!selectedSlot?.fullDateStr || !selectedTime) return 'automatic'
    const apptMs = new Date(`${selectedSlot.fullDateStr}T${selectedTime}:00-06:00`).getTime()
    const diffHours = (apptMs - Date.now()) / (1000 * 60 * 60)
    return diffHours <= 120 ? 'manual' : 'automatic'
  }, [selectedSlot?.fullDateStr, selectedTime])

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
    minAdvanceHours: biz.minAdvanceBookingHours ?? 2,
  })

  const { state: bookingState, error: bookingError, manageToken, insertAppointment, reset: resetBooking2 } = useBooking()

  const resetBooking = () => {
    setStep('home')
    setSelectedService(null)
    setExpandedBaseService(null)
    setSelectedStaff(null)
    setSelectedTime(null)
    setSlotConflictMsg(null)
    setShowWaitlistForm(false)
    setWlSuccess(false)
    setWlError(null)
    resetBooking2()
  }

  const handleSelectBaseService = (svc: Service) => {
    const children = getRetouchChildren(svc.id)
    if (children.length === 0) {
      setExpandedBaseService(null)
      setSelectedService(svc)
      setStep('step2')
      return
    }
    setExpandedBaseService(prev => (prev?.id === svc.id ? prev : svc))
  }

  const handlePickVariant = (svc: Service) => {
    setSelectedService(svc)
    setStep('step2')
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
      serviceFeeAmount: 0,
      remainingBalance: selectedService.price,
      paymentStatus: 'en_local',
    })
    if (token) setStep('step5')
  }

  const manageUrl = (confirmedCreditToken || manageToken)
    ? `https://elevate-b2c.vercel.app/?manage=${confirmedCreditToken || manageToken}`
    : ''

  const handleConfirmSpeiDirect = async () => {
    if (!selectedService || !selectedStaff || !selectedTime) return
    if (!clientName.trim() || !clientPhone.trim()) {
      setSlotConflictMsg('Por favor ingresa tu nombre y número de WhatsApp.')
      return
    }
    setSpeiBusy(true)
    setSlotConflictMsg(null)
    try {
      const stillFree = await verifySlotStillAvailable(selectedTime)
      if (!stillFree) {
        setSlotConflictMsg('Este horario acaba de ser apartado. Por favor elige otro horario disponible.')
        setSelectedTime(null)
        setStep('step3')
        return
      }

      let uploadedReceiptUrl = speiReceiptUrl
      if (speiFile && UUID_REGEX.test(biz.id)) {
        const ext = speiFile.name.split('.').pop()?.toLowerCase() || 'jpg'
        const path = `spei-receipts/${biz.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
        const { error: upErr } = await supabase.storage
          .from('elevate-media')
          .upload(path, speiFile, { contentType: speiFile.type || 'image/jpeg', upsert: false })
        if (upErr) throw new Error(`No se pudo subir el comprobante: ${upErr.message}`)
        const { data: pub } = supabase.storage.from('elevate-media').getPublicUrl(path)
        uploadedReceiptUrl = pub.publicUrl
        setSpeiReceiptUrl(uploadedReceiptUrl)
      }

      const holdExpires = new Date(Date.now() + (uploadedReceiptUrl ? 12 * 60 : 30) * 60 * 1000).toISOString()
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
        depositPaidAmount: selectedService.price,
        serviceFeeAmount: 0,
        remainingBalance: 0,
        paymentMethod: 'spei_direct',
        paymentCaptureMode: 'none',
        paymentStatus: 'pending_spei',
        speiReceiptUrl: uploadedReceiptUrl,
        speiHoldExpiresAt: holdExpires,
      })

      if (token) {
        setConfirmedMethodLabel(
          uploadedReceiptUrl
            ? 'SPEI directo · Comprobante enviado para validación'
            : 'Apartado SPEI (30 min para subir comprobante)'
        )
        setStep('step5')
      }
    } catch (err: any) {
      setSlotConflictMsg(err?.message || 'Error al apartar con SPEI directo')
    } finally {
      setSpeiBusy(false)
    }
  }

  const handleUseAvailableCredit = async () => {
    if (!selectedService || !selectedStaff || !selectedTime) return
    if (!clientName.trim() || !clientPhone.trim()) {
      setSlotConflictMsg('Ingresa tu nombre y WhatsApp antes de aplicar tu saldo a favor.')
      return
    }
    setCreditBusy(true)
    setSlotConflictMsg(null)
    try {
      const stillFree = await verifySlotStillAvailable(selectedTime)
      if (!stillFree) {
        setSlotConflictMsg('Este horario acaba de ser apartado. Elige otro horario disponible.')
        setSelectedTime(null)
        setStep('step3')
        return
      }
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/create-payment-intent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': import.meta.env.VITE_SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({
          useCredit: true,
          appointmentDetails: {
            businessId: biz.id,
            serviceId: selectedService.id,
            specialistId: selectedStaff.id,
            clientId: userId,
            clientName: clientName.trim(),
            clientPhone: clientPhone.trim(),
            clientEmail: clientEmail.trim(),
            appointmentDate: selectedSlot.fullDateStr,
            timeSlot: selectedTime,
          },
        }),
      })
      const json = await res.json()
      if (!res.ok || !json?.paidWithCredit) {
        throw new Error(json?.error || 'No se pudo aplicar tu saldo a favor')
      }
      setConfirmedCreditToken(json.manageToken || null)
      setPayMode('credit')
      setConfirmedMethodLabel(`Pagado con Saldo a Favor ($${Number(json.creditApplied || depositAmount).toLocaleString()} MXN)`)
      setAvailableCredit(prev => Math.max(0, prev - Number(json.creditApplied || depositAmount)))
      setStep('step5')
    } catch (err: any) {
      setSlotConflictMsg(err?.message || 'Error al usar Saldo a Favor')
    } finally {
      setCreditBusy(false)
    }
  }

  const handleCopyClabe = async () => {
    const clabe = biz.speiClabe || ''
    if (!clabe) return
    try {
      await navigator.clipboard.writeText(clabe)
      setCopiedClabe(true)
      setTimeout(() => setCopiedClabe(false), 2500)
    } catch {
      window.prompt('Copia la CLABE interbancaria:', clabe)
    }
  }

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
      `• Pago: ${payMode === 'stripe'
        ? (hasRequiredDeposit && remainingBalance > 0
            ? `Pagado hoy $${totalChargeToday.toLocaleString()} MXN (Anticipo $${depositAmount.toLocaleString()} + Tarifa digital $${serviceFeeAmount.toLocaleString()}) · Resta en estudio $${remainingBalance.toLocaleString()} MXN`
            : `Pagado en línea $${totalChargeToday.toLocaleString()} MXN`)
        : 'Pago en local'}`,
      ...(manageUrl ? [`• Gestionar / reagendar cita: ${manageUrl}`] : []),
      `¡Quedo atenta a mi confirmación!`,
    ].join('\n')
    const base = cleanBizPhone ? `https://wa.me/${cleanBizPhone}` : 'https://wa.me/'
    return `${base}?text=${encodeURIComponent(msg)}`
  }

  /* ── BOOKING FLOW ───────────────────────────────── */
  if (step !== 'home') {
    const eligStatus = eligibility?.status || 'new_client'
    const isRenewalRequired = eligStatus === 'renewal_required'
    const retouchUnlocked = eligStatus === 'eligible_retouch' || (eligStatus === 'new_client' && claimExistingSet)

    return (
      <div className="min-h-screen bg-[#F0F2F5] flex flex-col pb-24">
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
                {step === 'step1' ? '1. Menú Inteligente' :
                 step === 'step2' ? '2. Selección de Especialista' :
                 step === 'step3' ? '3. Fecha y Hora' :
                 step === 'step4' ? '4. Resumen y Pago' :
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

          {/* STEP 1 — Menú Inteligente (Servicios Base + Botones Cuadrados de Retoque + Regla 90 días) */}
          {step === 'step1' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-black text-[#0A1628]">Elige tu Servicio</h2>
                <p className="text-xs text-[#6B7B8F] mt-0.5">
                  Ingresa tu WhatsApp para habilitar opciones personalizadas de retoque o renovación.
                </p>
              </div>

              {/* Verificación rápida de WhatsApp para elegibilidad de retoques */}
              <div className="bg-white rounded-2xl border border-[#E2E6EC] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-black text-[#0A1628] uppercase tracking-wider">
                    Tu WhatsApp (10 dígitos)
                  </label>
                  {checkingElig && (
                    <span className="text-[11px] font-bold text-[#6B7B8F] flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" /> Verificando historial...
                    </span>
                  )}
                  {!checkingElig && eligibility && (
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                      eligibility.status === 'eligible_retouch'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : eligibility.status === 'renewal_required'
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}>
                      {eligibility.status === 'eligible_retouch'
                        ? '✓ Clienta frecuente · Retoques activos'
                        : eligibility.status === 'renewal_required'
                          ? `⚠ ${eligibility.days_since_full_set}d · Requiere renovación`
                          : 'Primera visita / Nuevo registro'}
                    </span>
                  )}
                </div>
                <input
                  type="tel"
                  placeholder="Ej. 8182608821"
                  value={clientPhone}
                  onChange={e => setClientPhone(e.target.value)}
                  className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-3.5 py-2.5 text-sm text-[#0A1628] placeholder:text-[#A0ADB8] outline-none focus:border-[#0A1628]"
                />
              </div>

              {/* Lista de Servicios Base */}
              <div className="space-y-3">
                {baseServices.map(svc => {
                  const children = getRetouchChildren(svc.id)
                  const isExpanded = expandedBaseService?.id === svc.id
                  const retouch2w = children.find(c => c.serviceKind === 'retouch_2w')
                  const retouch3w = children.find(c => c.serviceKind === 'retouch_3w')

                  return (
                    <div key={svc.id} className="space-y-2">
                      <button
                        type="button"
                        onClick={() => handleSelectBaseService(svc)}
                        className={`card-hover w-full rounded-2xl border p-4 text-left flex items-center gap-3 transition ${
                          svc.isVip
                            ? 'bg-gradient-to-r from-amber-50 to-white border-amber-400 shadow-sm'
                            : isExpanded || selectedService?.id === svc.id
                              ? 'bg-white border-[#0A1628] shadow-md'
                              : 'bg-white border-[#E2E6EC]'
                        }`}
                      >
                        {svc.mediaUrl ? (
                          svc.mediaType === 'video' ? (
                            <video
                              src={svc.mediaUrl}
                              autoPlay muted loop playsInline controls={false}
                              className="w-14 h-14 rounded-xl object-cover shrink-0 border border-[#E2E6EC]"
                            />
                          ) : (
                            <img
                              src={svc.mediaUrl}
                              alt={svc.name}
                              className="w-14 h-14 rounded-xl object-cover shrink-0 border border-[#E2E6EC]"
                            />
                          )
                        ) : (
                          <span className="text-2xl shrink-0">{svc.icon || (svc.isVip ? '👑' : '✨')}</span>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-black text-[#0A1628]">{svc.name}</p>
                            {svc.isVip && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-[#0A1628] uppercase tracking-wider">
                                <Crown className="w-3 h-3" /> VIP
                              </span>
                            )}
                            {children.length > 0 && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F0F2F5] text-[#0A1628] border border-[#E2E6EC]">
                                Set + Retoques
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
                          <p className="text-[10px] text-[#6B7B8F] font-semibold">
                            {children.length > 0 ? (isExpanded ? 'Opciones ▲' : 'Ver opciones ▼') : 'Elegir →'}
                          </p>
                        </div>
                      </button>

                      {/* Botones cuadrados dinámicos de Aplicación / Retoque / Renovación */}
                      {isExpanded && children.length > 0 && (
                        <div className="bg-white rounded-2xl border-2 border-[#0A1628]/20 p-4 space-y-3 shadow-sm">
                          <p className="text-[11px] font-black text-[#0A1628] uppercase tracking-wider">
                            Elige la modalidad para {svc.name}
                          </p>

                          {isRenewalRequired && (
                            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-1">
                              <p className="font-black flex items-center gap-1.5">
                                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                                <span>Renovación requerida ({eligibility?.days_since_full_set ?? 90}+ días desde tu último set)</span>
                              </p>
                              <p className="leading-relaxed">
                                ¡Han pasado 3 meses desde tu última aplicación completa! Para proteger el ciclo natural de tus pestañas, evitar acumulación de adhesivo y asegurar máxima retención, corresponde realizar una renovación completa.
                              </p>
                            </div>
                          )}

                          <div className="grid grid-cols-3 gap-2.5">
                            {/* Cuadro 1: Aplicación Nueva o Renovación */}
                            <button
                              type="button"
                              onClick={() => handlePickVariant(svc)}
                              className={`rounded-2xl border p-3 text-center flex flex-col items-center justify-between min-h-[104px] transition ${
                                isRenewalRequired
                                  ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-md ring-2 ring-[#D4A017]'
                                  : 'bg-[#F8F9FB] hover:bg-[#0A1628] hover:text-white text-[#0A1628] border-[#E2E6EC]'
                              }`}
                            >
                              <span className="text-[10px] font-black uppercase tracking-tight leading-tight">
                                {isRenewalRequired ? 'Renovación / Set Nuevo' : 'Aplicación Nueva'}
                              </span>
                              <span className="text-base font-black text-[#D4A017]">
                                ${svc.price.toLocaleString()}
                              </span>
                              <span className="text-[10px] opacity-75">{svc.durationMinutes} min</span>
                            </button>

                            {/* Cuadro 2: Retoque 2 semanas */}
                            {retouch2w && (
                              <button
                                type="button"
                                disabled={!retouchUnlocked || isRenewalRequired}
                                onClick={() => retouchUnlocked && !isRenewalRequired && handlePickVariant(retouch2w)}
                                className={`rounded-2xl border p-3 text-center flex flex-col items-center justify-between min-h-[104px] transition ${
                                  retouchUnlocked && !isRenewalRequired
                                    ? 'bg-[#F8F9FB] hover:bg-[#0A1628] hover:text-white text-[#0A1628] border-[#E2E6EC]'
                                    : 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed opacity-70'
                                }`}
                              >
                                <span className="text-[10px] font-black uppercase tracking-tight leading-tight flex items-center gap-1">
                                  {(!retouchUnlocked || isRenewalRequired) && <Lock className="w-3 h-3 shrink-0" />}
                                  <span>Retoque 2 semanas</span>
                                </span>
                                <span className="text-base font-black text-[#D4A017]">
                                  ${retouch2w.price.toLocaleString()}
                                </span>
                                <span className="text-[10px] opacity-75">{retouch2w.durationMinutes} min</span>
                              </button>
                            )}

                            {/* Cuadro 3: Retoque 3 semanas */}
                            {retouch3w && (
                              <button
                                type="button"
                                disabled={!retouchUnlocked || isRenewalRequired}
                                onClick={() => retouchUnlocked && !isRenewalRequired && handlePickVariant(retouch3w)}
                                className={`rounded-2xl border p-3 text-center flex flex-col items-center justify-between min-h-[104px] transition ${
                                  retouchUnlocked && !isRenewalRequired
                                    ? 'bg-[#F8F9FB] hover:bg-[#0A1628] hover:text-white text-[#0A1628] border-[#E2E6EC]'
                                    : 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed opacity-70'
                                }`}
                              >
                                <span className="text-[10px] font-black uppercase tracking-tight leading-tight flex items-center gap-1">
                                  {(!retouchUnlocked || isRenewalRequired) && <Lock className="w-3 h-3 shrink-0" />}
                                  <span>Retoque 3 semanas</span>
                                </span>
                                <span className="text-base font-black text-[#D4A017]">
                                  ${retouch3w.price.toLocaleString()}
                                </span>
                                <span className="text-[10px] opacity-75">{retouch3w.durationMinutes} min</span>
                              </button>
                            )}
                          </div>

                          {/* Transición para clientas que ya traen set puesto de antes */}
                          {eligStatus === 'new_client' && (
                            <div className="pt-1 flex flex-col gap-1.5">
                              <button
                                type="button"
                                onClick={() => setClaimExistingSet(v => !v)}
                                className="text-[11px] font-bold text-[#0A1628] underline text-left flex items-center gap-1.5"
                              >
                                <Sparkles className="w-3.5 h-3.5 text-[#D4A017]" />
                                <span>
                                  {claimExistingSet
                                    ? `Ocultar retoques (soy clienta nueva)`
                                    : `¿Ya traes set puesto con ${biz.name}? Toca aquí para habilitar retoques`}
                                </span>
                              </button>
                              {claimExistingSet && (
                                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 font-semibold">
                                  ℹ️ Sujeto a valoración en estudio (al llegar confirmamos condiciones y retención de tu set actual).
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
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

          {/* STEP 3 — Fecha y Hora */}
          {step === 'step3' && (
            <div className="space-y-5">
              <h2 className="text-lg font-black text-[#0A1628]">Selecciona Fecha y Hora</h2>

              {slotConflictMsg && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-800 font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{slotConflictMsg}</span>
                </div>
              )}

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

          {/* STEP 4 — Desglose Transparente ($215 MXN) y Pago */}
          {step === 'step4' && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-[#0A1628]">Confirma tus Datos</h2>

              <div className="bg-white rounded-2xl border border-[#E2E6EC] p-4 space-y-2">
                <p className="text-xs font-black text-[#6B7B8F] uppercase tracking-wider">Resumen de tu cita</p>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Especialista</span><span className="font-bold text-[#0A1628]">{selectedStaff?.name}</span></div>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Servicio</span><span className="font-bold text-[#0A1628]">{selectedService?.name}</span></div>
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Fecha</span><span className="font-bold text-[#0A1628]">{selectedSlot.dayName} {selectedSlot.dayNumber} {selectedSlot.monthName} · {selectedTime} hrs</span></div>
                <div className="h-px bg-[#E2E6EC] my-1" />
                <div className="flex justify-between text-sm">
                  <span className="text-[#6B7B8F]">Precio del servicio</span>
                  <span className="font-black text-[#0A1628]">${fullPrice.toLocaleString()} MXN</span>
                </div>

                {payMode === 'stripe' && (hasRequiredDeposit || serviceFeeAmount > 0) && (
                  <div className="mt-2 pt-2 border-t border-dashed border-[#E2E6EC] space-y-1.5 text-xs">
                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>Anticipo para apartar (abono a tu servicio)</span>
                      <span>${(hasRequiredDeposit ? depositAmount : fullPrice).toLocaleString()} MXN</span>
                    </div>
                    {serviceFeeAmount > 0 && (
                      <div className="flex justify-between text-[#6B7B8F] font-semibold">
                        <span>Tarifa de servicio y reservación digital</span>
                        <span>${serviceFeeAmount.toLocaleString()} MXN</span>
                      </div>
                    )}
                    <div className="flex justify-between text-base font-black text-[#0A1628] pt-1 border-t border-[#E2E6EC]">
                      <span>Total a pagar hoy</span>
                      <span style={{ color: '#D4A017' }}>${totalChargeToday.toLocaleString()} MXN</span>
                    </div>
                    {remainingBalance > 0 && (
                      <div className="flex justify-between text-[#0A1628] font-bold bg-[#F8F9FB] rounded-xl px-3 py-2">
                        <span>Saldo a pagar en el estudio el día de tu cita</span>
                        <span>${remainingBalance.toLocaleString()} MXN</span>
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-2 p-2.5 rounded-xl bg-slate-50 border border-[#E2E6EC] text-[11px] text-[#6B7B8F] flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#D4A017] shrink-0 mt-0.5" />
                  <span>
                    Puedes reagendar sin costo hasta <strong>{cancelWindowHours} horas antes</strong>. Cancelaciones con menos de {cancelWindowHours}h liberan el espacio pero el anticipo no es reembolsable.
                  </span>
                </div>
              </div>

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

              {/* Banner Prioritario de Saldo a Favor ($200 MXN disponibles) */}
              {availableCredit >= depositAmount && (
                <div className="bg-gradient-to-r from-emerald-50 to-amber-50 border-2 border-emerald-400 rounded-2xl p-4 space-y-2.5 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wallet className="w-5 h-5 text-emerald-700 shrink-0" />
                      <div>
                        <p className="text-xs font-black text-emerald-900 uppercase tracking-wider">
                          ¡Tienes Saldo a Favor disponible!
                        </p>
                        <p className="text-sm font-black text-[#0A1628]">
                          ${availableCredit.toLocaleString()} MXN listos para usar
                        </p>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-600 text-white">
                      $0 hoy
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={creditBusy || !clientName.trim() || !clientPhone.trim()}
                    onClick={handleUseAvailableCredit}
                    className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
                  >
                    {creditBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                    <span>Usar mi saldo a favor de ${depositAmount.toLocaleString()} MXN (Sin cargo hoy)</span>
                  </button>
                </div>
              )}

              {/* Selector de 3 métodos claros de pago (1 Toque / Nueva Tarjeta | SPEI Directo | Local) */}
              <div className={`grid gap-2.5 ${allowVenue && !hasRequiredDeposit ? 'grid-cols-3' : 'grid-cols-2'}`}>
                {stripePromise && (
                  <button
                    type="button"
                    onClick={() => setPayMode('stripe')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col gap-1 cursor-pointer ${
                      payMode === 'stripe'
                        ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-md'
                        : 'bg-white text-[#0A1628] border-[#E2E6EC]'
                    }`}
                  >
                    <CreditCard className="w-4 h-4 text-[#D4A017]" />
                    <span className="text-xs font-black leading-tight">
                      {savedCards.length > 0 ? 'Tarjeta / 1 Toque' : 'Tarjeta en Línea'}
                    </span>
                    <span className="text-[10px] opacity-80">
                      ${totalChargeToday.toLocaleString()} {captureModePreview === 'manual' ? '· Congelado' : '· Anticipo'}
                    </span>
                  </button>
                )}

                {speiEnabled && (
                  <button
                    type="button"
                    onClick={() => setPayMode('spei_direct')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col gap-1 cursor-pointer ${
                      payMode === 'spei_direct'
                        ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-md'
                        : 'bg-white text-[#0A1628] border-[#E2E6EC]'
                    }`}
                  >
                    <Landmark className="w-4 h-4 text-[#D4A017]" />
                    <span className="text-xs font-black leading-tight">Transferencia SPEI</span>
                    <span className="text-[10px] opacity-80">Total · $0 comisión</span>
                  </button>
                )}

                {allowVenue && !hasRequiredDeposit && (
                  <button
                    type="button"
                    onClick={() => setPayMode('venue')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col gap-1 cursor-pointer ${
                      payMode === 'venue'
                        ? 'bg-[#0A1628] text-white border-[#0A1628] shadow-md'
                        : 'bg-white text-[#0A1628] border-[#E2E6EC]'
                    }`}
                  >
                    <Store className="w-4 h-4 text-[#D4A017]" />
                    <span className="text-xs font-black leading-tight">Pagar en local</span>
                    <span className="text-[10px] opacity-80">Aparta sin tarjeta</span>
                  </button>
                )}
              </div>

              {(bookingError || slotConflictMsg) && (
                <div className="w-full p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-600 font-bold text-center">
                  ⚠️ {slotConflictMsg || bookingError}
                </div>
              )}

              {payMode === 'spei_direct' && speiEnabled ? (
                <div className="bg-white rounded-2xl border border-[#E2E6EC] p-4 space-y-3.5 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-black text-[#0A1628] uppercase tracking-wider">
                      Transferencia SPEI Directa (Pago total · $0 comisión)
                    </p>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Apartado 30 min
                    </span>
                  </div>

                  <div className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-xl p-3 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#6B7B8F]">Banco</span>
                      <span className="font-bold text-[#0A1628]">{biz.speiBankName || 'Por configurar en Cockpit'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#6B7B8F]">Beneficiario</span>
                      <span className="font-bold text-[#0A1628]">{biz.speiBeneficiary || biz.name}</span>
                    </div>
                    <div className="flex justify-between items-center gap-2 pt-1 border-t border-[#E2E6EC]">
                      <div>
                        <span className="text-[10px] text-[#6B7B8F] block">CLABE Interbancaria</span>
                        <span className="font-mono font-black text-[#0A1628] tracking-wider">
                          {biz.speiClabe || 'Solicita CLABE al estudio'}
                        </span>
                      </div>
                      {biz.speiClabe && (
                        <button
                          type="button"
                          onClick={handleCopyClabe}
                          className="px-3 py-2 rounded-xl bg-[#0A1628] text-white text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiedClabe ? '¡Copiada!' : 'Copiar CLABE'}</span>
                        </button>
                      )}
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#E2E6EC] text-sm">
                      <span className="font-bold text-[#0A1628]">Monto total del servicio</span>
                      <span className="font-black text-[#D4A017]">${fullPrice.toLocaleString()} MXN</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-black text-[#0A1628] uppercase tracking-wider block">
                      Sube tu comprobante (dentro de los próximos 30 minutos)
                    </label>
                    <label className="flex items-center justify-center gap-2 w-full py-3 px-4 rounded-xl border-2 border-dashed border-[#C0C9D6] bg-[#F8F9FB] hover:border-[#0A1628] cursor-pointer text-xs font-bold text-[#0A1628] transition">
                      <Upload className="w-4 h-4 text-[#D4A017]" />
                      <span className="truncate">{speiFile ? speiFile.name : 'Adjuntar captura o PDF de SPEI (opcional ahora)'}</span>
                      <input
                        type="file"
                        accept="image/*,.pdf"
                        onChange={e => setSpeiFile(e.target.files?.[0] || null)}
                        className="hidden"
                      />
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={speiBusy || bookingState === 'loading' || !clientName.trim() || !clientPhone.trim()}
                    onClick={handleConfirmSpeiDirect}
                    className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {(speiBusy || bookingState === 'loading') ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" /> Apartando horario por 30 min...
                      </>
                    ) : (
                      <>✦ Apartar horario SPEI (${fullPrice.toLocaleString()} MXN) →</>
                    )}
                  </button>
                </div>
              ) : payMode === 'venue' && allowVenue && !hasRequiredDeposit ? (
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
                    amount={totalChargeToday}
                    clientName={clientName}
                    clientEmail={clientEmail}
                    captureModePreview={captureModePreview}
                    savedCards={savedCards}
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
                    onSuccess={async (paymentIntentId, actualCaptureMode: PaymentCaptureMode) => {
                      if (!selectedStaff || !selectedTime) return
                      const paidAmt = hasRequiredDeposit ? depositAmount : selectedService.price
                      const remAmt = hasRequiredDeposit ? remainingBalance : 0
                      const nextPayStatus = actualCaptureMode === 'manual' ? 'authorized' : 'captured'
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
                        serviceFeeAmount,
                        remainingBalance: remAmt,
                        paymentMethod: 'card',
                        paymentCaptureMode: actualCaptureMode,
                        paymentStatus: nextPayStatus,
                        stripePaymentIntentId: paymentIntentId,
                        stripeSessionId: paymentIntentId,
                      })
                      if (token) {
                        setConfirmedMethodLabel(
                          actualCaptureMode === 'manual'
                            ? 'Fondos congelados hasta confirmar llegada'
                            : 'Anticipo pagado en línea'
                        )
                        setStep('step5')
                      }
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
                <div className="flex justify-between text-sm"><span className="text-[#6B7B8F]">Modalidad</span><span className="font-bold text-emerald-600">{confirmedMethodLabel}</span></div>
                <div className="h-px bg-[#E2E6EC]" />
                <div className="flex justify-between text-base"><span className="font-black text-[#0A1628]">Precio total del servicio</span><span className="font-black" style={{ color: '#D4A017' }}>${selectedService?.price.toLocaleString()} MXN</span></div>
                {payMode === 'stripe' && (hasRequiredDeposit || serviceFeeAmount > 0) && (
                  <div className="space-y-1 text-xs text-[#6B7B8F]">
                    <div className="flex justify-between">
                      <span>Anticipo (abono a servicio): ${depositAmount.toLocaleString()} MXN</span>
                      {serviceFeeAmount > 0 && <span>Tarifa digital: ${serviceFeeAmount.toLocaleString()} MXN</span>}
                    </div>
                    {remainingBalance > 0 && (
                      <div className="flex justify-between font-bold text-[#0A1628]">
                        <span>Resta por pagar en estudio:</span>
                        <span>${remainingBalance.toLocaleString()} MXN</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {manageUrl && (
                <div className="w-full bg-white rounded-2xl border border-[#E2E6EC] p-4 space-y-2 text-left">
                  <p className="text-[10px] font-black text-[#6B7B8F] uppercase tracking-wider">
                    Gestionar o reagendar mi cita (regla {cancelWindowHours}h)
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

        {/* Banners carousel (Imagen + Video) */}
        <div className="relative overflow-hidden">
          <div className="flex overflow-x-auto scrollbar-none snap-x gap-0">
            {biz.banners.map((banner) => (
              <div
                key={banner.id}
                className={`snap-start shrink-0 w-full min-h-[155px] bg-gradient-to-br ${bgStyles[banner.bgStyle] || bgStyles.gold} relative flex flex-col justify-end p-5`}
              >
                {banner.imageUrl && (
                  <div className="absolute inset-0 overflow-hidden">
                    {banner.mediaType === 'video' ? (
                      <video
                        src={banner.imageUrl}
                        autoPlay muted loop playsInline controls={false}
                        className="w-full h-full object-cover opacity-45"
                      />
                    ) : (
                      <img src={banner.imageUrl} alt="" className="w-full h-full object-cover opacity-35" />
                    )}
                    <div className={`absolute inset-0 bg-gradient-to-br ${bgStyles[banner.bgStyle] || bgStyles.gold} opacity-65`} />
                  </div>
                )}
                <div className="relative z-10">
                  {banner.tag && (
                    <span className="inline-block px-2 py-0.5 bg-[#D4A017] text-[#0A1628] text-[10px] font-black rounded-full uppercase tracking-wider mb-1.5">
                      {banner.tag}
                    </span>
                  )}
                  <h3 className="text-white font-black text-xl leading-tight whitespace-pre-line">{banner.title}</h3>
                  <p className="text-white/80 text-xs mt-1">{banner.subtitle}</p>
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

        {/* Promociones Activas (public.promotions) */}
        {biz.promotions && biz.promotions.length > 0 && (
          <section className="px-5 py-4 bg-white border-b border-[#E2E6EC]">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-black text-[#0A1628] uppercase tracking-widest flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-[#D4A017]" />
                <span>Promociones Activas</span>
              </h3>
              <span className="text-[10px] font-bold text-[#D4A017]">{biz.promotions.length} vigentes</span>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-1 scrollbar-none snap-x">
              {biz.promotions.map(promo => (
                <div
                  key={promo.id}
                  onClick={() => setStep('step1')}
                  className="snap-start shrink-0 w-64 rounded-2xl border border-[#E2E6EC] bg-[#F8F9FB] overflow-hidden cursor-pointer hover:border-[#0A1628] transition"
                >
                  {promo.mediaUrl && (
                    <div className="h-28 w-full overflow-hidden bg-slate-900">
                      {promo.mediaType === 'video' ? (
                        <video
                          src={promo.mediaUrl}
                          autoPlay muted loop playsInline controls={false}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img src={promo.mediaUrl} alt={promo.title} className="w-full h-full object-cover" />
                      )}
                    </div>
                  )}
                  <div className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-black text-[#0A1628] truncate">{promo.title}</p>
                      {promo.discountLabel && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-amber-400 text-[#0A1628] shrink-0">
                          {promo.discountLabel}
                        </span>
                      )}
                    </div>
                    {promo.description && (
                      <p className="text-[11px] text-[#6B7B8F] line-clamp-2">{promo.description}</p>
                    )}
                    <div className="flex items-center justify-between pt-1">
                      {promo.promoPrice !== null && promo.promoPrice !== undefined ? (
                        <span className="text-sm font-black text-[#D4A017]">${promo.promoPrice.toLocaleString()} MXN</span>
                      ) : (
                        <span className="text-[11px] font-bold text-[#D4A017]">Promoción especial</span>
                      )}
                      {promo.validUntil && (
                        <span className="text-[10px] text-[#A0ADB8]">Hasta {promo.validUntil}</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Información del Negocio */}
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

        {/* Nuestros Servicios (solo servicios base limpios; los retoques aparecen al elegir) */}
        <section className="px-5 py-4 border-b border-[#E2E6EC] bg-white/60">
          <h3 className="text-xs font-black text-[#0A1628] uppercase tracking-widest mb-3">Nuestros Servicios</h3>
          <div className="space-y-2.5">
            {baseServices.map(svc => {
              const hasRetouches = getRetouchChildren(svc.id).length > 0
              return (
                <div
                  key={svc.id}
                  onClick={() => {
                    setStep('step1')
                    if (hasRetouches) setExpandedBaseService(svc)
                  }}
                  className="flex items-center gap-2.5 text-sm cursor-pointer hover:bg-white rounded-xl p-1.5 -mx-1.5 transition"
                >
                  {svc.mediaUrl ? (
                    svc.mediaType === 'video' ? (
                      <video
                        src={svc.mediaUrl}
                        autoPlay muted loop playsInline controls={false}
                        className="w-9 h-9 rounded-lg object-cover shrink-0 border border-[#E2E6EC]"
                      />
                    ) : (
                      <img src={svc.mediaUrl} alt={svc.name} className="w-9 h-9 rounded-lg object-cover shrink-0 border border-[#E2E6EC]" />
                    )
                  ) : (
                    <span>{svc.icon || (svc.isVip ? '👑' : '✨')}</span>
                  )}
                  <span className="font-semibold text-[#1A2B45] flex-1 flex items-center gap-1.5 flex-wrap">
                    <span>{svc.name}</span>
                    {svc.isVip && (
                      <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-amber-100 text-amber-700 border border-amber-300">
                        VIP
                      </span>
                    )}
                    {hasRetouches && (
                      <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-[#F0F2F5] text-[#6B7B8F] border border-[#E2E6EC]">
                        + Retoques
                      </span>
                    )}
                  </span>
                  <span className="font-black text-[#D4A017]">${svc.price.toLocaleString()} MXN</span>
                  <span className="text-[#A0ADB8] text-xs">({svc.durationMinutes}m)</span>
                </div>
              )
            })}
          </div>
        </section>

        {/* Especialistas */}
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

        {/* CTA Agendar */}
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

        <div className="text-center pt-6 pb-4">
          <p className="text-[10px] text-[#A0ADB8] tracking-wider uppercase">
            ELEVATE NODE · PLATAFORMA DE GESTIÓN Y RESERVAS · ELEVATENODE.COM
          </p>
        </div>
      </main>
    </div>
  )
}
