import React, { useState, useEffect, Suspense, lazy } from 'react'
import './index.css'
import { LoginPage } from './pages/LoginPage'
import { LobbyPage } from './pages/LobbyPage'
import { supabase } from './lib/supabase'

const BusinessPage = lazy(() => import('./pages/BusinessPage').then(m => ({ default: m.BusinessPage })))
const AppointmentsPage = lazy(() => import('./pages/AppointmentsPage').then(m => ({ default: m.AppointmentsPage })))
const ProfilePage = lazy(() => import('./pages/ProfilePage').then(m => ({ default: m.ProfilePage })))
const ManageAppointmentPage = lazy(() => import('./pages/ManageAppointmentPage').then(m => ({ default: m.ManageAppointmentPage })))
const NotificationCenter = lazy(() => import('./components/NotificationCenter').then(m => ({ default: m.NotificationCenter })))

type View = 'login' | 'lobby' | 'business'
type BottomTab = 'inicio' | 'citas' | 'alertas' | 'perfil'

interface AuthUser { id?: string; email: string; isGuest?: boolean }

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

function getDirectBusinessFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const paramBiz = params.get('b') || params.get('negocio') || params.get('business')
    if (paramBiz && paramBiz.trim()) return paramBiz.trim()

    const pathSlug = window.location.pathname.replace(/^\/+|\/+$/g, '')
    if (pathSlug && !['login', 'lobby', 'citas', 'perfil', 'ajustes', 'alertas'].includes(pathSlug.toLowerCase())) {
      return pathSlug
    }
  } catch {
    // ignore URL parse errors
  }
  return null
}

