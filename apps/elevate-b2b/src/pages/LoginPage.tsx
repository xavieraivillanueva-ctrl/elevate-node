import React, { useEffect, useState } from 'react'
import { ElevateLogo } from '../components/ElevateLogo'
import { CategoryIcon } from '../components/CategoryIcon'
import { VERTICAL_LIST } from '../data/verticalPersonalities'
import { translateUserError } from '../lib/uiUtils'
import { Eye, EyeOff, Lock, Mail, ArrowRight, Building2, Check, Compass, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { LEGAL_VERSION_B2B } from '../lib/legalConstants'
import { applyB2BTheme, isValidB2BTheme } from '../data/b2bThemes'
import type { VerticalKey } from '../types'

interface LoginPageProps {
  onDemoLogin: () => void
  onAuthSuccess?: (targetSection?: 'cockpit' | 'escaparate') => void
  initialError?: string
}

type AuthMode = 'login' | 'register' | 'recovery'

const showDemoMode = import.meta.env.VITE_ENABLE_DEMO_MODE !== 'false'

export const LoginPage: React.FC<LoginPageProps> = ({ onDemoLogin, onAuthSuccess, initialError = '' }) => {
  const [mode, setMode] = useState<AuthMode>('login')
  const [businessName, setBusinessName] = useState('')
  const [verticalKey, setVerticalKey] = useState<VerticalKey>('general')
  const [email, setEmail] = useState(() => {
    try {
      return (new URLSearchParams(window.location.search).get('email') || '').trim()
    } catch {
      return ''
    }
  })
  const [partnerBiz, setPartnerBiz] = useState<{
    name: string
    slug: string
    subtitle?: string | null
    logoUrl?: string | null
  } | null>(null)
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState('')
  const [acceptedLegal, setAcceptedLegal] = useState(false)
  const [errorMsg, setErrorMsg] = useState(initialError)
  const [successMsg, setSuccessMsg] = useState('')

  useEffect(() => {
    let active = true
    try {
      const qs = new URLSearchParams(window.location.search)
      const slug = (qs.get('b') || qs.get('negocio') || '').trim().toLowerCase()
      if (!slug) return
      supabase
        .from('businesses')
        .select('name, slug, subtitle, theme_config')
        .eq('slug', slug)
        .is('archived_at', null)
        .maybeSingle()
        .then(({ data }) => {
          if (!active || !data) return
          const theme = (data as any).theme_config || {}
          setPartnerBiz({
            name: (data as any).name,
            slug: (data as any).slug,
            subtitle: (data as any).subtitle || null,
            logoUrl: typeof theme.logo_url === 'string' && theme.logo_url.trim() ? theme.logo_url.trim() : null,
          })
          if (isValidB2BTheme(theme.b2b_theme)) {
            applyB2BTheme(theme.b2b_theme, false)
          }
        })
    } catch {
      // ignore
    }
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (initialError) setErrorMsg(initialError)
  }, [initialError])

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

  const selectedVertical = VERTICAL_LIST.find(v => v.id === verticalKey) || VERTICAL_LIST[0]

  const handleGoogleLogin = async () => {
    setGoogleLoading(true)
    setErrorMsg('')
    setSuccessMsg('')
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin },
      })
      if (error) {
        setErrorMsg(translateUserError(error.message, 'No se pudo iniciar sesión con Google.'))
        setGoogleLoading(false)
      }
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message, 'No se pudo conectar con Google.'))
      setGoogleLoading(false)
    }
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg('')
    setSuccessMsg('')

    const cleanEmail = email.trim()
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      setErrorMsg('Ingresa un correo electrónico válido.')
      return
    }
    if (!password) {
      setErrorMsg('Ingresa tu contraseña para continuar.')
      return
    }

    setLoading(true)

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      })

      if (error) {
        setErrorMsg(translateUserError(error.message))
        if (error.message.toLowerCase().includes('email not confirmed')) {
          setPendingConfirmEmail(email.trim())
        }
      } else if (data?.session) {
        onAuthSuccess?.('cockpit')
      }
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message, 'No pudimos iniciar sesión.'))
    } finally {
      setLoading(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanEmail = email.trim()
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      setErrorMsg('Ingresa un correo electrónico válido para enviarte el enlace.')
      return
    }
    setLoading(true)
    setErrorMsg('')
    setSuccessMsg('')
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: window.location.origin,
      })
      if (error) {
        setErrorMsg(translateUserError(error.message))
      } else {
        setSuccessMsg('Te enviamos un enlace seguro a tu correo para restablecer tu contraseña.')
      }
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message, 'No se pudo enviar el enlace de recuperación.'))
    } finally {
      setLoading(false)
    }
  }

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg('')
    setSuccessMsg('')

    if (businessName.trim().length < 2) {
      setErrorMsg('Ingresa el nombre comercial de tu negocio (mínimo 2 caracteres).')
      return
    }

    const cleanEmail = email.trim()
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      setErrorMsg('Ingresa un correo electrónico válido.')
      return
    }

    if (password.length < 6) {
      setErrorMsg('La contraseña debe tener al menos 6 caracteres.')
      return
    }

    if (selectedVertical.availability === 'assisted_pilot') {
      setErrorMsg('Este giro está en Piloto Asistido. Elige un giro activo o toca "Usar Otro Negocio (Citas 1-a-1)" para comenzar hoy.')
      return
    }

    if (!acceptedLegal) {
      setErrorMsg('Debes aceptar el Contrato SaaS B2B, Anexo DPA y Aviso de Privacidad para continuar.')
      return
    }

    setLoading(true)

    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: window.location.origin,
          data: {
            role: 'partner',
            business_name: businessName.trim(),
            business_type: selectedVertical.dbType,
            vertical_key: selectedVertical.id,
            legal_accepted_at: new Date().toISOString(),
            legal_accepted_version: LEGAL_VERSION_B2B,
          },
        },
      })

      if (error) {
        setErrorMsg(translateUserError(error.message, 'No se pudo completar el registro. Verifica tus datos.'))
        return
      }

      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setPendingConfirmEmail('')
        setErrorMsg('Este correo ya tiene una cuenta registrada. Inicia sesión con tu contraseña o recupérala si la olvidaste.')
        setMode('login')
        return
      }

      if (data?.session) {
        onAuthSuccess?.('escaparate')
      } else {
        setPendingConfirmEmail(cleanEmail)
        setSuccessMsg('Cuenta creada. Abre el enlace que enviamos a tu correo para confirmar tu acceso y entrar automáticamente.')
        setMode('login')
      }
    } catch (err: any) {
      setErrorMsg(translateUserError(err?.message, 'No pudimos crear la cuenta en este momento.'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen obsidian-bg flex flex-col justify-between relative overflow-hidden">
      {/* Ambient top gold hairline */}
      <div className="h-[2px] w-full bg-gradient-to-r from-transparent via-[#D8B25A]/70 to-transparent" />

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-8 md:py-12 relative z-10">
        {/* Official Logo */}
        <div className="mb-7 text-center">
          <ElevateLogo variant="dark" size="lg" showTagline tagline="CONTROL INTELIGENTE" />
        </div>

        {/* Main Glass Card */}
        <div className={`w-full ${mode === 'register' ? 'max-w-2xl' : 'max-w-md'} glass-card rounded-3xl p-6 sm:p-8 transition-all duration-300`}>
          {/* Mode Tabs (FX-08 Sliding Pill) */}
          <div className="relative grid grid-cols-2 bg-white/[0.04] p-1 rounded-2xl border border-white/[0.08] mb-6">
            {mode !== 'recovery' && (
              <div
                aria-hidden="true"
                className="absolute top-1 bottom-1 left-1 rounded-xl bg-[#D8B25A] shadow-[0_6px_20px_rgba(216,178,90,0.28)] transition-transform duration-300"
                style={{
                  width: 'calc(50% - 4px)',
                  transform: `translateX(${mode === 'register' ? '100%' : '0%'})`,
                  transitionTimingFunction: 'cubic-bezier(0.34, 1.35, 0.64, 1)',
                }}
              />
            )}
            <button
              type="button"
              onClick={() => {
                if (mode !== 'login') setPassword('')
                setMode('login')
                setErrorMsg('')
                setSuccessMsg('')
              }}
              className={`relative z-10 py-2.5 rounded-xl text-xs font-bold tracking-wide transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'text-[#0B0C10]'
                  : 'text-[#C8D6E8] hover:text-white'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => {
                if (mode !== 'register') setPassword('')
                setMode('register')
                setErrorMsg('')
                setSuccessMsg('')
              }}
              className={`relative z-10 py-2.5 rounded-xl text-xs font-bold tracking-wide transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'text-[#0B0C10]'
                  : 'text-[#C8D6E8] hover:text-white'
              }`}
            >
              Registrar negocio
            </button>
          </div>

          {/* Personalized Partner Banner (when ?b=<slug> is present) */}
          {partnerBiz && mode === 'login' && (
            <div className="mb-5 flex items-center gap-3.5 p-3.5 rounded-2xl bg-gradient-to-r from-[#D8B25A]/15 via-white/[0.04] to-transparent border border-[#D8B25A]/35">
              {partnerBiz.logoUrl ? (
                <img
                  src={partnerBiz.logoUrl}
                  alt={partnerBiz.name}
                  className="w-12 h-12 rounded-xl object-cover border border-[#D8B25A]/45 shrink-0 bg-white p-0.5"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-[#D8B25A]/20 border border-[#D8B25A]/40 flex items-center justify-center shrink-0">
                  <Building2 className="w-5 h-5 text-[#D8B25A]" />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#D8B25A]">
                  Acceso exclusivo para socio
                </p>
                <p className="text-base font-bold text-white truncate">
                  {partnerBiz.name}
                </p>
              </div>
            </div>
          )}

          {/* Heading */}
          <div className="text-center mb-6">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.05] border border-white/[0.09] text-[11px] font-semibold text-[#D8B25A] mb-3">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {mode === 'login'
                  ? (partnerBiz ? `Panel oficial · ${partnerBiz.name}` : 'Acceso para negocios afiliados')
                  : mode === 'register'
                    ? 'Configura tu negocio en un minuto'
                    : 'Recuperación de cuenta'}
              </span>
            </div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              {mode === 'login'
                ? (partnerBiz ? `Bienvenido, ${partnerBiz.name}` : 'Bienvenido de vuelta')
                : mode === 'register'
                  ? 'Crea tu cuenta comercial'
                  : 'Restablecer contraseña'}
            </h1>
            <p className="text-xs text-[#9AA3B8] mt-1">
              {mode === 'login'
                ? (partnerBiz
                    ? 'Ingresa tus credenciales de socio para administrar tu agenda, equipo y cobros.'
                    : 'Ingresa con tu cuenta para administrar tu agenda, equipo y cobros.')
                : mode === 'register'
                  ? 'Elige tu giro para adaptar herramientas, vocabulario y reservas a tu medida.'
                  : 'Te enviaremos un enlace seguro a tu correo electrónico.'}
            </p>
          </div>

          {successMsg && (
            <div className="mb-4 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-400/30 rounded-xl p-3.5 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 text-xs text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-xl p-3.5 text-center space-y-2">
              <p>{errorMsg}</p>
              {(pendingConfirmEmail || errorMsg.toLowerCase().includes('bandeja') || errorMsg.toLowerCase().includes('confirm')) && (
                <button
                  type="button"
                  disabled={resending}
                  onClick={handleResendConfirmation}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {resending ? 'Reenviando enlace...' : 'Reenviar correo de confirmación'}
                </button>
              )}
            </div>
          )}

          {!errorMsg && pendingConfirmEmail && (
            <div className="mb-4 text-center">
              <button
                type="button"
                disabled={resending}
                onClick={handleResendConfirmation}
                className="text-xs font-semibold text-[#A5B4FC] hover:underline cursor-pointer disabled:opacity-50"
              >
                {resending ? 'Reenviando enlace...' : '¿No te llegó el correo? Reenviar confirmación'}
              </button>
            </div>
          )}

          {/* LOGIN */}
          {mode === 'login' && (
            <form onSubmit={handleLogin} noValidate className="space-y-4">
              <div>
                <label htmlFor="b2b-login-email" className="text-xs font-semibold text-[#B8C7DC] mb-1.5 block">
                  Correo electrónico
                </label>
                <div className="flex items-center gap-2.5 glass-input rounded-xl px-3.5 py-3">
                  <Mail className="w-4 h-4 text-[#8B93A7] shrink-0" />
                  <input
                    id="b2b-login-email"
                    name="email"
                    autoComplete="email"
                    type="email"
                    placeholder="nombre@tunegocio.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#5B728F]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="b2b-login-password" className="text-xs font-semibold text-[#B8C7DC] mb-1.5 block">
                  Contraseña
                </label>
                <div className="flex items-center gap-2.5 glass-input rounded-xl px-3.5 py-3">
                  <Lock className="w-4 h-4 text-[#8B93A7] shrink-0" />
                  <input
                    id="b2b-login-password"
                    name="password"
                    autoComplete="current-password"
                    type={showPwd ? 'text' : 'password'}
                    placeholder="••••••••"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#5B728F]"
                  />
                  <button
                    type="button"
                    aria-label="Mostrar u ocultar contraseña"
                    onClick={() => setShowPwd(!showPwd)}
                    className="text-[#8B93A7] hover:text-white transition cursor-pointer"
                  >
                    {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-between items-center text-xs pt-0.5">
                <label className="flex items-center gap-2 text-[#9AA3B8] cursor-pointer">
                  <input type="checkbox" className="w-3.5 h-3.5 accent-[#D8B25A] rounded" defaultChecked />
                  Mantener sesión activa
                </label>
                <button
                  type="button"
                  onClick={() => { setMode('recovery'); setErrorMsg(''); setSuccessMsg('') }}
                  className="text-[#D8B25A] hover:text-[#E8C875] font-semibold cursor-pointer transition"
                >
                  ¿Olvidaste tu contraseña?
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 btn-gold mt-2 disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <span className="w-4 h-4 border-2 border-[#FFFFFF] border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <span>{partnerBiz ? `Entrar a ${partnerBiz.name}` : 'Entrar a mi panel'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-white/[0.08]" />
                <span className="mx-3 text-[11px] font-medium text-[#7C93B0]">o continúa con</span>
                <div className="flex-grow border-t border-white/[0.08]" />
              </div>

              <button
                type="button"
                disabled={googleLoading}
                onClick={handleGoogleLogin}
                className="w-full py-3 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.12] text-white text-xs font-semibold flex items-center justify-center gap-2.5 transition cursor-pointer disabled:opacity-50"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.37 24 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.37 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                </svg>
                <span>{googleLoading ? 'Conectando con Google...' : 'Continuar con Google'}</span>
              </button>

              {showDemoMode && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={onDemoLogin}
                    className="w-full py-2.5 rounded-xl btn-glass text-xs font-semibold text-[#C8D6E8] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5 text-[#D8B25A]" />
                    <span>Explorar demostración interactiva</span>
                  </button>
                </div>
              )}
            </form>
          )}

          {/* RECOVERY */}
          {mode === 'recovery' && (
            <form onSubmit={handleResetPassword} noValidate className="space-y-4">
              <div>
                <label htmlFor="b2b-recovery-email" className="text-xs font-semibold text-[#B8C7DC] mb-1.5 block">
                  Correo de tu cuenta
                </label>
                <div className="flex items-center gap-2.5 glass-input rounded-xl px-3.5 py-3">
                  <Mail className="w-4 h-4 text-[#8B93A7] shrink-0" />
                  <input
                    id="b2b-recovery-email"
                    name="email"
                    autoComplete="email"
                    type="email"
                    placeholder="nombre@tunegocio.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#5B728F]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 btn-gold disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'Enviando enlace...' : 'Enviar enlace de recuperación'}
              </button>

              <button
                type="button"
                onClick={() => { setMode('login'); setErrorMsg(''); setSuccessMsg('') }}
                className="w-full py-2 text-xs font-semibold text-[#9AA3B8] hover:text-white transition cursor-pointer"
              >
                ← Volver a iniciar sesión
              </button>
            </form>
          )}

          {/* REGISTER */}
          {mode === 'register' && (
            <form onSubmit={handleSignUp} noValidate className="space-y-5">
              <div>
                <label htmlFor="b2b-register-biz" className="text-xs font-semibold text-[#B8C7DC] mb-1.5 block">
                  Nombre comercial del negocio
                </label>
                <div className="flex items-center gap-2.5 glass-input rounded-xl px-3.5 py-3">
                  <Building2 className="w-4 h-4 text-[#8B93A7] shrink-0" />
                  <input
                    id="b2b-register-biz"
                    name="organization"
                    autoComplete="organization"
                    type="text"
                    placeholder="ej. Clínica Dental Centro o Atelier Norte"
                    value={businessName}
                    onChange={e => setBusinessName(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#5B728F]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-[#B8C7DC]">
                    Giro del negocio
                  </label>
                  <span className="text-[11px] text-[#D8B25A] font-medium">
                    Personaliza tu panel automáticamente
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                  {VERTICAL_LIST.map(vt => {
                    const isSelected = verticalKey === vt.id
                    const isPilot = vt.availability === 'assisted_pilot'
                    return (
                      <button
                        key={vt.id}
                        type="button"
                        onClick={() => {
                          setVerticalKey(vt.id)
                          setErrorMsg('')
                        }}
                        className={`p-3 rounded-2xl border text-left transition relative flex flex-col gap-2 cursor-pointer ${
                          isSelected
                            ? isPilot
                              ? 'bg-amber-500/15 border-amber-400/60 shadow-[0_0_20px_rgba(245,158,11,0.16)]'
                              : 'bg-[#D8B25A]/15 border-[#D8B25A] shadow-[0_0_20px_rgba(216,178,90,0.18)]'
                            : 'bg-white/[0.03] border-white/[0.08] hover:border-white/25 hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            isSelected
                              ? isPilot
                                ? 'bg-amber-400 text-[#0B0C10]'
                                : 'bg-[#D8B25A] text-[#0B0C10]'
                              : 'bg-white/[0.06] text-[#C8D6E8]'
                          }`}>
                            <CategoryIcon iconKey={vt.iconKey} className="w-4 h-4" />
                          </span>
                          {isPilot ? (
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/20 text-amber-200 border border-amber-400/35 leading-tight text-right">
                              Piloto asistido
                            </span>
                          ) : isSelected ? (
                            <Check className="w-3.5 h-3.5 text-[#D8B25A]" />
                          ) : null}
                        </div>
                        <div>
                          <p className={`text-xs font-bold leading-tight ${isSelected ? 'text-white' : 'text-[#D6E1F0]'}`}>
                            {vt.label}
                          </p>
                          <p className="text-[10px] text-[#8B93A7] leading-snug mt-0.5 line-clamp-2">
                            {vt.description}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                </div>

                {selectedVertical.availability === 'assisted_pilot' && (
                  <div className="mt-3 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/35 space-y-2.5">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-amber-200">
                        Piloto asistido · {selectedVertical.label}
                      </p>
                      <p className="text-[11px] text-[#D6E1F0] leading-relaxed">
                        Este giro usa módulos especializados que activamos contigo. Para abrir tu agenda hoy mismo en minutos, elige un giro activo o usa <strong>Otro Negocio (Citas 1-a-1)</strong>.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setVerticalKey('general')
                        setErrorMsg('')
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#D8B25A] hover:bg-[#E8C875] text-[#0B0C10] text-[11px] font-bold cursor-pointer transition"
                    >
                      Usar Otro Negocio (Citas 1-a-1)
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="b2b-register-email" className="text-xs font-semibold text-[#B8C7DC] mb-1.5 block">
                    Correo electrónico
                  </label>
                  <div className="flex items-center gap-2.5 glass-input rounded-xl px-3.5 py-3">
                    <Mail className="w-4 h-4 text-[#8B93A7] shrink-0" />
                    <input
                      id="b2b-register-email"
                      name="email"
                      autoComplete="email"
                      type="email"
                      placeholder="contacto@tunegocio.com"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      required
                      className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#5B728F]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="b2b-register-password" className="text-xs font-semibold text-[#B8C7DC] mb-1.5 block">
                    Contraseña
                  </label>
                  <div className="flex items-center gap-2.5 glass-input rounded-xl px-3.5 py-3">
                    <Lock className="w-4 h-4 text-[#8B93A7] shrink-0" />
                    <input
                      id="b2b-register-password"
                      name="new-password"
                      autoComplete="new-password"
                      type={showPwd ? 'text' : 'password'}
                      placeholder="Mínimo 6 caracteres"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      required
                      minLength={6}
                      className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#5B728F]"
                    />
                    <button
                      type="button"
                      aria-label="Mostrar u ocultar contraseña"
                      onClick={() => setShowPwd(!showPwd)}
                      className="text-[#8B93A7] hover:text-white transition cursor-pointer"
                    >
                      {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.09] text-[11px] text-[#B8C7DC] leading-snug cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedLegal}
                  onChange={e => setAcceptedLegal(e.target.checked)}
                  className="mt-0.5 accent-[#D8B25A] rounded shrink-0"
                />
                <span>
                  He leído y acepto el{' '}
                  <a href="/contrato-b2b" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">
                    Contrato SaaS B2B y Anexo DPA
                  </a>
                  , los{' '}
                  <a href="/terminos" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">
                    Términos de Uso
                  </a>{' '}
                  y el{' '}
                  <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="text-[#E8C875] underline hover:text-white">
                    Aviso de Privacidad (LFPDPPP)
                  </a>
                  .
                </span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 btn-gold disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <span className="w-4 h-4 border-2 border-[#FFFFFF] border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <Building2 className="w-4 h-4" />
                    <span>Crear cuenta y comenzar</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Footer */}
      <footer className="pb-6 px-4 text-center relative z-10 space-y-1.5">
        <p className="text-[11px] text-[#7D93B2] tracking-wide">
          Elevate Node · Plataforma de gestión y reservas para todo tipo de negocios
        </p>
        <p className="text-[11px] text-[#7D93B2] flex items-center justify-center gap-2 flex-wrap">
          <a href="/privacidad" target="_blank" rel="noopener noreferrer" className="hover:text-[#E8C875] underline">
            Aviso de Privacidad
          </a>
          <span>·</span>
          <a href="/terminos" target="_blank" rel="noopener noreferrer" className="hover:text-[#E8C875] underline">
            Términos de Uso
          </a>
          <span>·</span>
          <a href="/contrato-b2b" target="_blank" rel="noopener noreferrer" className="hover:text-[#E8C875] underline">
            Contrato B2B &amp; DPA
          </a>
        </p>
      </footer>
    </div>
  )
}
