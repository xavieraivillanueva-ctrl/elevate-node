import React, { useState } from 'react'
import { ElevateLogo } from '../components/ElevateLogo'
import { Eye, EyeOff, Lock, Mail, Sparkles, ArrowRight, User, Check } from 'lucide-react'
import { supabase } from '../lib/supabase'

const showDemoMode = import.meta.env.VITE_ENABLE_DEMO_MODE !== 'false'

interface LoginPageProps {
  onGuestLogin?: () => void
}

export const LoginPage: React.FC<LoginPageProps> = ({ onGuestLogin }) => {
  const [isRegister, setIsRegister] = useState(false)
  const [isRecovery, setIsRecovery] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [successMsg, setSuccessMsg] = useState('')

  const handle = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg('')
    setSuccessMsg('')

    if (isRecovery) {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin,
      })
      if (error) setErrorMsg(error.message)
      else setSuccessMsg('Te enviamos un correo con el enlace para restablecer tu contraseña.')
      setLoading(false)
      return
    }

    if (isRegister) {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            name: name || email.split('@')[0],
            role: 'client',
          },
        },
      })
      if (error) setErrorMsg(error.message)
      else setSuccessMsg('Cuenta creada con éxito. Revisa tu correo o inicia sesión con tu contraseña.')
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) setErrorMsg(error.message)
    }
    setLoading(false)
  }

  return (
    <div className="min-h-screen bg-[#F0F2F5] circuit-bg flex flex-col">

      {/* Header */}
      <header className="px-6 py-5">
        <ElevateLogo variant="light" size="md" showTagline tagline="PLATAFORMA MULTIMODAL" />
      </header>

      {/* Main */}
      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-sm">

          {/* Card */}
          <div className="bg-white rounded-3xl shadow-xl shadow-[#0A1628]/10 border border-[#E2E6EC] p-8">

            {/* Title */}
            <div className="text-center mb-7">
              <h1 className="text-2xl font-black text-[#0A1628] leading-tight">
                {isRecovery ? 'Recuperar Contraseña' : isRegister ? 'Crear Cuenta' : 'Bienvenido'}
              </h1>
              <p className="text-sm text-[#6B7B8F] mt-1">
                {isRecovery
                  ? 'Te enviaremos un enlace seguro a tu correo'
                  : isRegister
                    ? 'Regístrate gratis en Elevate Node'
                    : 'Inicia sesión para agendar tu cita'}
              </p>
            </div>

            <form onSubmit={handle} className="space-y-4">

              {/* Name (register only) */}
              {isRegister && !isRecovery && (
                <div>
                  <label className="text-xs font-bold text-[#0A1628] uppercase tracking-wider mb-1.5 block">
                    Nombre completo
                  </label>
                  <div className="flex items-center gap-2.5 bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-3.5 py-3 focus-within:border-[#0A1628] transition">
                    <User className="w-4 h-4 text-[#6B7B8F] shrink-0" />
                    <input
                      type="text"
                      placeholder="Tu nombre"
                      value={name}
                      onChange={e => setName(e.target.value)}
                      className="bg-transparent text-sm text-[#0A1628] outline-none w-full placeholder:text-[#A0ADB8]"
                    />
                  </div>
                </div>
              )}

              {/* Email */}
              <div>
                <label className="text-xs font-bold text-[#0A1628] uppercase tracking-wider mb-1.5 block">
                  Correo electrónico
                </label>
                <div className="flex items-center gap-2.5 bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-3.5 py-3 focus-within:border-[#0A1628] transition">
                  <Mail className="w-4 h-4 text-[#6B7B8F] shrink-0" />
                  <input
                    type="email"
                    placeholder="tu@correo.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    className="bg-transparent text-sm text-[#0A1628] outline-none w-full placeholder:text-[#A0ADB8]"
                  />
                </div>
              </div>

              {/* Password */}
              {!isRecovery && (
                <div>
                  <label className="text-xs font-bold text-[#0A1628] uppercase tracking-wider mb-1.5 block">
                    Contraseña
                  </label>
                  <div className="flex items-center gap-2.5 bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-3.5 py-3 focus-within:border-[#0A1628] transition">
                    <Lock className="w-4 h-4 text-[#6B7B8F] shrink-0" />
                    <input
                      type={showPwd ? 'text' : 'password'}
                      placeholder="••••••••"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      required
                      className="bg-transparent text-sm text-[#0A1628] outline-none w-full placeholder:text-[#A0ADB8]"
                    />
                    <button type="button" onClick={() => setShowPwd(!showPwd)} className="text-[#6B7B8F] hover:text-[#0A1628] transition">
                      {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {/* Forgot */}
              {!isRegister && !isRecovery && (
                <div className="text-right">
                  <button
                    type="button"
                    onClick={() => { setIsRecovery(true); setErrorMsg(''); setSuccessMsg('') }}
                    className="text-xs text-[#D4A017] hover:underline font-semibold cursor-pointer"
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>
              )}

              {successMsg && (
                <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-center flex items-center justify-center gap-1.5">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}

              {errorMsg && (
                <div className="text-xs text-red-500 bg-red-50 border border-red-200 rounded-xl p-3 text-center">
                  {errorMsg}
                </div>
              )}

              {/* Submit */}
              <button
                type="submit"
                disabled={loading || !email || (!isRecovery && !password)}
                className="btn-cta w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-60 mt-2 cursor-pointer"
              >
                {loading ? (
                  <span className="w-4 h-4 border-2 border-[#D4A017] border-t-transparent rounded-full animate-spin" />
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
                  className="w-full py-2 text-xs font-bold text-[#6B7B8F] hover:text-[#0A1628] cursor-pointer"
                >
                  ← Volver a Iniciar sesión
                </button>
              )}
            </form>

            {!isRecovery && (
              <>
                {/* Divider */}
                <div className="my-5 flex items-center gap-3">
                  <div className="flex-1 h-px bg-[#E2E6EC]" />
                  <span className="text-xs text-[#A0ADB8] font-medium">o continúa con</span>
                  <div className="flex-1 h-px bg-[#E2E6EC]" />
                </div>

                {/* Google / Prueba directa */}
                <div className="space-y-2.5">
                  {showDemoMode && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onGuestLogin) {
                          onGuestLogin()
                        }
                      }}
                      className="w-full py-3 rounded-xl border-2 border-[#0A1628] bg-[#0A1628] text-white hover:bg-[#1A2B45] text-sm font-bold flex items-center justify-center gap-2.5 transition shadow-sm cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 text-[#D4A017]" />
                      <span>Entrar en Modo Prueba (Ver App Directo)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={loading}
                    onClick={async () => {
                      setLoading(true)
                      setErrorMsg('')
                      try {
                        const { error } = await supabase.auth.signInWithOAuth({
                          provider: 'google',
                          options: {
                            redirectTo: window.location.origin,
                            queryParams: {
                              access_type: 'offline',
                              prompt: 'consent',
                            },
                          },
                        })
                        if (error) {
                          setErrorMsg('Google Auth no está activo aún en tu proyecto de Supabase.')
                          setLoading(false)
                        }
                      } catch {
                        setErrorMsg('Google Auth pendiente de activar en Supabase.')
                        setLoading(false)
                      }
                    }}
                    className="w-full py-2.5 rounded-xl border border-[#E2E6EC] bg-white hover:bg-[#F8F9FB] text-xs font-semibold text-[#0A1628] flex items-center justify-center gap-2.5 transition disabled:opacity-50 cursor-pointer"
                  >
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                    </svg>
                    <span>{loading ? 'Conectando...' : 'Continuar con Google (OAuth)'}</span>
                  </button>
                </div>

                {/* Toggle */}
                <p className="text-center text-xs text-[#6B7B8F] mt-5">
                  {isRegister ? '¿Ya tienes cuenta?' : '¿Eres nuevo en Elevate Node?'}{' '}
                  <button onClick={() => { setIsRegister(!isRegister); setErrorMsg(''); setSuccessMsg('') }} className="text-[#D4A017] font-bold hover:underline">
                    {isRegister ? 'Iniciar sesión' : 'Crear cuenta gratis'}
                  </button>
                </p>
              </>
            )}
          </div>

          {/* Footer note */}
          <p className="text-center text-[10px] text-[#A0ADB8] mt-6 leading-relaxed">
            Al continuar aceptas los Términos de Servicio y la<br />
            Política de Privacidad de Elevate Node.
          </p>
        </div>
      </main>
    </div>
  )
}
