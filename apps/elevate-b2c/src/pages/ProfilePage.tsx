import React, { useState, useEffect, useRef } from 'react'
import {
  User, Mail, Phone, Camera, CreditCard, Wallet, Bell, Smartphone,
  Calendar, Shield, LogOut, Trash2, Plus, Loader2, Check, AlertTriangle, Download
} from 'lucide-react'
import { loadStripe } from '@stripe/stripe-js'
import { Elements, CardElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { supabase } from '../lib/supabase'
import { ElevateLogo } from '../components/ElevateLogo'
import type { ClientCredit, SavedCard } from '../types'

const stripeKey = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY as string | undefined
const stripePromise = stripeKey && stripeKey.startsWith('pk_') ? loadStripe(stripeKey) : null
const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined
const DARY_LASHES_ID = 'd1a2b3c4-5678-4abc-9def-100000000001'

type ProfileTab = 'datos' | 'pagos' | 'saldo' | 'app'

interface ProfilePageProps {
  userId?: string
  userEmail: string
  userName: string
  onGoToAppointments: () => void
  onPhoneSaved?: (phone: string) => void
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
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/manage-payment-methods`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': import.meta.env.VITE_SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ action: 'create_setup_intent' }),
      })
      const json = await res.json()
      if (!res.ok || !json?.clientSecret) {
        throw new Error(json?.error || 'No se pudo preparar el registro de tarjeta')
      }
      const cardEl = elements.getElement(CardElement)
      if (!cardEl) throw new Error('Campo de tarjeta no disponible')
      const { error: stripeErr } = await stripe.confirmCardSetup(json.clientSecret, {
        payment_method: { card: cardEl },
      })
      if (stripeErr) throw new Error(stripeErr.message || 'No se pudo guardar la tarjeta')
      onSaved()
    } catch (e: any) {
      setErr(e?.message || 'Error al registrar tarjeta')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleAddCard} className="bg-[#F8F9FB] border border-[#E2E6EC] rounded-2xl p-4 space-y-3">
      <p className="text-xs font-black text-[#0A1628] uppercase tracking-wider">Agregar Tarjeta Segura (Stripe)</p>
      <div className="bg-white border border-[#E2E6EC] rounded-xl p-3">
        <CardElement options={{ style: { base: { fontSize: '14px', color: '#0A1628' } } }} />
      </div>
      {err && <p className="text-xs text-red-600 font-bold">{err}</p>}
      <button
        type="submit"
        disabled={!stripe || saving}
        className="btn-cta w-full py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
      >
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
        <span>{saving ? 'Guardando tarjeta...' : 'Guardar Tarjeta para 1 Toque'}</span>
      </button>
    </form>
  )
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  userId,
  userEmail,
  userName,
  onGoToAppointments,
  onPhoneSaved,
}) => {
  const [activeTab, setActiveTab] = useState<ProfileTab>('datos')

  // Mis Datos
  const [fullName, setFullName] = useState(userName)
  const [phone, setPhone] = useState(() => {
    try { return localStorage.getItem('elevate_b2c_phone') || '' } catch { return '' }
  })
  const [email, setEmail] = useState(userEmail)
  const [avatarUrl, setAvatarUrl] = useState<string>('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileSavedMsg, setProfileSavedMsg] = useState<string | null>(null)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  // Métodos de Pago
  const [accessToken, setAccessToken] = useState<string | null>(null)
  const [cards, setCards] = useState<SavedCard[]>([])
  const [loadingCards, setLoadingCards] = useState(false)
  const [cardsError, setCardsError] = useState<string | null>(null)
  const [showAddCard, setShowAddCard] = useState(false)

  // Saldo a Favor
  const [credits, setCredits] = useState<ClientCredit[]>([])
  const [totalCredit, setTotalCredit] = useState(0)
  const [loadingCredits, setLoadingCredits] = useState(false)

  // PWA & Push
  const [installPrompt, setInstallPrompt] = useState<any>(null)
  const [pushStatus, setPushStatus] = useState<'default' | 'granted' | 'denied' | 'unsupported'>(() => {
    if (typeof Notification === 'undefined') return 'unsupported'
    return Notification.permission as any
  })
  const [pushMsg, setPushMsg] = useState<string | null>(null)
  const [swActive, setSwActive] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session?.access_token) setAccessToken(session.access_token)
      const meta = session?.user?.user_metadata || {}
      if (meta.full_name) setFullName(meta.full_name)
      if (meta.phone) setPhone(meta.phone)
      if (meta.avatar_url) setAvatarUrl(meta.avatar_url)
    })

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(() => setSwActive(true)).catch(() => {})
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall)
  }, [])

  const loadCards = async (tokenOverride?: string) => {
    const tk = tokenOverride || accessToken
    if (!tk) return
    setLoadingCards(true)
    setCardsError(null)
    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/manage-payment-methods`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': import.meta.env.VITE_SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${tk}`,
        },
        body: JSON.stringify({ action: 'list' }),
      })
      const json = await res.json()
      if (!res.ok || !json?.ok) {
        setCardsError(json?.error || 'No fue posible consultar tus tarjetas guardadas.')
      } else {
        setCards(json.paymentMethods || [])
      }
    } catch (e: any) {
      setCardsError(e?.message || 'Error consultando tarjetas')
    } finally {
      setLoadingCards(false)
    }
  }

  const loadCredits = async () => {
    setLoadingCredits(true)
    try {
      const cleanPhone = phone.replace(/\D/g, '')
      if (cleanPhone.length >= 7) {
        const { data } = await supabase.rpc('get_client_available_credit', {
          p_business_id: DARY_LASHES_ID,
          p_client_phone: cleanPhone,
        })
        if (data) {
          setTotalCredit(Number((data as any).available_amount ?? 0))
          setCredits(Array.isArray((data as any).credits) ? (data as any).credits : [])
        }
      } else if (userId) {
        const { data } = await supabase
          .from('client_credits')
          .select('*')
          .eq('client_user_id', userId)
          .eq('status', 'active')
        const list = (data || []) as ClientCredit[]
        setCredits(list)
        setTotalCredit(list.reduce((s, c) => s + Number(c.remaining_amount || 0), 0))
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
      }
      setProfileSavedMsg('Datos guardados correctamente.')
      setTimeout(() => setProfileSavedMsg(null), 3000)
    } catch (err: any) {
      setProfileSavedMsg(err?.message || 'Error al guardar datos')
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
    await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/manage-payment-methods`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': import.meta.env.VITE_SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ action: 'detach', paymentMethodId: pmId }),
    })
    await loadCards()
  }

  const handleEnablePush = async () => {
    if (typeof Notification === 'undefined') {
      setPushMsg('Este navegador no soporta notificaciones Web Push.')
      return
    }
    const perm = await Notification.requestPermission()
    setPushStatus(perm as any)
    if (perm !== 'granted') {
      setPushMsg('Permiso denegado. Habilita notificaciones en los ajustes de tu navegador.')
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
        setPushMsg('✅ Notificaciones Push activadas en este dispositivo.')
        return
      } catch (e: any) {
        setPushMsg(e?.message || 'Alertas en pantalla activadas.')
        return
      }
    }
    setPushMsg('✅ Permiso otorgado. Recibirás alertas en vivo dentro de la app.')
  }

  const handleInstallPwa = async () => {
    if (installPrompt) {
      installPrompt.prompt()
      await installPrompt.userChoice
      setInstallPrompt(null)
    } else {
      setPushMsg('En iPhone Safari: toca Compartir (□↑) → "Agregar a pantalla de inicio". En Android Chrome: menú ⋮ → "Instalar aplicación".')
    }
  }

  const handleSignOut = async () => {
    await supabase.auth.signOut()
    window.location.reload()
  }

  return (
    <div className="min-h-screen bg-[#F0F2F5] flex flex-col pb-28">
      <header className="bg-white border-b border-[#E2E6EC] px-5 pt-5 pb-4 sticky top-0 z-30 shadow-sm">
        <div className="max-w-2xl mx-auto flex items-center justify-between">
          <ElevateLogo variant="light" size="md" showTagline tagline="MI CUENTA Y PAGOS" />
          <button
            type="button"
            onClick={onGoToAppointments}
            className="px-3 py-1.5 rounded-xl bg-[#0A1628]/5 text-[#0A1628] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Calendar className="w-3.5 h-3.5 text-[#D4A017]" />
            <span>Mis Citas</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-2xl mx-auto w-full px-5 py-5 space-y-5">
        {/* Tarjeta de Identidad */}
        <div className="bg-white rounded-3xl border border-[#E2E6EC] p-5 shadow-sm flex items-center gap-4">
          <div className="relative shrink-0">
            {avatarUrl ? (
              <img src={avatarUrl} alt={fullName} className="w-16 h-16 rounded-2xl object-cover border border-[#E2E6EC]" />
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-[#0A1628] text-[#D4A017] flex items-center justify-center text-xl font-black shadow-md">
                {(fullName || 'C').charAt(0).toUpperCase()}
              </div>
            )}
            {userId && (
              <>
                <input ref={avatarInputRef} type="file" accept="image/*" onChange={handleAvatarUpload} className="hidden" />
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-full bg-[#D4A017] text-[#0A1628] flex items-center justify-center shadow border-2 border-white cursor-pointer"
                  title="Cambiar foto"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-black text-[#0A1628] truncate">{fullName}</h2>
            <p className="text-xs text-[#6B7B8F] truncate flex items-center gap-1">
              <Mail className="w-3.5 h-3.5 shrink-0" /> {email}
            </p>
            <span className="inline-block mt-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#0A1628]/5 text-[#0A1628]">
              {userId ? 'Cuenta Verificada' : 'Modo Invitada'}
            </span>
          </div>
        </div>

        {/* Sub-pestañas del Perfil */}
        <div className="grid grid-cols-4 gap-1.5 bg-white p-1.5 rounded-2xl border border-[#E2E6EC] shadow-xs">
          {[
            { id: 'datos', label: 'Mis Datos', icon: <User className="w-3.5 h-3.5" /> },
            { id: 'pagos', label: 'Tarjetas', icon: <CreditCard className="w-3.5 h-3.5" /> },
            { id: 'saldo', label: 'Saldo', icon: <Wallet className="w-3.5 h-3.5" /> },
            { id: 'app',   label: 'App & Push', icon: <Smartphone className="w-3.5 h-3.5" /> },
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as ProfileTab)}
              className={`py-2.5 px-2 rounded-xl text-[11px] font-black flex flex-col sm:flex-row items-center justify-center gap-1 transition cursor-pointer ${
                activeTab === t.id
                  ? 'bg-[#0A1628] text-white shadow-sm'
                  : 'text-[#6B7B8F] hover:text-[#0A1628]'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* TAB 1: MIS DATOS */}
        {activeTab === 'datos' && (
          <form onSubmit={handleSaveProfile} className="bg-white rounded-3xl border border-[#E2E6EC] p-5 shadow-sm space-y-4">
            <h3 className="text-sm font-black text-[#0A1628]">Mis Datos Personales</h3>
            <div>
              <label className="text-[11px] font-bold text-[#6B7B8F] uppercase block mb-1">Nombre completo</label>
              <input
                type="text"
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                required
                className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-3.5 py-2.5 text-sm text-[#0A1628] outline-none focus:border-[#0A1628]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#6B7B8F] uppercase block mb-1">Teléfono / WhatsApp (10 dígitos)</label>
              <div className="relative">
                <Phone className="w-4 h-4 text-[#A0ADB8] absolute left-3.5 top-3" />
                <input
                  type="tel"
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="8182608821"
                  className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-[#0A1628] outline-none focus:border-[#0A1628]"
                />
              </div>
              <p className="text-[10px] text-[#6B7B8F] mt-1">Usado para vincular tu historial de retoques y tu Saldo a Favor.</p>
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#6B7B8F] uppercase block mb-1">Correo electrónico</label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                disabled={Boolean(userId)}
                className="w-full bg-[#F0F2F5] border border-[#E2E6EC] rounded-xl px-3.5 py-2.5 text-sm text-[#6B7B8F] outline-none disabled:opacity-70"
              />
            </div>
            {profileSavedMsg && (
              <p className="text-xs font-bold text-emerald-600 flex items-center gap-1">
                <Check className="w-4 h-4" /> {profileSavedMsg}
              </p>
            )}
            <button
              type="submit"
              disabled={savingProfile}
              className="btn-cta w-full py-3 rounded-xl text-xs flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {savingProfile ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>Guardar Mis Datos</span>
            </button>
          </form>
        )}

        {/* TAB 2: MÉTODOS DE PAGO */}
        {activeTab === 'pagos' && (
          <div className="bg-white rounded-3xl border border-[#E2E6EC] p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-[#0A1628]">Métodos de Pago (1 Toque)</h3>
                <p className="text-xs text-[#6B7B8F]">Tokenizadas de forma segura en Stripe</p>
              </div>
              {accessToken && stripePromise && (
                <button
                  type="button"
                  onClick={() => setShowAddCard(v => !v)}
                  className="px-3 py-2 rounded-xl bg-[#0A1628] text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showAddCard ? 'Cerrar' : 'Agregar Tarjeta'}</span>
                </button>
              )}
            </div>

            {!accessToken ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                <p className="font-bold">Inicia sesión para administrar tus tarjetas guardadas</p>
                <p>También puedes guardar tu tarjeta al momento de pagar tu anticipo marcando la casilla de 1 toque.</p>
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
                  <div className="p-6 rounded-2xl bg-[#F8F9FB] border border-[#E2E6EC] text-center space-y-1">
                    <CreditCard className="w-8 h-8 text-[#A0ADB8] mx-auto" />
                    <p className="text-xs font-bold text-[#0A1628]">Sin tarjetas guardadas todavía</p>
                    <p className="text-[11px] text-[#6B7B8F]">Agrega una aquí para reservar futuras citas en 1 solo toque.</p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {cards.map(c => (
                      <div key={c.id} className="p-3.5 rounded-2xl border border-[#E2E6EC] bg-[#F8F9FB] flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <CreditCard className="w-5 h-5 text-[#D4A017]" />
                          <div>
                            <p className="text-xs font-black text-[#0A1628] uppercase">
                              {c.brand} •••• {c.last4}
                            </p>
                            <p className="text-[11px] text-[#6B7B8F]">
                              Vence {String(c.expMonth).padStart(2, '0')}/{c.expYear}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDetachCard(c.id)}
                          className="p-2 rounded-xl text-red-500 hover:bg-red-50 transition cursor-pointer"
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

            <div className="pt-2 border-t border-[#E2E6EC] flex items-center justify-between text-xs text-[#6B7B8F]">
              <span className="flex items-center gap-1.5"><Shield className="w-4 h-4 text-emerald-600" /> Pagos encriptados PCI-DSS vía Stripe</span>
              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">SSL Activo</span>
            </div>
          </div>
        )}

        {/* TAB 3: MI SALDO A FAVOR */}
        {activeTab === 'saldo' && (
          <div className="bg-white rounded-3xl border border-[#E2E6EC] p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black text-[#0A1628]">Mi Saldo a Favor</h3>
                <p className="text-xs text-[#6B7B8F]">Créditos vigentes de cancelaciones &gt;24h (60 días de vigencia)</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold text-[#6B7B8F] uppercase">Disponible</p>
                <p className="text-xl font-black text-emerald-600">${totalCredit.toLocaleString()} MXN</p>
              </div>
            </div>

            {phone.replace(/\D/g, '').length < 7 && !userId && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                Ingresa tu número de WhatsApp en <strong>Mis Datos</strong> para consultar tu saldo a favor acumulado.
              </div>
            )}

            {loadingCredits ? (
              <div className="py-6 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-[#0A1628]" /></div>
            ) : credits.length === 0 ? (
              <div className="p-6 rounded-2xl bg-[#F8F9FB] border border-[#E2E6EC] text-center space-y-1">
                <Wallet className="w-8 h-8 text-[#A0ADB8] mx-auto" />
                <p className="text-xs font-bold text-[#0A1628]">Sin saldo a favor activo</p>
                <p className="text-[11px] text-[#6B7B8F]">Cuando canceles con más de 24h y elijas "Guardar Saldo a Favor", aparecerá aquí al instante.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {credits.map(cr => (
                  <div key={cr.id} className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/70 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-black text-emerald-950">${Number(cr.remaining_amount).toLocaleString()} MXN disponibles</p>
                      <p className="text-[11px] text-emerald-800">
                        Vence el {new Date(cr.expires_at).toLocaleDateString('es-MX', { dateStyle: 'medium' })}
                      </p>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-600 text-white uppercase">
                      Activo
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: NOTIFICACIONES Y APP PWA */}
        {activeTab === 'app' && (
          <div className="bg-white rounded-3xl border border-[#E2E6EC] p-5 shadow-sm space-y-4">
            <h3 className="text-sm font-black text-[#0A1628]">Notificaciones Push y App Instalable (PWA)</h3>

            <div className="p-4 rounded-2xl bg-[#F8F9FB] border border-[#E2E6EC] flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black text-[#0A1628] flex items-center gap-1.5">
                  <Bell className="w-4 h-4 text-[#D4A017]" /> Recordatorios Push
                </p>
                <p className="text-[11px] text-[#6B7B8F] mt-0.5">
                  Recibe avisos 24h y 2h antes de tu cita y validaciones SPEI sin depender de WhatsApp.
                </p>
                <span className="inline-block mt-1 text-[10px] font-bold text-[#0A1628]">
                  Estado: {pushStatus === 'granted' ? 'Activado ✓' : pushStatus === 'denied' ? 'Bloqueado' : 'Pendiente de activar'}
                </span>
              </div>
              <button
                type="button"
                onClick={handleEnablePush}
                className="px-3.5 py-2.5 rounded-xl bg-[#0A1628] text-white text-xs font-black shrink-0 cursor-pointer"
              >
                {pushStatus === 'granted' ? 'Sincronizar Push' : 'Activar Push'}
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-[#F8F9FB] border border-[#E2E6EC] flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black text-[#0A1628] flex items-center gap-1.5">
                  <Download className="w-4 h-4 text-[#D4A017]" /> Instalar App en mi Celular
                </p>
                <p className="text-[11px] text-[#6B7B8F] mt-0.5">
                  Acceso directo en pantalla de inicio como app nativa ({swActive ? 'PWA lista ✓' : 'Instalable'}).
                </p>
              </div>
              <button
                type="button"
                onClick={handleInstallPwa}
                className="px-3.5 py-2.5 rounded-xl bg-[#D4A017] text-[#0A1628] text-xs font-black shrink-0 cursor-pointer"
              >
                Instalar App
              </button>
            </div>

            {pushMsg && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 font-semibold">
                {pushMsg}
              </div>
            )}
          </div>
        )}

        <button
          onClick={handleSignOut}
          className="w-full py-4 rounded-2xl border border-red-200 bg-red-50 text-red-600 font-black text-sm flex items-center justify-center gap-2 hover:bg-red-100 transition cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Cerrar Sesión</span>
        </button>
      </main>
    </div>
  )
}
