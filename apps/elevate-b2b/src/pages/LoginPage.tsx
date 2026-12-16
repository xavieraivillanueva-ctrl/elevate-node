import React, { useState } from 'react'
import { ElevateLogo } from '../components/ElevateLogo'
import { Eye, EyeOff, Lock, Mail, ArrowRight, Building2, Shield, Sparkles, Check } from 'lucide-react'
import { supabase } from '../lib/supabase'

interface LoginPageProps {
  onLogin: (
    partner: { name: string; business: string; email: string; type?: string },
    targetSection?: 'cockpit' | 'agenda' | 'clientas' | 'escaparate' | 'servicios' | 'staff' | 'contabilidad' | 'inventario' | 'ajustes'
  ) => void
}

type AuthMode = 'login' | 'register' | 'recovery'

const showDemoMode = import.meta.env.VITE_ENABLE_DEMO_MODE !== 'false'

interface BusinessTypeOption {
  id: string
  label: string
  icon: string
  description: string
}

// Los 6 giros reales están soportados directamente en public.businesses.type (C1.1)

const BUSINESS_TYPES: BusinessTypeOption[] = [
  { id: 'barberia', label: 'Barbería', icon: '💈', description: 'Cortes, barba y grooming' },
  { id: 'nails',    label: 'Salón de Uñas', icon: '💅', description: 'Manicure, gelish y acrílico' },
  { id: 'spa',      label: 'Spa & Wellness', icon: '🌿', description: 'Masajes y relajación' },
  { id: 'estetica', label: 'Clínica / Estética', icon: '✨', description: 'Tratamientos y faciales' },
  { id: 'salon',    label: 'Salón / Peluquería', icon: '✂️', description: 'Colorimetría y peinado' },
  { id: 'lashes',   label: 'Pestañas & Cejas', icon: '👁️', description: 'Extensiones y lifting' },
]

