import React, { useState, useEffect, useRef, useCallback, Suspense, lazy } from 'react'
import './index.css'
import { Home, Calendar, Bell, User, BellRing, LogIn, X, Loader2 } from 'lucide-react'
import { LoginPage } from './pages/LoginPage'
import { LobbyPage } from './pages/LobbyPage'
import { supabase } from './lib/supabase'
import { translateUserError, consumeAuthUrlError } from './lib/uiUtils'
import { useIOSInstallState } from './hooks/useIOSInstallState'
import { subscribeClientWebPush } from './lib/pushSubscription'

const BusinessPage = lazy(() => import('./pages/BusinessPage').then(m => ({ default: m.BusinessPage })))
const AppointmentsPage = lazy(() => import('./pages/AppointmentsPage').then(m => ({ default: m.AppointmentsPage })))
const ProfilePage = lazy(() => import('./pages/ProfilePage').then(m => ({ default: m.ProfilePage })))
const ManageAppointmentPage = lazy(() => import('./pages/ManageAppointmentPage').then(m => ({ default: m.ManageAppointmentPage })))
const NotificationCenter = lazy(() => import('./components/NotificationCenter').then(m => ({ default: m.NotificationCenter })))
const LegalPage = lazy(() => import('./pages/LegalPage').then(m => ({ default: m.LegalPage })))

type LegalDoc = 'privacidad' | 'terminos'

type View = 'login' | 'lobby' | 'business'
type BottomTab = 'inicio' | 'citas' | 'alertas' | 'perfil'

interface AuthUser { id?: string; email: string; fullName?: string; avatarUrl?: string; isGuest?: boolean }

function getManageTokenFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const token = params.get('manage')
    if (token && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token.trim())) {
      return token.trim()
    }
  } catch {
    // ignore URL parse errors
  }
  return null
}

function getInitialTabFromUrl(): BottomTab {
  try {
    const params = new URLSearchParams(window.location.search)
    const t = params.get('tab')
    if (t === 'citas' || t === 'alertas' || t === 'perfil' || t === 'inicio') return t
    if (t === 'ajustes') return 'perfil'
  } catch {
    // ignore
  }
  return 'inicio'
}

function getLegalDocFromUrl(): LegalDoc | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const q = (params.get('legal') || '').trim().toLowerCase()
    if (q === 'privacidad' || q === 'terminos') return q
    const path = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase()
    if (path === 'privacidad' || path === 'terminos') return path
  } catch {
    // ignore
  }
  return null
}

function getDirectBusinessFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const paramBiz = params.get('b') || params.get('negocio') || params.get('business')
    if (paramBiz && paramBiz.trim()) return paramBiz.trim()

    const pathSlug = window.location.pathname.replace(/^\/+|\/+$/g, '')
    if (pathSlug && !['login', 'lobby', 'citas', 'perfil', 'ajustes', 'alertas', 'privacidad', 'terminos', 'legal'].includes(pathSlug.toLowerCase())) {
      return pathSlug
    }
  } catch {
    // ignore URL parse errors
  }
  return null
}

