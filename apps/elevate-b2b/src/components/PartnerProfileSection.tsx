import React, { useState, useEffect } from 'react'
import {
  User, Landmark, ShieldCheck, Bell, BellOff, Download, Check, Loader2, Save, Clock, AlertTriangle, Mail, Star, ExternalLink, Copy, Hash
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { IOSPushGuide } from './IOSPushGuide'
import { useIOSInstallState } from '../hooks/useIOSInstallState'
import {
  getBusinessPushStatus,
  subscribeBusinessWebPush,
  unsubscribeBusinessWebPush,
  B2B_PUSH_PREF_EVENT,
  type BusinessPushStatus,
} from '../lib/pushSubscription'
import type { BusinessConfig } from '../hooks/useBusinessConfig'
import type { VerticalPersonality } from '../data/verticalPersonalities'

interface PartnerProfileSectionProps {
  partnerName: string
  business: BusinessConfig | null
  personality: VerticalPersonality
  saving: boolean
  configError?: string | null
  isDemoMode?: boolean
  onSaveBankAndSpei: (payload: {
    speiEnabled: boolean
    speiBankName: string
    speiBeneficiary: string
    speiClabe: string
    cardEnabled?: boolean
    speiHoldMinutes?: number
  }) => Promise<boolean>
  onSaveBookingRules: (rules: {
    minAdvanceBookingHours: number
    maxAdvanceBookingDays: number
    noshowGraceMinutes: number
  }) => Promise<boolean>
  onSaveGoogleReviewsUrl?: (url: string) => Promise<boolean>
}

const MEXICAN_BANKS: Array<{ name: string; clabeCode?: string }> = [
  { name: 'BBVA México', clabeCode: '012' },
  { name: 'Banorte', clabeCode: '072' },
  { name: 'Santander', clabeCode: '014' },
  { name: 'Citibanamex', clabeCode: '002' },
  { name: 'HSBC', clabeCode: '021' },
  { name: 'Scotiabank', clabeCode: '044' },
  { name: 'Banco Azteca', clabeCode: '127' },
  { name: 'BanCoppel', clabeCode: '137' },
  { name: 'Inbursa', clabeCode: '036' },
  { name: 'Nu México', clabeCode: '638' },
  { name: 'Mercado Pago Wallet', clabeCode: '722' },
  { name: 'Spin by OXXO', clabeCode: '728' },
  { name: 'Hey Banco / BanRegio', clabeCode: '058' },
  { name: 'Klar', clabeCode: '661' },
  { name: 'STP (Transferencias)', clabeCode: '646' },
  { name: 'BanBajío', clabeCode: '030' },
  { name: 'Afirme', clabeCode: '062' },
  { name: 'Banca Mifel', clabeCode: '042' },
  { name: 'Invex', clabeCode: '059' },
  { name: 'Multiva', clabeCode: '132' },
  { name: 'Compartamos Banco', clabeCode: '130' },
  { name: 'Bancrea', clabeCode: '152' },
  { name: 'Kapital / Autofin', clabeCode: '128' },
  { name: 'Albo / NVIO', clabeCode: '710' },
  { name: 'Ualá', clabeCode: '147' },
]

function detectBankByClabe(clabeDigits: string): string | null {
  if (clabeDigits.length < 3) return null
  const prefix = clabeDigits.slice(0, 3)
  const hit = MEXICAN_BANKS.find(b => b.clabeCode === prefix)
  return hit ? hit.name : null
}

function getReadablePushStatus(status: BusinessPushStatus): string {
  if (status === 'active') return 'Activadas'
  if (status === 'denied') return 'Bloqueadas en el navegador'
  if (status === 'unsupported') return 'No compatible en este navegador'
  return 'Desactivadas'
}

export const PartnerProfileSection: React.FC<PartnerProfileSectionProps> = ({
  partnerName,
  business,
  personality,
  saving,
  configError,
  isDemoMode = false,
  onSaveBankAndSpei,
  onSaveBookingRules,
  onSaveGoogleReviewsUrl,
}) => {
  const [authUser, setAuthUser] = useState<{ id: string; email?: string; avatarUrl?: string; provider?: string } | null>(null)

  const [speiEnabled, setSpeiEnabled] = useState(business?.speiEnabled !== false)
  const [speiHoldMinutes, setSpeiHoldMinutes] = useState(String(business?.speiHoldMinutes ?? 60))
  const [bankName, setBankName] = useState(business?.speiBankName || '')
  const [useCustomBank, setUseCustomBank] = useState(() => {
    const initial = (business?.speiBankName || '').trim()
    return Boolean(initial) && !MEXICAN_BANKS.some(b => b.name.toLowerCase() === initial.toLowerCase())
  })
  const [beneficiary, setBeneficiary] = useState(
    business?.speiBeneficiary ||
    (partnerName && !partnerName.includes('.') && !partnerName.includes('@') && partnerName.includes(' ')
      ? partnerName
      : '')
  )
  const [clabe, setClabe] = useState(business?.speiClabe || business?.clabePayout || '')
  const [bankError, setBankError] = useState<string | null>(null)
  const [bankSaved, setBankSaved] = useState(false)

  const [minAdvanceH, setMinAdvanceH] = useState(String(business?.minAdvanceBookingHours ?? 2))
  const [maxAdvanceD, setMaxAdvanceD] = useState(String(business?.maxAdvanceBookingDays ?? 45))
  const [graceMins, setGraceMins] = useState(String(business?.noshowGraceMinutes ?? 20))
  const [rulesSaved, setRulesSaved] = useState(false)
  const [copiedFolio, setCopiedFolio] = useState(false)

  const [reviewsUrl, setReviewsUrl] = useState(business?.googleReviewsUrl || '')
  const [reviewsUrlSaved, setReviewsUrlSaved] = useState(false)
  const [reviews, setReviews] = useState<Array<{
    id: string
    author_name?: string | null
    rating: number
    comment?: string | null
    business_reply?: string | null
    business_replied_at?: string | null
    routed_to_google: boolean
    created_at: string
  }>>([])
  const [loadingReviews, setLoadingReviews] = useState(false)
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [replyingId, setReplyingId] = useState<string | null>(null)
  const [replyFeedback, setReplyFeedback] = useState<string | null>(null)

  useEffect(() => {
    setReviewsUrl(business?.googleReviewsUrl || '')
  }, [business?.googleReviewsUrl])

  useEffect(() => {
    if (!business?.id || isDemoMode) {
      setReviews([])
      return
    }
    setLoadingReviews(true)
    supabase
      .from('appointment_reviews')
      .select('id, author_name, rating, comment, business_reply, business_replied_at, routed_to_google, created_at')
      .eq('business_id', business.id)
      .order('created_at', { ascending: false })
      .limit(30)
      .then(({ data }) => {
        const list = Array.isArray(data) ? data : []
        setReviews(list)
        const drafts: Record<string, string> = {}
        list.forEach(item => { drafts[item.id] = item.business_reply || '' })
        setReplyDrafts(drafts)
        setLoadingReviews(false)
      })
  }, [business?.id, isDemoMode])

  const handleSaveReply = async (reviewId: string) => {
    const text = (replyDrafts[reviewId] || '').trim()
    setReplyingId(reviewId)
    setReplyFeedback(null)
    const { data, error } = await supabase.rpc('reply_to_business_review', {
      p_review_id: reviewId,
      p_reply: text || null,
    })
    setReplyingId(null)
    if (error || !data?.ok) {
      setReplyFeedback(data?.error || error?.message || 'No se pudo guardar la respuesta.')
      return
    }
    setReviews(prev =>
      prev.map(r =>
        r.id === reviewId
          ? { ...r, business_reply: data.business_reply, business_replied_at: data.business_replied_at }
          : r
      )
    )
    setReplyFeedback('Respuesta guardada y publicada en tu perfil.')
    setTimeout(() => setReplyFeedback(null), 2500)
  }

  const [installPrompt, setInstallPrompt] = useState<any>(() =>
    typeof window !== 'undefined' ? (window as any).__elevateInstallPrompt || null : null
  )
  const [pushMsg, setPushMsg] = useState<string | null>(null)
  const [pushBusy, setPushBusy] = useState(false)
  const [showIOSGuideModal, setShowIOSGuideModal] = useState(false)
  const iosState = useIOSInstallState('elevate_b2b_ios_pwa_dismissed')
  const [pushStatus, setPushStatus] = useState<BusinessPushStatus>(() => getBusinessPushStatus())

  useEffect(() => {
    if (!isDemoMode) {
      supabase.auth.getUser().then(({ data }) => {
        if (data?.user) {
          setAuthUser({
            id: data.user.id,
            email: data.user.email || undefined,
            avatarUrl: data.user.user_metadata?.avatar_url || data.user.user_metadata?.picture || undefined,
            provider: data.user.app_metadata?.provider || 'email',
          })
        }
      })
    }

    const syncPrompt = () => setInstallPrompt((window as any).__elevateInstallPrompt || null)
    const onBeforeInstall = (e: Event) => {
      e.preventDefault()
      ;(window as any).__elevateInstallPrompt = e
      setInstallPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('elevate-install-available', syncPrompt)
    const refreshPush = () => setPushStatus(getBusinessPushStatus())
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshPush()
    }
    window.addEventListener(B2B_PUSH_PREF_EVENT, refreshPush)
    window.addEventListener('focus', refreshPush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('elevate-install-available', syncPrompt)
      window.removeEventListener(B2B_PUSH_PREF_EVENT, refreshPush)
      window.removeEventListener('focus', refreshPush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [isDemoMode])

  useEffect(() => {
    if (business) {
      const existingClabe = (business.speiClabe || business.clabePayout || '').replace(/\D/g, '')
      setSpeiEnabled(Boolean(business.speiEnabled) && existingClabe.length === 18)
      setSpeiHoldMinutes(String(business.speiHoldMinutes ?? 60))
      const nextBank = (business.speiBankName || '').trim()
      setBankName(nextBank)
      setUseCustomBank(Boolean(nextBank) && !MEXICAN_BANKS.some(b => b.name.toLowerCase() === nextBank.toLowerCase()))
      setBeneficiary(
        business.speiBeneficiary ||
        (partnerName && !partnerName.includes('.') && !partnerName.includes('@') && partnerName.includes(' ')
          ? partnerName
          : '')
      )
      setClabe(existingClabe)
      setMinAdvanceH(String(business.minAdvanceBookingHours ?? 2))
      setMaxAdvanceD(String(business.maxAdvanceBookingDays ?? 45))
      setGraceMins(String(business.noshowGraceMinutes ?? 20))
    }
  }, [business, partnerName])

  const clabeDigits = clabe.replace(/\D/g, '')
  const hasValidClabe = clabeDigits.length === 18

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault()
    setBankError(null)
    if (isDemoMode) {
      setBankError('Estás en la vista de demostración. Inicia sesión con tu cuenta para guardar datos bancarios.')
      return
    }
    if (speiEnabled && !hasValidClabe) {
      setBankError('Registra una CLABE interbancaria válida de 18 dígitos para habilitar transferencia SPEI.')
      return
    }
    const ok = await onSaveBankAndSpei({
      speiEnabled: speiEnabled && hasValidClabe,
      speiBankName: bankName,
      speiBeneficiary: beneficiary,
      speiClabe: hasValidClabe ? clabeDigits : '',
      cardEnabled: false,
      speiHoldMinutes: Number(speiHoldMinutes) || 60,
    })
    if (ok) {
      setBankSaved(true)
      setTimeout(() => setBankSaved(false), 3000)
    }
  }

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isDemoMode) {
      setBankError('Estás en la vista de demostración. Inicia sesión con tu cuenta para guardar reglas.')
      return
    }
    const parsedMinH = minAdvanceH.trim() !== '' ? Number(minAdvanceH) : 2
    const ok = await onSaveBookingRules({
      minAdvanceBookingHours: Number.isFinite(parsedMinH) ? parsedMinH : 2,
      maxAdvanceBookingDays: Number(maxAdvanceD) || 45,
      noshowGraceMinutes: Number(graceMins) || 20,
    })
    if (ok) {
      setRulesSaved(true)
      setTimeout(() => setRulesSaved(false), 3000)
    }
  }

  const handleEnablePush = async () => {
    if (iosState.needsIOSInstallForPush) {
      setShowIOSGuideModal(true)
      setPushMsg('En iPhone primero guarda Elevate B2B en tu pantalla de inicio (2 pasos) para activar alertas push.')
      return
    }
    setPushBusy(true)
    setPushMsg(null)
    try {
      const res = await subscribeBusinessWebPush(business?.id, isDemoMode)
      setPushStatus(getBusinessPushStatus())
      iosState.refreshPermission()
      setPushMsg(res.message)
    } finally {
      setPushBusy(false)
    }
  }

  const handleDisablePush = async () => {
    setPushBusy(true)
    setPushMsg(null)
    try {
      const res = await unsubscribeBusinessWebPush(business?.id, isDemoMode)
      setPushStatus(getBusinessPushStatus())
      iosState.refreshPermission()
      setPushMsg(res.message)
    } finally {
      setPushBusy(false)
    }
  }

  const handleInstallApp = async () => {
    if (iosState.needsIOSInstallForPush) {
      setShowIOSGuideModal(true)
      return
    }
    const deferred = installPrompt || (window as any).__elevateInstallPrompt
    if (deferred) {
      deferred.prompt()
      await deferred.userChoice
      ;(window as any).__elevateInstallPrompt = null
      setInstallPrompt(null)
    } else {
      setPushMsg('Para reinstalar: en Chrome/Edge abre el menú (⋮) y toca "Instalar aplicación" o "Agregar a pantalla principal". En iPhone Safari toca Compartir y "Agregar a inicio".')
    }
  }

  const [pinConfigured, setPinConfigured] = useState<boolean | null>(null)
  const [pinIsOwner, setPinIsOwner] = useState<boolean>(true)
  const [pinStatusLoading, setPinStatusLoading] = useState<boolean>(false)
  const [pinMode, setPinMode] = useState<'default' | 'recover'>('default')
  const [pinCurrent, setPinCurrent] = useState('')
  const [pinNew, setPinNew] = useState('')
  const [pinConfirm, setPinConfirm] = useState('')
  const [recoverEmail, setRecoverEmail] = useState('')
  const [recoverPassword, setRecoverPassword] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [otpBusy, setOtpBusy] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (isDemoMode || !business?.id) {
      setPinConfigured(null)
      return
    }
    let active = true
    setPinStatusLoading(true)
    supabase
      .rpc('get_owner_pin_status', { p_business_id: business.id })
      .then(({ data, error }) => {
        if (!active) return
        if (!error && data?.ok) {
          setPinConfigured(Boolean(data.is_configured))
          setPinIsOwner(data.is_owner !== false)
        } else {
          setPinConfigured(false)
        }
        setPinStatusLoading(false)
      })
    return () => { active = false }
  }, [isDemoMode, business?.id])

  const handleSetupInitialPin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isDemoMode || !business?.id) return
    if (!/^\d{4}$/.test(pinNew)) {
      setPinMsg({ ok: false, text: 'Tu PIN debe tener exactamente 4 dígitos numéricos.' })
      return
    }
    if (pinNew !== pinConfirm) {
      setPinMsg({ ok: false, text: 'Los dos PIN ingresados no coinciden.' })
      return
    }
    setPinBusy(true)
    setPinMsg(null)
    const { data, error } = await supabase.rpc('setup_initial_owner_pin', {
      p_business_id: business.id,
      p_new_pin: pinNew,
    })
    setPinBusy(false)
    if (error || !data?.ok) {
      setPinMsg({
        ok: false,
        text: data?.error === 'already_configured'
          ? 'Ya existe un PIN registrado. Usa "Cambiar PIN" o la opción de recuperación.'
          : (data?.error || error?.message || 'No se pudo registrar tu PIN.'),
      })
      if (data?.error === 'already_configured') setPinConfigured(true)
      return
    }
    setPinNew('')
    setPinConfirm('')
    setPinConfigured(true)
    setPinMode('default')
    setPinMsg({ ok: true, text: 'PIN de propietario registrado correctamente. Ya puedes proteger tu Modo Equipo.' })
  }

  const handleUpdateOwnerPin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isDemoMode || !business?.id) return
    if (!/^\d{4}$/.test(pinCurrent) || !/^\d{4}$/.test(pinNew)) {
      setPinMsg({ ok: false, text: 'Ambos PIN deben tener exactamente 4 dígitos numéricos.' })
      return
    }
    setPinBusy(true)
    setPinMsg(null)
    const { data, error } = await supabase.rpc('update_owner_pin', {
      p_business_id: business.id,
      p_current_pin: pinCurrent,
      p_new_pin: pinNew,
    })
    setPinBusy(false)
    if (error || !data?.ok) {
      setPinMsg({ ok: false, text: data?.error || error?.message || 'No se pudo actualizar el PIN.' })
      return
    }
    setPinCurrent('')
    setPinNew('')
    setPinConfigured(true)
    setPinMsg({ ok: true, text: 'PIN de propietario actualizado correctamente.' })
  }

  const handleSendRecoveryOtp = async () => {
    const cleanEmail = recoverEmail.trim().toLowerCase()
    if (!cleanEmail) {
      setPinMsg({ ok: false, text: 'Ingresa el correo electrónico de tu cuenta titular.' })
      return
    }
    if (authUser?.email && cleanEmail !== authUser.email.toLowerCase()) {
      setPinMsg({ ok: false, text: 'El correo no coincide con la cuenta titular activa.' })
      return
    }
    setOtpBusy(true)
    setPinMsg(null)
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: { shouldCreateUser: false },
      })
      if (error) {
        setPinMsg({ ok: false, text: 'No se pudo enviar el código de verificación. Intenta nuevamente.' })
        return
      }
      setOtpSent(true)
      setPinMsg({ ok: true, text: 'Enviamos un código de verificación a tu correo titular.' })
    } finally {
      setOtpBusy(false)
    }
  }

  const handleRecoverOwnerPin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isDemoMode || !business?.id) return
    const cleanEmail = recoverEmail.trim().toLowerCase()
    if (!cleanEmail) {
      setPinMsg({ ok: false, text: 'Ingresa el correo electrónico de tu cuenta titular.' })
      return
    }
    if (!/^\d{4}$/.test(pinNew)) {
      setPinMsg({ ok: false, text: 'El nuevo PIN debe tener exactamente 4 dígitos numéricos.' })
      return
    }
    if (pinNew !== pinConfirm) {
      setPinMsg({ ok: false, text: 'Los dos PIN ingresados no coinciden.' })
      return
    }
    setPinBusy(true)
    setPinMsg(null)
    try {
      if (authUser?.provider === 'email') {
        if (!recoverPassword) {
          setPinMsg({ ok: false, text: 'Ingresa tu contraseña de inicio de sesión para confirmar tu identidad.' })
          setPinBusy(false)
          return
        }
        const { error: authErr } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: recoverPassword,
        })
        if (authErr) {
          setPinMsg({ ok: false, text: 'Correo o contraseña incorrectos. Verifica tus datos de acceso.' })
          setPinBusy(false)
          return
        }
      } else {
        const cleanOtp = otpCode.trim()
        if (!otpSent || cleanOtp.length < 6) {
          setPinMsg({ ok: false, text: 'Solicita e ingresa el código de verificación enviado a tu correo.' })
          setPinBusy(false)
          return
        }
        const { error: verifyErr } = await supabase.auth.verifyOtp({
          email: cleanEmail,
          token: cleanOtp,
          type: 'email',
        })
        if (verifyErr) {
          setPinMsg({ ok: false, text: 'Código de verificación inválido o expirado.' })
          setPinBusy(false)
          return
        }
      }
      const { data, error } = await supabase.rpc('reset_owner_pin_authenticated', {
        p_business_id: business.id,
        p_confirm_email: cleanEmail,
        p_new_pin: pinNew,
      })
      if (error || !data?.ok) {
        setPinMsg({ ok: false, text: data?.error || error?.message || 'No se pudo restablecer tu PIN.' })
        return
      }
      setRecoverEmail('')
      setRecoverPassword('')
      setOtpCode('')
      setOtpSent(false)
      setPinNew('')
      setPinConfirm('')
      setPinConfigured(true)
      setPinMode('default')
      setPinMsg({ ok: true, text: 'PIN restablecido correctamente desde tu cuenta verificada.' })
    } finally {
      setPinBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <User className="w-5 h-5 text-[#D8B25A]" />
          <span>Mi perfil, pagos y reglas</span>
        </h2>
        <p className="text-xs text-[#8B93A7] mt-0.5">
          Administra tu cuenta vinculada, cuenta bancaria para transferencias y políticas de reserva.
        </p>
      </div>

      {/* Card 1: Cuenta vinculada */}
      <div className="glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {authUser?.avatarUrl ? (
            <img src={authUser.avatarUrl} alt={partnerName} className="w-16 h-16 rounded-2xl object-cover border-2 border-[#D8B25A]/50" />
          ) : (
            <div className="w-16 h-16 rounded-2xl glass-subcard border-2 border-[#D8B25A]/40 flex items-center justify-center text-xl font-bold text-[#D8B25A] uppercase">
              {(partnerName || 'S').charAt(0)}
            </div>
          )}
          <div>
            <p className="text-base font-bold text-white">{business?.speiBeneficiary || partnerName}</p>
            <p className="text-xs text-[#8B93A7] flex items-center gap-1.5 mt-0.5">
              <Mail className="w-3.5 h-3.5 text-[#D8B25A]" />
              <span>{authUser?.email || 'Cuenta de demostración'}</span>
            </p>
            <div className="flex items-center gap-2 mt-2 flex-wrap">
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                authUser
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
              }`}>
                {authUser ? `Sesión activa (${authUser.provider === 'google' ? 'Google' : 'Correo'})` : 'Vista de demostración'}
              </span>
              {business?.name && (
                <span className="text-xs font-medium text-[#C7CFDF]">
                  {personality.venueNoun.charAt(0).toUpperCase() + personality.venueNoun.slice(1)}: <strong className="text-white">{business.name}</strong>
                </span>
              )}
              {business?.clientFolio && (
                <button
                  type="button"
                  title="Número de Cliente / Folio oficial para soporte y facturación en Elevate Node (clic para copiar)"
                  onClick={() => {
                    if (business.clientFolio) {
                      navigator.clipboard?.writeText(business.clientFolio).catch(() => {})
                      setCopiedFolio(true)
                      setTimeout(() => setCopiedFolio(false), 2000)
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[#D8B25A]/15 text-[#F4D584] border border-[#D8B25A]/35 hover:bg-[#D8B25A]/25 transition-colors cursor-pointer"
                >
                  <Hash className="w-3 h-3" />
                  <span>Folio {business.clientFolio}</span>
                  {copiedFolio ? (
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-sans text-emerald-300 ml-0.5">
                      <Check className="w-3 h-3" /> Copiado
                    </span>
                  ) : (
                    <Copy className="w-3 h-3 opacity-80 ml-0.5" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Card 2: Datos Bancarios */}
      <form onSubmit={handleSaveBank} className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Landmark className="w-4 h-4 text-[#D8B25A]" />
              <span>Datos bancarios para transferencias y depósitos</span>
            </h3>
            <p className="text-xs text-[#8B93A7] mt-0.5">
              Tus {personality.clientPlural.toLowerCase()} pueden transferir el anticipo o el total directo a esta CLABE sin comisiones, y tú confirmas manualmente cada depósito.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className={`flex items-center gap-2 text-xs font-semibold ${hasValidClabe ? 'text-white cursor-pointer' : 'text-[#6B7387] cursor-not-allowed'}`}>
              <input
                type="checkbox"
                checked={speiEnabled && hasValidClabe}
                disabled={!hasValidClabe}
                onChange={e => setSpeiEnabled(hasValidClabe ? e.target.checked : false)}
                className="accent-[#D8B25A] disabled:opacity-40"
              />
              <span>Aceptar transferencia SPEI</span>
            </label>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/[0.04] text-[#8B93A7] border border-white/10">
              Tarjeta en línea deshabilitada (Solo SPEI)
            </span>
          </div>
        </div>

        {!hasValidClabe && (
          <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Registra tu CLABE de 18 dígitos para habilitar transferencia SPEI en tu escaparate de reservas.</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Banco receptor</label>
            <select
              value={
                useCustomBank
                  ? '__other__'
                  : MEXICAN_BANKS.find(b => b.name.toLowerCase() === bankName.trim().toLowerCase())?.name || ''
              }
              onChange={e => {
                const val = e.target.value
                if (val === '__other__') {
                  setUseCustomBank(true)
                  if (MEXICAN_BANKS.some(b => b.name.toLowerCase() === bankName.trim().toLowerCase())) {
                    setBankName('')
                  }
                } else {
                  setUseCustomBank(false)
                  setBankName(val)
                }
              }}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs outline-none cursor-pointer"
            >
              <option value="" className="bg-[#12141A] text-[#9AA3B8]">Selecciona un banco o fintech...</option>
              {MEXICAN_BANKS.map(bank => (
                <option key={bank.name} value={bank.name} className="bg-[#12141A] text-white">
                  {bank.name}
                </option>
              ))}
              <option value="__other__" className="bg-[#12141A] text-[#E8C875]">Otro banco (escribir manualmente)</option>
            </select>
            {useCustomBank && (
              <input
                type="text"
                placeholder="Escribe el nombre de tu banco o institución"
                value={bankName}
                onChange={e => setBankName(e.target.value)}
                className="w-full glass-input rounded-xl px-3.5 py-2 text-xs mt-2"
              />
            )}
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Beneficiario o titular</label>
            <input
              type="text"
              placeholder="Nombre completo o razón social"
              value={beneficiary}
              onChange={e => setBeneficiary(e.target.value)}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Tiempo límite para subir comprobante</label>
            <select
              value={speiHoldMinutes}
              onChange={e => setSpeiHoldMinutes(e.target.value)}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs outline-none"
            >
              {[30, 45, 60, 90, 120].map(m => (
                <option key={m} value={String(m)} className="bg-[#12141A]">
                  {m} minutos (24h al subir captura)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-medium text-[#9AA3B8]">CLABE interbancaria (18 dígitos)</label>
            <span className={`text-[11px] font-mono font-semibold tabular-nums ${clabeDigits.length === 18 ? 'text-emerald-400' : 'text-amber-400'}`}>
              {clabeDigits.length}/18 dígitos
            </span>
          </div>
          <input
            type="text"
            inputMode="numeric"
            maxLength={18}
            placeholder="012345678901234567"
            value={clabe}
            onChange={e => {
              const next = e.target.value.replace(/\D/g, '').slice(0, 18)
              setClabe(next)
              if (next.length !== 18 && speiEnabled) setSpeiEnabled(false)
              const detected = detectBankByClabe(next)
              if (detected && !bankName.trim()) {
                setBankName(detected)
                setUseCustomBank(false)
              }
            }}
            className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono tracking-wider"
          />
        </div>

        {(bankError || configError) && (
          <p className="text-xs text-rose-300 font-medium flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" /> {bankError || configError}
          </p>
        )}

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2.5 rounded-xl btn-gold text-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Guardar datos bancarios</span>
          </button>
          {bankSaved && (
            <span className="text-xs text-emerald-400 font-semibold flex items-center gap-1">
              <Check className="w-4 h-4" /> Guardado
            </span>
          )}
        </div>
      </form>

      {/* Card 3: Reglas de Reservación */}
      <form onSubmit={handleSaveRules} className="glass-card rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#D8B25A]" />
            <span>Reglas de reservación y tolerancia</span>
          </h3>
          <p className="text-xs text-[#8B93A7] mt-0.5">
            Define con cuánta anticipación pueden reservar tus {personality.clientPlural.toLowerCase()} y el tiempo de espera permitido.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Anticipación mínima (horas)</label>
            <input
              type="number"
              min={0}
              max={24}
              value={minAdvanceH}
              onChange={e => setMinAdvanceH(e.target.value)}
              className="w-full glass-input rounded-xl px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Ventana máxima (días)</label>
            <input
              type="number"
              min={1}
              max={90}
              value={maxAdvanceD}
              onChange={e => setMaxAdvanceD(e.target.value)}
              className="w-full glass-input rounded-xl px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-[#9AA3B8] block mb-1">Tolerancia de llegada (min)</label>
            <input
              type="number"
              min={5}
              max={60}
              value={graceMins}
              onChange={e => setGraceMins(e.target.value)}
              className="w-full glass-input rounded-xl px-3 py-2 text-xs"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2.5 rounded-xl btn-glass text-white text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4 text-[#D8B25A]" />
            <span>Actualizar reglas</span>
          </button>
          {rulesSaved && (
            <span className="text-xs text-emerald-400 font-semibold flex items-center gap-1">
              <Check className="w-4 h-4" /> Reglas guardadas
            </span>
          )}
        </div>
      </form>

      {/* Card 4: PIN de Propietario (Registro inicial, cambio y recuperación) */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#D8B25A]" /> PIN de Propietario (Modo Equipo)
            </p>
            <p className="text-xs text-[#8B93A7] mt-0.5">
              Protege Finanzas, {personality.clientPlural}, Sucursales y Ajustes cuando activas el Modo Equipo en el mostrador.
            </p>
          </div>
          {!isDemoMode && !pinStatusLoading && pinConfigured !== null && (
            <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border shrink-0 ${
              pinConfigured
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
            }`}>
              {pinConfigured ? 'PIN activo' : 'Sin PIN registrado'}
            </span>
          )}
        </div>

        {isDemoMode ? (
          <p className="text-xs text-[#9AA3B8]">
            Inicia sesión con tu cuenta real para registrar o administrar tu PIN de propietario.
          </p>
        ) : pinStatusLoading ? (
          <div className="flex items-center gap-2 text-xs text-[#9AA3B8]">
            <Loader2 className="w-4 h-4 animate-spin text-[#D8B25A]" />
            <span>Consultando estado de seguridad...</span>
          </div>
        ) : !pinIsOwner ? (
          <p className="text-xs text-[#9AA3B8]">
            Solo la cuenta titular del negocio puede registrar, cambiar o recuperar el PIN de propietario.
          </p>
        ) : pinMode === 'recover' ? (
          <form onSubmit={handleRecoverOwnerPin} className="space-y-3">
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200 leading-relaxed">
              Confirma el correo electrónico de tu cuenta titular
              {authUser?.provider === 'email' ? ' y tu contraseña de acceso' : ' y el código de seguridad enviado a tu correo'}{' '}
              para restablecer tu PIN de 4 dígitos. Se enviará un aviso de seguridad a tu centro de notificaciones.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="email"
                required
                autoComplete="off"
                placeholder="Correo electrónico titular"
                value={recoverEmail}
                onChange={e => { setRecoverEmail(e.target.value); setOtpSent(false) }}
                className="glass-input rounded-xl px-3.5 py-2.5 text-xs"
              />
              {authUser?.provider === 'email' ? (
                <input
                  type="password"
                  required
                  placeholder="Tu contraseña de inicio de sesión"
                  value={recoverPassword}
                  onChange={e => setRecoverPassword(e.target.value)}
                  className="glass-input rounded-xl px-3.5 py-2.5 text-xs"
                />
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={otpBusy || !recoverEmail.trim()}
                    onClick={handleSendRecoveryOtp}
                    className="flex-1 py-2.5 px-3 rounded-xl btn-glass text-[11px] font-semibold text-[#E8C875] cursor-pointer disabled:opacity-50"
                  >
                    {otpBusy ? 'Enviando...' : otpSent ? 'Reenviar código' : 'Enviar código'}
                  </button>
                  {otpSent && (
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      placeholder="Código"
                      value={otpCode}
                      onChange={e => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
                      className="w-28 glass-input rounded-xl px-3 py-2.5 text-xs text-center font-mono"
                    />
                  )}
                </div>
              )}
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                required
                placeholder="Nuevo PIN (4 dígitos)"
                value={pinNew}
                onChange={e => setPinNew(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                required
                placeholder="Confirmar nuevo PIN"
                value={pinConfirm}
                onChange={e => setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={pinBusy}
                className="py-2.5 px-4 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
              >
                {pinBusy ? 'Restableciendo...' : 'Restablecer PIN'}
              </button>
              <button
                type="button"
                onClick={() => { setPinMode('default'); setPinMsg(null) }}
                className="py-2.5 px-4 rounded-xl btn-glass text-xs text-[#C7CFDF] cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </form>
        ) : pinConfigured === false ? (
          <form onSubmit={handleSetupInitialPin} className="space-y-3">
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200 leading-relaxed">
              Aún no has registrado tu PIN personal de propietario. Crea un código de 4 dígitos fácil de recordar para ti y privado ante tu equipo.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                required
                placeholder="Crea tu PIN (4 dígitos)"
                value={pinNew}
                onChange={e => setPinNew(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                required
                placeholder="Confirma tu PIN (4 dígitos)"
                value={pinConfirm}
                onChange={e => setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
              <button
                type="submit"
                disabled={pinBusy}
                className="py-2.5 px-4 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
              >
                {pinBusy ? 'Registrando...' : 'Registrar PIN por primera vez'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleUpdateOwnerPin} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="PIN actual (4 dígitos)"
                value={pinCurrent}
                onChange={e => setPinCurrent(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                placeholder="Nuevo PIN (4 dígitos)"
                value={pinNew}
                onChange={e => setPinNew(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="glass-input rounded-xl px-3.5 py-2.5 text-sm"
              />
              <button
                type="submit"
                disabled={pinBusy}
                className="py-2.5 px-4 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
              >
                {pinBusy ? 'Actualizando...' : 'Cambiar PIN'}
              </button>
            </div>
            <div>
              <button
                type="button"
                onClick={() => {
                  setPinMode('recover')
                  setPinMsg(null)
                  setPinNew('')
                  setPinConfirm('')
                  setRecoverPassword('')
                  setOtpCode('')
                  setOtpSent(false)
                  setRecoverEmail('')
                }}
                className="text-xs font-semibold text-[#E8C875] hover:underline cursor-pointer"
              >
                ¿Olvidaste tu PIN? Recuperar con mi cuenta
              </button>
            </div>
          </form>
        )}

        {pinMsg && (
          <p className={`text-xs font-semibold ${pinMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
            {pinMsg.text}
          </p>
        )}
      </div>

      {/* Card 5: Notificaciones y Acceso Rápido */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-white flex items-center gap-2">
              {pushStatus === 'active'
                ? <Bell className="w-4 h-4 text-emerald-400" />
                : <BellOff className="w-4 h-4 text-[#D8B25A]" />}
              <span>Notificaciones y acceso directo</span>
            </p>
            <p className="text-xs text-[#8B93A7] mt-0.5">
              Estado de notificaciones:{' '}
              <strong className={
                pushStatus === 'active'
                  ? 'text-emerald-300'
                  : pushStatus === 'denied'
                    ? 'text-rose-300'
                    : 'text-[#C7CFDF]'
              }>
                {getReadablePushStatus(pushStatus)}
              </strong>{' '}
              · Instala este panel en tu pantalla de inicio.
            </p>
            {pushMsg && <p className="text-xs text-[#E8C875] font-medium mt-1.5">{pushMsg}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {pushStatus !== 'unsupported' && (
              pushStatus === 'active' ? (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleDisablePush}
                  className="px-3.5 py-2 rounded-xl border border-rose-400/35 bg-rose-500/12 text-rose-200 hover:bg-rose-500/20 text-xs font-semibold cursor-pointer flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {pushBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellOff className="w-3.5 h-3.5" />}
                  <span>Desactivar alertas</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleEnablePush}
                  className="px-3.5 py-2 rounded-xl btn-glass text-[#E8C875] text-xs font-semibold cursor-pointer flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  {pushBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5" />}
                  <span>Activar alertas</span>
                </button>
              )
            )}
            <button
              type="button"
              onClick={handleInstallApp}
              className="px-3.5 py-2 rounded-xl btn-gold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Instalar app
            </button>
          </div>
        </div>

        {iosState.isIOS && (
          <IOSPushGuide onEnablePush={handleEnablePush} />
        )}

        {showIOSGuideModal && (
          <IOSPushGuide
            forceOpenModal
            onCloseModal={() => setShowIOSGuideModal(false)}
          />
        )}
      </div>

      {/* Reseñas del negocio (respuestas públicas para todos; Google Reviews en Plan Pro) */}
      <div className="glass-card-gold rounded-2xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Star className="w-4 h-4 text-[#D8B25A]" />
              <span>
                {business?.modulesEnabled?.reputation_shield === true
                  ? 'Reseñas y Escudo de Reputación · Google Reviews'
                  : `Reseñas de ${personality.clientPlural.toLowerCase()}`}
              </span>
            </h3>
            <p className="text-xs text-[#9AA3B8] mt-0.5">
              {business?.modulesEnabled?.reputation_shield === true
                ? `Responde públicamente a tus ${personality.clientPlural.toLowerCase()}. Las calificaciones de 1 a 3★ llegan en alerta privada; 4 y 5★ invitan a Google Reviews.`
                : `Lee las reseñas de tus ${personality.clientPlural.toLowerCase()} y publica respuestas oficiales que se muestran en tu perfil.`}
            </p>
          </div>
          {business?.modulesEnabled?.reputation_shield === true && reviewsUrl.trim() && (
            <a
              href={reviewsUrl.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-semibold text-[#E8C875] flex items-center gap-1 hover:underline"
            >
              <span>Abrir enlace</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>

        {business?.modulesEnabled?.reputation_shield === true && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={reviewsUrl}
              onChange={e => { setReviewsUrl(e.target.value); setReviewsUrlSaved(false) }}
              placeholder="https://g.page/r/.../review"
              className="flex-1 glass-input rounded-xl px-3.5 py-2.5 text-xs"
            />
            <button
              type="button"
              disabled={saving || isDemoMode || !onSaveGoogleReviewsUrl}
              onClick={async () => {
                if (!onSaveGoogleReviewsUrl) return
                const ok = await onSaveGoogleReviewsUrl(reviewsUrl)
                if (ok) {
                  setReviewsUrlSaved(true)
                  setTimeout(() => setReviewsUrlSaved(false), 2500)
                }
              }}
              className="px-4 py-2.5 rounded-xl btn-gold text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {reviewsUrlSaved ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              <span>{reviewsUrlSaved ? 'Guardado' : 'Guardar URL'}</span>
            </button>
          </div>
        )}

        {replyFeedback && (
          <p className="text-[11px] font-semibold text-emerald-300">{replyFeedback}</p>
        )}

        <div className="space-y-2 pt-2 border-t border-white/[0.08]">
          <p className="text-[11px] font-semibold text-[#9AA3B8] uppercase tracking-wider">
            Monitor reciente ({reviews.length})
          </p>
          {loadingReviews ? (
            <div className="py-4 flex justify-center"><Loader2 className="w-4 h-4 animate-spin text-[#D8B25A]" /></div>
          ) : reviews.length === 0 ? (
            <p className="text-xs text-[#8B93A7]">Aún no se han recibido reseñas de {personality.clientPlural.toLowerCase()}.</p>
          ) : (
            <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
              {reviews.map(rv => (
                <div
                  key={rv.id}
                  className={`rounded-xl p-3 border text-xs space-y-2 ${
                    rv.rating <= 3
                      ? 'bg-rose-500/10 border-rose-400/35 text-rose-100'
                      : 'bg-emerald-500/10 border-emerald-400/30 text-emerald-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-bold">
                      {'★'.repeat(rv.rating)}{'☆'.repeat(5 - rv.rating)} ({rv.rating}/5)
                      {rv.author_name ? ` · ${rv.author_name}` : ''}
                    </span>
                    <span className="text-[10px] font-semibold opacity-80">
                      {rv.rating <= 3 ? 'Alerta interna' : rv.routed_to_google ? 'Invitado a Google' : 'Calificación positiva'}
                    </span>
                  </div>
                  {rv.comment && <p className="opacity-90">{rv.comment}</p>}
                  <p className="text-[10px] opacity-65">
                    {new Date(rv.created_at).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}
                  </p>
                  {!isDemoMode && (
                    <div className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        type="text"
                        value={replyDrafts[rv.id] ?? ''}
                        onChange={e => setReplyDrafts(prev => ({ ...prev, [rv.id]: e.target.value }))}
                        placeholder="Escribe una respuesta oficial..."
                        className="flex-1 glass-input rounded-lg px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={replyingId === rv.id}
                        onClick={() => handleSaveReply(rv.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#D8B25A] text-[#0A1628] text-[11px] font-bold hover:opacity-90 transition cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {replyingId === rv.id ? 'Guardando...' : rv.business_reply ? 'Actualizar' : 'Responder'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
