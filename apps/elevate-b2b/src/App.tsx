import React, { useState, useEffect, Suspense } from 'react'
import './index.css'
import { LoginPage } from './pages/LoginPage'
import { StaffMobilePortal, readStoredStaffSession } from './components/StaffMobilePortal'
import { supabase } from './lib/supabase'
import { lazyWithRetry } from './lib/chunkRecovery'
import { translateUserError, consumeAuthUrlError } from './lib/uiUtils'
import { applyB2BTheme, getStoredB2BTheme, resetB2BThemeForLoggedOut } from './data/b2bThemes'

const CockpitPage = lazyWithRetry(() => import('./pages/CockpitPage').then(m => ({ default: m.CockpitPage })))
const LegalPage = lazyWithRetry(() => import('./pages/LegalPage').then(m => ({ default: m.LegalPage })))

import type { LegalDocB2B } from './lib/legalConstants'

function getLegalDocFromUrl(): LegalDocB2B | null {
  try {
    const q = (new URLSearchParams(window.location.search).get('legal') || '').trim().toLowerCase()
    if (q === 'privacidad' || q === 'terminos' || q === 'contrato-b2b') return q
    const path = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase()
    if (path === 'privacidad' || path === 'terminos' || path === 'contrato-b2b') return path
  } catch {
    // ignore
  }
  return null
}

type Section = 'cockpit' | 'agenda' | 'clientas' | 'escaparate' | 'servicios' | 'staff' | 'contabilidad' | 'inventario' | 'sucursales' | 'perfil' | 'ajustes'

const VALID_SECTIONS: Section[] = [
  'cockpit', 'agenda', 'clientas', 'escaparate', 'servicios', 'staff',
  'contabilidad', 'inventario', 'sucursales', 'perfil', 'ajustes',
]

function readInitialSectionFromUrl(): Section {
  try {
    const raw = new URLSearchParams(window.location.search).get('section')
    if (raw && VALID_SECTIONS.includes(raw as Section)) {
      return raw as Section
    }
  } catch {
    // ignore
  }
  return 'cockpit'
}

const DEMO_STORAGE_KEY = 'elevate_b2b_demo_mode'

