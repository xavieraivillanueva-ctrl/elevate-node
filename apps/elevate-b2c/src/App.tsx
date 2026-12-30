import React, { useState, useEffect, useRef, useCallback, Suspense } from 'react'
import './index.css'
import { Home, Calendar, Bell, User, BellRing, LogIn, X, Loader2 } from 'lucide-react'
import { LoginPage } from './pages/LoginPage'
import { LobbyPage } from './pages/LobbyPage'
import { supabase } from './lib/supabase'
import { lazyWithRetry } from './lib/chunkRecovery'
import { translateUserError, consumeAuthUrlError } from './lib/uiUtils'
import { useIOSInstallState } from './hooks/useIOSInstallState'
import { subscribeClientWebPush } from './lib/pushSubscription'
import {
  applyB2CTheme,
  getStoredB2CTheme,
  isValidB2CTheme,
  resetB2CThemeForGuest,
} from './data/b2cThemes'

const BusinessPage = lazyWithRetry(() => import('./pages/BusinessPage').then(m => ({ default: m.BusinessPage })))
const AppointmentsPage = lazyWithRetry(() => import('./pages/AppointmentsPage').then(m => ({ default: m.AppointmentsPage })))
const ProfilePage = lazyWithRetry(() => import('./pages/ProfilePage').then(m => ({ default: m.ProfilePage })))
const ManageAppointmentPage = lazyWithRetry(() => import('./pages/ManageAppointmentPage').then(m => ({ default: m.ManageAppointmentPage })))
const NotificationCenter = lazyWithRetry(() => import('./components/NotificationCenter').then(m => ({ default: m.NotificationCenter })))
const LegalPage = lazyWithRetry(() => import('./pages/LegalPage').then(m => ({ default: m.LegalPage })))

type LegalDoc = 'privacidad' | 'terminos'

type View = 'login' | 'lobby' | 'business'
type BottomTab = 'inicio' | 'citas' | 'alertas' | 'perfil'

interface AuthUser { id?: string; email: string; fullName?: string; avatarUrl?: string; phone?: string; isGuest?: boolean }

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

function getRepeatServiceFromUrl(): string | null {
  try {
    const val = new URLSearchParams(window.location.search).get('repeat_service')
    if (val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim())) {
      return val.trim()
    }
  } catch {
    // ignore URL parse errors
  }
  return null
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

const RESERVED_PATHS = ['login', 'lobby', 'citas', 'perfil', 'ajustes', 'alertas', 'privacidad', 'terminos', 'legal']
const NAV_STATE_KEY = 'elevate_b2c_nav_state'
const PENDING_BIZ_KEY = 'elevate_b2c_pending_biz'
const PENDING_REF_CODE_KEY = 'elevate_b2c_pending_ref_code'

// Capture ?ref=CODIGO immediately so it survives Google/email login redirects
try {
  const refParam = new URLSearchParams(window.location.search).get('ref')
  if (refParam && /^[a-zA-Z0-9-]{4,24}$/.test(refParam.trim())) {
    localStorage.setItem(PENDING_REF_CODE_KEY, refParam.trim().toUpperCase())
  }
} catch {
  // ignore storage/URL errors
}

function readPendingBiz(): string | null {
  try {
    const raw = localStorage.getItem(PENDING_BIZ_KEY)
    return isValidBizSlug(raw) ? raw.trim() : null
  } catch {
    return null
  }
}

function savePendingBiz(slug: string | null): void {
  try {
    if (slug && isValidBizSlug(slug)) localStorage.setItem(PENDING_BIZ_KEY, slug.trim())
    else localStorage.removeItem(PENDING_BIZ_KEY)
  } catch {
    // ignore storage errors
  }
}

interface PersistedNavState {
  view: View
  selectedBiz: string | null
  tab: BottomTab
  isGuest?: boolean
}

function isValidBizSlug(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  const cleaned = raw.trim()
  if (!cleaned) return false
  return !RESERVED_PATHS.includes(cleaned.toLowerCase())
}

