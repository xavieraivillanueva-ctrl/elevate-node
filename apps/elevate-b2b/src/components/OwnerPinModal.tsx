import React, { useState, useEffect } from 'react'
import { Lock, X, Loader2, Delete, ShieldCheck, KeyRound } from 'lucide-react'
import { supabase } from '../lib/supabase'

interface OwnerPinModalProps {
  isOpen: boolean
  businessId: string
  businessName?: string
  targetLabel?: string
  initialMode?: 'auto' | 'setup' | 'verify'
  onPinConfigured?: () => void
  onUnlocked: () => void
  onClose: () => void
}

type ModalView = 'loading' | 'verify' | 'setup' | 'recover'

export const OwnerPinModal: React.FC<OwnerPinModalProps> = ({
  isOpen,
  businessId,
  businessName,
  targetLabel,
  initialMode = 'auto',
  onPinConfigured,
  onUnlocked,
  onClose,
}) => {
  const [view, setView] = useState<ModalView>('verify')
  const [isOwner, setIsOwner] = useState(true)
  const [authEmail, setAuthEmail] = useState('')
  const [authProvider, setAuthProvider] = useState<'google' | 'email' | string>('email')

  const [pin, setPin] = useState('')
  const [setupPin, setSetupPin] = useState('')
  const [setupConfirm, setSetupConfirm] = useState('')
  const [recoverEmail, setRecoverEmail] = useState('')
  const [recoverPassword, setRecoverPassword] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [otpBusy, setOtpBusy] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) return
    setPin('')
    setSetupPin('')
    setSetupConfirm('')
    setRecoverEmail('')
    setRecoverPassword('')
    setOtpCode('')
    setOtpSent(false)
    setError(null)

    let active = true
    setView('loading')

    Promise.all([
      businessId ? supabase.rpc('get_owner_pin_status', { p_business_id: businessId }) : Promise.resolve({ data: null, error: null }),
      supabase.auth.getUser(),
    ]).then(([statusRes, userRes]) => {
      if (!active) return
      const user = userRes.data?.user
      const email = user?.email || ''
      const provider = user?.app_metadata?.provider || 'email'
      setAuthEmail(email)
      setAuthProvider(provider)

      if (statusRes.data?.ok) {
        const ownerFlag = statusRes.data.is_owner !== false
        const configured = Boolean(statusRes.data.is_configured)
        setIsOwner(ownerFlag)
        if (initialMode === 'setup' || (!configured && ownerFlag && initialMode === 'auto')) {
          setView('setup')
        } else {
          setView('verify')
        }
      } else {
        setView(initialMode === 'setup' ? 'setup' : 'verify')
      }
    }).catch(() => {
      if (active) setView(initialMode === 'setup' ? 'setup' : 'verify')
    })

    return () => { active = false }
  }, [isOpen, businessId, initialMode])

  if (!isOpen) return null

  const submitPin = async (candidate: string) => {
    if (candidate.length !== 4 || verifying) return
    setVerifying(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('verify_owner_pin', {
        p_business_id: businessId,
        p_pin: candidate,
      })
      if (rpcErr || !data?.ok) {
        setError(data?.error || 'PIN de propietario incorrecto.')
        setPin('')
        return
      }
      onUnlocked()
    } catch {
      setError('No se pudo validar el PIN. Intenta nuevamente.')
      setPin('')
    } finally {
      setVerifying(false)
    }
  }

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^\d{4}$/.test(setupPin)) {
      setError('Tu PIN debe tener exactamente 4 dígitos numéricos.')
      return
    }
    if (setupPin !== setupConfirm) {
      setError('Los dos PIN ingresados no coinciden.')
      return
    }
    setVerifying(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('setup_initial_owner_pin', {
        p_business_id: businessId,
        p_new_pin: setupPin,
      })
      if (rpcErr || !data?.ok) {
        setError(
          data?.error === 'already_configured'
            ? 'Ya existe un PIN registrado. Ingresa tu PIN actual o recupéralo.'
            : (data?.error || rpcErr?.message || 'No se pudo registrar el PIN.')
        )
        if (data?.error === 'already_configured') setView('verify')
        return
      }
      onPinConfigured?.()
      onUnlocked()
    } finally {
      setVerifying(false)
    }
  }

  const handleSendRecoveryOtp = async () => {
    const cleanEmail = recoverEmail.trim().toLowerCase()
    if (!cleanEmail) {
      setError('Ingresa el correo electrónico de tu cuenta titular.')
      return
    }
    if (authEmail && cleanEmail !== authEmail.toLowerCase()) {
      setError('El correo no coincide con la cuenta titular activa.')
      return
    }
    setOtpBusy(true)
    setError(null)
    try {
      const { error: otpErr } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: { shouldCreateUser: false },
      })
      if (otpErr) {
        setError('No se pudo enviar el código de verificación. Intenta nuevamente.')
        return
      }
      setOtpSent(true)
    } finally {
      setOtpBusy(false)
    }
  }

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanEmail = recoverEmail.trim().toLowerCase()
    if (!cleanEmail) {
      setError('Ingresa el correo electrónico de tu cuenta titular.')
      return
    }
    if (!/^\d{4}$/.test(setupPin)) {
      setError('El nuevo PIN debe tener exactamente 4 dígitos numéricos.')
      return
    }
    if (setupPin !== setupConfirm) {
      setError('Los dos PIN ingresados no coinciden.')
      return
    }
    setVerifying(true)
    setError(null)
    try {
      if (authProvider === 'email') {
        if (!recoverPassword) {
          setError('Ingresa tu contraseña de acceso para verificar tu identidad.')
          setVerifying(false)
          return
        }
        const { error: authErr } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: recoverPassword,
        })
        if (authErr) {
          setError('Correo o contraseña incorrectos.')
          setVerifying(false)
          return
        }
      } else {
        const cleanOtp = otpCode.trim()
        if (!otpSent || cleanOtp.length < 6) {
          setError('Solicita e ingresa el código de verificación enviado a tu correo.')
          setVerifying(false)
          return
        }
        const { error: verifyErr } = await supabase.auth.verifyOtp({
          email: cleanEmail,
          token: cleanOtp,
          type: 'email',
        })
        if (verifyErr) {
          setError('Código de verificación inválido o expirado.')
          setVerifying(false)
          return
        }
      }
      const { data, error: rpcErr } = await supabase.rpc('reset_owner_pin_authenticated', {
        p_business_id: businessId,
        p_confirm_email: cleanEmail,
        p_new_pin: setupPin,
      })
      if (rpcErr || !data?.ok) {
        setError(data?.error || rpcErr?.message || 'No se pudo restablecer el PIN.')
        return
      }
      onPinConfigured?.()
      onUnlocked()
    } finally {
      setVerifying(false)
    }
  }

  const pressDigit = (d: string) => {
    if (verifying || pin.length >= 4) return
    const next = pin + d
    setPin(next)
    setError(null)
    if (next.length === 4) {
      void submitPin(next)
    }
  }

  const pressBack = () => {
    if (verifying) return
    setPin(prev => prev.slice(0, -1))
    setError(null)
  }

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xs glass-card-gold rounded-3xl p-6 space-y-5 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#D8B25A]/15 text-[#D8B25A] flex items-center justify-center shrink-0">
              {view === 'setup' ? (
                <ShieldCheck className="w-5 h-5" />
              ) : view === 'recover' ? (
                <KeyRound className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                {view === 'setup'
                  ? 'Registrar PIN de Propietario'
                  : view === 'recover'
                    ? 'Recuperar PIN'
                    : 'PIN de Propietario'}
              </h3>
              <p className="text-[11px] text-[#9AA3B8]">
                {view === 'setup'
                  ? 'Configuración inicial de 4 dígitos'
                  : view === 'recover'
                    ? 'Verificación de cuenta titular'
                    : (targetLabel ? `Acceder a ${targetLabel}` : (businessName || 'Sección protegida'))}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8B93A7] hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {view === 'loading' ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#D8B25A]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Cargando...</span>
          </div>
        ) : view === 'setup' ? (
          <form onSubmit={handleSetupSubmit} className="space-y-3">
            <p className="text-[11px] text-[#C7CFDF] leading-relaxed">
              Aún no tienes un PIN personal registrado. Crea tu código de 4 dígitos para proteger Finanzas, Clientes y Ajustes en Modo Equipo.
            </p>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              required
              autoFocus
              placeholder="Crea tu PIN (4 dígitos)"
              value={setupPin}
              onChange={e => { setSetupPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setError(null) }}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-center tracking-[0.4em] font-mono"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              required
              placeholder="Confirma tu PIN (4 dígitos)"
              value={setupConfirm}
              onChange={e => { setSetupConfirm(e.target.value.replace(/\D/g, '').slice(0, 4)); setError(null) }}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-center tracking-[0.4em] font-mono"
            />
            {error && <p className="text-xs text-rose-400 font-semibold text-center">{error}</p>}
            <button
              type="submit"
              disabled={verifying}
              className="w-full py-3 rounded-xl btn-gold text-xs font-bold cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              {verifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Guardar PIN y continuar</span>
            </button>
          </form>
        ) : view === 'recover' ? (
          <form onSubmit={handleRecoverSubmit} className="space-y-3">
            <p className="text-[11px] text-[#C7CFDF] leading-relaxed">
              Confirma el correo de tu cuenta titular
              {authProvider === 'email' ? ' y tu contraseña' : ' y el código de seguridad enviado a tu correo'} para asignar un nuevo PIN.
            </p>
            <input
              type="email"
              required
              autoComplete="off"
              placeholder="Correo electrónico titular"
              value={recoverEmail}
              onChange={e => { setRecoverEmail(e.target.value); setOtpSent(false); setError(null) }}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs"
            />
            {authProvider === 'email' ? (
              <input
                type="password"
                required
                placeholder="Tu contraseña de inicio de sesión"
                value={recoverPassword}
                onChange={e => { setRecoverPassword(e.target.value); setError(null) }}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs"
              />
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={otpBusy || !recoverEmail.trim()}
                  onClick={handleSendRecoveryOtp}
                  className="w-full py-2 rounded-xl btn-glass text-[11px] font-semibold text-[#E8C875] cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  {otpBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>{otpSent ? 'Reenviar código por correo' : 'Enviar código de verificación'}</span>
                </button>
                {otpSent && (
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    placeholder="Código de verificación (6 dígitos)"
                    value={otpCode}
                    onChange={e => { setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 8)); setError(null) }}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-xs text-center tracking-[0.25em] font-mono"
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
              value={setupPin}
              onChange={e => { setSetupPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setError(null) }}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-center tracking-[0.4em] font-mono"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              required
              placeholder="Confirmar nuevo PIN"
              value={setupConfirm}
              onChange={e => { setSetupConfirm(e.target.value.replace(/\D/g, '').slice(0, 4)); setError(null) }}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-center tracking-[0.4em] font-mono"
            />
            {error && <p className="text-xs text-rose-400 font-semibold text-center">{error}</p>}
            <button
              type="submit"
              disabled={verifying}
              className="w-full py-3 rounded-xl btn-gold text-xs font-bold cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              {verifying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Restablecer PIN</span>
            </button>
            <button
              type="button"
              onClick={() => { setView('verify'); setError(null) }}
              className="w-full text-[11px] font-semibold text-[#9AA3B8] hover:text-white cursor-pointer"
            >
              Volver al teclado numérico
            </button>
          </form>
        ) : (
          <>
            <div className="flex items-center justify-center gap-3 py-1">
              {[0, 1, 2, 3].map(idx => (
                <div
                  key={idx}
                  className={`w-4 h-4 rounded-full border-2 transition ${
                    pin.length > idx
                      ? 'bg-[#D8B25A] border-[#D8B25A] scale-110'
                      : 'border-white/25 bg-transparent'
                  }`}
                />
              ))}
            </div>

            {error && (
              <p className="text-xs text-rose-400 font-semibold text-center">{error}</p>
            )}

            {verifying ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#D8B25A]">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Verificando...</span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => pressDigit(d)}
                      className="h-12 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-lg font-bold text-white transition active:scale-95 cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-12 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] text-[11px] font-semibold text-[#8B93A7] cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => pressDigit('0')}
                    className="h-12 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-lg font-bold text-white transition active:scale-95 cursor-pointer"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    onClick={pressBack}
                    className="h-12 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] flex items-center justify-center text-[#8B93A7] hover:text-white cursor-pointer"
                    aria-label="Borrar"
                  >
                    <Delete className="w-5 h-5" />
                  </button>
                </div>

                {isOwner && (
                  <button
                    type="button"
                    onClick={() => { setView('recover'); setError(null); setSetupPin(''); setSetupConfirm('') }}
                    className="w-full text-[11px] font-semibold text-[#E8C875] hover:underline cursor-pointer pt-1"
                  >
                    ¿Olvidaste tu PIN? Recuperar
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
