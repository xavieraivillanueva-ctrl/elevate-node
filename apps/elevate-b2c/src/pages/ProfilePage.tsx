import React, { useState, useEffect, useRef } from 'react'
import {
  User, Mail, Phone, Camera, CreditCard, Wallet, Bell, Smartphone,
  Shield, LogOut, Trash2, Plus, Loader2, Check, AlertTriangle, Download, LogIn
} from 'lucide-react'
import { loadStripe } from '@stripe/stripe-js'
import { Elements, CardElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { supabase, supabaseUrl, supabaseAnonKey } from '../lib/supabase'
import { ElevateLogo } from '../components/ElevateLogo'
import { translateUserError } from '../lib/uiUtils'
import type { ClientCredit, SavedCard } from '../types'

const stripeKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined
const stripePromise = stripeKey && stripeKey.startsWith('pk_') ? loadStripe(stripeKey) : null
const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

type ProfileTab = 'datos' | 'pagos' | 'saldo' | 'app'

interface ProfilePageProps {
  userId?: string
  userEmail: string
  userName: string
  onGoToAppointments: () => void
  onPhoneSaved?: (phone: string) => void
  onRequestLogin?: () => void
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i)
  return outputArray
}

const AddCardSetupForm: React.FC<{ accessToken: string; onSaved: () => void }> = ({ accessToken, onSaved }) => {
  const stripe = useStripe()
  const elements = useElements()
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!stripe || !elements) return
    setSaving(true)
    setErr(null)
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/manage-payment-methods`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': supabaseAnonKey,
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ action: 'create_setup_intent' }),
      })
      const json = await res.json()
      if (!res.ok || !json?.clientSecret) {
        throw new Error(translateUserError(json?.error, 'No se pudo iniciar el registro de tu tarjeta.'))
      }
      const cardEl = elements.getElement(CardElement)
      if (!cardEl) throw new Error('Ingresa los datos de tu tarjeta.')
      const { error: stripeErr } = await stripe.confirmCardSetup(json.clientSecret, {
        payment_method: { card: cardEl },
      })
      if (stripeErr) throw new Error(translateUserError(stripeErr.message, 'No se pudo guardar la tarjeta.'))
      onSaved()
    } catch (e: any) {
      setErr(translateUserError(e?.message, 'No pudimos guardar tu tarjeta.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleAddCard} className="bg-[#0A1628]/[0.03] border border-[#0A1628]/10 rounded-2xl p-4 space-y-3">
      <p className="text-xs font-bold text-[#0A1628]">Agregar nueva tarjeta</p>
      <div className="bg-white border border-[#0A1628]/10 rounded-xl p-3">
        <CardElement options={{ style: { base: { fontSize: '14px', color: '#0A1628' } } }} />
      </div>
      {err && <p className="text-xs text-rose-600 font-semibold">{err}</p>}
      <button
        type="submit"
        disabled={!stripe || saving}
        className="btn-cta w-full py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
      >
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
        <span>{saving ? 'Guardando tarjeta...' : 'Guardar tarjeta'}</span>
      </button>
    </form>
  )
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
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const [accessToken, setAccessToken] = useState<string | null>(null)
  const [cards, setCards] = useState<SavedCard[]>([])
  const [loadingCards, setLoadingCards] = useState(false)
  const [cardsError, setCardsError] = useState<string | null>(null)
  const [showAddCard, setShowAddCard] = useState(false)

  const [credits, setCredits] = useState<ClientCredit[]>([])
  const [totalCredit, setTotalCredit] = useState(0)
  const [loadingCredits, setLoadingCredits] = useState(false)

  const [installPrompt, setInstallPrompt] = useState<any>(() =>
    typeof window !== 'undefined' ? (window as any).__elevateInstallPrompt || null : null
  )
  const [pushStatus, setPushStatus] = useState<'default' | 'granted' | 'denied' | 'unsupported'>(() => {
    if (typeof Notification === 'undefined') return 'unsupported'
    return Notification.permission as any
  })
  const [pushMsg, setPushMsg] = useState<string | null>(null)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.access_token) setAccessToken(session.access_token)
      const meta = session?.user?.user_metadata || {}
      if (meta.full_name) setFullName(meta.full_name)
      if (meta.phone) setPhone(meta.phone)
      if (meta.avatar_url) setAvatarUrl(meta.avatar_url)
    })

    const syncPrompt = () => setInstallPrompt((window as any).__elevateInstallPrompt || null)
    const onBeforeInstall = (e: Event) => {
      e.preventDefault()
      ;(window as any).__elevateInstallPrompt = e
      setInstallPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('elevate-install-available', syncPrompt)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('elevate-install-available', syncPrompt)
    }
  }, [])

  const loadCards = async (tokenOverride?: string) => {
    const tk = tokenOverride || accessToken
    if (!tk) return
    setLoadingCards(true)
    setCardsError(null)
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/manage-payment-methods`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': supabaseAnonKey,
          'Authorization': `Bearer ${tk}`,
        },
        body: JSON.stringify({ action: 'list' }),
      })
      const json = await res.json()
      if (!res.ok || !json?.ok) {
        setCardsError('No fue posible consultar tus tarjetas guardadas por el momento.')
      } else {
        setCards(json.paymentMethods || [])
      }
    } catch {
      setCardsError('No pudimos consultar tus tarjetas.')
    } finally {
      setLoadingCards(false)
    }
  }

  const loadCredits = async () => {
    setLoadingCredits(true)
    try {
      const cleanPhone = phone.replace(/\D/g, '')
      if (userId) {
        const { data } = await supabase
          .from('client_credits')
          .select('*')
          .eq('client_user_id', userId)
          .eq('status', 'active')
        const list = (data || []) as ClientCredit[]
        setCredits(list)
        setTotalCredit(list.reduce((s, c) => s + Number(c.remaining_amount || 0), 0))
      } else if (cleanPhone.length >= 7) {
        let lastBizId = ''
        try { lastBizId = localStorage.getItem('elevate_last_business_id') || '' } catch {}
        if (lastBizId) {
          const { data } = await supabase.rpc('get_client_available_credit', {
            p_business_id: lastBizId,
            p_client_phone: cleanPhone,
          })
          if (data) {
            setTotalCredit(Number((data as any).available_amount ?? 0))
            setCredits(Array.isArray((data as any).credits) ? (data as any).credits : [])
          }
        } else {
          setCredits([])
          setTotalCredit(0)
        }
      }
    } finally {
      setLoadingCredits(false)
    }
  }

  useEffect(() => {
    if (activeTab === 'pagos' && accessToken) loadCards(accessToken)
    if (activeTab === 'saldo') loadCredits()
  }, [activeTab, accessToken])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingProfile(true)
    setProfileSavedMsg(null)
    const cleanPhone = phone.replace(/\D/g, '')
    try {
      if (cleanPhone) localStorage.setItem('elevate_b2c_phone', cleanPhone)
      onPhoneSaved?.(cleanPhone)
      if (userId) {
        const { error } = await supabase.auth.updateUser({
          data: {
            full_name: fullName.trim(),
            phone: cleanPhone,
            avatar_url: avatarUrl || undefined,
          },
        })
        if (error) throw error
        setProfileSavedMsg('Tus datos se guardaron en tu cuenta.')
      } else {
        setProfileSavedMsg('Teléfono guardado en este dispositivo para agilizar tus reservas.')
      }
      setTimeout(() => setProfileSavedMsg(null), 3500)
    } catch (err: any) {
      setProfileSavedMsg(translateUserError(err?.message, 'No se pudieron guardar tus datos.'))
    } finally {
      setSavingProfile(false)
    }
  }

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !userId) return
    const ext = file.name.split('.').pop()?.toLowerCase() || 'png'
    const path = `avatars/${userId}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('elevate-media').upload(path, file, { upsert: true })
    if (!error) {
      const { data } = supabase.storage.from('elevate-media').getPublicUrl(path)
      setAvatarUrl(data.publicUrl)
      await supabase.auth.updateUser({ data: { avatar_url: data.publicUrl } })
    }
  }

  const handleDetachCard = async (pmId: string) => {
    if (!accessToken) return
    setLoadingCards(true)
    await fetch(`${supabaseUrl}/functions/v1/manage-payment-methods`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': supabaseAnonKey,
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ action: 'detach', paymentMethodId: pmId }),
    })
    await loadCards()
  }

  const handleEnableNotifications = async () => {
    if (typeof Notification === 'undefined') {
      setPushMsg('Este navegador no permite activar notificaciones externas.')
      return
    }
    const perm = await Notification.requestPermission()
    setPushStatus(perm as any)
    if (perm !== 'granted') {
      setPushMsg('Permiso denegado. Puedes activarlo desde la configuración de tu navegador.')
      return
    }
    if ('serviceWorker' in navigator && vapidPublicKey && userId) {
      try {
        const reg = await navigator.serviceWorker.ready
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        })
        const json = sub.toJSON()
        await supabase.from('push_subscriptions').upsert({
          user_id: userId,
          role: 'client',
          endpoint: sub.endpoint,
          p256dh: json.keys?.p256dh || '',
          auth: json.keys?.auth || '',
          user_agent: navigator.userAgent,
        }, { onConflict: 'endpoint' })
        setPushMsg('Notificaciones activadas en este dispositivo.')
        return
      } catch {
        setPushMsg('Alertas activadas dentro de la aplicación.')
        return
      }
    }
    setPushMsg('Permiso otorgado. Recibirás alertas sobre tus citas.')
  }

  const handleInstallApp = async () => {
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

  const handleSignOut = async () => {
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

        {/* Sub-pestañas */}
        <div className="grid grid-cols-4 gap-1.5 glass-card-light p-1.5 rounded-2xl">
          {[
            { id: 'datos', label: 'Mis datos', icon: <User className="w-3.5 h-3.5" /> },
            { id: 'pagos', label: 'Tarjetas', icon: <CreditCard className="w-3.5 h-3.5" /> },
            { id: 'saldo', label: 'Saldo', icon: <Wallet className="w-3.5 h-3.5" /> },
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
              <label className="text-xs font-semibold text-[#5C6D85] block mb-1">Teléfono o WhatsApp (10 dígitos)</label>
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
              <p className="text-[11px] text-[#5C6D85] mt-1">Se utiliza para confirmar tus citas y consultar tu saldo a favor.</p>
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

        {/* TAB 2: MÉTODOS DE PAGO */}
        {activeTab === 'pagos' && (
          <div className="glass-card-light rounded-3xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#0A1628]">Métodos de pago</h3>
                <p className="text-xs text-[#5C6D85]">Tus tarjetas se almacenan de forma cifrada y segura</p>
              </div>
              {accessToken && stripePromise && (
                <button
                  type="button"
                  onClick={() => setShowAddCard(v => !v)}
                  className="px-3 py-2 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showAddCard ? 'Cerrar' : 'Agregar tarjeta'}</span>
                </button>
              )}
            </div>

            {!accessToken ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-3">
                <p className="font-bold">Inicia sesión para guardar y administrar tus tarjetas</p>
                <p>Con tu cuenta podrás pagar más rápido en tus próximas reservas.</p>
                {onRequestLogin && (
                  <button
                    type="button"
                    onClick={onRequestLogin}
                    className="btn-cta px-4 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Iniciar sesión o registrarme</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                {showAddCard && stripePromise && (
                  <Elements stripe={stripePromise}>
                    <AddCardSetupForm
                      accessToken={accessToken}
                      onSaved={() => {
                        setShowAddCard(false)
                        loadCards()
                      }}
                    />
                  </Elements>
                )}

                {cardsError && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{cardsError}</span>
                  </div>
                )}

                {loadingCards ? (
                  <div className="py-8 flex justify-center">
                    <Loader2 className="w-6 h-6 animate-spin text-[#0A1628]" />
                  </div>
                ) : cards.length === 0 ? (
                  <div className="p-6 rounded-2xl bg-[#0A1628]/[0.03] border border-[#0A1628]/8 text-center space-y-1">
                    <CreditCard className="w-8 h-8 text-[#9AB0CA] mx-auto" />
                    <p className="text-xs font-bold text-[#0A1628]">Sin tarjetas guardadas</p>
                    <p className="text-[11px] text-[#5C6D85]">Agrega una tarjeta para reservar tus próximas citas en un toque.</p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {cards.map(c => (
                      <div key={c.id} className="p-3.5 rounded-2xl border border-[#0A1628]/10 bg-white/70 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <CreditCard className="w-5 h-5 text-[#C89624]" />
                          <div>
                            <p className="text-xs font-bold text-[#0A1628] uppercase">
                              {c.brand} •••• {c.last4}
                            </p>
                            <p className="text-[11px] text-[#5C6D85]">
                              Vence {String(c.expMonth).padStart(2, '0')}/{c.expYear}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDetachCard(c.id)}
                          className="p-2 rounded-xl text-rose-500 hover:bg-rose-50 transition cursor-pointer"
                          title="Eliminar tarjeta"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            <div className="pt-2 border-t border-[#0A1628]/8 flex items-center justify-between text-xs text-[#5C6D85]">
              <span className="flex items-center gap-1.5"><Shield className="w-4 h-4 text-emerald-600" /> Pagos protegidos con cifrado bancario</span>
              <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">Conexión segura</span>
            </div>
          </div>
        )}

        {/* TAB 3: MI SALDO A FAVOR */}
        {activeTab === 'saldo' && (
          <div className="glass-card-light rounded-3xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#0A1628]">Mi saldo a favor</h3>
                <p className="text-xs text-[#5C6D85]">Créditos vigentes por cancelaciones anticipadas (60 días de vigencia)</p>
              </div>
              <div className="text-right tabular-nums">
                <p className="text-[10px] font-semibold text-[#5C6D85] uppercase">Disponible</p>
                <p className="text-xl font-bold text-emerald-600">${totalCredit.toLocaleString()} MXN</p>
              </div>
            </div>

            {phone.replace(/\D/g, '').length < 7 && !userId && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Guarda tu teléfono en <strong>Mis datos</strong> o inicia sesión para consultar tu saldo disponible.
              </div>
            )}

            {loadingCredits ? (
              <div className="py-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-[#0A1628]" /></div>
            ) : credits.length === 0 ? (
              <div className="p-6 rounded-2xl bg-[#0A1628]/[0.03] border border-[#0A1628]/8 text-center space-y-1">
                <Wallet className="w-8 h-8 text-[#9AB0CA] mx-auto" />
                <p className="text-xs font-bold text-[#0A1628]">Sin saldo a favor activo</p>
                <p className="text-[11px] text-[#5C6D85]">Cuando canceles con anticipación y elijas guardar saldo a favor, aparecerá aquí.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {credits.map(cr => (
                  <div key={cr.id} className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/75 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-emerald-950 tabular-nums">${Number(cr.remaining_amount).toLocaleString()} MXN disponibles</p>
                      <p className="text-[11px] text-emerald-800">
                        Vence el {new Date(cr.expires_at).toLocaleDateString('es-MX', { dateStyle: 'medium' })}
                      </p>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white">
                      Activo
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: AVISOS Y APP */}
        {activeTab === 'app' && (
          <div className="glass-card-light rounded-3xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-[#0A1628]">Notificaciones e instalación rápida</h3>

            <div className="p-4 rounded-2xl bg-[#0A1628]/[0.03] border border-[#0A1628]/8 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#0A1628] flex items-center gap-1.5">
                  <Bell className="w-4 h-4 text-[#C89624]" /> Recordatorios de citas
                </p>
                <p className="text-[11px] text-[#5C6D85] mt-0.5">
                  Recibe avisos antes de tus citas y confirmaciones al instante.
                </p>
                <span className="inline-block mt-1 text-[11px] font-semibold text-[#0A1628]">
                  Estado: {pushStatus === 'granted' ? 'Activadas' : pushStatus === 'denied' ? 'Bloqueadas en el navegador' : 'Pendientes'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleEnableNotifications}
                className="px-3.5 py-2.5 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-semibold shrink-0 cursor-pointer"
              >
                {pushStatus === 'granted' ? 'Actualizar' : 'Activar avisos'}
              </button>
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

            {pushMsg && (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 font-medium">
                {pushMsg}
              </div>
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
    </div>
  )
}
