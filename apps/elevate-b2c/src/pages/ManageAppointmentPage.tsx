import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import {
  Calendar, Clock, MapPin, User, CheckCircle2, XCircle,
  Loader2, ArrowLeft, AlertTriangle, Upload, Camera, X, ImagePlus,
  Landmark, Copy, Banknote, Star, ExternalLink
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ElevateLogo } from '../components/ElevateLogo'
import { DirectionsButton } from '../components/DirectionsButton'
import { IOSPushGuide } from '../components/IOSPushGuide'
import { BookingCalendar } from '../components/BookingCalendar'
import { downloadAppointmentICS } from '../lib/calendarIcs'
import { compressReceiptImageIfNeeded } from '../lib/imageCompress'
import { subscribeClientWebPush } from '../lib/pushSubscription'
import { reportPaymentError } from '../lib/elevateTelemetry'
import { useAvailability, getDaySchedule } from '../hooks/useAvailability'
import { translateUserError } from '../lib/uiUtils'
import type { WorkingHours } from '../types'

interface ManagedAppointment {
  id: string
  folio_number?: number
  appointment_folio?: string | null
  client_number?: number | null
  client_folio?: string | null
  business_id: string
  service_id: string | null
  specialist_id: string | null
  client_name: string
  client_phone: string
  appointment_date: string
  time_slot: string
  total_price: number
  deposit_paid_amount: number
  service_fee_amount?: number
  remaining_balance: number
  payment_status: string
  payment_method?: string
  payment_capture_mode?: string
  spei_payment_option?: 'deposit' | 'full'
  spei_receipt_url?: string | null
  spei_hold_expires_at?: string | null
  credit_applied_amount?: number
  final_payment_status?: 'none' | 'requested' | 'cash_selected' | 'spei_submitted' | 'paid'
  final_payment_method?: 'cash' | 'spei_direct' | null
  final_spei_receipt_url?: string | null
  final_amount_paid?: number
  status: 'confirmada' | 'en_curso' | 'completada' | 'cancelada' | 'no_show'
  manage_token: string
  cancellation_reason?: string | null
  business_name: string
  business_slug: string
  business_address: string
  business_logo_url?: string | null
  business_city?: string | null
  business_latitude?: number | null
  business_longitude?: number | null
  business_maps_url?: string | null
  working_hours?: WorkingHours
  cancellation_window_hours: number
  spei_bank_name?: string | null
  spei_beneficiary?: string | null
  spei_clabe?: string | null
  spei_hold_minutes?: number
  business_whatsapp?: string | null
  service_name: string
  duration_minutes: number
  buffer_minutes: number
  specialist_name: string
  can_reschedule?: boolean
  can_cancel?: boolean
  can_cancel_with_credit?: boolean
  can_cancel_with_refund?: boolean
  deposit_forfeited_on_late_cancel?: boolean
  can_self_manage: boolean
  reputation_shield_enabled?: boolean
  google_reviews_url?: string | null
  booking_group_id?: string | null
  group_size?: number
  guest_name?: string | null
  existing_review?: {
    rating: number
    comment?: string | null
    photo_url?: string | null
    routed_to_google: boolean
    business_reply?: string | null
    business_replied_at?: string | null
    created_at: string
  } | null
}

interface ManageAppointmentPageProps {
  token: string
  onBack?: () => void
}

function buildDateOptions(workingHours?: WorkingHours) {
  const daysShort = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
  const today = new Date()
  const out = []
  for (let i = 0; i < 45; i++) {
    const d = new Date(today)
    d.setDate(today.getDate() + i)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const fullDateStr = `${yyyy}-${mm}-${dd}`
    const sched = getDaySchedule(fullDateStr, workingHours)
    out.push({
      dayNumber: d.getDate(),
      dayName: i === 0 ? 'Hoy' : i === 1 ? 'Mañ' : daysShort[d.getDay()],
      monthName: months[d.getMonth()],
      fullDateStr,
      isAvailable: sched.active,
    })
  }
  return out
}

const APPT_STATUS_LABELS: Record<string, string> = {
  confirmada: 'Confirmada',
  en_curso: 'En atención',
  completada: 'Completada',
  cancelada: 'Cancelada',
  no_show: 'Inasistencia',
}

const PAY_STATUS_LABELS: Record<string, string> = {
  authorized: 'Respaldo con tarjeta',
  captured: 'Anticipo pagado',
  pagado: 'Anticipo pagado',
  pending_spei: 'Transferencia en validación',
  spei_confirmed: 'Transferencia confirmada',
  refunded: 'Anticipo reembolsado',
  credit_issued: 'Guardado como saldo a favor',
  cancelled_hold: 'Retención liberada',
  en_local: 'Pago al asistir',
}