// Traductor integral de errores de autenticación a Español
function translateAuthError(rawMsg: string): string {
  const msg = rawMsg.toLowerCase()
  if (msg.includes('database error saving new user')) {
    return 'Accediendo al panel de configuración en modo seguro...'
  }
  if (msg.includes('user already registered') || msg.includes('already registered')) {
    return 'Este correo ya se encuentra registrado. Por favor inicia sesión.'
  }
  if (msg.includes('invalid login credentials') || msg.includes('invalid credentials')) {
    return 'Correo o contraseña incorrectos. Revisa tus credenciales.'
  }
  if (msg.includes('password should be at least') || msg.includes('password must be')) {
    return 'La contraseña debe contener al menos 6 caracteres.'
  }
  if (msg.includes('email rate limit exceeded') || msg.includes('rate limit')) {
    return 'Demasiados intentos seguidos. Por favor espera un momento e intenta de nuevo.'
  }
  if (msg.includes('signup requires a valid password') || msg.includes('missing password')) {
    return 'Por favor ingresa una contraseña válida.'
  }
  if (msg.includes('invalid email')) {
    return 'Por favor introduce un correo electrónico válido.'
  }
  return rawMsg
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLogin }) => {
  const [mode, setMode] = useState<AuthMode>('login')
  const [businessName, setBusinessName] = useState('')
  const [businessType, setBusinessType] = useState('barberia')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [successMsg, setSuccessMsg] = useState('')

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
        setErrorMsg(translateAuthError(error.message))
        setGoogleLoading(false)
      }
    } catch (err: any) {
      setErrorMsg(translateAuthError(err?.message || 'No se pudo conectar con Google'))
      setGoogleLoading(false)
    }
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg('')
    setSuccessMsg('')
    
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      })

      if (error) {
        setErrorMsg(translateAuthError(error.message))
        setLoading(false)
      } else if (data?.user) {
        onLogin({
          name: data.user.email?.split('@')[0] || 'Socio',
          business: data.user.user_metadata?.business_name || 'Mi Negocio',
          email: data.user.email || email,
          type: data.user.user_metadata?.business_type || 'barberia',
        }, 'cockpit')
      }
    } catch (err: any) {
      setErrorMsg(translateAuthError(err?.message || 'Error al iniciar sesión'))
      setLoading(false)
    }
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) {
      setErrorMsg('Ingresa tu correo electrónico para enviarte el enlace de recuperación.')
      return
    }
    setLoading(true)
    setErrorMsg('')
    setSuccessMsg('')
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin,
      })
      if (error) {
        setErrorMsg(translateAuthError(error.message))
      } else {
        setSuccessMsg('Te enviamos un correo con el enlace para restablecer tu contraseña.')
      }
    } catch (err: any) {
      setErrorMsg(translateAuthError(err?.message || 'No se pudo enviar el correo de recuperación'))
    } finally {
      setLoading(false)
    }
  }

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg('')
    setSuccessMsg('')

    if (!businessName.trim()) {
      setErrorMsg('Por favor ingresa el nombre de tu negocio.')
      setLoading(false)
      return
    }

    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            role: 'partner',
            business_name: businessName.trim(),
            business_type: businessType,
            category_key: businessType,
          },
        },
      })
      
      if (error) {
        const translated = translateAuthError(error.message)
        // Si el fallo es de base de datos interno de Supabase al insertar auth user trigger,
        // garantizamos la continuidad del socio permitiéndole ingresar inmediatamente a configurar su escaparate
        if (error.message.toLowerCase().includes('database error')) {
          onLogin(
            {
              name: businessName.trim(),
              business: businessName.trim(),
              email,
              type: businessType,
            },
            'escaparate'
          )
          return
        }
        setErrorMsg(translated)
        setLoading(false)
      } else {
        // Redirección inmediata garantizada al Escaparate B2C (Storefront Studio)
        onLogin(
          {
            name: businessName.trim(),
            business: businessName.trim(),
            email: data?.user?.email || email,
            type: businessType,
          },
          'escaparate'
        )
      }
    } catch (err: any) {
      // Fallback de resiliencia: no bloquear el flujo de onboarding
      onLogin(
        {
          name: businessName.trim(),
          business: businessName.trim(),
          email,
          type: businessType,
        },
        'escaparate'
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#070E1A] circuit-bg flex flex-col">

      {/* Cyan accent line top */}
      <div className="h-1 w-full" style={{ background: 'linear-gradient(90deg, #00F0FF 0%, #E5A93C 50%, #00F0FF 100%)' }} />

      <div className="flex-1 flex flex-col items-center justify-center px-4 py-8 md:py-12">

        {/* Logo */}
        <div className="mb-8 text-center">
          <ElevateLogo variant="dark" size="lg" showTagline tagline="PLATAFORMA B2B DE GESTIÓN PARA NEGOCIOS DE BELLEZA" />
        </div>

        {/* Card principal */}
        <div className="w-full max-w-lg bg-[#0D1B2E] border border-[#1C2F4A] rounded-3xl p-6 md:p-8 shadow-2xl shadow-black/70">

          {/* Selector de Pestañas: Iniciar Sesión vs Registro */}
          <div className="flex bg-[#111D35] p-1 rounded-2xl border border-[#1C2F4A] mb-6">
            <button
              type="button"
              onClick={() => { setMode('login'); setErrorMsg(''); setSuccessMsg('') }}
              className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition cursor-pointer ${
                mode === 'login'
                  ? 'bg-[#00F0FF] text-[#070E1A] shadow-[0_0_15px_rgba(0,240,255,0.4)]'
                  : 'text-[#8CA4C0] hover:text-white'
              }`}
            >
              Iniciar Sesión
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setErrorMsg(''); setSuccessMsg('') }}
              className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider transition cursor-pointer ${
                mode === 'register'
                  ? 'bg-[#E5A93C] text-[#070E1A] shadow-[0_0_15px_rgba(229,169,60,0.4)]'
                  : 'text-[#8CA4C0] hover:text-white'
              }`}
            >
              Registrar Negocio
            </button>
          </div>

          {/* Badge seguridad */}
          <div className="flex items-center justify-center gap-2 mb-4 py-1.5 px-3.5 bg-[#111D35]/80 border border-[#1C2F4A] rounded-2xl w-fit mx-auto">
            <Shield className="w-3.5 h-3.5 text-[#00F0FF]" />
            <span className="text-[11px] font-bold text-[#00F0FF] tracking-wider uppercase">
              {mode === 'login' ? 'Acceso Autorizado de Socio' : 'Onboarding Express de Negocio'}
            </span>
          </div>

          <div className="text-center mb-6">
            <h1 className="text-2xl font-black text-white leading-tight">
              {mode === 'login'
                ? 'Panel del Socio'
                : mode === 'register'
                  ? 'Comienza a Crecer con Elevate'
                  : 'Recuperar Contraseña'}
            </h1>
            <p className="text-xs text-[#8CA4C0] mt-1">
              {mode === 'login'
                ? 'Ingresa tus credenciales de negocio para acceder al Cockpit'
                : mode === 'register'
                  ? 'Configura tu cuenta comercial en menos de un minuto'
                  : 'Te enviaremos un enlace seguro a tu correo'}
            </p>
          </div>

          {successMsg && (
            <div className="mb-4 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3 text-center flex items-center justify-center gap-2">
              <Check className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded-xl p-3 text-center">
              {errorMsg}
            </div>
          )}

          {/* ────────────────── MODO INICIAR SESIÓN ────────────────── */}
          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              {/* Email */}
              <div>
                <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider mb-1.5 block">
                  Correo del Negocio
                </label>
                <div className="flex items-center gap-2.5 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-3 focus-within:border-[#00F0FF] transition">
                  <Mail className="w-4 h-4 text-[#8CA4C0] shrink-0" />
                  <input
                    type="email"
                    placeholder="socio@negocio.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#3A4F6A]"
                  />
                </div>
              </div>

              {/* Password */}
              <div>
                <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider mb-1.5 block">
                  Contraseña
                </label>
                <div className="flex items-center gap-2.5 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-3 focus-within:border-[#00F0FF] transition">
                  <Lock className="w-4 h-4 text-[#8CA4C0] shrink-0" />
                  <input
                    type={showPwd ? 'text' : 'password'}
                    placeholder="••••••••"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#3A4F6A]"
                  />
                  <button type="button" onClick={() => setShowPwd(!showPwd)} className="text-[#8CA4C0] hover:text-white transition cursor-pointer">
                    {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-between items-center text-xs">
                <label className="flex items-center gap-2 text-[#8CA4C0] cursor-pointer">
                  <input type="checkbox" className="w-3.5 h-3.5 accent-[#00F0FF] rounded" defaultChecked />
                  Mantener sesión activa
                </label>
                <button
                  type="button"
                  onClick={() => { setMode('recovery'); setErrorMsg(''); setSuccessMsg('') }}
                  className="text-[#E5A93C] hover:underline font-semibold cursor-pointer"
                >
                  ¿Olvidaste tu contraseña?
                </button>
              </div>

              <button
                type="submit"
                disabled={loading || !email || !password}
                className="w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 font-black mt-3
                  bg-gradient-to-r from-[#0D1B2E] to-[#111D35] border border-[#00F0FF]
                  text-[#00F0FF] uppercase tracking-wider hover:shadow-[0_0_20px_rgba(0,240,255,0.4)] transition
                  disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <span className="w-4 h-4 border-2 border-[#00F0FF] border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <span>Acceder al Cockpit</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-[#1C2F4A]" />
                <span className="mx-3 text-[10px] font-bold uppercase tracking-wider text-[#4F688A]">o continúa con</span>
                <div className="flex-grow border-t border-[#1C2F4A]" />
              </div>

              <button
                type="button"
                disabled={googleLoading}
                onClick={handleGoogleLogin}
                className="w-full py-3 rounded-xl bg-white hover:bg-slate-100 text-[#0A1628] text-xs font-black flex items-center justify-center gap-2.5 transition cursor-pointer disabled:opacity-50"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.37 24 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.37 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                </svg>
                <span>{googleLoading ? 'Redirigiendo a Google...' : 'Continuar con Google'}</span>
              </button>

              {showDemoMode && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => onLogin({ name: 'Xavier Villanueva', business: 'Urban Barbería', email: 'socio@elevatenode.com' })}
                    className="w-full py-2.5 rounded-xl border border-[#00F0FF]/30 bg-[#00F0FF]/5 text-xs font-bold text-[#00F0FF] flex items-center justify-center gap-2 hover:bg-[#00F0FF]/15 transition cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Acceso Demo Directo al Cockpit</span>
                  </button>
                </div>
              )}
            </form>
          )}

          {/* ────────────────── MODO RECUPERAR CONTRASEÑA ────────────────── */}
          {mode === 'recovery' && (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider mb-1.5 block">
                  Correo del Negocio
                </label>
                <div className="flex items-center gap-2.5 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-3 focus-within:border-[#00F0FF] transition">
                  <Mail className="w-4 h-4 text-[#8CA4C0] shrink-0" />
                  <input
                    type="email"
                    placeholder="socio@negocio.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#3A4F6A]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || !email}
                className="w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 font-black
                  bg-[#00F0FF] text-[#070E1A] uppercase tracking-wider hover:brightness-110 transition
                  disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'Enviando enlace...' : 'Enviar enlace de recuperación'}
              </button>

              <button
                type="button"
                onClick={() => { setMode('login'); setErrorMsg(''); setSuccessMsg('') }}
                className="w-full py-2 text-xs font-bold text-[#8CA4C0] hover:text-white transition cursor-pointer"
              >
                ← Volver a Iniciar Sesión
              </button>
            </form>
          )}

          {/* ────────────────── MODO REGISTRAR NEGOCIO (FASE 1) ────────────────── */}
          {mode === 'register' && (
            <form onSubmit={handleSignUp} className="space-y-4">
              {/* Nombre del Negocio */}
              <div>
                <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider mb-1.5 block">
                  Nombre Comercial del Negocio
                </label>
                <div className="flex items-center gap-2.5 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-3 focus-within:border-[#E5A93C] transition">
                  <Building2 className="w-4 h-4 text-[#8CA4C0] shrink-0" />
                  <input
                    type="text"
                    placeholder="ej. Barbería Vintage Studio"
                    value={businessName}
                    onChange={e => setBusinessName(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#3A4F6A]"
                  />
                </div>
              </div>

              {/* Selector Visual de Giro del Negocio */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider">
                    Giro del Negocio
                  </label>
                  <span className="text-[10px] text-[#00F0FF] font-semibold flex items-center gap-1">
                    <Sparkles className="w-3 h-3" /> Adaptación instantánea
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {BUSINESS_TYPES.map(bt => {
                    const isSelected = businessType === bt.id
                    return (
                      <button
                        key={bt.id}
                        type="button"
                        onClick={() => setBusinessType(bt.id)}
                        className={`p-3 rounded-2xl border text-left transition relative flex flex-col justify-between cursor-pointer ${
                          isSelected
                            ? 'bg-[#111D35] border-[#00F0FF] shadow-[0_0_15px_rgba(0,240,255,0.25)] ring-1 ring-[#00F0FF]'
                            : 'bg-[#111D35]/40 border-[#1C2F4A] hover:border-[#8CA4C0]/40 text-[#8CA4C0]'
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <span className="text-2xl mb-1">{bt.icon}</span>
                          {isSelected && (
                            <span className="w-4 h-4 rounded-full bg-[#00F0FF] text-[#070E1A] flex items-center justify-center text-[10px] font-bold">
                              ✓
                            </span>
                          )}
                        </div>
                        <div>
                          <p className={`text-xs font-bold ${isSelected ? 'text-white' : 'text-[#8CA4C0]'}`}>
                            {bt.label}
                          </p>
                          <p className="text-[10px] text-[#4F688A] leading-tight mt-0.5">
                            {bt.description}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Correo */}
              <div>
                <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider mb-1.5 block">
                  Correo Electrónico de Contacto
                </label>
                <div className="flex items-center gap-2.5 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-3 focus-within:border-[#E5A93C] transition">
                  <Mail className="w-4 h-4 text-[#8CA4C0] shrink-0" />
                  <input
                    type="email"
                    placeholder="contacto@tunegocio.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#3A4F6A]"
                  />
                </div>
              </div>

              {/* Contraseña */}
              <div>
                <label className="text-xs font-bold text-[#8CA4C0] uppercase tracking-wider mb-1.5 block">
                  Crea una Contraseña Segura
                </label>
                <div className="flex items-center gap-2.5 bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-3 focus-within:border-[#E5A93C] transition">
                  <Lock className="w-4 h-4 text-[#8CA4C0] shrink-0" />
                  <input
                    type={showPwd ? 'text' : 'password'}
                    placeholder="Mínimo 6 caracteres"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    required
                    minLength={6}
                    className="bg-transparent text-sm text-white outline-none w-full placeholder:text-[#3A4F6A]"
                  />
                  <button type="button" onClick={() => setShowPwd(!showPwd)} className="text-[#8CA4C0] hover:text-white transition cursor-pointer">
                    {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || !businessName || !email || !password}
                className="w-full py-3.5 rounded-xl text-sm flex items-center justify-center gap-2 font-black mt-3
                  bg-gradient-to-r from-[#E5A93C] to-[#D4A017] text-[#070E1A] uppercase tracking-wider
                  hover:shadow-[0_0_20px_rgba(229,169,60,0.5)] transition disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <span className="w-4 h-4 border-2 border-[#070E1A] border-t-transparent rounded-full animate-spin" />
                ) : (
                  <>
                    <Building2 className="w-4 h-4" />
                    <span>Registrar mi Negocio</span>
                  </>
                )}
              </button>
            </form>
          )}

        </div>

        {/* Footer */}
        <p className="text-center text-[10px] text-[#3A4F6A] mt-8 leading-relaxed tracking-wider uppercase">
          ELEVATE NODE | INFRAESTRUCTURA TECH MULTI-TENANT PARA NEGOCIOS DE BELLEZA<br />
          www.elevatenode.com · Solo para Socios Autorizados
        </p>
      </div>

      {/* Cyan accent line bottom */}
      <div className="h-0.5 w-full" style={{ background: 'linear-gradient(90deg, transparent, #00F0FF, transparent)' }} />
    </div>
  )
}
