import React, { useEffect, useState } from 'react'
import { ElevateLogo } from '../components/ElevateLogo'
import { Eye, EyeOff, Lock, Mail, ArrowRight, User, Check, Compass, Phone } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { translateUserError } from '../lib/uiUtils'

const showDemoMode = import.meta.env.VITE_ENABLE_DEMO_MODE !== 'false'
const PENDING_BIZ_KEY = 'elevate_b2c_pending_biz'
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface LoginPageProps {
  onGuestLogin?: () => void
  onBackToDirectory?: () => void
  initialError?: string
  targetBusinessSlug?: string | null
}

interface BizPreview {
  name: string
  subtitle?: string | null
  logoUrl?: string | null
  primaryColor?: string | null
  accentColor?: string | null
}

export const LoginPage: React.FC<LoginPageProps> = ({
  onGuestLogin,
  onBackToDirectory,
  initialError = '',
  targetBusinessSlug = null,
}) => {
  const [isRegister, setIsRegister] = useState(false)
  const [isRecovery, setIsRecovery] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [loading, setLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState('')
  const [errorMsg, setErrorMsg] = useState(initialError)
  const [successMsg, setSuccessMsg] = useState('')
  const [bizPreview, setBizPreview] = useState<BizPreview | null>(null)

  useEffect(() => {
    if (initialError) setErrorMsg(initialError)
  }, [initialError])

  useEffect(() => {
    if (!targetBusinessSlug) {
      setBizPreview(null)
      return
    }
    try { localStorage.setItem(PENDING_BIZ_KEY, targetBusinessSlug.trim()) } catch {}
    let cancelled = false
    const col = UUID_REGEX.test(targetBusinessSlug.trim()) ? 'id' : 'slug'
    supabase
      .from('businesses')
      .select('id, name, subtitle, theme_config')
      .eq(col, targetBusinessSlug.trim())
      .is('archived_at', null)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled || error || !data) return
        const row = data as any
        const theme = row.theme_config || {}
        setBizPreview({
          name: row.name || '',
          subtitle: row.subtitle || null,
          logoUrl: theme.logo_url || null,
          primaryColor: theme.primary_color || '#0A1628',
          accentColor: theme.accent_color || '#D8B25A',
        })
      })
    return () => { cancelled = true }
  }, [targetBusinessSlug])

  const handleResendConfirmation = async () => {
    const target = (pendingConfirmEmail || email).trim()
    if (!target) {
      setErrorMsg('Ingresa tu correo electrónico para reenviar la confirmación.')
      return
    }
    setResending(true)
    setErrorMsg('')
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: target,
        options: { emailRedirectTo: window.location.origin },
      })
      if (error) {
        setErrorMsg(translateUserError(error.message, 'No pudimos reenviar el correo en este momento.'))
      } else {
        setSuccessMsg(`Reenviamos el enlace de activación a ${target}. Revisa tu bandeja o carpeta de spam.`)
      }
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message))
    } finally {
      setResending(false)
    }
  }

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg('')
    setSuccessMsg('')

    try {
      if (isRecovery) {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        })
        if (error) setErrorMsg(translateUserError(error.message))
        else setSuccessMsg('Te enviamos un enlace seguro a tu correo para restablecer tu contraseña.')
        setLoading(false)
        return
      }

      if (isRegister) {
        const cleanEmail = email.trim()
        const rawDigits = phone.replace(/\D/g, '')
        const clean10 = rawDigits.length >= 10 ? rawDigits.slice(-10) : rawDigits
        if (clean10.length !== 10) {
          setErrorMsg('Ingresa tu número de WhatsApp de 10 dígitos para reconocerte como clienta.')
          setLoading(false)
          return
        }
        try { localStorage.setItem('elevate_b2c_phone', clean10) } catch {}
        if (targetBusinessSlug) {
          try { localStorage.setItem(PENDING_BIZ_KEY, targetBusinessSlug.trim()) } catch {}
        }
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: {
              full_name: name.trim() || cleanEmail.split('@')[0],
              phone: clean10,
              role: 'client',
            },
          },
        })
        if (error) {
          setErrorMsg(translateUserError(error.message))
        } else if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setPendingConfirmEmail('')
          setIsRegister(false)
          setErrorMsg('Este correo ya tiene una cuenta registrada. Inicia sesión con tu contraseña o recupérala si la olvidaste.')
        } else if (!data?.session) {
          setPendingConfirmEmail(cleanEmail)
          setIsRegister(false)
          setSuccessMsg('Cuenta creada. Abre el enlace que enviamos a tu correo para activarla y volver aquí automáticamente.')
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) {
          setErrorMsg(translateUserError(error.message))
          if (error.message.toLowerCase().includes('email not confirmed')) {
            setPendingConfirmEmail(email.trim())
          }
        }
      }
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen pearl-bg flex flex-col justify-between">
      {/* Header */}
      <header className="px-6 py-5 max-w-5xl mx-auto w-full">
        <ElevateLogo variant="light" size="md" showTagline tagline="RESERVA SIN COMPLICACIONES" />
      </header>

      {/* Main */}
      <main className="flex-1 flex items-center justify-center px-4 py-6">
        <div className="w-full max-w-md">
          <div className="glass-card-light rounded-3xl p-7 sm:p-8">
            <div className="text-center mb-6">
              {bizPreview && (
                <div className="flex flex-col items-center mb-4">
                  {bizPreview.logoUrl ? (
                    <img
                      src={bizPreview.logoUrl}
                      alt={bizPreview.name}
                      className="w-16 h-16 rounded-full object-cover border-2 border-[#D8B25A]/50 shadow-md mb-2"
                    />
                  ) : (
                    <div
                      className="w-14 h-14 rounded-full flex items-center justify-center text-white font-bold text-lg shadow-md mb-2 border-2 border-[#D8B25A]/50"
                      style={{ backgroundColor: bizPreview.primaryColor || '#0A1628' }}
                    >
                      {bizPreview.name.trim().slice(0, 2).toUpperCase()}
                    </div>
                  )}
                </div>
              )}
              <h1 className="text-2xl font-bold text-[#0A1628] tracking-tight">
                {isRecovery
                  ? 'Recuperar contraseña'
                  : bizPreview
                    ? (isRegister ? `Crear cuenta en ${bizPreview.name}` : `Entrar a ${bizPreview.name}`)
                    : (isRegister ? 'Crear cuenta' : 'Bienvenido')}
              </h1>
              <p className="text-sm text-[#5C6D85] mt-1">
                {isRecovery
                  ? 'Te enviaremos un enlace seguro a tu correo'
                  : bizPreview
                    ? 'Inicia sesión en 1 toque para ver servicios, agendar y activar tus beneficios de clienta.'
                    : isRegister
                      ? 'Regístrate para guardar tus citas y preferencias'
                      : 'Inicia sesión para agendar y consultar tus citas'}
              </p>
            </div>

            <form onSubmit={handle} className="space-y-4">
              {isRegister && !isRecovery && (
                <>
                  <div>
                    <label className="text-xs font-semibold text-[#132238] mb-1.5 block">
                      Nombre completo
                    </label>
                    <div className="flex items-center gap-2.5 glass-input-light rounded-xl px-3.5 py-3">
                      <User className="w-4 h-4 text-[#5C6D85] shrink-0" />
                      <input
                        type="text"
                        placeholder="Tu nombre"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        className="bg-transparent text-sm text-[#0A1628] outline-none w-full placeholder:text-[#8E9DB3]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-[#132238] mb-1.5 block">
                      Teléfono WhatsApp (10 dígitos)
                    </label>
                    <div className="flex items-center gap-2.5 glass-input-light rounded-xl px-3.5 py-3">
                      <Phone className="w-4 h-4 text-[#5C6D85] shrink-0" />
                      <input
                        type="tel"
                        inputMode="numeric"
                        placeholder="Ej. 8112345678"
                        value={phone}
                        onChange={e => setPhone(e.target.value)}
                        required
                        className="bg-transparent text-sm text-[#0A1628] outline-none w-full placeholder:text-[#8E9DB3]"
                      />
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="text-xs font-semibold text-[#132238] mb-1.5 block">
                  Correo electrónico
                </label>
                <div className="flex items-center gap-2.5 glass-input-light rounded-xl px-3.5 py-3">
                  <Mail className="w-4 h-4 text-[#5C6D85] shrink-0" />
                  <input
                    type="email"
                    placeholder="tu@correo.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    className="bg-transparent text-sm text-[#0A1628] outline-none w-full placeholder:text-[#8E9DB3]"
                  />
                </div>
              </div>

              {!isRecovery && (
                <div>
                  <label className="text-xs font-semibold text-[#132238] mb-1.5 block">
                    Contraseña
                  </label>
                  <div className="flex items-center gap-2.5 glass-input-light rounded-xl px-3.5 py-3">
                    <Lock className="w-4 h-4 text-[#5C6D85] shrink-0" />
                    <input
                      type={showPwd ? 'text' : 'password'}
                      placeholder="••••••••"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      required
                      className="bg-transparent text-sm text-[#0A1628] outline-none w-full placeholder:text-[#8E9DB3]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd(!showPwd)}
                      className="text-[#5C6D85] hover:text-[#0A1628] transition cursor-pointer"
                    >
                      {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {!isRegister && !isRecovery && (
                <div className="text-right">
                  <button
                    type="button"
                    onClick={() => { setIsRecovery(true); setErrorMsg(''); setSuccessMsg('') }}
                    className="text-xs text-[#9E7312] hover:underline font-semibold cursor-pointer"
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>
              )}

              {successMsg && (
                <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-3 text-center">
                  {errorMsg}
                </div>
              )}

              {(pendingConfirmEmail || errorMsg.toLowerCase().includes('confirm')) && !isRecovery && (
                <button
                  type="button"
                  disabled={resending}
                  onClick={handleResendConfirmation}
                  className="w-full py-2.5 rounded-xl bg-[#0A1628]/[0.05] hover:bg-[#0A1628]/[0.09] border border-[#0A1628]/12 text-xs font-semibold text-[#0A1628] transition cursor-pointer disabled:opacity-50"
                >
                  {resending ? 'Reenviando enlace...' : 'Reenviar correo de confirmación'}
                </button>
              )}

              <button
                type="submit"
                disabled={loading}
                className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading ? (
                  <span className="w-4 h-4 border-2 border-[#F4D584] border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <span>{isRecovery ? 'Enviar enlace' : isRegister ? 'Crear mi cuenta' : 'Iniciar sesión'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              {isRecovery && (
                <button
                  type="button"
                  onClick={() => { setIsRecovery(false); setErrorMsg(''); setSuccessMsg('') }}
                  className="w-full py-2 text-xs font-semibold text-[#5C6D85] hover:text-[#0A1628] cursor-pointer"
                >
                  ← Volver a iniciar sesión
                </button>
              )}
            </form>

            {!isRecovery && (
              <>
                <div className="my-5 flex items-center gap-3">
                  <div className="flex-1 h-px bg-[#0A1628]/10" />
                  <span className="text-xs text-[#7D8DA3] font-medium">o continúa con</span>
                  <div className="flex-1 h-px bg-[#0A1628]/10" />
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={async () => {
                      setLoading(true)
                      setErrorMsg('')
                      if (targetBusinessSlug) {
                        try { localStorage.setItem(PENDING_BIZ_KEY, targetBusinessSlug.trim()) } catch {}
                      }
                      try {
                        const { error } = await supabase.auth.signInWithOAuth({
                          provider: 'google',
                          options: {
                            redirectTo: window.location.origin,
                            queryParams: { access_type: 'offline', prompt: 'consent' },
                          },
                        })
                        if (error) {
                          setErrorMsg('El acceso con Google no está disponible por ahora. Usa tu correo electrónico.')
                          setLoading(false)
                        }
                      } catch {
                        setErrorMsg('El acceso con Google no está disponible por ahora. Usa tu correo electrónico.')
                        setLoading(false)
                      }
                    }}
                    className="w-full py-3 rounded-xl bg-white/80 hover:bg-white border border-[#0A1628]/10 text-xs font-semibold text-[#0A1628] flex items-center justify-center gap-2.5 transition disabled:opacity-50 cursor-pointer shadow-xs"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.14-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                    </svg>
                    <span>{loading ? 'Conectando...' : 'Continuar con Google'}</span>
                  </button>

                  {showDemoMode && !targetBusinessSlug && (
                    <button
                      type="button"
                      onClick={() => onGuestLogin?.()}
                      className="w-full py-2.5 rounded-xl bg-[#0A1628]/[0.04] hover:bg-[#0A1628]/[0.08] border border-[#0A1628]/10 text-[#132238] text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <Compass className="w-3.5 h-3.5 text-[#C89624]" />
                      <span>Explorar negocios sin cuenta</span>
                    </button>
                  )}

                  {targetBusinessSlug && onBackToDirectory && (
                    <button
                      type="button"
                      onClick={onBackToDirectory}
                      className="w-full py-2.5 rounded-xl bg-[#0A1628]/[0.04] hover:bg-[#0A1628]/[0.08] border border-[#0A1628]/10 text-[#132238] text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <span>← Volver al directorio de negocios</span>
                    </button>
                  )}
                </div>

                <p className="text-center text-xs text-[#5C6D85] mt-5">
                  {isRegister ? '¿Ya tienes cuenta?' : '¿Primera vez en Elevate Node?'}{' '}
                  <button
                    type="button"
                    onClick={() => { setIsRegister(!isRegister); setErrorMsg(''); setSuccessMsg('') }}
                    className="text-[#9E7312] font-bold hover:underline cursor-pointer"
                  >
                    {isRegister ? 'Iniciar sesión' : 'Crear cuenta gratis'}
                  </button>
                </p>
              </>
            )}
          </div>
        </div>
      </main>

      <footer className="pb-6 px-4 text-center">
        <p className="text-[11px] text-[#7D8DA3]">
          Al continuar aceptas nuestros{' '}
          <a href="/terminos" target="_blank" rel="noopener noreferrer" className="underline hover:text-[#0A1628]">
            Términos de Uso
          </a>{' '}
          y{' '}
          <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="underline hover:text-[#0A1628]">
            Aviso de Privacidad
          </a>{' '}
          · Elevate Node
        </p>
      </footer>
    </div>
  )
}