function readPersistedNavState(): PersistedNavState | null {
  try {
    const raw = localStorage.getItem(NAV_STATE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedNavState> | null
    if (!parsed || typeof parsed !== 'object') return null
    const view: View = parsed.view === 'business' || parsed.view === 'lobby' || parsed.view === 'login' ? parsed.view : 'lobby'
    const tab: BottomTab = parsed.tab === 'citas' || parsed.tab === 'alertas' || parsed.tab === 'perfil' || parsed.tab === 'inicio' ? parsed.tab : 'inicio'
    const selectedBiz = isValidBizSlug(parsed.selectedBiz) ? parsed.selectedBiz.trim() : null
    return {
      view: selectedBiz ? 'business' : view,
      selectedBiz,
      tab,
      isGuest: Boolean(parsed.isGuest),
    }
  } catch {
    return null
  }
}

function savePersistedNavState(state: PersistedNavState): void {
  try {
    localStorage.setItem(NAV_STATE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage errors
  }
}

function buildNavUrl(bizSlug: string | null, tab: BottomTab): string {
  const path = bizSlug ? `/${encodeURIComponent(bizSlug)}` : '/'
  const qs = tab !== 'inicio' ? `?tab=${tab}` : ''
  return `${path}${qs}`
}

function getDirectBusinessFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const paramBiz = params.get('b') || params.get('negocio') || params.get('business')
    if (paramBiz && isValidBizSlug(paramBiz)) return paramBiz.trim()

    const pathSlug = window.location.pathname.replace(/^\/+|\/+$/g, '')
    if (isValidBizSlug(pathSlug)) {
      return pathSlug.trim()
    }
  } catch {
    // ignore URL parse errors
  }
  return null
}