export default function App() {
  const [legalDoc, setLegalDoc]       = useState<LegalDoc | null>(() => getLegalDocFromUrl())
  const [isOnline, setIsOnline]       = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))

  useEffect(() => {
    const onOnline = () => setIsOnline(true)
    const onOffline = () => setIsOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  const offlineBanner = !isOnline ? (
    <div
      role="status"
      className="fixed top-0 inset-x-0 z-[100] bg-amber-500 text-[#0A1628] text-xs font-bold text-center py-1.5 px-3 shadow-md"
    >
      Sin conexión a internet — reconectando...
    </div>
  ) : null
  const [manageToken, setManageToken] = useState<string | null>(() => getManageTokenFromUrl())
  const [directBiz, setDirectBiz]     = useState<string | null>(() => (getLegalDocFromUrl() ? null : getDirectBusinessFromUrl()))
  const directBizRef                  = useRef<string | null>(directBiz)
  directBizRef.current                = directBiz
  const [view, setView]               = useState<View>(() => (directBiz ? 'business' : 'login'))
  const [user, setUser]               = useState<AuthUser | null>(() => (directBiz ? { email: '', isGuest: true } : null))
  const [loading, setLoading]         = useState(!directBiz && !getManageTokenFromUrl())
  const [selectedBiz, setSelectedBiz] = useState<string | null>(directBiz)
  const [tab, setTab]                 = useState<BottomTab>(() => getInitialTabFromUrl())
  const [inBookingFlow, setInBookingFlow] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const [clientPhone, setClientPhone] = useState(() => {
    try { return localStorage.getItem('elevate_b2c_phone') || '' } catch { return '' }
  })
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [recoveryMsg, setRecoveryMsg] = useState('')
  const [recoverySaving, setRecoverySaving] = useState(false)
  const [authUrlError, setAuthUrlError] = useState<string>(() => consumeAuthUrlError() || '')
  const businessStepBackRef = useRef<(() => boolean) | null>(null)
  const navSnapshotRef = useRef({ manageToken: null as string | null, view: 'login' as View, tab: 'inicio' as BottomTab })
  navSnapshotRef.current = { manageToken, view, tab }
  const iosState = useIOSInstallState('elevate_b2c_standalone_prompt')
  const [standalonePromptDismissed, setStandalonePromptDismissed] = useState(false)
  const [standalonePushBusy, setStandalonePushBusy] = useState(false)
  const [standalonePushMsg, setStandalonePushMsg] = useState<string | null>(null)

  const handleStandaloneGoogleLogin = async () => {
    try {
      await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.href },
      })
    } catch {
      // ignore
    }
  }

  const handleStandaloneEnablePush = async () => {
    if (!user?.id || user.isGuest) return
    setStandalonePushBusy(true)
    const res = await subscribeClientWebPush(user.id)
    setStandalonePushBusy(false)
    setStandalonePushMsg(res.message)
    iosState.refreshPermission()
    if (res.ok) {
      setTimeout(() => setStandalonePromptDismissed(true), 1200)
    }
  }

  useEffect(() => {
    const onPopState = () => {
      const nextLegal = getLegalDocFromUrl()
      setLegalDoc(nextLegal)
      if (nextLegal) return
      const snap = navSnapshotRef.current
      if (snap.manageToken) {
        setManageToken(null)
        try {
          const url = new URL(window.location.href)
          if (url.searchParams.has('manage')) {
            url.searchParams.delete('manage')
            window.history.replaceState({}, '', url.toString())
          }
        } catch {
          // ignore
        }
        return
      }
      if (snap.view === 'business' && businessStepBackRef.current && businessStepBackRef.current()) {
        return
      }
      if (snap.view === 'business') {
        setSelectedBiz(null)
        setView('lobby')
        return
      }
      if (snap.tab !== 'inicio') {
        setTab('inicio')
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const pushNavHistory = (tag: string) => {
    try {
      window.history.pushState({ elevateNav: tag }, '', window.location.href)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        setAuthUrlError('')
        setUser({
          id: session.user.id,
          email: session.user.email || '',
          fullName: session.user.user_metadata?.full_name || session.user.user_metadata?.name || '',
          avatarUrl: session.user.user_metadata?.avatar_url || session.user.user_metadata?.picture || '',
          isGuest: false,
        })
        if (!directBizRef.current) setView('lobby')
      } else if (!directBizRef.current) {
        setUser(null)
        setView('login')
      }
      setLoading(false)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true)
      }
      if (session?.user) {
        setAuthUrlError('')
        try {
          if (window.location.hash.includes('access_token=') || window.location.hash.includes('type=')) {
            window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}`)
          }
        } catch {
          // ignore
        }
        setUser({
          id: session.user.id,
          email: session.user.email || '',
          fullName: session.user.user_metadata?.full_name || session.user.user_metadata?.name || '',
          avatarUrl: session.user.user_metadata?.avatar_url || session.user.user_metadata?.picture || '',
          isGuest: false,
        })
        setView(prev => (prev === 'login' ? 'lobby' : prev))
      } else if (!directBizRef.current) {
        setUser(null)
        setView('login')
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  const handleSelectBiz = (id: string) => {
    pushNavHistory('business')
    setSelectedBiz(id)
    setView('business')
  }
  const handleBack = () => {
    directBizRef.current = null
    setDirectBiz(null)
    setSelectedBiz(null)
    setView('lobby')
    try {
      window.history.replaceState({}, '', '/')
    } catch {
      // ignore
    }
  }

  const handleOpenManageAppointment = (token: string) => {
    try {
      window.history.pushState({ elevateNav: 'manage' }, '', `/?manage=${encodeURIComponent(token)}`)
    } catch {
      // ignore
    }
    setManageToken(token)
  }

  const handleChangeTab = (next: BottomTab) => {
    if (next !== 'inicio' && tab === 'inicio') {
      pushNavHistory(`tab-${next}`)
    }
    setTab(next)
    if (next === 'inicio' && !selectedBiz) setView('lobby')
  }

  const handleGuestLogin = () => {
    setUser({ email: '', isGuest: true })
    setView('lobby')
  }

  const handleRequestLogin = () => {
    setDirectBiz(null)
    setSelectedBiz(null)
    setUser(null)
    setTab('inicio')
    setView('login')
    try {
      window.history.replaceState({}, '', '/')
    } catch {
      // ignore
    }
  }

  const handleUpdateRecoveredPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newPassword.length < 6) {
      setRecoveryMsg('La contraseña debe tener al menos 6 caracteres.')
      return
    }
    setRecoverySaving(true)
    setRecoveryMsg('')
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    setRecoverySaving(false)
    if (error) {
      setRecoveryMsg(translateUserError(error.message))
    } else {
      setRecoveryMode(false)
      setNewPassword('')
    }
  }

  const handleNotificationNavigate = useCallback((actionUrl: string) => {
    try {
      const parsed = new URL(actionUrl, window.location.origin)
      const manage = parsed.searchParams.get('manage')
      if (manage) {
        setManageToken(manage)
        return
      }
      const nextTab = parsed.searchParams.get('tab')
      if (nextTab === 'citas' || nextTab === 'perfil' || nextTab === 'inicio' || nextTab === 'alertas') {
        setTab(nextTab)
      }
    } catch {
      setTab('citas')
    }
  }, [])

  if (legalDoc) {
    return (
      <Suspense fallback={<div className="min-h-screen pearl-bg flex items-center justify-center text-[#0A1628] text-sm">Cargando documento legal...</div>}>
        <LegalPage
          initialDoc={legalDoc}
          onSwitchDoc={(next) => setLegalDoc(next)}
          onBack={() => {
            setLegalDoc(null)
            try {
              window.history.replaceState({}, '', '/')
            } catch {
              // ignore
            }
          }}
        />
      </Suspense>
    )
  }

  if (recoveryMode) {
    return (
      <div className="min-h-screen pearl-bg flex items-center justify-center px-4">
        <form onSubmit={handleUpdateRecoveredPassword} className="w-full max-w-sm glass-card-light rounded-3xl p-7 space-y-4">
          <h1 className="text-xl font-bold text-[#0A1628]">Nueva contraseña</h1>
          <p className="text-xs text-[#5C6D85]">Ingresa una nueva contraseña para continuar en Elevate Node.</p>
          <input
            type="password"
            minLength={6}
            required
            placeholder="Mínimo 6 caracteres"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            className="w-full glass-input-light rounded-xl px-4 py-3 text-sm text-[#0A1628] outline-none"
          />
          {recoveryMsg && <p className="text-xs text-rose-600 font-semibold">{recoveryMsg}</p>}
          <button
            type="submit"
            disabled={recoverySaving}
            className="btn-cta w-full py-3 rounded-xl text-sm disabled:opacity-50 cursor-pointer"
          >
            {recoverySaving ? 'Actualizando...' : 'Guardar nueva contraseña'}
          </button>
        </form>
      </div>
    )
  }

  if (manageToken) {
    return (
      <Suspense fallback={<div className="min-h-screen pearl-bg flex items-center justify-center text-[#0A1628] text-sm">Cargando cita...</div>}>
        <ManageAppointmentPage
          token={manageToken}
          onBack={() => {
            setManageToken(null)
            try {
              const url = new URL(window.location.href)
              if (url.searchParams.has('manage')) {
                url.searchParams.delete('manage')
                window.history.replaceState({}, '', url.toString())
              }
            } catch {
              // ignore
            }
          }}
        />
      </Suspense>
    )
  }

  if (loading) {
    return (
      <div className="min-h-screen pearl-bg flex items-center justify-center">
        <div className="glass-card-light rounded-2xl px-6 py-4 flex items-center gap-3 text-sm font-medium text-[#0A1628]">
          <span className="w-4 h-4 border-2 border-[#0A1628] border-t-transparent rounded-full animate-spin" />
          <span>Cargando...</span>
        </div>
      </div>
    )
  }

  if (view === 'login') return <LoginPage onGuestLogin={handleGuestLogin} initialError={authUrlError} />

  const navItems: Array<{ id: BottomTab; label: string; icon: React.ReactNode }> = [
    { id: 'inicio',  label: 'Inicio',  icon: <Home className="w-4 h-4" /> },
    { id: 'citas',   label: 'Citas',   icon: <Calendar className="w-4 h-4" /> },
    { id: 'alertas', label: 'Avisos',  icon: <Bell className="w-4 h-4" /> },
    { id: 'perfil',  label: 'Cuenta',  icon: <User className="w-4 h-4" /> },
  ]

  return (
    <div className="relative min-h-screen pearl-bg">
      {offlineBanner}
      <Suspense fallback={null}>
        <NotificationCenter
          userId={user?.isGuest ? undefined : user?.id}
          clientPhone={clientPhone}
          isTabView={tab === 'alertas'}
          onUnreadChange={setUnreadCount}
          onNavigate={handleNotificationNavigate}
        />
      </Suspense>

      {tab !== 'alertas' && (
        <Suspense fallback={<div className="min-h-screen pearl-bg flex items-center justify-center text-[#0A1628] text-sm">Cargando...</div>}>
          {tab === 'citas' ? (
            <AppointmentsPage
              onExplore={() => { setTab('inicio'); setView('lobby'); setSelectedBiz(null) }}
              onManageAppointment={handleOpenManageAppointment}
            />
          ) : tab === 'perfil' ? (
            <ProfilePage
              userId={user?.isGuest ? undefined : user?.id}
              userEmail={user?.isGuest ? '' : (user?.email || '')}
              userName={user?.isGuest ? 'Visitante' : (user?.fullName || user?.email?.split('@')[0] || 'Cliente')}
              onGoToAppointments={() => handleChangeTab('citas')}
              onPhoneSaved={setClientPhone}
              onRequestLogin={handleRequestLogin}
            />
          ) : view === 'business' && selectedBiz ? (
            <BusinessPage
              businessId={selectedBiz}
              onBack={handleBack}
              tab={tab === 'inicio' ? 'inicio' : 'perfil'}
              onTabChange={(next) => handleChangeTab(next === 'ajustes' ? 'perfil' : next)}
              onBookingFlowChange={setInBookingFlow}
              onManageAppointment={handleOpenManageAppointment}
              onBackRef={businessStepBackRef}
              userId={user?.isGuest ? undefined : user?.id}
              userName={user?.isGuest ? '' : (user?.fullName || user?.email?.split('@')[0] || '')}
              userEmail={user?.isGuest ? '' : (user?.email || '')}
            />
          ) : (
            <LobbyPage onSelectBusiness={handleSelectBiz} />
          )}
        </Suspense>
      )}

      {/* Glass Floating Dock con cápsula deslizante (FX-08, oculto durante el checkout) */}
      {!(inBookingFlow && view === 'business' && tab === 'inicio') && (() => {
        const activeIdx = Math.max(0, navItems.findIndex(n => n.id === tab))
        return (
          <div className="fixed bottom-3 inset-x-0 z-40 px-4 pointer-events-none">
            <nav className="max-w-md mx-auto glass-dock-light rounded-2xl p-1.5 pointer-events-auto">
              <div className="relative grid grid-cols-4 gap-1">
                <div
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 left-0 rounded-xl bg-[#0A1628] shadow-sm transition-transform duration-300"
                  style={{
                    width: 'calc((100% - 12px) / 4)',
                    transform: `translateX(calc(${activeIdx * 100}% + ${activeIdx * 4}px))`,
                    transitionTimingFunction: 'cubic-bezier(0.34, 1.35, 0.64, 1)',
                  }}
                />
                {navItems.map(item => {
                  const isActive = tab === item.id
                  return (
                    <button
                      key={item.id}
                      onClick={() => handleChangeTab(item.id)}
                      className={`relative z-10 flex flex-col items-center justify-center gap-1 py-2 rounded-xl transition-colors duration-200 cursor-pointer active:scale-95 ${
                        isActive
                          ? 'text-[#F4D584]'
                          : 'text-[#5C6D85] hover:text-[#0A1628]'
                      }`}
                    >
                      <span className="relative">
                        {item.icon}
                        {item.id === 'alertas' && unreadCount > 0 && (
                          <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                            {unreadCount}
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] font-semibold leading-none">{item.label}</span>
                    </button>
                  )
                })}
              </div>
            </nav>
          </div>
        )
      })()}
      {/* Modal de bienvenida en iPhone PWA instalada (resuelve aislamiento de sesión y dispara permiso push en 1 toque) */}
      {iosState.isStandalone &&
        !loading &&
        !inBookingFlow &&
        !standalonePromptDismissed &&
        ((!user || user.isGuest) || iosState.needsPushPrompt) && (
          <div
            className="fixed inset-0 z-[85] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
            onClick={() => setStandalonePromptDismissed(true)}
          >
            <div
              className="w-full max-w-sm bg-[#F8FAFD] rounded-3xl p-5 shadow-2xl border border-[#0A1628]/10 space-y-4 text-left"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-[#0A1628]">
                    {!user || user.isGuest ? '¡Bienvenido a tu app!' : 'Activa las alertas de tu cita'}
                  </h3>
                  <p className="text-xs text-[#5C6D85] mt-1 leading-snug">
                    {!user || user.isGuest
                      ? 'Conecta tu cuenta en 1 toque para ver tu cita guardada y recibir recordatorios.'
                      : 'Recibe al instante tu confirmación de pago y tu recordatorio 24h antes.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setStandalonePromptDismissed(true)}
                  className="p-1 text-[#8E9DB3] hover:text-[#0A1628] cursor-pointer"
                  aria-label="Cerrar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {standalonePushMsg && (
                <p className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                  {standalonePushMsg}
                </p>
              )}

              {!user || user.isGuest ? (
                <button
                  type="button"
                  onClick={handleStandaloneGoogleLogin}
                  className="w-full py-3.5 rounded-2xl bg-[#0A1628] text-[#F4D584] text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Iniciar con Google</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={standalonePushBusy}
                  onClick={handleStandaloneEnablePush}
                  className="w-full py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {standalonePushBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellRing className="w-4 h-4" />}
                  <span>Activar alertas de mi cita</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setStandalonePromptDismissed(true)}
                className="w-full text-xs font-semibold text-[#5C6D85] hover:text-[#0A1628] cursor-pointer"
              >
                Ahora no
              </button>
            </div>
          </div>
        )}
    </div>
  )
}
