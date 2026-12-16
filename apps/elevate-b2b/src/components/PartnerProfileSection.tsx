import React, { useState, useEffect } from 'react'
import {
  User, Landmark, ShieldCheck, Bell, Download, Check, Loader2, Save, Clock, AlertTriangle, Mail
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { BusinessConfig } from '../hooks/useBusinessConfig'

interface PartnerProfileSectionProps {
  partnerName: string
  business: BusinessConfig | null
  saving: boolean
  configError?: string | null
  onSaveBankAndSpei: (payload: {
    speiEnabled: boolean
    speiBankName: string
    speiBeneficiary: string
    speiClabe: string
  }) => Promise<boolean>
  onSaveBookingRules: (rules: {
    minAdvanceBookingHours: number
    maxAdvanceBookingDays: number
    noshowGraceMinutes: number
  }) => Promise<boolean>
}

const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i)
  return outputArray
}

export const PartnerProfileSection: React.FC<PartnerProfileSectionProps> = ({
  partnerName,
  business,
  saving,
  configError,
  onSaveBankAndSpei,
  onSaveBookingRules,
}) => {
  const [authUser, setAuthUser] = useState<{ id: string; email?: string; avatarUrl?: string; provider?: string } | null>(null)

  const [speiEnabled, setSpeiEnabled] = useState(business?.speiEnabled !== false)
  const [bankName, setBankName] = useState(business?.speiBankName || '')
  const [beneficiary, setBeneficiary] = useState(business?.speiBeneficiary || partnerName || '')
  const [clabe, setClabe] = useState(business?.speiClabe || business?.clabePayout || '')
  const [bankError, setBankError] = useState<string | null>(null)
  const [bankSaved, setBankSaved] = useState(false)

  const [minAdvanceH, setMinAdvanceH] = useState(String(business?.minAdvanceBookingHours ?? 2))
  const [maxAdvanceD, setMaxAdvanceD] = useState(String(business?.maxAdvanceBookingDays ?? 45))
  const [graceMins, setGraceMins] = useState(String(business?.noshowGraceMinutes ?? 20))
  const [rulesSaved, setRulesSaved] = useState(false)

  const [installPrompt, setInstallPrompt] = useState<any>(null)
  const [pushMsg, setPushMsg] = useState<string | null>(null)
  const [pushStatus, setPushStatus] = useState<string>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  )

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data?.user) {
        setAuthUser({
          id: data.user.id,
          email: data.user.email || undefined,
          avatarUrl: data.user.user_metadata?.avatar_url || undefined,
          provider: data.user.app_metadata?.provider || 'email',
        })
      }
    })

    const onBeforeInstall = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall)
  }, [])

  useEffect(() => {
    if (business) {
      setSpeiEnabled(business.speiEnabled !== false)
      setBankName(business.speiBankName || '')
      setBeneficiary(business.speiBeneficiary || partnerName || '')
      setClabe(business.speiClabe || business.clabePayout || '')
      setMinAdvanceH(String(business.minAdvanceBookingHours ?? 2))
      setMaxAdvanceD(String(business.maxAdvanceBookingDays ?? 45))
      setGraceMins(String(business.noshowGraceMinutes ?? 20))
    }
  }, [business, partnerName])

  const clabeDigits = clabe.replace(/\D/g, '')

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault()
    setBankError(null)
    if (clabeDigits.length !== 18) {
      setBankError('La CLABE interbancaria debe tener exactamente 18 dígitos numéricos.')
      return
    }
    const ok = await onSaveBankAndSpei({
      speiEnabled,
      speiBankName: bankName,
      speiBeneficiary: beneficiary,
      speiClabe: clabeDigits,
    })
    if (ok) {
      setBankSaved(true)
      setTimeout(() => setBankSaved(false), 3000)
    }
  }

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await onSaveBookingRules({
      minAdvanceBookingHours: Number(minAdvanceH) || 2,
      maxAdvanceBookingDays: Number(maxAdvanceD) || 45,
      noshowGraceMinutes: Number(graceMins) || 20,
    })
    if (ok) {
      setRulesSaved(true)
      setTimeout(() => setRulesSaved(false), 3000)
    }
  }

  const handleEnablePush = async () => {
    if (typeof Notification === 'undefined') {
      setPushMsg('Tu navegador no soporta notificaciones Web Push.')
      return
    }
    const perm = await Notification.requestPermission()
    setPushStatus(perm)
    if (perm !== 'granted') {
      setPushMsg('Permiso denegado en navegador.')
      return
    }
    if ('serviceWorker' in navigator && vapidPublicKey && authUser?.id && business?.id) {
      try {
        const reg = await navigator.serviceWorker.ready
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        })
        const json = sub.toJSON()
        await supabase.from('push_subscriptions').upsert({
          user_id: authUser.id,
          business_id: business.id,
          role: 'business',
          endpoint: sub.endpoint,
          p256dh: json.keys?.p256dh || '',
          auth: json.keys?.auth || '',
          user_agent: navigator.userAgent,
        }, { onConflict: 'endpoint' })
        setPushMsg('✅ Push B2B activado en este dispositivo.')
        return
      } catch (err: any) {
        setPushMsg(err?.message || 'Alertas activadas en pantalla.')
        return
      }
    }
    setPushMsg('✅ Alertas en vivo activadas (campana + pop-up Realtime listos).')
  }

  const handleInstallPwa = async () => {
    if (installPrompt) {
      installPrompt.prompt()
      await installPrompt.userChoice
      setInstallPrompt(null)
    } else {
      setPushMsg('En Chrome/Edge desktop o Android: menú ⋮ → "Instalar Cockpit B2B". En iPhone Safari: Compartir → Agregar a inicio.')
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-black text-white flex items-center gap-2">
          <User className="w-5 h-5 text-[#00F0FF]" />
          <span>Mi Perfil, SPEI & Reglas Operativas</span>
        </h2>
        <p className="text-xs text-[#8CA4C0] mt-0.5">
          Gestiona tu cuenta vinculada, datos bancarios SPEI (CLABE 18 dígitos) y tolerancias automáticas.
        </p>
      </div>

      {/* Card 1: Datos de la Socia */}
      <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {authUser?.avatarUrl ? (
            <img src={authUser.avatarUrl} alt={partnerName} className="w-16 h-16 rounded-2xl object-cover border-2 border-[#00F0FF]/50" />
          ) : (
            <div className="w-16 h-16 rounded-2xl bg-[#111D35] border-2 border-[#00F0FF]/40 flex items-center justify-center text-xl font-black text-[#00F0FF] uppercase">
              {(partnerName || 'S').charAt(0)}
            </div>
          )}
          <div>
            <p className="text-base font-black text-white">{business?.speiBeneficiary || partnerName}</p>
            <p className="text-xs text-[#8CA4C0] flex items-center gap-1.5 mt-0.5">
              <Mail className="w-3.5 h-3.5 text-[#00F0FF]" />
              <span>{authUser?.email || 'Modo Demo (Sin sesión vinculada)'}</span>
            </p>
            <div className="flex items-center gap-2 mt-2">
              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${
                authUser
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}>
                {authUser ? `Sesión Activa (${authUser.provider === 'google' ? 'Google OAuth' : 'Cuenta Nube'})` : 'Vista Demo'}
              </span>
              <span className="text-[10px] font-bold text-[#8CA4C0]">Estudio: {business?.name || 'Dary Lashes'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Card 2: Datos Bancarios (SPEI Directo y Dispersión) */}
      <form onSubmit={handleSaveBank} className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <Landmark className="w-4 h-4 text-[#00F0FF]" />
              <span>Datos Bancarios (SPEI Directo & Dispersión)</span>
            </h3>
            <p className="text-xs text-[#8CA4C0] mt-0.5">
              Se muestra en checkout para pagos directos por SPEI ($0 comisión Stripe) y para tus dispersiones.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs font-bold text-white cursor-pointer">
            <input
              type="checkbox"
              checked={speiEnabled}
              onChange={e => setSpeiEnabled(e.target.checked)}
              className="accent-[#00F0FF]"
            />
            <span>Aceptar SPEI Directo en B2C</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Banco Receptor</label>
            <input
              type="text"
              placeholder="Ej. BBVA / Banorte / Nu / Santander"
              value={bankName}
              onChange={e => setBankName(e.target.value)}
              className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#00F0FF]"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Beneficiario / Titular</label>
            <input
              type="text"
              placeholder="Ej. Nallely Cantú"
              value={beneficiary}
              onChange={e => setBeneficiary(e.target.value)}
              className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#00F0FF]"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[10px] font-bold text-[#8CA4C0] uppercase">CLABE Interbancaria (18 dígitos)</label>
            <span className={`text-[10px] font-mono font-bold ${clabeDigits.length === 18 ? 'text-emerald-400' : 'text-amber-400'}`}>
              {clabeDigits.length}/18 dígitos
            </span>
          </div>
          <input
            type="text"
            inputMode="numeric"
            maxLength={18}
            placeholder="012345678901234567"
            value={clabe}
            onChange={e => setClabe(e.target.value.replace(/\D/g, '').slice(0, 18))}
            className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3.5 py-2.5 text-sm font-mono tracking-wider text-white outline-none focus:border-[#00F0FF]"
          />
        </div>

        {(bankError || configError) && (
          <p className="text-xs text-red-400 font-bold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" /> {bankError || configError}
          </p>
        )}

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2.5 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Guardar Datos Bancarios</span>
          </button>
          {bankSaved && <span className="text-xs text-emerald-400 font-bold flex items-center gap-1"><Check className="w-4 h-4" /> Guardado</span>}
        </div>
      </form>

      {/* Card 3: Reglas de Reservación y No-Show 20 min */}
      <form onSubmit={handleSaveRules} className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-black text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#E5A93C]" />
            <span>Reglas de Reservación & Tolerancia Automática</span>
          </h3>
          <p className="text-xs text-[#8CA4C0] mt-0.5">
            Controla con cuánta anticipación mínima/máxima pueden agendar y la tolerancia automática por inasistencia.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Anticipación mínima (horas)</label>
            <input
              type="number"
              min={0}
              max={24}
              value={minAdvanceH}
              onChange={e => setMinAdvanceH(e.target.value)}
              className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Ventana máxima (días)</label>
            <input
              type="number"
              min={1}
              max={90}
              value={maxAdvanceD}
              onChange={e => setMaxAdvanceD(e.target.value)}
              className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-[#8CA4C0] uppercase block mb-1">Tolerancia No-Show (min)</label>
            <input
              type="number"
              min={5}
              max={60}
              value={graceMins}
              onChange={e => setGraceMins(e.target.value)}
              className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#00F0FF]"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-black uppercase flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4 text-[#00F0FF]" />
            <span>Actualizar Reglas</span>
          </button>
          {rulesSaved && <span className="text-xs text-emerald-400 font-bold flex items-center gap-1"><Check className="w-4 h-4" /> Reglas guardadas</span>}
        </div>
      </form>

      {/* Card 4: PWA & Notificaciones Push */}
      <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-sm font-black text-white flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#00F0FF]" /> Alertas Push & App Cockpit (PWA)
          </p>
          <p className="text-xs text-[#8CA4C0] mt-0.5">
            Estado Push: <strong className="text-white">{pushStatus}</strong> · Instala el Cockpit como aplicación directa.
          </p>
          {pushMsg && <p className="text-xs text-[#00F0FF] font-bold mt-1">{pushMsg}</p>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleEnablePush}
            className="px-3 py-2 rounded-xl bg-[#00F0FF]/15 border border-[#00F0FF]/40 text-[#00F0FF] text-xs font-black cursor-pointer"
          >
            Activar Push
          </button>
          <button
            type="button"
            onClick={handleInstallPwa}
            className="px-3 py-2 rounded-xl bg-[#E5A93C] text-[#070E1A] text-xs font-black flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Instalar PWA
          </button>
        </div>
      </div>
    </div>
  )
}
