import React, { useState, useEffect } from 'react'
import './index.css'
import { LoginPage } from './pages/LoginPage'
import { LobbyPage } from './pages/LobbyPage'
import { BusinessPage } from './pages/BusinessPage'
import { AppointmentsPage } from './pages/AppointmentsPage'
import { ProfilePage } from './pages/ProfilePage'
import { ManageAppointmentPage } from './pages/ManageAppointmentPage'
import { supabase } from './lib/supabase'

type View = 'login' | 'lobby' | 'business'
type BottomTab = 'inicio' | 'citas' | 'perfil' | 'ajustes'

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

function getDirectBusinessFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const paramBiz = params.get('b') || params.get('negocio') || params.get('business')
    if (paramBiz && paramBiz.trim()) return paramBiz.trim()

    const pathSlug = window.location.pathname.replace(/^\/+|\/+$/g, '')
    if (pathSlug && !['login', 'lobby', 'citas', 'perfil', 'ajustes'].includes(pathSlug.toLowerCase())) {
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
  const [tab, setTab]                 = useState<BottomTab>('inicio')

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
    } = supabase.auth.onAuthStateChange((_event, session) => {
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

  // Invitado sin ID falso para no violar UUID en appointments.user_id
  const handleGuestLogin = () => {
    setUser({ email: 'invitado@elevatenode.com', isGuest: true })
    setView('lobby')
  }

  // Vista directa de autogestión por ?manage=<uuid> (sin obligar login)
  if (manageToken) {
    return (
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
    )
  }

  if (loading) return <div className="min-h-screen bg-[#F0F2F5] flex items-center justify-center text-[#0A1628]">Cargando...</div>
  if (view === 'login') return <LoginPage onGuestLogin={handleGuestLogin} />

  return (
    <div className="relative min-h-screen">
      {/* Vista principal según la pestaña o selección de negocio */}
      {tab === 'citas' ? (
        <AppointmentsPage
          onExplore={() => { setTab('inicio'); setView('lobby'); setSelectedBiz(null) }}
          onManageAppointment={(token) => setManageToken(token)}
        />
      ) : tab === 'perfil' || tab === 'ajustes' ? (
        <ProfilePage
          userEmail={user?.email || 'invitado@elevatenode.com'}
          userName={user?.isGuest ? 'Invitado' : (user?.email?.split('@')[0] || 'Cliente')}
          onGoToAppointments={() => setTab('citas')}
        />
      ) : view === 'business' && selectedBiz ? (
        <BusinessPage
          businessId={selectedBiz}
          onBack={handleBack}
          tab={tab}
          onTabChange={setTab}
          userId={user?.isGuest ? undefined : user?.id}
          userName={user?.isGuest ? '' : (user?.email?.split('@')[0] || '')}
        />
      ) : (
        <LobbyPage onSelectBusiness={handleSelectBiz} />
      )}

      {/* Barra de navegación inferior global persistente */}
      <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-[#E2E6EC] z-40 max-w-2xl mx-auto">
        <div className="flex">
          {(['inicio', 'citas', 'perfil', 'ajustes'] as const).map(t => {
            const icons: Record<typeof t, string> = { inicio: '🏠', citas: '📅', perfil: '👤', ajustes: '⚙️' }
            const labels: Record<typeof t, string> = { inicio: 'Inicio', citas: 'Citas', perfil: 'Perfil', ajustes: 'Ajustes' }
            const isActive = tab === t
            return (
              <button
                key={t}
                onClick={() => {
                  setTab(t)
                  if (t === 'inicio' && !selectedBiz) setView('lobby')
                }}
                className={`flex-1 flex flex-col items-center gap-1 py-3 transition ${isActive ? 'text-[#0A1628]' : 'text-[#A0ADB8]'}`}
              >
                <span className="text-lg">{icons[t]}</span>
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