export const ManageAppointmentPage: React.FC<ManageAppointmentPageProps> = ({ token, onBack }) => {
  const [appt, setAppt] = useState<ManagedAppointment | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [uploadingSpei, setUploadingSpei] = useState(false)

  const [showReschedule, setShowReschedule] = useState(false)
  const [newDateStr, setNewDateStr] = useState<string>(() => {
    const opts = buildDateOptions()
    return (opts.find(o => o.isAvailable) || opts[0]).fullDateStr
  })
  const [newTime, setNewTime] = useState<string | null>(null)

  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [copiedClabe, setCopiedClabe] = useState(false)
  const [copiedConcept, setCopiedConcept] = useState(false)
  const [finalMethodTab, setFinalMethodTab] = useState<'cash' | 'spei_direct'>('spei_direct')
  const [finalSpeiFile, setFinalSpeiFile] = useState<File | null>(null)
  const [finalSpeiPreview, setFinalSpeiPreview] = useState<string | null>(null)
  const [finalBusy, setFinalBusy] = useState(false)
  const [changingFinalMethod, setChangingFinalMethod] = useState(false)
  const [iosPushBusy, setIosPushBusy] = useState(false)
  const [manageUserId, setManageUserId] = useState<string | undefined>(undefined)
  const [reviewRating, setReviewRating] = useState<number>(0)
  const [reviewComment, setReviewComment] = useState('')
  const [reviewPhotoFile, setReviewPhotoFile] = useState<File | null>(null)
  const [reviewPhotoPreview, setReviewPhotoPreview] = useState<string | null>(null)
  const [reviewSubmitting, setReviewSubmitting] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [reviewSubmitted, setReviewSubmitted] = useState<{ rating: number; routedToGoogle: boolean; googleUrl?: string | null; photoUrl?: string | null } | null>(null)

  useEffect(() => {
    if (!reviewPhotoFile) {
      setReviewPhotoPreview(null)
      return
    }
    const objUrl = URL.createObjectURL(reviewPhotoFile)
    setReviewPhotoPreview(objUrl)
    return () => {
      URL.revokeObjectURL(objUrl)
    }
  }, [reviewPhotoFile])
  const interactiveOpenRef = useRef(false)
  const rescheduleSectionRef = useRef<HTMLDivElement>(null)
  const cancelSectionRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    interactiveOpenRef.current = showReschedule || showCancelConfirm
    if (showReschedule) {
      const t = window.setTimeout(() => {
        rescheduleSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 60)
      return () => window.clearTimeout(t)
    }
    if (showCancelConfirm) {
      const t = window.setTimeout(() => {
        cancelSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 60)
      return () => window.clearTimeout(t)
    }
  }, [showReschedule, showCancelConfirm])

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data?.user?.id) setManageUserId(data.user.id)
    })
  }, [])

  const loadAppointment = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    setErrorMsg(null)
    const { data, error } = await supabase.rpc('get_appointment_by_token', { p_token: token })
    if (error) {
      setErrorMsg('No se pudo consultar la cita. Verifica tu enlace.')
      setAppt(null)
    } else if (!data) {
      setErrorMsg('Cita no encontrada o enlace inválido.')
      setAppt(null)
    } else {
      const next = data as ManagedAppointment
      setAppt(prev => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    if (!silent) setLoading(false)
  }, [token])

  useEffect(() => {
    loadAppointment()
  }, [loadAppointment])

  useEffect(() => {
    if (!appt?.id) return
    const shouldSync = appt.status === 'confirmada' || appt.status === 'en_curso'
    if (!shouldSync) return

    const onFocus = () => {
      if (!interactiveOpenRef.current) void loadAppointment(true)
    }
    window.addEventListener('focus', onFocus)

    const channel = supabase
      .channel(`appt-live-${appt.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'appointments', filter: `id=eq.${appt.id}` },
        () => {
          if (!interactiveOpenRef.current) void loadAppointment(true)
        }
      )
      .subscribe()

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !interactiveOpenRef.current) {
        void loadAppointment(true)
      }
    }, 8000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !interactiveOpenRef.current) {
        void loadAppointment(true)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(timer)
      supabase.removeChannel(channel)
    }
  }, [appt?.id, appt?.status, loadAppointment])

  useEffect(() => {
    if (!finalSpeiFile || !finalSpeiFile.type.startsWith('image/')) {
      setFinalSpeiPreview(null)
      return
    }
    const url = URL.createObjectURL(finalSpeiFile)
    setFinalSpeiPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [finalSpeiFile])

  const workingHoursKey = JSON.stringify(appt?.working_hours ?? null)
  const stableWorkingHours = useMemo(
    () => appt?.working_hours,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workingHoursKey]
  )

  const dateOptions = useMemo(() => buildDateOptions(stableWorkingHours), [stableWorkingHours])

  const { slots: timeSlots, loading: availLoading, isClosedDay, availableCount } = useAvailability({
    businessId: appt?.business_id,
    dateStr: showReschedule ? newDateStr : undefined,
    specialistId: appt?.specialist_id || undefined,
    workingHours: stableWorkingHours,
    durationMinutes: appt?.duration_minutes || 45,
    bufferMinutes: appt?.buffer_minutes ?? 15,
  })

  const handleUploadSpeiReceipt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.files?.[0]
    if (!raw || !appt) return
    const isImg = raw.type.startsWith('image/')
    const isPdf = raw.type === 'application/pdf'
    if ((!isImg && !isPdf) || raw.size > (isImg ? 15 : 5) * 1024 * 1024) {
      setErrorMsg(isImg ? 'Sube una imagen válida de máximo 15 MB.' : 'Sube una imagen o PDF válido de máximo 5 MB.')
      return
    }
    setUploadingSpei(true)
    setErrorMsg(null)
    try {
      const file = isImg ? await compressReceiptImageIfNeeded(raw) : raw
      if (file.size > 5 * 1024 * 1024) {
        setErrorMsg('El archivo es demasiado pesado incluso optimizado (máximo 5 MB).')
        return
      }
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
      const path = `spei-receipts/${appt.business_id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error: upErr } = await supabase.storage
        .from('elevate-media')
        .upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false })
      if (upErr) throw upErr
      const { data: pub } = supabase.storage.from('elevate-media').getPublicUrl(path)
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('attach_spei_receipt_by_token', {
        p_token: token,
        p_receipt_url: pub.publicUrl,
      })
      if (rpcErr || !rpcRes?.ok) throw new Error('No se pudo vincular el comprobante a tu cita.')
      setActionMsg('Comprobante enviado correctamente. El negocio lo validará en breve.')
      await loadAppointment()
    } catch (err: any) {
      reportPaymentError({
        stage: 'spei_receipt_attach',
        paymentMethod: 'spei_direct',
        amount: Number(appt.deposit_paid_amount || appt.total_price || 0),
        businessId: appt.business_id,
        businessName: appt.business_name,
        appointmentId: appt.id,
        errorMessage: err?.message || 'Error subiendo comprobante SPEI',
      })
      setErrorMsg(translateUserError(err?.message, 'No pudimos subir el comprobante.'))
    } finally {
      setUploadingSpei(false)
    }
  }

  const handleCopyClabe = async () => {
    if (!appt?.spei_clabe) return
    try {
      await navigator.clipboard.writeText(appt.spei_clabe)
      setCopiedClabe(true)
      setTimeout(() => setCopiedClabe(false), 2500)
    } catch {
      window.prompt('Copia la CLABE interbancaria:', appt.spei_clabe)
    }
  }

  const handleCopyConcept = async () => {
    const concept = [appt?.appointment_folio, (appt?.client_name || '').trim()]
      .filter(Boolean)
      .join(' ')
      .slice(0, 40)
    if (!concept) return
    try {
      await navigator.clipboard.writeText(concept)
      setCopiedConcept(true)
      setTimeout(() => setCopiedConcept(false), 2500)
    } catch {
      window.prompt('Copia el concepto de transferencia:', concept)
    }
  }

  const handleSelectFinalCash = async () => {
    if (!appt) return
    setFinalBusy(true)
    setErrorMsg(null)
    setActionMsg(null)
    try {
      const { data, error } = await supabase.rpc('submit_final_payment_by_token', {
        p_token: token,
        p_method: 'cash',
        p_receipt_url: null,
      })
      if (error || !data?.ok) throw new Error('No pudimos registrar tu preferencia de pago en efectivo.')
      setChangingFinalMethod(false)
      setFinalSpeiFile(null)
      setActionMsg(`Elegiste pagar $${Number(appt.remaining_balance).toLocaleString()} MXN en efectivo. ${appt.business_name} confirmará en cuanto reciba el pago.`)
      await loadAppointment(true)
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message, 'No pudimos actualizar tu método de pago.'))
    } finally {
      setFinalBusy(false)
    }
  }

  const handleSubmitFinalSpei = async () => {
    if (!appt || !finalSpeiFile) {
      setErrorMsg('Adjunta primero la captura o PDF de tu transferencia SPEI.')
      return
    }
    const isImg = finalSpeiFile.type.startsWith('image/')
    const isPdf = finalSpeiFile.type === 'application/pdf'
    if ((!isImg && !isPdf) || finalSpeiFile.size > (isImg ? 15 : 5) * 1024 * 1024) {
      setErrorMsg(isImg ? 'Sube una imagen válida de máximo 15 MB.' : 'Sube una imagen o PDF válido de máximo 5 MB.')
      return
    }
    setFinalBusy(true)
    setErrorMsg(null)
    setActionMsg(null)
    try {
      const uploadFile = isImg ? await compressReceiptImageIfNeeded(finalSpeiFile) : finalSpeiFile
      if (uploadFile.size > 5 * 1024 * 1024) {
        setErrorMsg('El archivo es demasiado pesado incluso optimizado (máximo 5 MB).')
        return
      }
      const ext = uploadFile.name.split('.').pop()?.toLowerCase() || 'jpg'
      const path = `spei-receipts/${appt.business_id}/final-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
      const { error: upErr } = await supabase.storage
        .from('elevate-media')
        .upload(path, uploadFile, { contentType: uploadFile.type || 'image/jpeg', upsert: false })
      if (upErr) throw upErr
      const { data: pub } = supabase.storage.from('elevate-media').getPublicUrl(path)
      const { data, error } = await supabase.rpc('submit_final_payment_by_token', {
        p_token: token,
        p_method: 'spei_direct',
        p_receipt_url: pub.publicUrl,
      })
      if (error || !data?.ok) throw new Error('No pudimos enviar tu comprobante final.')
      setFinalSpeiFile(null)
      setChangingFinalMethod(false)
      setActionMsg(`Comprobante enviado por $${Number(appt.remaining_balance).toLocaleString()} MXN. ${appt.business_name} lo confirmará en segundos.`)
      await loadAppointment(true)
    } catch (err: any) {
      reportPaymentError({
        stage: 'final_spei_receipt_submit',
        paymentMethod: 'spei_direct',
        amount: Number(appt.remaining_balance || 0),
        businessId: appt.business_id,
        businessName: appt.business_name,
        appointmentId: appt.id,
        errorMessage: err?.message || 'Error subiendo comprobante final SPEI',
      })
      setErrorMsg(translateUserError(err?.message, 'No pudimos subir tu comprobante de liquidación.'))
    } finally {
      setFinalBusy(false)
    }
  }

  const handleReschedule = async () => {
    if (!newDateStr || !newTime) return
    setSubmitting(true)
    setErrorMsg(null)
    setActionMsg(null)

    const { data, error } = await supabase.rpc('manage_appointment_by_token', {
      p_token: token,
      p_action: 'reschedule',
      p_new_date: newDateStr,
      p_new_time: newTime,
      p_reason: null,
    })

    setSubmitting(false)
    if (error || !data?.ok) {
      const errCode = data?.error || error?.message
      if (errCode === 'reschedule_window_expired' || errCode === 'window_expired') {
        setErrorMsg(`Faltan menos de ${appt?.cancellation_window_hours || 24} horas; ya no es posible cambiar el horario.`)
      } else if (errCode === 'slot_unavailable') {
        setErrorMsg('Ese horario acaba de ser ocupado. Elige otro horario disponible.')
      } else {
        setErrorMsg('No se pudo reprogramar la cita. Intenta otro horario.')
      }
      return
    }

    setActionMsg(`Tu cita se cambió al ${newDateStr} a las ${newTime} hrs conservando tu anticipo.`)
    setShowReschedule(false)
    setNewTime(null)
    await loadAppointment()
  }

  const handleCancel = async () => {
    setSubmitting(true)
    setErrorMsg(null)
    setActionMsg(null)

    const { data, error } = await supabase.rpc('manage_appointment_by_token', {
      p_token: token,
      p_action: 'cancel',
      p_new_date: null,
      p_new_time: null,
      p_reason: cancelReason.trim() || null,
    })

    setSubmitting(false)
    if (error || !data?.ok) {
      const errCode = data?.error || error?.message
      if (errCode === 'appointment_already_started') {
        setErrorMsg('La hora programada de la cita ya pasó.')
      } else {
        setErrorMsg('No fue posible cancelar la cita.')
      }
      return
    }

    if (data.late_cancel) {
      setActionMsg(`Tu cita fue cancelada y el espacio se liberó. Por política de menos de ${appt?.cancellation_window_hours || 24}h, el anticipo no es reembolsable.`)
    } else {
      setActionMsg('Tu cita fue cancelada correctamente y el espacio quedó libre.')
    }
    setShowCancelConfirm(false)
    await loadAppointment()
  }

  const canReschedule = appt ? (appt.can_reschedule !== undefined ? appt.can_reschedule : appt.can_self_manage) : false
  const canCancel = appt ? (appt.can_cancel !== undefined ? appt.can_cancel : appt.can_self_manage) : false
  const isLateWindow = Boolean(appt?.deposit_forfeited_on_late_cancel || (canCancel && !canReschedule))
  const depositAmountDisplay = Number(appt?.deposit_paid_amount || 0)

  return (
    <div className="min-h-screen pearl-bg flex flex-col pb-12">
      <header className="glass-header-light px-5 py-4 sticky top-0 z-30">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Volver"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-[#0A1628]/[0.06] active:scale-95 transition shrink-0 cursor-pointer touch-manipulation"
              >
                <ArrowLeft className="w-5 h-5 text-[#0A1628]" />
              </button>
            )}
            {appt?.business_logo_url ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <img src={appt.business_logo_url} alt={appt.business_name} className="w-9 h-9 rounded-xl object-cover bg-white border border-[#0A1628]/10 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#0A1628] truncate">{appt.business_name}</p>
                  <p className="text-[10px] font-semibold text-[#5C6D85] uppercase tracking-wider">Tu cita</p>
                </div>
              </div>
            ) : (
              <ElevateLogo variant="light" size="sm" showTagline tagline="TU CITA" />
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-2xl mx-auto w-full px-5 py-6 space-y-5">
        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center text-[#5C6D85]">
            <Loader2 className="w-7 h-7 animate-spin text-[#0A1628] mb-3" />
            <p className="text-xs font-semibold">Cargando detalles de tu cita...</p>
          </div>
        ) : !appt ? (
          <div className="glass-card-light rounded-3xl p-8 text-center space-y-3">
            <XCircle className="w-10 h-10 text-rose-500 mx-auto" />
            <h2 className="text-base font-bold text-[#0A1628]">Enlace no disponible</h2>
            <p className="text-xs text-[#5C6D85]">{errorMsg || 'No encontramos una cita asociada a este enlace.'}</p>
            <a href="/" className="inline-block btn-cta px-6 py-3 rounded-xl text-xs">
              Ir al inicio
            </a>
          </div>
        ) : (
          <>
            {actionMsg && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                <span>{actionMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="glass-card-light rounded-3xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
                <div className="flex items-center gap-3 min-w-0">
                  {appt.business_logo_url && (
                    <img src={appt.business_logo_url} alt={appt.business_name} className="w-12 h-12 rounded-2xl object-cover bg-white border border-[#0A1628]/10 shrink-0 shadow-sm" />
                  )}
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-[#5C6D85] uppercase tracking-wider">Negocio</p>
                    <h1 className="text-lg font-bold text-[#0A1628] break-words">{appt.business_name}</h1>
                    <p className="text-xs font-semibold text-[#9E7312] mt-0.5 truncate">{appt.service_name}</p>
                    {(appt.appointment_folio || appt.client_folio) && (
                      <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                        {appt.appointment_folio && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#0A1628] text-[#F4D584]">
                            Folio {appt.appointment_folio}
                          </span>
                        )}
                        {appt.client_folio && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#D8B25A]/15 text-[#9E7312] border border-[#D8B25A]/35">
                            Cliente {appt.client_folio}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex flex-row sm:flex-col items-center sm:items-end justify-between sm:justify-start gap-1.5 shrink-0">
                  <span className={`px-3 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap ${
                    appt.status === 'confirmada' && appt.payment_status === 'pending_spei'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : appt.status === 'confirmada'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : appt.status === 'cancelada' || appt.status === 'no_show'
                          ? 'bg-rose-50 text-rose-600 border-rose-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}>
                    {appt.status === 'confirmada' && appt.payment_status === 'pending_spei'
                      ? 'Apartada · SPEI pendiente'
                      : (APPT_STATUS_LABELS[appt.status] || appt.status)}
                  </span>
                  <span className="text-[11px] font-medium text-[#5C6D85] whitespace-nowrap">
                    {appt.status === 'cancelada' || appt.status === 'no_show'
                      ? 'Espacio liberado'
                      : (PAY_STATUS_LABELS[appt.payment_status] || 'Confirmado')}
                  </span>
                </div>
              </div>

              <div className="h-px bg-[#0A1628]/8" />

              <div className="grid grid-cols-2 gap-3 text-xs text-[#132238]">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#C89624]" />
                  <span className="font-semibold">{appt.appointment_date}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#C89624]" />
                  <span className="font-semibold">{appt.time_slot} hrs</span>
                </div>
                <div className="flex items-center gap-2 col-span-2">
                  <User className="w-4 h-4 text-[#C89624]" />
                  <span>Atiende: <strong>{appt.specialist_name}</strong></span>
                </div>
                <div className="flex items-start justify-between gap-2 col-span-2 flex-wrap">
                  <div className="flex items-start gap-2 min-w-0">
                    <MapPin className="w-4 h-4 text-[#C89624] shrink-0 mt-0.5" />
                    <span className="leading-snug">{appt.business_address}{appt.business_city && !appt.business_address?.toLowerCase().includes(appt.business_city.toLowerCase()) ? ` · ${appt.business_city}` : ''}</span>
                  </div>
                  <DirectionsButton
                    destination={{
                      name: appt.business_name,
                      address: appt.business_address,
                      city: appt.business_city,
                      latitude: appt.business_latitude,
                      longitude: appt.business_longitude,
                      mapsUrl: appt.business_maps_url,
                    }}
                    label="Cómo llegar"
                    className="px-2.5 py-1.5 rounded-lg bg-[#0A1628] text-[#F4D584] text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  />
                </div>
              </div>

              {appt.status === 'confirmada' && (
                <div className="space-y-2.5 pt-1">
                  <IOSPushGuide
                    variant="post-booking"
                    businessName={appt.business_name}
                    cancelWindowHours={appt.cancellation_window_hours}
                    userId={manageUserId}
                    busy={iosPushBusy}
                    onRequestGoogleLogin={() => {
                      supabase.auth.signInWithOAuth({
                        provider: 'google',
                        options: { redirectTo: window.location.href },
                      })
                    }}
                    onEnablePush={async () => {
                      setIosPushBusy(true)
                      const res = await subscribeClientWebPush(manageUserId)
                      setIosPushBusy(false)
                      setActionMsg(res.message)
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => downloadAppointmentICS({
                      businessName: appt.business_name,
                      serviceName: appt.service_name,
                      specialistName: appt.specialist_name,
                      dateStr: appt.appointment_date,
                      timeSlot: appt.time_slot,
                      durationMinutes: appt.duration_minutes,
                      address: appt.business_address,
                      city: appt.business_city,
                      manageUrl: window.location.href,
                    })}
                    className="w-full py-2.5 px-3 rounded-xl border border-[#0A1628]/15 bg-white hover:bg-[#0A1628]/[0.03] text-[#0A1628] text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <Calendar className="w-4 h-4 text-[#C89624]" />
                    <span>Agregar a mi Calendario (Apple / Google)</span>
                  </button>
                </div>
              )}

              {appt.status === 'confirmada' && appt.payment_status === 'pending_spei' && (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-amber-900">
                      {appt.spei_receipt_url
                        ? 'Comprobante enviado · Esperando confirmación del negocio'
                        : `Transfiere $${depositAmountDisplay.toLocaleString()} MXN y sube tu captura`}
                    </p>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shrink-0">
                      {appt.spei_receipt_url ? 'En validación' : `${appt.spei_hold_minutes || 60} min margen`}
                    </span>
                  </div>

                  {appt.spei_clabe && (
                    <div className="bg-white/90 border border-amber-200 rounded-xl p-3 space-y-1.5 text-xs">
                      <div className="flex justify-between">
                        <span className="text-[#5C6D85]">Banco</span>
                        <span className="font-semibold text-[#0A1628]">{appt.spei_bank_name || 'Por confirmar'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#5C6D85]">Beneficiario</span>
                        <span className="font-semibold text-[#0A1628]">{appt.spei_beneficiary || appt.business_name}</span>
                      </div>
                      <div className="flex justify-between items-center gap-2 pt-1 border-t border-amber-200/70">
                        <div className="min-w-0">
                          <span className="text-[10px] text-[#5C6D85] block">CLABE interbancaria</span>
                          <span className="font-mono font-bold text-[#0A1628] tracking-wider break-all">{appt.spei_clabe}</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleCopyClabe}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0A1628] text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedClabe ? 'Copiada' : 'Copiar'}</span>
                        </button>
                      </div>
                      <div className="bg-amber-50/90 border border-amber-200/90 rounded-lg p-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[10px] font-bold text-amber-900 uppercase tracking-wider block">
                            Concepto de transferencia
                          </span>
                          <span className="font-bold text-xs text-[#0A1628] break-words block">
                            {[appt.appointment_folio, (appt.client_name || '').trim()].filter(Boolean).join(' ').slice(0, 40)}
                          </span>
                          <span className="text-[10px] text-[#5C6D85] block">Pon este folio y tu nombre en el concepto de tu banco.</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleCopyConcept}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0A1628] text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedConcept ? 'Copiado' : 'Copiar'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <label className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-white border border-amber-300 text-xs font-semibold text-[#0A1628] cursor-pointer hover:border-amber-400 transition">
                    {uploadingSpei ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4 text-[#C89624]" />}
                    <span>{uploadingSpei ? 'Subiendo...' : (appt.spei_receipt_url ? 'Reemplazar comprobante' : 'Subir captura o PDF del pago')}</span>
                    <input type="file" accept="image/*,.pdf" onChange={handleUploadSpeiReceipt} className="hidden" />
                  </label>
                </div>
              )}

              {appt.status === 'en_curso' && (
                Number(appt.remaining_balance) <= 0 ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div>
                      <p className="font-bold">Servicio 100% liquidado (${Number(appt.total_price).toLocaleString()} MXN)</p>
                      <p className="text-emerald-800 mt-0.5">No tienes saldo pendiente al finalizar tu sesión. ¡Disfruta tu visita!</p>
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-gradient-to-br from-[#0A1628]/[0.04] to-amber-50/70 border border-[#C89624]/40 space-y-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-bold text-[#9E7312] uppercase tracking-wider">
                          {appt.final_payment_status === 'requested'
                            ? 'Solicitud de cierre de sesión'
                            : 'Liquidación de saldo restante'}
                        </p>
                        <h3 className="text-base font-bold text-[#0A1628] tabular-nums mt-0.5">
                          Restan ${Number(appt.remaining_balance).toLocaleString()} MXN por pagar
                        </h3>
                        <p className="text-[11px] text-[#5C6D85] tabular-nums">
                          Total ${Number(appt.total_price).toLocaleString()} · Ya abonaste ${depositAmountDisplay.toLocaleString()} MXN
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#0A1628] text-[#F4D584] shrink-0">
                        En atención
                      </span>
                    </div>

                    {appt.final_payment_status === 'cash_selected' && !changingFinalMethod ? (
                      <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 space-y-2 text-xs text-sky-900">
                        <p className="font-bold flex items-center gap-1.5">
                          <Banknote className="w-4 h-4 text-sky-700" />
                          <span>Elegiste pagar ${Number(appt.remaining_balance).toLocaleString()} MXN en efectivo</span>
                        </p>
                        <p>{appt.business_name} confirmará en la app en cuanto reciba el efectivo para cerrar tu cita.</p>
                        <button
                          type="button"
                          onClick={() => { setChangingFinalMethod(true); setFinalMethodTab('spei_direct') }}
                          className="text-[11px] font-bold text-[#0A1628] underline cursor-pointer"
                        >
                          Prefiero pagar por transferencia SPEI
                        </button>
                      </div>
                    ) : appt.final_payment_status === 'spei_submitted' && !changingFinalMethod ? (
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2 text-xs text-amber-900">
                        <p className="font-bold flex items-center gap-1.5">
                          <Landmark className="w-4 h-4 text-amber-700" />
                          <span>Comprobante SPEI de ${Number(appt.remaining_balance).toLocaleString()} MXN enviado</span>
                        </p>
                        <p>Esperando a que {appt.business_name} toque Listo para confirmar y finalizar tu sesión.</p>
                        <button
                          type="button"
                          onClick={() => { setChangingFinalMethod(true); setFinalMethodTab('spei_direct') }}
                          className="text-[11px] font-bold text-[#0A1628] underline cursor-pointer"
                        >
                          Reemplazar captura o cambiar a efectivo
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setFinalMethodTab('spei_direct')}
                            className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                              finalMethodTab === 'spei_direct'
                                ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628]'
                                : 'bg-white text-[#0A1628] border-[#0A1628]/12'
                            }`}
                          >
                            <Landmark className="w-3.5 h-3.5" />
                            <span>Transferencia SPEI</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setFinalMethodTab('cash')}
                            className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                              finalMethodTab === 'cash'
                                ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628]'
                                : 'bg-white text-[#0A1628] border-[#0A1628]/12'
                            }`}
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            <span>Efectivo</span>
                          </button>
                        </div>

                        {finalMethodTab === 'cash' ? (
                          <div className="bg-sky-50/85 border border-sky-200 rounded-xl p-3.5 space-y-2.5">
                            <p className="text-xs font-bold text-sky-950 flex items-center gap-1.5">
                              <Banknote className="w-4 h-4 text-sky-700 shrink-0" />
                              <span>Pago en efectivo directo en el negocio</span>
                            </p>
                            <p className="text-xs text-sky-900 leading-snug">
                              Entrega <strong className="text-[#0A1628]">${Number(appt.remaining_balance).toLocaleString()} MXN</strong> en efectivo directamente a tu especialista. El negocio confirmará el cobro y cerrará tu sesión desde su panel en cuanto reciba el dinero.
                            </p>
                            <button
                              type="button"
                              disabled={finalBusy}
                              onClick={handleSelectFinalCash}
                              className="w-full py-2.5 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                            >
                              {finalBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                              <span>Confirmar pago en efectivo</span>
                            </button>
                            {changingFinalMethod && (
                              <button
                                type="button"
                                onClick={() => setChangingFinalMethod(false)}
                                className="w-full text-[11px] font-semibold text-[#5C6D85] underline cursor-pointer"
                              >
                                Cancelar cambio
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="bg-white/85 border border-[#0A1628]/10 rounded-xl p-3.5 space-y-3">
                            {appt.spei_clabe && (
                              <div className="space-y-1.5 text-xs bg-[#0A1628]/[0.03] rounded-xl p-3 border border-[#0A1628]/8">
                                <div className="flex justify-between">
                                  <span className="text-[#5C6D85]">Banco</span>
                                  <span className="font-semibold text-[#0A1628]">{appt.spei_bank_name || 'Por confirmar'}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-[#5C6D85]">Beneficiario</span>
                                  <span className="font-semibold text-[#0A1628]">{appt.spei_beneficiary || appt.business_name}</span>
                                </div>
                                <div className="flex justify-between items-center gap-2 pt-1 border-t border-[#0A1628]/8">
                                  <div className="min-w-0">
                                    <span className="text-[10px] text-[#5C6D85] block">CLABE</span>
                                    <span className="font-mono font-bold text-[#0A1628] break-all">{appt.spei_clabe}</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={handleCopyClabe}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#0A1628] text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                                  >
                                    <Copy className="w-3 h-3" />
                                    <span>{copiedClabe ? 'Copiada' : 'Copiar'}</span>
                                  </button>
                                </div>
                                <div className="bg-amber-50/90 border border-amber-200/90 rounded-lg p-2.5 flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <span className="text-[10px] font-bold text-amber-900 uppercase tracking-wider block">
                                      Concepto de transferencia
                                    </span>
                                    <span className="font-bold text-xs text-[#0A1628] break-words block">
                                      {[appt.appointment_folio, (appt.client_name || '').trim()].filter(Boolean).join(' ').slice(0, 40)}
                                    </span>
                                    <span className="text-[10px] text-[#5C6D85] block">Pon este folio y tu nombre en el concepto de tu banco.</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={handleCopyConcept}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#0A1628] text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                                  >
                                    <Copy className="w-3 h-3" />
                                    <span>{copiedConcept ? 'Copiado' : 'Copiar'}</span>
                                  </button>
                                </div>
                                <div className="flex justify-between pt-1 border-t border-[#0A1628]/8 font-bold text-[#9E7312] tabular-nums">
                                  <span>Monto a transferir</span>
                                  <span>${Number(appt.remaining_balance).toLocaleString()} MXN</span>
                                </div>
                              </div>
                            )}

                            <label className="flex items-center justify-center gap-2 w-full py-2.5 px-3 rounded-xl border-2 border-dashed border-[#0A1628]/20 bg-white cursor-pointer text-xs font-semibold text-[#0A1628]">
                              <Upload className="w-4 h-4 text-[#C89624]" />
                              <span className="truncate">{finalSpeiFile ? finalSpeiFile.name : 'Adjuntar captura o PDF de la transferencia'}</span>
                              <input
                                id="b2c-final-spei-receipt"
                                name="final_spei_receipt"
                                type="file"
                                accept="image/*,.pdf"
                                onChange={async e => {
                                  const raw = e.target.files?.[0] || null
                                  if (!raw) {
                                    setFinalSpeiFile(null)
                                    return
                                  }
                                  const isImg = raw.type.startsWith('image/')
                                  const isPdf = raw.type === 'application/pdf'
                                  if ((!isImg && !isPdf) || raw.size > (isImg ? 15 : 5) * 1024 * 1024) {
                                    setErrorMsg(isImg ? 'Sube una imagen válida de máximo 15 MB.' : 'Sube una imagen o PDF válido de máximo 5 MB.')
                                    e.target.value = ''
                                    return
                                  }
                                  const processed = isImg ? await compressReceiptImageIfNeeded(raw) : raw
                                  if (processed.size > 5 * 1024 * 1024) {
                                    setErrorMsg('El archivo es demasiado pesado incluso optimizado (máximo 5 MB).')
                                    e.target.value = ''
                                    return
                                  }
                                  setErrorMsg(null)
                                  setFinalSpeiFile(processed)
                                }}
                                className="hidden"
                              />
                            </label>

                            {finalSpeiPreview && (
                              <img src={finalSpeiPreview} alt="Vista previa" className="w-full max-h-40 object-contain rounded-xl border border-[#0A1628]/10 bg-slate-50" />
                            )}

                            <button
                              type="button"
                              disabled={finalBusy || !finalSpeiFile}
                              onClick={handleSubmitFinalSpei}
                              className="btn-cta w-full py-3 rounded-xl text-xs flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                            >
                              {finalBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                              <span>Enviar comprobante SPEI (${Number(appt.remaining_balance).toLocaleString()} MXN)</span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              )}

              {appt.status === 'completada' && (
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1 tabular-nums">
                  <p className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Sesión completada y 100% liquidada</span>
                  </p>
                  {Number(appt.final_amount_paid || 0) > 0 && (
                    <p>
                      Liquidación final: <strong>${Number(appt.final_amount_paid).toLocaleString()} MXN</strong> (
                      {appt.final_payment_method === 'spei_direct' ? 'Transferencia SPEI' : 'Efectivo'}).
                    </p>
                  )}
                </div>
              )}

              {/* Calificación y Reseña Post-Servicio (disponible en toda cita completada; desvío Google Reviews en Plan Pro) */}
              {appt.status === 'completada' && (() => {
                const done = reviewSubmitted || (appt.existing_review
                  ? {
                      rating: appt.existing_review.rating,
                      routedToGoogle: appt.existing_review.routed_to_google,
                      photoUrl: appt.existing_review.photo_url || null,
                      googleUrl: appt.reputation_shield_enabled && appt.existing_review.rating >= 4
                        ? appt.google_reviews_url
                        : null,
                    }
                  : null)

                if (done) {
                  const isHigh = done.rating >= 4
                  return (
                    <div className={`p-4 rounded-2xl border text-xs space-y-2.5 ${
                      isHigh
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}>
                      <p className="font-bold flex items-center gap-1.5">
                        <CheckCircle2 className={`w-4 h-4 shrink-0 ${isHigh ? 'text-emerald-600' : 'text-amber-600'}`} />
                        <span>¡Gracias por tu calificación ({done.rating}/5★)!</span>
                      </p>
                      {isHigh ? (
                        done.googleUrl ? (
                          <div className="space-y-2">
                            <p>Tu opinión nos ayuda muchísimo. ¿Nos apoyas compartiendo tu reseña en Google?</p>
                            <a
                              href={done.googleUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full py-2.5 px-4 rounded-xl bg-[#0A1628] text-[#F4D584] font-bold flex items-center justify-center gap-2 hover:opacity-95 transition"
                            >
                              <Star className="w-4 h-4 fill-[#F4D584]" />
                              <span>Dejar reseña en Google Reviews</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        ) : (
                          <p>Nos alegra muchísimo que hayas disfrutado tu experiencia en {appt.business_name}.</p>
                        )
                      ) : (
                        <p>
                          Lamentamos que tu experiencia no haya sido perfecta. Tu comentario fue enviado a la gerencia de <strong>{appt.business_name}</strong> para darte seguimiento personal.
                        </p>
                      )}
                      {done.photoUrl && (
                        <div className="pt-1 flex items-center gap-3">
                          <img
                            src={done.photoUrl}
                            alt="Tu foto de muestra enviada"
                            className="w-16 h-16 rounded-xl object-cover border border-black/10 shrink-0"
                          />
                          <p className="text-[11px] font-semibold opacity-90">
                            Tu foto de muestra ya se compartió con tu reseña.
                          </p>
                        </div>
                      )}
                      {appt.existing_review?.business_reply && (
                        <div className="mt-2 pt-2 border-t border-black/10 space-y-0.5">
                          <p className="font-bold text-[11px]">Respuesta de {appt.business_name}:</p>
                          <p className="text-[11px] opacity-90">{appt.existing_review.business_reply}</p>
                        </div>
                      )}
                    </div>
                  )
                }

                return (
                  <div className="p-4 rounded-2xl bg-[#0A1628]/[0.03] border border-[#0A1628]/12 space-y-3">
                    <div className="text-center">
                      <p className="text-xs font-bold text-[#0A1628]">¿Cómo estuvo tu atención en {appt.business_name}?</p>
                      <p className="text-[11px] text-[#5C6D85] mt-0.5">Tu opinión toma solo 5 segundos</p>
                    </div>
                    <div className="flex items-center justify-center gap-2">
                      {[1, 2, 3, 4, 5].map(n => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => { setReviewRating(n); setReviewError(null) }}
                          className="p-1.5 rounded-xl hover:bg-[#D8B25A]/15 transition cursor-pointer"
                          aria-label={`${n} estrellas`}
                        >
                          <Star
                            className={`w-7 h-7 transition ${
                              n <= reviewRating
                                ? 'text-[#D8B25A] fill-[#D8B25A] scale-105'
                                : 'text-[#CBD5E1]'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                    {reviewRating > 0 && (
                      <>
                        <textarea
                          rows={2}
                          value={reviewComment}
                          onChange={e => setReviewComment(e.target.value)}
                          placeholder={reviewRating <= 3 ? 'Cuéntanos qué podemos mejorar (mensaje privado para gerencia)...' : 'Comentario opcional...'}
                          className="w-full rounded-xl border border-[#0A1628]/15 bg-white px-3 py-2 text-xs text-[#0A1628]"
                        />

                        {/* Foto de muestra opcional de cómo quedó el servicio */}
                        <div className="rounded-xl bg-white/80 border border-[#0A1628]/10 p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-bold text-[#0A1628] flex items-center gap-1.5">
                              <ImagePlus className="w-3.5 h-3.5 text-[#C89624]" />
                              <span>Foto de muestra de cómo quedó (opcional)</span>
                            </p>
                          </div>
                          {reviewPhotoPreview && reviewPhotoFile ? (
                            <div className="flex items-center gap-3 bg-[#0A1628]/[0.03] rounded-xl p-2 border border-[#0A1628]/10">
                              <img
                                src={reviewPhotoPreview}
                                alt="Vista previa de muestra"
                                className="w-20 h-20 rounded-xl object-cover shrink-0 border border-[#0A1628]/10"
                              />
                              <div className="min-w-0 flex-1 space-y-1">
                                <p className="text-[11px] font-bold text-[#0A1628] truncate">{reviewPhotoFile.name}</p>
                                <p className="text-[10px] text-emerald-700 font-semibold">
                                  Foto lista para mostrarse con tu reseña
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setReviewPhotoFile(null)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-bold cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                  <span>Quitar</span>
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2">
                              <label className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-dashed border-[#0A1628]/20 bg-white hover:border-[#0A1628]/40 text-[11px] font-semibold text-[#0A1628] cursor-pointer transition">
                                <Camera className="w-3.5 h-3.5 text-[#C89624]" />
                                <span>Tomar foto</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  capture="environment"
                                  className="hidden"
                                  onChange={async e => {
                                    const raw = e.target.files?.[0] || null
                                    e.target.value = ''
                                    if (!raw) return
                                    if (!raw.type.startsWith('image/') || raw.size > 15 * 1024 * 1024) {
                                      setReviewError('Selecciona una imagen válida de máximo 15 MB.')
                                      return
                                    }
                                    const processed = await compressReceiptImageIfNeeded(raw)
                                    if (processed.size > 5 * 1024 * 1024) {
                                      setReviewError('La imagen es demasiado pesada incluso optimizada (máximo 5 MB).')
                                      return
                                    }
                                    setReviewError(null)
                                    setReviewPhotoFile(processed)
                                  }}
                                />
                              </label>
                              <label className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-dashed border-[#0A1628]/20 bg-white hover:border-[#0A1628]/40 text-[11px] font-semibold text-[#0A1628] cursor-pointer transition">
                                <Upload className="w-3.5 h-3.5 text-[#C89624]" />
                                <span>Subir de galería</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={async e => {
                                    const raw = e.target.files?.[0] || null
                                    e.target.value = ''
                                    if (!raw) return
                                    if (!raw.type.startsWith('image/') || raw.size > 15 * 1024 * 1024) {
                                      setReviewError('Selecciona una imagen válida de máximo 15 MB.')
                                      return
                                    }
                                    const processed = await compressReceiptImageIfNeeded(raw)
                                    if (processed.size > 5 * 1024 * 1024) {
                                      setReviewError('La imagen es demasiado pesada incluso optimizada (máximo 5 MB).')
                                      return
                                    }
                                    setReviewError(null)
                                    setReviewPhotoFile(processed)
                                  }}
                                />
                              </label>
                            </div>
                          )}
                          <p className="text-[10px] text-[#5C6D85]">
                            Si lo deseas, comparte cómo te quedó. También puedes enviar solo tu calificación o comentario.
                          </p>
                        </div>

                        {reviewError && <p className="text-[11px] text-rose-600 font-medium">{reviewError}</p>}
                        <button
                          type="button"
                          disabled={reviewSubmitting}
                          onClick={async () => {
                            setReviewSubmitting(true)
                            setReviewError(null)
                            let uploadedPhotoUrl: string | null = null
                            if (reviewPhotoFile) {
                              const extRaw = reviewPhotoFile.name.split('.').pop()?.toLowerCase() || 'jpg'
                              const safeExt = ['jpg', 'jpeg', 'png', 'webp'].includes(extRaw) ? extRaw : 'jpg'
                              const path = `review-photos/${appt.business_id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeExt}`
                              const { error: upErr } = await supabase.storage
                                .from('elevate-media')
                                .upload(path, reviewPhotoFile, { contentType: reviewPhotoFile.type || 'image/jpeg', upsert: false })
                              if (upErr) {
                                setReviewSubmitting(false)
                                setReviewError('No pudimos subir tu foto de muestra. Intenta de nuevo o envía tu reseña sin foto.')
                                return
                              }
                              const { data: pub } = supabase.storage.from('elevate-media').getPublicUrl(path)
                              uploadedPhotoUrl = pub.publicUrl
                            }
                            const { data, error } = await supabase.rpc('submit_appointment_review', {
                              p_token: appt.manage_token,
                              p_rating: reviewRating,
                              p_comment: reviewComment.trim() || null,
                              p_photo_url: uploadedPhotoUrl,
                            })
                            setReviewSubmitting(false)
                            if (error || !data?.ok) {
                              setReviewError(translateUserError(data?.error || error?.message, 'No pudimos guardar tu calificación.'))
                              return
                            }
                            setReviewSubmitted({
                              rating: reviewRating,
                              routedToGoogle: Boolean(data.routed_to_google),
                              googleUrl: data.google_reviews_url || null,
                              photoUrl: (data.photo_url as string) || uploadedPhotoUrl,
                            })
                          }}
                          className="w-full py-2.5 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {reviewSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                          <span>{reviewSubmitting ? 'Enviando...' : 'Enviar calificación'}</span>
                        </button>
                      </>
                    )}
                  </div>
                )
              })()}

              <div className="bg-[#0A1628]/[0.03] rounded-2xl p-3.5 space-y-1.5 text-xs border border-[#0A1628]/8 tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#5C6D85]">Precio del servicio</span>
                  <span className="font-bold text-[#0A1628]">${Number(appt.total_price).toLocaleString()} MXN</span>
                </div>
                {depositAmountDisplay > 0 && (
                  <>
                    <div className={`flex justify-between ${appt.status === 'cancelada' || appt.status === 'no_show' ? 'text-[#5C6D85]' : 'text-emerald-700'}`}>
                      <span>{appt.status === 'cancelada' || appt.status === 'no_show' ? 'Anticipo registrado' : 'Anticipo / abono'}</span>
                      <span className="font-bold">${depositAmountDisplay.toLocaleString()} MXN</span>
                    </div>
                    {Number(appt.service_fee_amount || 0) > 0 && (
                      <div className="flex justify-between text-[#5C6D85]">
                        <span>Tarifa de reservación</span>
                        <span className="font-semibold">${Number(appt.service_fee_amount).toLocaleString()} MXN</span>
                      </div>
                    )}
                    {appt.status !== 'cancelada' && appt.status !== 'no_show' && (
                      <div className="flex justify-between text-[#0A1628] pt-1 border-t border-[#0A1628]/8">
                        <span>Saldo pendiente al asistir</span>
                        <span className="font-bold">${Number(appt.remaining_balance).toLocaleString()} MXN</span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {appt.status === 'confirmada' && (
              canReschedule ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => { setShowReschedule(v => !v); setShowCancelConfirm(false) }}
                      className="btn-cta py-3.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Calendar className="w-4 h-4" />
                      <span>Cambiar horario</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowCancelConfirm(v => !v); setShowReschedule(false) }}
                      className="py-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 font-bold text-xs hover:bg-rose-100 transition flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Cancelar cita</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-center text-[#5C6D85]">
                    Con más de {appt.cancellation_window_hours}h de anticipación puedes cambiar tu horario sin costo o cancelar tu cita.
                  </p>
                </div>
              ) : canCancel ? (
                <div className="space-y-3">
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2 text-center">
                    <p className="text-xs font-bold text-amber-900 flex items-center justify-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Faltan menos de {appt.cancellation_window_hours} horas; ya no es posible reagendar</span>
                    </p>
                    <p className="text-[11px] text-amber-800">
                      Si no podrás asistir, puedes cancelar para liberar el horario. Por política de última hora, el anticipo no es reembolsable.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled
                      className="py-3.5 rounded-xl border border-slate-200 bg-slate-100 text-slate-400 font-bold text-xs flex items-center justify-center gap-2 cursor-not-allowed"
                    >
                      <Calendar className="w-4 h-4" />
                      <span>Cambio bloqueado (&lt;{appt.cancellation_window_hours}h)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { setShowCancelConfirm(v => !v); setShowReschedule(false) }}
                      className="py-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 font-bold text-xs hover:bg-rose-100 transition flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Cancelar cita</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2 text-center">
                  <p className="text-xs font-semibold text-amber-900">
                    La hora programada de esta cita ya pasó. Si necesitas otro espacio, agenda una nueva cita dentro de la app.
                  </p>
                </div>
              )
            )}

            {showReschedule && canReschedule && (
              <div ref={rescheduleSectionRef} className="glass-card-light rounded-3xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-[#0A1628]">Elige nueva fecha y hora</h3>
                <BookingCalendar
                  selectedDateStr={newDateStr}
                  onSelectDate={(ds) => { setNewDateStr(ds); setNewTime(null) }}
                  workingHours={appt.working_hours}
                  maxAdvanceBookingDays={30}
                />

                {availLoading ? (
                  <div className="py-6 flex justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[#0A1628]" />
                  </div>
                ) : isClosedDay || availableCount === 0 ? (
                  <p className="text-xs text-center text-[#5C6D85] py-3">
                    No hay espacios disponibles en esta fecha. Prueba otro día.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-4 gap-2">
                      {timeSlots.map(s => (
                        <button
                          key={s.time}
                          disabled={!s.available}
                          onClick={() => s.available && setNewTime(s.time)}
                          className={`py-2 px-1 rounded-xl text-xs font-semibold border flex flex-col items-center tabular-nums ${
                            !s.available
                              ? 'bg-slate-100 text-slate-300 border-transparent line-through cursor-not-allowed'
                              : newTime === s.time
                                ? 'bg-[#0A1628] text-white border-[#0A1628] cursor-pointer'
                                : 'bg-white/80 text-[#0A1628] border-[#0A1628]/10 cursor-pointer'
                          }`}
                        >
                          <span>{s.time}</span>
                          {!s.available && s.reason && (
                            <span className="text-[8px] font-medium no-underline uppercase opacity-80">
                              {s.reason === 'sin_tiempo'
                                ? 'No cabe'
                                : s.reason === 'bloqueado'
                                  ? 'Bloq.'
                                  : s.reason === 'ocupado'
                                    ? 'Ocup.'
                                    : 'Pas.'}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                    {timeSlots.some(s => s.reason === 'sin_tiempo') && (() => {
                      const mins = Math.max(15, appt.duration_minutes || 45)
                      const h = Math.floor(mins / 60)
                      const m = mins % 60
                      const durLabel = h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${mins} min`
                      return (
                        <p className="text-[11px] text-[#5C6D85] text-center leading-snug px-1">
                          Tu servicio dura <strong className="text-[#0A1628]">{durLabel}</strong>: los horarios «No cabe» terminarían después de un horario ocupado o bloqueado.
                        </p>
                      )
                    })()}
                  </div>
                )}

                <button
                  type="button"
                  disabled={!newTime || submitting}
                  onClick={handleReschedule}
                  className="btn-cta w-full py-3.5 rounded-xl text-xs flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  <span>Confirmar nuevo horario</span>
                </button>
              </div>
            )}

            {showCancelConfirm && canCancel && !isLateWindow && (
              <div ref={cancelSectionRef} className="glass-card-light rounded-3xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#0A1628]">¿Deseas cambiar de horario o cancelar?</h3>
                <p className="text-xs text-[#5C6D85]">
                  Tienes más de {appt.cancellation_window_hours}h de anticipación. Puedes cambiar tu fecha conservando tu lugar o cancelar sin penalización.
                </p>

                <button
                  type="button"
                  onClick={() => { setShowCancelConfirm(false); setShowReschedule(true) }}
                  className="w-full p-3.5 rounded-2xl bg-[#0A1628] text-white text-left flex items-center gap-3 cursor-pointer"
                >
                  <Calendar className="w-5 h-5 text-[#F4D584] shrink-0" />
                  <div>
                    <p className="text-xs font-bold">Cambiar horario</p>
                    <p className="text-[11px] opacity-85">
                      {depositAmountDisplay > 0
                        ? `Conserva tu anticipo de $${depositAmountDisplay.toLocaleString()} MXN eligiendo otra fecha.`
                        : 'Elige una nueva fecha y hora sin costo.'}
                    </p>
                  </div>
                </button>

                <input
                  type="text"
                  placeholder="Motivo de cancelación (opcional)"
                  value={cancelReason}
                  onChange={e => setCancelReason(e.target.value)}
                  className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-xs text-[#0A1628] outline-none"
                />

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCancel}
                    className="flex-1 py-3 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 transition cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? 'Cancelando...' : 'Sí, cancelar cita'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCancelConfirm(false)}
                    className="px-4 py-3 rounded-xl bg-[#0A1628]/[0.06] text-[#0A1628] text-xs font-semibold cursor-pointer"
                  >
                    Volver
                  </button>
                </div>
              </div>
            )}

            {showCancelConfirm && canCancel && isLateWindow && (
              <div ref={cancelSectionRef} className="glass-card-light border-rose-200 rounded-3xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-rose-600">Aviso: anticipo no reembolsable</h3>
                <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3 font-medium flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Ya se superó el plazo límite de {appt.cancellation_window_hours}h para cambios. Si cancelas ahora, tu espacio quedará libre y <strong>el anticipo no es reembolsable</strong>.
                  </span>
                </p>
                <input
                  type="text"
                  placeholder="Motivo (opcional)"
                  value={cancelReason}
                  onChange={e => setCancelReason(e.target.value)}
                  className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-xs text-[#0A1628] outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleCancel}
                    className="flex-1 py-3 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 transition cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? 'Cancelando...' : 'Aceptar y cancelar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCancelConfirm(false)}
                    className="px-4 py-3 rounded-xl bg-[#0A1628]/[0.06] text-[#0A1628] text-xs font-semibold cursor-pointer"
                  >
                    Volver
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        <footer className="text-center pt-3 text-[11px] text-[#7D8DA3] flex items-center justify-center gap-2 flex-wrap">
          <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline hover:text-[#0A1628]">
            Aviso de Privacidad
          </a>
          <span>·</span>
          <a href="/terminos" target="_blank" rel="noopener noreferrer" className="underline hover:text-[#0A1628]">
            Términos de Uso
          </a>
        </footer>
      </main>
    </div>
  )
}