function hasExplicitTabInUrl(): boolean {
  try {
    const t = new URLSearchParams(window.location.search).get('tab')
    return t === 'citas' || t === 'alertas' || t === 'perfil' || t === 'inicio' || t === 'ajustes'
  } catch {
    return false
  }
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
  const initialNavRef                 = useRef<{
    persisted: PersistedNavState | null
    urlBiz: string | null
    initialBiz: string | null
    initialTab: BottomTab
    initialView: View
    restoredFromStorage: boolean
  } | null>(null)
  if (!initialNavRef.current) {
    const hasLegal = Boolean(getLegalDocFromUrl())
    const hasManage = Boolean(getManageTokenFromUrl())
    const persisted = readPersistedNavState()
    const urlBiz = hasLegal ? null : getDirectBusinessFromUrl()
    if (urlBiz) savePendingBiz(urlBiz)
    const pendingBiz = hasLegal || hasManage ? null : readPendingBiz()
    const initialBiz = hasLegal || hasManage ? null : (urlBiz || pendingBiz || persisted?.selectedBiz || null)
    const initialTab: BottomTab = hasExplicitTabInUrl()
      ? getInitialTabFromUrl()
      : (persisted?.tab || 'inicio')
    const initialView: View = initialBiz ? 'business' : 'lobby'
    initialNavRef.current = {
      persisted,
      urlBiz,
      initialBiz,
      initialTab,
      initialView,
      restoredFromStorage: Boolean(!hasLegal && !hasManage && !urlBiz && (pendingBiz || persisted?.selectedBiz)),
    }
  }
  const initNav = initialNavRef.current

  const [directBiz, setDirectBiz]     = useState<string | null>(initNav.initialBiz)
  const directBizRef                  = useRef<string | null>(directBiz)
  directBizRef.current                = directBiz
  const [view, setView]               = useState<View>(initNav.initialView)
  const [user, setUser]               = useState<AuthUser | null>(() => (initNav.initialBiz ? null : { email: '', isGuest: true }))
  const isGuestRef                    = useRef<boolean>(!initNav.initialBiz)
  isGuestRef.current                  = Boolean(user?.isGuest ?? true)
  const [loading, setLoading]         = useState(Boolean(initNav.initialBiz))
  const [selectedBiz, setSelectedBiz] = useState<string | null>(initNav.initialBiz)
  const selectedBizRef                = useRef<string | null>(selectedBiz)
  selectedBizRef.current              = selectedBiz
  const [repeatServiceId, setRepeatServiceId] = useState<string | null>(() => getRepeatServiceFromUrl())
  const [tab, setTab]                 = useState<BottomTab>(initNav.initialTab)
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
  const navSnapshotRef = useRef({ manageToken: null as string | null, view: 'login' as View, tab: 'inicio' as BottomTab, selectedBiz: null as string | null })
  navSnapshotRef.current = { manageToken, view, tab, selectedBiz }

  // Restore clean partner URL when reopened from PWA start_url "/" using persisted state
  useEffect(() => {
    if (legalDoc || manageToken) return
    if (initNav.restoredFromStorage && initNav.initialBiz) {
      try {
        window.history.replaceState({ elevateNav: 'business' }, '', buildNavUrl(initNav.initialBiz, initNav.initialTab))
      } catch {
        // ignore
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Persist current screen so reload / PWA reopen returns to the exact partner & tab
  useEffect(() => {
    if (loading || legalDoc || manageToken || view === 'login') return
    savePersistedNavState({
      view: selectedBiz ? 'business' : view,
      selectedBiz,
      tab,
      isGuest: Boolean(user?.isGuest),
    })
  }, [loading, legalDoc, manageToken, view, selectedBiz, tab, user?.isGuest])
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
      if (snap.view === 'login' && !getDirectBusinessFromUrl()) {
        savePendingBiz(null)
        directBizRef.current = null
        selectedBizRef.current = null
        setDirectBiz(null)
        setSelectedBiz(null)
        isGuestRef.current = true
        setUser({ email: '', isGuest: true })
        setTab('inicio')
        setView('lobby')
        savePersistedNavState({ view: 'lobby', selectedBiz: null, tab: 'inicio', isGuest: true })
        try {
          window.history.replaceState({}, '', '/')
        } catch {
          // ignore
        }
        return
      }
      if (snap.view === 'business' && businessStepBackRef.current && businessStepBackRef.current()) {
        return
      }
      if (snap.view === 'business') {
        directBizRef.current = null
        selectedBizRef.current = null
        setDirectBiz(null)
        setSelectedBiz(null)
        setView('lobby')
        setTab('inicio')
        savePersistedNavState({ view: 'lobby', selectedBiz: null, tab: 'inicio', isGuest: isGuestRef.current })
        try {
          window.history.replaceState({}, '', '/')
        } catch {
          // ignore
        }
        return
      }
      if (snap.tab !== 'inicio') {
        setTab('inicio')
        try {
          window.history.replaceState({}, '', buildNavUrl(snap.selectedBiz, 'inicio'))
        } catch {
          // ignore
        }
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    const applyAuthenticatedSession = (sessionUser: any) => {
      const currentBiz = selectedBizRef.current || directBizRef.current
      const pendingBiz = readPendingBiz()
      const targetBiz = currentBiz || pendingBiz
      const rawMetaPhone = String(sessionUser?.user_metadata?.phone || '').replace(/\D/g, '')
      const metaPhone = rawMetaPhone.length >= 10 ? rawMetaPhone.slice(-10) : ''

      setAuthUrlError('')
      if (metaPhone.length === 10) {
        setClientPhone(metaPhone)
        try { localStorage.setItem('elevate_b2c_phone', metaPhone) } catch {}
      }

      const metaTheme = sessionUser?.user_metadata?.app_theme
      const nextTheme = isValidB2CTheme(metaTheme) ? metaTheme : getStoredB2CTheme(sessionUser.id)
      applyB2CTheme(nextTheme, { persistLocal: true, userId: sessionUser.id })

      setUser({
        id: sessionUser.id,
        email: sessionUser.email || '',
        fullName: sessionUser.user_metadata?.full_name || sessionUser.user_metadata?.name || '',
        avatarUrl: sessionUser.user_metadata?.avatar_url || sessionUser.user_metadata?.picture || '',
        phone: metaPhone || undefined,
        isGuest: false,
      })

      if (targetBiz) {
        savePendingBiz(null)
        directBizRef.current = targetBiz
        selectedBizRef.current = targetBiz
        setDirectBiz(targetBiz)
        setSelectedBiz(targetBiz)
        setView('business')
        try {
          const targetPath = `/${encodeURIComponent(targetBiz)}`
          if (window.location.pathname !== targetPath) {
            window.history.replaceState({ elevateNav: 'business' }, '', buildNavUrl(targetBiz, navSnapshotRef.current.tab))
          }
        } catch {
          // ignore
        }
      } else {
        setView(prev => (prev === 'login' ? 'lobby' : prev))
      }
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      const currentBiz = selectedBizRef.current || directBizRef.current || readPendingBiz()
      if (session?.user) {
        applyAuthenticatedSession(session.user)
      } else if (currentBiz) {
        resetB2CThemeForGuest()
        savePendingBiz(currentBiz)
        directBizRef.current = currentBiz
        selectedBizRef.current = currentBiz
        setDirectBiz(currentBiz)
        setSelectedBiz(currentBiz)
        setUser(null)
        setView('login')
      } else {
        resetB2CThemeForGuest()
        setUser(prev => prev || { email: '', isGuest: true })
        setView(prev => (prev === 'login' ? 'login' : 'lobby'))
      }
      setLoading(false)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const currentBiz = selectedBizRef.current || directBizRef.current || readPendingBiz()
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true)
      }
      if (session?.user) {
        try {
          if (window.location.hash.includes('access_token=') || window.location.hash.includes('type=')) {
            window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}`)
          }
        } catch {
          // ignore
        }
        applyAuthenticatedSession(session.user)
      } else if (currentBiz) {
        resetB2CThemeForGuest()
        savePendingBiz(currentBiz)
        directBizRef.current = currentBiz
        selectedBizRef.current = currentBiz
        setDirectBiz(currentBiz)
        setSelectedBiz(currentBiz)
        setUser(null)
        setView('login')
      } else {
        resetB2CThemeForGuest()
        setUser(prev => prev || { email: '', isGuest: true })
        setView(prev => (prev === 'login' ? 'login' : 'lobby'))
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  const handleSelectBiz = (id: string) => {
    const cleanId = id.trim()
    directBizRef.current = cleanId
    selectedBizRef.current = cleanId
    setDirectBiz(cleanId)
    setSelectedBiz(cleanId)
    setTab('inicio')
    if (!user || user.isGuest) {
      savePendingBiz(cleanId)
      setUser(null)
      setView('login')
      try {
        window.history.pushState({ elevateNav: 'login' }, '', buildNavUrl(cleanId, 'inicio'))
      } catch {
        // ignore
      }
      return
    }
    setView('business')
    savePersistedNavState({ view: 'business', selectedBiz: cleanId, tab: 'inicio', isGuest: Boolean(user?.isGuest) })
    try {
      window.history.pushState({ elevateNav: 'business' }, '', buildNavUrl(cleanId, 'inicio'))
    } catch {
      // ignore
    }
  }
  const handleBack = () => {
    directBizRef.current = null
    selectedBizRef.current = null
    setDirectBiz(null)
    setSelectedBiz(null)
    setTab('inicio')
    setView('lobby')
    savePersistedNavState({ view: 'lobby', selectedBiz: null, tab: 'inicio', isGuest: Boolean(user?.isGuest) })
    try {
      window.history.replaceState({}, '', '/')
    } catch {
      // ignore
    }
  }

  const handleExitLoginToLobby = () => {
    savePendingBiz(null)
    directBizRef.current = null
    selectedBizRef.current = null
    setDirectBiz(null)
    setSelectedBiz(null)
    isGuestRef.current = true
    setUser({ email: '', isGuest: true })
    setTab('inicio')
    setView('lobby')
    savePersistedNavState({ view: 'lobby', selectedBiz: null, tab: 'inicio', isGuest: true })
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
    const currentBiz = selectedBizRef.current
    const nextUrl = buildNavUrl(currentBiz, next)
    try {
      if (next !== 'inicio' && tab === 'inicio') {
        window.history.pushState({ elevateNav: `tab-${next}` }, '', nextUrl)
      } else {
        window.history.replaceState({ elevateNav: `tab-${next}` }, '', nextUrl)
      }
    } catch {
      // ignore
    }
    setTab(next)
    if (next === 'inicio' && !currentBiz) setView('lobby')
    savePersistedNavState({
      view: currentBiz ? 'business' : 'lobby',
      selectedBiz: currentBiz,
      tab: next,
      isGuest: Boolean(user?.isGuest),
    })
  }

  const handleGuestLogin = () => {
    isGuestRef.current = true
    setUser({ email: '', isGuest: true })
    setView('lobby')
    savePersistedNavState({ view: 'lobby', selectedBiz: null, tab: 'inicio', isGuest: true })
  }

  const handleRequestLogin = () => {
    const activeBiz = selectedBizRef.current || directBizRef.current
    if (activeBiz) {
      savePendingBiz(activeBiz)
    } else {
      savePendingBiz(null)
      try { localStorage.removeItem(NAV_STATE_KEY) } catch {}
    }
    isGuestRef.current = false
    setUser(null)
    setTab('inicio')
    setView('login')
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
      const bizParam = parsed.searchParams.get('b') || parsed.searchParams.get('negocio') || parsed.searchParams.get('business')
      const repeatParam = parsed.searchParams.get('repeat_service')
      if (bizParam && isValidBizSlug(bizParam)) {
        const cleanBiz = bizParam.trim()
        setRepeatServiceId(repeatParam ? repeatParam.trim() : null)
        directBizRef.current = cleanBiz
        selectedBizRef.current = cleanBiz
        setDirectBiz(cleanBiz)
        setSelectedBiz(cleanBiz)
        setTab('inicio')
        setView('business')
        savePersistedNavState({ view: 'business', selectedBiz: cleanBiz, tab: 'inicio', isGuest: Boolean(user?.isGuest) })
        try {
          const qs = repeatParam ? `?repeat_service=${encodeURIComponent(repeatParam.trim())}` : ''
          window.history.pushState({ elevateNav: 'business' }, '', `/${encodeURIComponent(cleanBiz)}${qs}`)
        } catch {
          // ignore
        }
        return
      }
      const nextTab = parsed.searchParams.get('tab')
      if (nextTab === 'citas' || nextTab === 'perfil' || nextTab === 'inicio' || nextTab === 'alertas') {
        setTab(nextTab)
      }
    } catch {
      setTab('citas')
    }
  }, [user?.isGuest])

  const handleRepeatService = useCallback((businessSlugOrId: string, serviceId?: string | null) => {
    const cleanBiz = (businessSlugOrId || '').trim()
    if (!cleanBiz) return
    setRepeatServiceId(serviceId || null)
    handleSelectBiz(cleanBiz)
  }, [])

  const handleRepeatServiceConsumed = useCallback(() => {
    setRepeatServiceId(null)
    try {
      const url = new URL(window.location.href)
      if (url.searchParams.has('repeat_service')) {
        url.searchParams.delete('repeat_service')
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
      }
    } catch {
      // ignore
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

  if (view === 'login') {
    return (
      <LoginPage
        onGuestLogin={handleGuestLogin}
        onBackToDirectory={handleExitLoginToLobby}
        initialError={authUrlError}
        targetBusinessSlug={selectedBiz || directBiz || readPendingBiz()}
      />
    )
  }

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
              onExplore={handleBack}
              onManageAppointment={handleOpenManageAppointment}
              onRepeatService={handleRepeatService}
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
              userPhone={user?.isGuest ? clientPhone : (user?.phone || clientPhone)}
              onPhoneSaved={setClientPhone}
              repeatServiceId={repeatServiceId}
              onRepeatServiceConsumed={handleRepeatServiceConsumed}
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
                          ? 'b2c-dock-btn-active'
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
