import React, { useState, useEffect, useRef } from 'react'
import {
  User, Mail, Phone, Camera, Bell, BellOff, Smartphone,
  LogOut, Loader2, Download, LogIn, Check, Copy, Hash, Crop, Palette
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ElevateLogo } from '../components/ElevateLogo'
import { IOSPushGuide } from '../components/IOSPushGuide'
import { ImageCropEditorModal } from '../components/ImageCropEditorModal'
import { useIOSInstallState } from '../hooks/useIOSInstallState'
import { translateUserError } from '../lib/uiUtils'
import {
  B2C_THEMES,
  applyB2CTheme,
  getStoredB2CTheme,
  isValidB2CTheme,
  resetB2CThemeForGuest,
  type B2CThemeId,
} from '../data/b2cThemes'
import {
  getClientPushStatus,
  subscribeClientWebPush,
  unsubscribeClientWebPush,
  B2C_PUSH_PREF_EVENT,
  type ClientPushStatus,
} from '../lib/pushSubscription'

type ProfileTab = 'datos' | 'app'

interface ProfilePageProps {
  userId?: string
  userEmail: string
  userName: string
  onGoToAppointments: () => void
  onPhoneSaved?: (phone: string) => void
  onRequestLogin?: () => void
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  userId,
  userEmail,
  userName,
  onPhoneSaved,
  onRequestLogin,
}) => {
  const [activeTab, setActiveTab] = useState<ProfileTab>('datos')

  const [fullName, setFullName] = useState(userId ? userName : '')
  const [phone, setPhone] = useState(() => {
    try { return localStorage.getItem('elevate_b2c_phone') || '' } catch { return '' }
  })
  const [email, setEmail] = useState(userEmail)
  const [avatarUrl, setAvatarUrl] = useState<string>('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileSavedMsg, setProfileSavedMsg] = useState<string | null>(null)
  const [profileErrorMsg, setProfileErrorMsg] = useState<string | null>(null)
  const [avatarCropSource, setAvatarCropSource] = useState<File | string | null>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const [installPrompt, setInstallPrompt] = useState<any>(() =>
    typeof window !== 'undefined' ? (window as any).__elevateInstallPrompt || null : null
  )
  const [pushStatus, setPushStatus] = useState<ClientPushStatus>(() => getClientPushStatus())
  const [pushBusy, setPushBusy] = useState(false)
  const [pushMsg, setPushMsg] = useState<string | null>(null)
  const themeScope = userId || 'guest'
  const [activeTheme, setActiveTheme] = useState<B2CThemeId>(() => getStoredB2CTheme(themeScope))
  const [themeSavedMsg, setThemeSavedMsg] = useState(false)

  useEffect(() => {
    const scoped = getStoredB2CTheme(themeScope)
    setActiveTheme(scoped)
    applyB2CTheme(scoped, { persistLocal: false, userId: themeScope })
  }, [themeScope])
  const [showIOSGuideModal, setShowIOSGuideModal] = useState(false)
  const iosState = useIOSInstallState('elevate_b2c_ios_pwa_dismissed')
  const [clientFolios, setClientFolios] = useState<Array<{
    business_id: string
    business_name: string
    business_slug: string
    client_number: number
    client_folio: string
    total_visits: number
  }>>([])
  const [copiedFolioKey, setCopiedFolioKey] = useState<string | null>(null)

  useEffect(() => {
    if (!userId) {
      setClientFolios([])
      return
    }
    supabase.rpc('get_my_b2c_client_folios').then(({ data, error }) => {
      if (!error && Array.isArray(data)) {
        setClientFolios(data)
      }
    })
  }, [userId])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      const meta = session?.user?.user_metadata || {}
      if (meta.full_name) setFullName(meta.full_name)
      else if (meta.name) setFullName(meta.name)
      if (meta.phone) setPhone(meta.phone)
      if (meta.avatar_url || meta.picture) setAvatarUrl(meta.avatar_url || meta.picture)
      if (isValidB2CTheme(meta.app_theme)) {
        const scope = session?.user?.id || 'guest'
        setActiveTheme(meta.app_theme)
        applyB2CTheme(meta.app_theme, { persistLocal: true, userId: scope })
      }
    })

    const syncPrompt = () => setInstallPrompt((window as any).__elevateInstallPrompt || null)
    const onBeforeInstall = (e: Event) => {
      e.preventDefault()
      ;(window as any).__elevateInstallPrompt = e
      setInstallPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('elevate-install-available', syncPrompt)
    const refreshPush = () => setPushStatus(getClientPushStatus())
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshPush()
    }
    window.addEventListener(B2C_PUSH_PREF_EVENT, refreshPush)
    window.addEventListener('focus', refreshPush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('elevate-install-available', syncPrompt)
      window.removeEventListener(B2C_PUSH_PREF_EVENT, refreshPush)
      window.removeEventListener('focus', refreshPush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingProfile(true)
    setProfileSavedMsg(null)
    setProfileErrorMsg(null)
    const rawDigits = phone.replace(/\D/g, '')
    const cleanPhone = rawDigits.length >= 10 ? rawDigits.slice(-10) : rawDigits
    try {
      if (cleanPhone) localStorage.setItem('elevate_b2c_phone', cleanPhone)
      onPhoneSaved?.(cleanPhone)
      if (userId) {
        const cleanName = fullName.trim()
        const { error } = await supabase.auth.updateUser({
          data: {
            full_name: cleanName,
            name: cleanName,
            phone: cleanPhone,
            avatar_url: avatarUrl || undefined,
          },
        })
        if (error) throw error
        const { error: syncErr } = await supabase.rpc('sync_my_b2c_profile', {
          p_full_name: cleanName,
          p_phone: cleanPhone || null,
        })
        if (syncErr) {
          console.warn('sync_my_b2c_profile warning:', syncErr.message)
        }
        setProfileSavedMsg('Tus datos se guardaron y sincronizaron con tus negocios.')
      } else {
        setProfileSavedMsg('Teléfono guardado en este dispositivo para agilizar tus reservas.')
      }
      setTimeout(() => setProfileSavedMsg(null), 3500)
    } catch (err: any) {
      setProfileErrorMsg(translateUserError(err?.message, 'No se pudieron guardar tus datos.'))
    } finally {
      setSavingProfile(false)
    }
  }

  const uploadCroppedAvatar = async (file: File) => {
    if (!userId) return
    setProfileErrorMsg(null)
    setProfileSavedMsg(null)
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : (file.name.split('.').pop()?.toLowerCase() || 'webp')
    const path = `avatars/${userId}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('elevate-media').upload(path, file, { contentType: file.type || 'image/webp', upsert: true })
    if (error) {
      setProfileErrorMsg(translateUserError(error.message, 'No pudimos actualizar tu foto de perfil.'))
      return
    }
    const { data } = supabase.storage.from('elevate-media').getPublicUrl(path)
    setAvatarUrl(data.publicUrl)
    const { error: updErr } = await supabase.auth.updateUser({ data: { avatar_url: data.publicUrl } })
    if (updErr) {
      setProfileErrorMsg(translateUserError(updErr.message, 'La foto se subió pero no se pudo guardar en tu cuenta.'))
      return
    }
    setProfileSavedMsg('Foto de perfil actualizada.')
    setTimeout(() => setProfileSavedMsg(null), 3000)
  }

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !userId) return
    setProfileErrorMsg(null)
    setProfileSavedMsg(null)
    if (!file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) {
      setProfileErrorMsg('Sube una imagen válida (máximo 15 MB).')
      return
    }
    setAvatarCropSource(file)
  }

  const handleToggleNotifications = async () => {
    setPushBusy(true)
    setPushMsg(null)
    try {
      if (pushStatus === 'active') {
        const res = await unsubscribeClientWebPush(userId)
        setPushStatus(getClientPushStatus())
        iosState.refreshPermission()
        setPushMsg(res.message)
        return
      }
      if (iosState.needsIOSInstallForPush) {
        setShowIOSGuideModal(true)
        setPushMsg('En iPhone primero guarda Elevate Node en tu pantalla de inicio (2 pasos) para activar alertas push.')
        return
      }
      const res = await subscribeClientWebPush(userId)
      setPushStatus(getClientPushStatus())
      iosState.refreshPermission()
      setPushMsg(res.message)
    } finally {
      setPushBusy(false)
    }
  }

  const handleInstallApp = async () => {
    if (iosState.needsIOSInstallForPush) {
      setShowIOSGuideModal(true)
      return
    }
    const deferred = installPrompt || (window as any).__elevateInstallPrompt
    if (deferred) {
      deferred.prompt()
      await deferred.userChoice
      ;(window as any).__elevateInstallPrompt = null
      setInstallPrompt(null)
    } else {
      setPushMsg('Para instalar o reinstalar: en Android Chrome abre el menú (⋮) → "Instalar aplicación" o "Agregar a pantalla principal". En iPhone Safari toca Compartir → "Agregar a inicio".')
    }
  }

  const handleSelectTheme = async (themeId: B2CThemeId) => {
    setActiveTheme(themeId)
    applyB2CTheme(themeId, { persistLocal: true, userId: themeScope })
    setThemeSavedMsg(true)
    setTimeout(() => setThemeSavedMsg(false), 2200)
    if (userId) {
      try {
        await supabase.auth.updateUser({ data: { app_theme: themeId } })
      } catch {
        // Local theme already persisted
      }
    }
  }

  const handleSignOut = async () => {
    resetB2CThemeForGuest()
    await supabase.auth.signOut()
    if (onRequestLogin) {
      onRequestLogin()
    } else {
      window.location.href = '/'
    }
  }

  return (
    <div className="min-h-screen pearl-bg flex flex-col pb-28">
      <header className="glass-header-light px-5 pt-5 pb-4 sticky top-0 z-30">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <ElevateLogo variant="light" size="md" showTagline tagline="MI CUENTA" />
          {!userId && onRequestLogin && (
            <button
              type="button"
              onClick={onRequestLogin}
              className="px-3.5 py-2 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Iniciar sesión</span>
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-3xl mx-auto w-full px-5 py-6 space-y-5">
        {/* Identidad */}
        <div className="glass-card-light rounded-3xl p-5 flex items-center gap-4">
          <div className="relative shrink-0">
            {avatarUrl ? (
              <img src={avatarUrl} alt={fullName || 'Usuario'} className="w-16 h-16 rounded-2xl object-cover border border-[#0A1628]/10" />
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-[#0A1628] text-[#F4D584] flex items-center justify-center text-xl font-bold shadow-md">
                {(fullName || userName || 'V').charAt(0).toUpperCase()}
              </div>
            )}
            {userId && (
              <>
                <input ref={avatarInputRef} type="file" accept="image/*" onChange={handleAvatarUpload} className="hidden" />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-[#D8B25A] text-[#0A1628] flex items-center justify-center shadow border-2 border-white cursor-pointer"
                  title="Cambiar foto"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    onClick={() => setAvatarCropSource(avatarUrl)}
                    className="absolute -bottom-1.5 -left-1.5 w-6 h-6 rounded-full bg-[#0A1628] text-[#F4D584] flex items-center justify-center shadow border-2 border-white cursor-pointer"
                    title="Encuadrar foto"
                  >
                    <Crop className="w-3 h-3" />
                  </button>
                )}
              </>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-bold text-[#0A1628] truncate">{fullName || 'Visitante'}</h2>
            <p className="text-xs text-[#5C6D85] truncate flex items-center gap-1.5 mt-0.5">
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span>{email || 'Sin cuenta vinculada'}</span>
            </p>
            <span className="inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#0A1628]/[0.06] text-[#0A1628]">
              {userId ? 'Cuenta activa' : 'Explorando sin cuenta'}
            </span>
          </div>
        </div>

        {clientFolios.length > 0 && (
          <div className="glass-card-light rounded-3xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-[#0A1628] flex items-center gap-1.5">
                <Hash className="w-3.5 h-3.5 text-[#C89624]" />
                <span>Mis folios de cliente</span>
              </p>
              <span className="text-[10px] font-medium text-[#5C6D85]">Por negocio</span>
            </div>
            <div className="space-y-2">
              {clientFolios.map(f => {
                const isCopied = copiedFolioKey === f.business_id
                return (
                  <div
                    key={f.business_id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-white/75 border border-[#0A1628]/10 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#0A1628] truncate">{f.business_name}</p>
                      <p className="text-[10px] text-[#5C6D85]">
                        {f.total_visits} {f.total_visits === 1 ? 'visita' : 'visitas'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(f.client_folio).catch(() => {})
                        setCopiedFolioKey(f.business_id)
                        setTimeout(() => setCopiedFolioKey(null), 2000)
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono font-bold bg-[#0A1628] text-[#F4D584] hover:opacity-90 transition cursor-pointer shrink-0"
                      title="Copiar folio de cliente"
                    >
                      <span>{f.client_folio}</span>
                      {isCopied ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3 opacity-80" />}
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Apariencia de la app (10 temas) */}
        <div className="glass-card-light rounded-3xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-[#C89624]" />
              <div>
                <h3 className="text-sm font-bold text-[#0A1628] leading-tight">Apariencia de la app (10 temas)</h3>
                <p className="text-[11px] text-[#5C6D85]">Elige tu estilo favorito; cambia al instante.</p>
              </div>
            </div>
            {themeSavedMsg && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <Check className="w-3 h-3" /> Guardado
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {B2C_THEMES.map(theme => {
              const isActive = activeTheme === theme.id
              const p = theme.preview
              return (
                <button
                  key={theme.id}
                  type="button"
                  data-preserve-theme
                  onClick={() => void handleSelectTheme(theme.id)}
                  className="flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl border transition cursor-pointer hover:-translate-y-0.5"
                  style={{
                    backgroundColor: p.card,
                    borderColor: isActive ? p.accent : 'rgba(148,163,184,0.28)',
                    boxShadow: isActive ? `0 0 0 1px ${p.accent}` : 'none',
                  }}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="flex items-center -space-x-1 shrink-0">
                      <span className="w-3 h-3 rounded-full border border-white/40" style={{ backgroundColor: p.bg }} />
                      <span className="w-3 h-3 rounded-full border border-white/40" style={{ backgroundColor: p.accent }} />
                      <span className="w-3 h-3 rounded-full border border-white/40" style={{ backgroundColor: p.accentHi }} />
                    </span>
                    <span className="text-[11px] font-bold truncate" style={{ color: p.text }}>
                      {theme.name}
                    </span>
                  </div>
                  {isActive && (
                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: p.accent }} />
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* Sub-pestañas (Tarjetas guardadas y Saldo suspendidos por privacidad/cumplimiento) */}
        <div className="grid grid-cols-2 gap-1.5 glass-card-light p-1.5 rounded-2xl">
          {[
            { id: 'datos', label: 'Mis datos', icon: <User className="w-3.5 h-3.5" /> },
            { id: 'app',   label: 'Avisos y app', icon: <Smartphone className="w-3.5 h-3.5" /> },
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as ProfileTab)}
              className={`py-2.5 px-2 rounded-xl text-[11px] font-semibold flex flex-col sm:flex-row items-center justify-center gap-1.5 transition cursor-pointer ${
                activeTab === t.id
                  ? 'bg-[#0A1628] text-[#F4D584] shadow-sm'
                  : 'text-[#5C6D85] hover:text-[#0A1628]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* TAB 1: MIS DATOS */}
        {activeTab === 'datos' && (
          <form onSubmit={handleSaveProfile} className="glass-card-light rounded-3xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#0A1628]">Datos personales</h3>
            {userId && (
              <div>
                <label className="text-xs font-semibold text-[#5C6D85] block mb-1">Nombre completo</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={e => setFullName(e.target.value)}
                  required
                  className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-sm text-[#0A1628] outline-none"
                />
              </div>
            )}
            <div>
              <label className="text-xs font-semibold text-[#5C6D85] block mb-1">Teléfono celular (10 dígitos)</label>
              <div className="relative">
                <Phone className="w-4 h-4 text-[#8E9DB3] absolute left-3.5 top-3" />
                <input
                  type="tel"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="Tu número a 10 dígitos"
                  className="w-full glass-input-light rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-[#0A1628] outline-none"
                />
              </div>
              <p className="text-[11px] text-[#5C6D85] mt-1">Se utiliza para confirmar tus citas y permitir que el negocio te contacte si lo necesita.</p>
            </div>
            {userId && (
              <div>
                <label className="text-xs font-semibold text-[#5C6D85] block mb-1">Correo electrónico</label>
                <input
                  type="email"
                  value={email}
                  disabled
                  className="w-full glass-input-light rounded-xl px-3.5 py-2.5 text-sm text-[#5C6D85] outline-none opacity-75"
                />
              </div>
            )}
            {profileErrorMsg && (
              <p className="text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                {profileErrorMsg}
              </p>
            )}
            {profileSavedMsg && (
              <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                <Check className="w-4 h-4" /> {profileSavedMsg}
              </p>
            )}
            <button
              type="submit"
              disabled={savingProfile}
              className="btn-cta w-full py-3 rounded-xl text-xs flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {savingProfile ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>{userId ? 'Guardar cambios' : 'Guardar teléfono'}</span>
            </button>
          </form>
        )}

        {/* TAB 2: AVISOS Y APP */}
        {activeTab === 'app' && (
          <div className="glass-card-light rounded-3xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#0A1628]">Notificaciones e instalación rápida</h3>

            <div className="p-4 rounded-2xl bg-[#0A1628]/[0.03] border border-[#0A1628]/8 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#0A1628] flex items-center gap-1.5">
                  {pushStatus === 'active'
                    ? <Bell className="w-4 h-4 text-emerald-600" />
                    : <BellOff className="w-4 h-4 text-[#C89624]" />}
                  <span>Recordatorios de citas</span>
                </p>
                <p className="text-[11px] text-[#5C6D85] mt-0.5">
                  Recibe avisos antes de tus citas y confirmaciones al instante.
                </p>
                <span className={`inline-block mt-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  pushStatus === 'active'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : pushStatus === 'denied'
                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                      : 'bg-[#0A1628]/[0.06] text-[#5C6D85]'
                }`}>
                  Estado: {pushStatus === 'active'
                    ? 'Activadas'
                    : pushStatus === 'denied'
                      ? 'Bloqueadas en el navegador'
                      : pushStatus === 'unsupported'
                        ? 'No compatible'
                        : 'Desactivadas'}
                </span>
              </div>
              {pushStatus !== 'unsupported' && (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleToggleNotifications}
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer flex items-center justify-center gap-1.5 transition disabled:opacity-50 ${
                    pushStatus === 'active'
                      ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                      : 'bg-[#0A1628] text-[#F4D584] hover:opacity-90'
                  }`}
                >
                  {pushBusy
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : pushStatus === 'active'
                      ? <BellOff className="w-3.5 h-3.5" />
                      : <Bell className="w-3.5 h-3.5" />}
                  <span>{pushStatus === 'active' ? 'Desactivar alertas' : 'Activar alertas'}</span>
                </button>
              )}
            </div>

            <div className="p-4 rounded-2xl bg-[#0A1628]/[0.03] border border-[#0A1628]/8 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#0A1628] flex items-center gap-1.5">
                  <Download className="w-4 h-4 text-[#C89624]" /> Instalar en tu teléfono
                </p>
                <p className="text-[11px] text-[#5C6D85] mt-0.5">
                  Agrega un acceso directo en tu pantalla de inicio para abrir más rápido.
                </p>
              </div>
              <button
                type="button"
                onClick={handleInstallApp}
                className="px-3.5 py-2.5 rounded-xl bg-[#D8B25A] text-[#0A1628] text-xs font-bold shrink-0 cursor-pointer"
              >
                Instalar
              </button>
            </div>

            {iosState.isIOS && (
              <IOSPushGuide
                variant="settings"
                onEnablePush={handleToggleNotifications}
              />
            )}

            {pushMsg && (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 font-medium">
                {pushMsg}
              </div>
            )}

            {showIOSGuideModal && (
              <IOSPushGuide
                forceOpenModal
                onCloseModal={() => setShowIOSGuideModal(false)}
              />
            )}
          </div>
        )}

        {userId ? (
          <button
            onClick={handleSignOut}
            className="w-full py-3.5 rounded-2xl border border-rose-200 bg-rose-50 text-rose-600 font-bold text-xs flex items-center justify-center gap-2 hover:bg-rose-100 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Cerrar sesión</span>
          </button>
        ) : onRequestLogin ? (
          <button
            onClick={onRequestLogin}
            className="btn-cta w-full py-3.5 rounded-2xl text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>Iniciar sesión o crear cuenta</span>
          </button>
        ) : null}
      </main>

      <ImageCropEditorModal
        isOpen={Boolean(avatarCropSource)}
        source={avatarCropSource}
        title="Ajustar mi foto de perfil"
        defaultAspect={1}
        shape="circle"
        outputWidth={640}
        onCancel={() => setAvatarCropSource(null)}
        onConfirm={async editedFile => {
          setAvatarCropSource(null)
          await uploadCroppedAvatar(editedFile)
        }}
      />
    </div>
  )
}