export default function App() {
  const [manageToken, setManageToken] = useState<string | null>(() => getManageTokenFromUrl())
  const [directBiz]                   = useState<string | null>(() => getDirectBusinessFromUrl())
  const [view, setView]               = useState<View>(() => (directBiz ? 'business' : 'login'))
  const [user, setUser]               = useState<AuthUser | null>(() => (directBiz ? { email: 'invitado@elevatenode.com', isGuest: true } : null))
  const [loading, setLoading]         = useState(!directBiz && !getManageTokenFromUrl())
  const [selectedBiz, setSelectedBiz] = useState<string | null>(directBiz)
  const [tab, setTab]                 = useState<BottomTab>(() => getInitialTabFromUrl())
  const [unreadCount, setUnreadCount] = useState(0)
  const [clientPhone, setClientPhone] = useState(() => {
    try { return localStorage.getItem('elevate_b2c_phone') || '' } catch { return '' }
  })
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [recoveryMsg, setRecoveryMsg] = useState('')
  const [recoverySaving, setRecoverySaving] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.user) {
        setUser({ id: session.user.id, email: session.user.email || '', isGuest: false })
        if (!directBiz) setView('lobby')
      } else if (!directBiz) {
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
        setUser({ id: session.user.id, email: session.user.email || '', isGuest: false })
        setView(prev => (prev === 'login' ? 'lobby' : prev))
      } else if (!directBiz) {
        setUser(null)
        setView('login')
      }
    })

    return () => subscription.unsubscribe()
  }, [directBiz])

  const handleSelectBiz = (id: string) => { setSelectedBiz(id); setView('business') }
  const handleBack = () => { setSelectedBiz(null); setView('lobby') }

  const handleGuestLogin = () => {
    setUser({ email: 'invitado@elevatenode.com', isGuest: true })
    setView('lobby')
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
      setRecoveryMsg(error.message)
    } else {
      setRecoveryMode(false)
      setNewPassword('')
    }
  }

  const handleNotificationNavigate = (actionUrl: string) => {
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
  }

  if (recoveryMode) {
    return (
      <div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center px-4">
        <form onSubmit={handleUpdateRecoveredPassword} className="w-full max-w-sm bg-white border border-[#E2E6EC] rounded-3xl p-7 shadow-xl space-y-4">
          <h1 className="text-xl font-black text-[#0A1628]">Nueva Contraseña</h1>
          <p className="text-xs text-[#6B7B8F]">Ingresa tu nueva contraseña para continuar en Elevate Node.</p>
          <input
            type="password"
            minLength={6}
            required
            placeholder="Mínimo 6 caracteres"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-4 py-3 text-sm text-[#0A1628] outline-none focus:border-[#0A1628]"
          />
          {recoveryMsg && <p className="text-xs text-red-600 font-bold">{recoveryMsg}</p>}
          <button
            type="submit"
            disabled={recoverySaving}
            className="btn-cta w-full py-3 rounded-xl text-sm disabled:opacity-50"
          >
            {recoverySaving ? 'Actualizando...' : 'Guardar Nueva Contraseña'}
          </button>
        </form>
      </div>
    )
  }

  if (manageToken) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center text-[#0A1628]">Cargando...</div>}>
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

  if (loading) return <div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center text-[#0A1628]">Cargando...</div>
  if (view === 'login') return <LoginPage onGuestLogin={handleGuestLogin} />

  return (
    <div className="relative min-h-screen">
      {/* Pop-up Realtime global + Pestaña Alertas */}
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
        <Suspense fallback={<div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center text-[#0A1628]">Cargando...</div>}>
          {tab === 'citas' ? (
            <AppointmentsPage
              onExplore={() => { setTab('inicio'); setView('lobby'); setSelectedBiz(null) }}
              onManageAppointment={(token) => setManageToken(token)}
            />
          ) : tab === 'perfil' ? (
            <ProfilePage
              userId={user?.isGuest ? undefined : user?.id}
              userEmail={user?.email || 'invitado@elevatenode.com'}
              userName={user?.isGuest ? 'Invitada' : (user?.email?.split('@')[0] || 'Clienta')}
              onGoToAppointments={() => setTab('citas')}
              onPhoneSaved={setClientPhone}
            />
          ) : view === 'business' && selectedBiz ? (
            <BusinessPage
              businessId={selectedBiz}
              onBack={handleBack}
              tab={tab === 'inicio' ? 'inicio' : 'perfil'}
              onTabChange={(next) => setTab(next === 'ajustes' ? 'perfil' : next)}
              userId={user?.isGuest ? undefined : user?.id}
              userName={user?.isGuest ? '' : (user?.email?.split('@')[0] || '')}
            />
          ) : (
            <LobbyPage onSelectBusiness={handleSelectBiz} />
          )}
        </Suspense>
      )}

      {/* Barra de navegación inferior global persistente */}
      <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-[#E2E6EC] z-40 max-w-2xl mx-auto">
        <div className="flex">
          {(['inicio', 'citas', 'alertas', 'perfil'] as const).map(t => {
            const icons: Record<typeof t, string> = { inicio: '🏠', citas: '📅', alertas: '🔔', perfil: '👤' }
            const labels: Record<typeof t, string> = { inicio: 'Inicio', citas: 'Citas', alertas: 'Alertas', perfil: 'Perfil' }
            const isActive = tab === t
            return (
              <button
                key={t}
                onClick={() => {
                  setTab(t)
                  if (t === 'inicio' && !selectedBiz) setView('lobby')
                }}
                className={`relative flex-1 flex flex-col items-center gap-1 py-3 transition ${isActive ? 'text-[#0A1628]' : 'text-[#A0ADB8]'}`}
              >
                <span className="text-lg relative">
                  {icons[t]}
                  {t === 'alertas' && unreadCount > 0 && (
                    <span className="absolute -top-1 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-black flex items-center justify-center">
                      {unreadCount}
                    </span>
                  )}
                </span>
                <span className={`text-[10px] font-bold ${isActive ? 'text-[#0A1628]' : 'text-[#A0ADB8]'}`}>{labels[t]}</span>
                {isActive && <div className="w-1 h-1 rounded-full bg-[#D4A017]" />}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