function readStoredDemoMode(): boolean {
  try {
    return sessionStorage.getItem(DEMO_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function writeStoredDemoMode(enabled: boolean) {
  try {
    if (enabled) sessionStorage.setItem(DEMO_STORAGE_KEY, '1')
    else sessionStorage.removeItem(DEMO_STORAGE_KEY)
  } catch {
    // ignore
  }
}

export default function App() {
  const [legalDoc, setLegalDoc] = useState<LegalDocB2B | null>(() => getLegalDocFromUrl())
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))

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
      className="fixed top-0 inset-x-0 z-[100] bg-amber-500 text-[#0B0C10] text-xs font-bold text-center py-1.5 px-3 shadow-md"
    >
      Sin conexión a internet — reconectando...
    </div>
  ) : null
  const [staffModeParams, setStaffModeParams] = useState<{
    active: boolean
    staffId: string | null
    businessId: string | null
    qrToken: string | null
  }>(() => {
    try {
      const qs = new URLSearchParams(window.location.search)
      const qStaff = qs.get('staff_id')
      const qBiz = qs.get('biz')
      const qQr = qs.get('qr_token')
      if (qStaff && qBiz) {
        return { active: true, staffId: qStaff, businessId: qBiz, qrToken: qQr }
      }
      const stored = readStoredStaffSession()
      if (stored) {
        return { active: true, staffId: stored.staffId, businessId: stored.businessId, qrToken: null }
      }
    } catch {
      // ignore
    }
    return { active: false, staffId: null, businessId: null, qrToken: null }
  })
  const [session, setSession] = useState<any>(null)
  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => readStoredDemoMode())
  const [loading, setLoading] = useState(true)
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [recoveryMsg, setRecoveryMsg] = useState('')
  const [recoverySaving, setRecoverySaving] = useState(false)
  const [initialSection, setInitialSection] = useState<Section>(() => readInitialSectionFromUrl())
  const [authUrlError, setAuthUrlError] = useState<string>(() => consumeAuthUrlError() || '')

  useEffect(() => {
    let active = true

    const ensureFreshSession = async (currentSession: any) => {
      if (!currentSession?.expires_at) return currentSession
      const msLeft = currentSession.expires_at * 1000 - Date.now()
      if (msLeft > 60_000) return currentSession
      try {
        const { data: refData, error: refErr } = await supabase.auth.refreshSession()
        if (!refErr && refData?.session) return refData.session
      } catch {
        // Offline or transient refresh error: keep current session so UI can retry gracefully
      }
      return currentSession
    }

    supabase.auth.getSession().then(async ({ data: { session: initialSession } }) => {
      const freshSession = await ensureFreshSession(initialSession)
      if (!active) return
      setSession(freshSession)
      if (freshSession) {
        setIsDemoMode(false)
        writeStoredDemoMode(false)
        setAuthUrlError('')
      }
      setLoading(false)
    })

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return
      supabase.auth.getSession().then(({ data: { session: cur } }) => {
        if (!cur?.expires_at) return
        if (cur.expires_at * 1000 - Date.now() <= 120_000) {
          void supabase.auth.refreshSession().catch(() => {})
        }
      })
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session)
      if (session) {
        setIsDemoMode(false)
        writeStoredDemoMode(false)
        setAuthUrlError('')
        try {
          if (window.location.hash.includes('access_token=') || window.location.hash.includes('type=')) {
            window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}`)
          }
        } catch {
          // ignore
        }
      }
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true)
      }
    })

    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisibilityChange)
      subscription.unsubscribe()
    }
  }, [])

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

  useEffect(() => {
    if (loading) return
    if (staffModeParams.active) {
      applyB2BTheme(getStoredB2BTheme(staffModeParams.businessId), false)
      return
    }
    if (!session && !isDemoMode) {
      resetB2BThemeForLoggedOut()
    }
  }, [loading, session, isDemoMode, staffModeParams.active, staffModeParams.businessId])

  useEffect(() => {
    const onPopState = () => setLegalDoc(getLegalDocFromUrl())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  if (legalDoc) {
    return (
      <>
        {offlineBanner}
        <Suspense
          fallback={
            <div className="min-h-screen obsidian-bg flex items-center justify-center">
              <div className="glass-card rounded-2xl px-6 py-4 flex items-center gap-3">
                <span className="w-4 h-4 border-2 border-[#D8B25A] border-t-transparent rounded-full animate-spin" />
                <span className="text-sm font-medium text-[#E8EDF5]">Cargando documento legal...</span>
              </div>
            </div>
          }
        >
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
      </>
    )
  }

  if (staffModeParams.active) {
    return (
      <StaffMobilePortal
        initialStaffId={staffModeParams.staffId}
        initialBusinessId={staffModeParams.businessId}
        initialQrToken={staffModeParams.qrToken}
        onExitToOwner={() => setStaffModeParams({ active: false, staffId: null, businessId: null, qrToken: null })}
      />
    )
  }

  if (loading) {
    return (
      <div className="min-h-screen obsidian-bg flex items-center justify-center">
        <div className="glass-card rounded-2xl px-6 py-4 flex items-center gap-3">
          <span className="w-4 h-4 border-2 border-[#D8B25A] border-t-transparent rounded-full animate-spin" />
          <span className="text-sm font-medium text-[#E8EDF5]">Cargando tu espacio...</span>
        </div>
      </div>
    )
  }

  if (recoveryMode) {
    return (
      <div className="min-h-screen obsidian-bg flex items-center justify-center px-4">
        <form onSubmit={handleUpdateRecoveredPassword} className="w-full max-w-sm glass-card rounded-3xl p-7 space-y-4">
          <h1 className="text-xl font-bold text-white">Nueva contraseña</h1>
          <p className="text-xs text-[#9AA3B8]">Ingresa una contraseña segura para acceder a tu negocio.</p>
          <input
            type="password"
            minLength={6}
            required
            placeholder="Mínimo 6 caracteres"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            className="w-full glass-input rounded-xl px-4 py-3 text-sm"
          />
          {recoveryMsg && <p className="text-xs text-rose-400 font-semibold">{recoveryMsg}</p>}
          <button
            type="submit"
            disabled={recoverySaving}
            className="w-full py-3 rounded-xl btn-gold text-xs uppercase tracking-wider cursor-pointer disabled:opacity-50"
          >
            {recoverySaving ? 'Actualizando...' : 'Guardar nueva contraseña'}
          </button>
        </form>
      </div>
    )
  }

  if (!session && !isDemoMode) {
    return (
      <LoginPage
        initialError={authUrlError}
        onDemoLogin={() => {
          setInitialSection('cockpit')
          writeStoredDemoMode(true)
          setIsDemoMode(true)
        }}
        onAuthSuccess={(targetSection) => {
          if (targetSection) setInitialSection(targetSection)
          writeStoredDemoMode(false)
          setIsDemoMode(false)
        }}
      />
    )
  }

  const partnerName =
    isDemoMode
      ? 'Sofía Mendoza'
      : (session?.user?.user_metadata?.full_name ||
         session?.user?.user_metadata?.name ||
         session?.user?.email?.split('@')[0] ||
         'Socio')

  const partnerAvatarUrl: string | null =
    isDemoMode
      ? null
      : (session?.user?.user_metadata?.avatar_url ||
         session?.user?.user_metadata?.picture ||
         null)

  return (
    <>
      {offlineBanner}
      <Suspense
        fallback={
          <div className="min-h-screen obsidian-bg flex items-center justify-center">
            <div className="glass-card rounded-2xl px-6 py-4 flex items-center gap-3">
              <span className="w-4 h-4 border-2 border-[#D8B25A] border-t-transparent rounded-full animate-spin" />
              <span className="text-sm font-medium text-[#E8EDF5]">Preparando panel...</span>
            </div>
          </div>
        }
      >
        <CockpitPage
          partnerName={partnerName}
          partnerAvatarUrl={partnerAvatarUrl}
          initialSection={initialSection}
          isDemoMode={isDemoMode && !session}
          onLogout={async () => {
            resetB2BThemeForLoggedOut()
            writeStoredDemoMode(false)
            setIsDemoMode(false)
            setInitialSection('cockpit')
            if (session) {
              await supabase.auth.signOut()
            }
          }}
        />
      </Suspense>
    </>
  )
}
