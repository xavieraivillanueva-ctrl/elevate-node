import React, { useState, useEffect, useCallback, useRef } from 'react'
import {
  Bell, Calendar, CheckCircle2, ChevronDown, ChevronUp, Clock, Delete, FileText, Loader2, LogOut,
  Play, RefreshCw, ShieldCheck, Camera, Banknote, AlertTriangle, Crop
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ElevateLogo } from './ElevateLogo'
import { ImageCropEditorModal } from './ImageCropEditorModal'

export interface StaffPortalSession {
  staffId: string
  businessId: string
  deviceToken: string
  staffName: string
  businessName: string
  businessLogoUrl?: string | null
}

interface StaffProfileInfo {
  id: string
  business_id: string
  business_name: string
  business_logo_url?: string | null
  name: string
  role: string
  status: 'disponible' | 'ocupado' | 'descanso'
  avatar_url?: string | null
}

interface StaffAppt {
  id: string
  client_name: string
  appointment_date: string
  time_slot: string
  status: string
  payment_status: string
  final_payment_status: string
  final_payment_method?: string | null
  total_price: number
  deposit_paid_amount: number
  remaining_balance: number
  service_name: string
  duration_minutes: number
  technical_notes?: string | null
  total_visits?: number
  last_visit_at?: string | null
}

interface StaffNotif {
  id: string
  type: string
  title: string
  body: string
  is_read: boolean
  created_at: string
}

interface StaffComplianceTask {
  id: string
  title: string
  category: string
  frequency: string
  completed_today: boolean
  last_completed_at?: string | null
  last_completed_by?: string | null
}

const SESSION_KEY = 'elevate_staff_session_v1'

export function readStoredStaffSession(): StaffPortalSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed?.staffId && parsed?.businessId && parsed?.deviceToken) return parsed as StaffPortalSession
    return null
  } catch {
    return null
  }
}

export function clearStoredStaffSession() {
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch {
    // ignore
  }
}

function getInitials(name?: string | null): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'ES'
  return parts.slice(0, 2).map(p => p[0]?.toUpperCase() || '').join('')
}

interface StaffMobilePortalProps {
  initialStaffId?: string | null
  initialBusinessId?: string | null
  initialQrToken?: string | null
  onExitToOwner?: () => void
}

export const StaffMobilePortal: React.FC<StaffMobilePortalProps> = ({
  initialStaffId,
  initialBusinessId,
  initialQrToken,
  onExitToOwner,
}) => {
  const [session, setSession] = useState<StaffPortalSession | null>(() => {
    const stored = readStoredStaffSession()
    if (!stored) return null
    if (initialQrToken || (initialStaffId && stored.staffId !== initialStaffId)) {
      clearStoredStaffSession()
      return null
    }
    return stored
  })
  const [staffId] = useState<string>(() => initialStaffId || readStoredStaffSession()?.staffId || '')
  const [businessId] = useState<string>(() => initialBusinessId || readStoredStaffSession()?.businessId || '')
  const [qrToken] = useState<string | null>(() => initialQrToken || null)

  const [pin, setPin] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)

  const [profile, setProfile] = useState<StaffProfileInfo | null>(null)
  const [appointments, setAppointments] = useState<StaffAppt[]>([])
  const [notifications, setNotifications] = useState<StaffNotif[]>([])
  const [complianceEnabled, setComplianceEnabled] = useState(false)
  const [complianceTasks, setComplianceTasks] = useState<StaffComplianceTask[]>([])
  const [activeTab, setActiveTab] = useState<'agenda' | 'avisos' | 'sanidad'>('agenda')
  const [loadingFeed, setLoadingFeed] = useState(false)
  const [actionBusyId, setActionBusyId] = useState<string | null>(null)
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [cropSource, setCropSource] = useState<File | string | null>(null)
  const [expandedNotesId, setExpandedNotesId] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)

  // Clean sensitive QR token from URL bar immediately
  useEffect(() => {
    if (window.location.search.includes('qr_token=') || window.location.search.includes('staff_id=')) {
      try {
        window.history.replaceState({}, document.title, window.location.pathname)
      } catch {
        // ignore
      }
    }
  }, [])

  const showToast = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(prev => (prev === msg ? null : prev)), 3500)
  }

  const fetchFeed = useCallback(async (activeSession: StaffPortalSession, silent = false) => {
    if (!silent) setLoadingFeed(true)
    const { data, error } = await supabase.rpc('get_staff_portal_feed', {
      p_staff_id: activeSession.staffId,
      p_business_id: activeSession.businessId,
      p_device_token: activeSession.deviceToken,
    })
    if (!silent) setLoadingFeed(false)

    if (error || !data?.ok) {
      if (data?.error === 'SESSION_REVOKED') {
        clearStoredStaffSession()
        setSession(null)
        setProfile(null)
        setAuthError('Tu acceso fue desvinculado por el propietario. Escanea un nuevo QR para ingresar.')
      } else {
        showToast(error?.message || data?.error || 'No se pudo actualizar tu agenda.')
      }
      return
    }

    const st = data.staff as StaffProfileInfo
    setProfile(st)
    setAppointments(Array.isArray(data.appointments) ? data.appointments : [])
    setNotifications(Array.isArray(data.notifications) ? data.notifications : [])
    setComplianceEnabled(Boolean(data.compliance_enabled))
    setComplianceTasks(Array.isArray(data.compliance_tasks) ? data.compliance_tasks : [])
    if (st.business_logo_url !== activeSession.businessLogoUrl || st.business_name !== activeSession.businessName) {
      const updated: StaffPortalSession = {
        ...activeSession,
        staffName: st.name,
        businessName: st.business_name,
        businessLogoUrl: st.business_logo_url || null,
      }
      setSession(updated)
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(updated)) } catch {}
    }
  }, [])

  useEffect(() => {
    if (!session) return
    void fetchFeed(session)
    const timer = window.setInterval(() => void fetchFeed(session, true), 15000)
    return () => window.clearInterval(timer)
  }, [session, fetchFeed])

  const submitPin = async (candidate: string) => {
    if (candidate.length !== 4 || authBusy) return
    if (!staffId || !businessId) {
      setAuthError('Enlace incompleto. Escanea el código QR asignado por el propietario.')
      setPin('')
      return
    }
    setAuthBusy(true)
    setAuthError(null)
    try {
      const stored = readStoredStaffSession()
      const { data, error } = await supabase.rpc('verify_staff_mobile_access', {
        p_staff_id: staffId,
        p_business_id: businessId,
        p_pin: candidate,
        p_qr_token: qrToken || null,
        p_device_token: stored?.staffId === staffId ? stored.deviceToken : null,
      })
      if (error || !data?.ok) {
        setAuthError(data?.error || 'PIN incorrecto o QR expirado.')
        setPin('')
        return
      }
      const st = data.staff as StaffProfileInfo
      const nextSession: StaffPortalSession = {
        staffId: st.id,
        businessId: st.business_id,
        deviceToken: data.device_token,
        staffName: st.name,
        businessName: st.business_name,
        businessLogoUrl: st.business_logo_url || null,
      }
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession)) } catch {}
      setProfile(st)
      setSession(nextSession)
      setPin('')
    } catch {
      setAuthError('No pudimos validar tu acceso. Verifica tu conexión.')
      setPin('')
    } finally {
      setAuthBusy(false)
    }
  }

  const pressDigit = (d: string) => {
    if (authBusy || pin.length >= 4) return
    const next = pin + d
    setPin(next)
    setAuthError(null)
    if (next.length === 4) void submitPin(next)
  }

  const runAction = async (
    action: 'toggle_status' | 'mark_notifications_read' | 'checkin' | 'request_final_payment' | 'complete_cash' | 'complete_paid',
    opts?: { appointmentId?: string; status?: 'disponible' | 'ocupado' | 'descanso'; successMsg?: string }
  ) => {
    if (!session) return
    setActionBusyId(opts?.appointmentId || action)
    try {
      const { data, error } = await supabase.rpc('staff_portal_action', {
        p_staff_id: session.staffId,
        p_business_id: session.businessId,
        p_device_token: session.deviceToken,
        p_action: action,
        p_appointment_id: opts?.appointmentId || null,
        p_status: opts?.status || null,
        p_avatar_url: null,
      })
      if (error || !data?.ok) {
        if (data?.error === 'SESSION_REVOKED') {
          clearStoredStaffSession()
          setSession(null)
          setProfile(null)
          setAuthError('Sesión cerrada por el propietario.')
          return
        }
        showToast(data?.error || 'No se pudo completar la acción.')
        return
      }
      if (opts?.successMsg) showToast(opts.successMsg)
      await fetchFeed(session, true)
    } finally {
      setActionBusyId(null)
    }
  }

  const uploadCroppedSelfPhoto = async (file: File) => {
    if (!session) return
    setUploadingPhoto(true)
    try {
      const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : (file.name.split('.').pop()?.toLowerCase() || 'webp')
      const path = `staff-avatars/${session.staffId}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`
      const { error: upErr } = await supabase.storage
        .from('elevate-media')
        .upload(path, file, { contentType: file.type || 'image/webp', upsert: false })
      if (upErr) throw upErr

      const { data: pub } = supabase.storage.from('elevate-media').getPublicUrl(path)
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('staff_portal_action', {
        p_staff_id: session.staffId,
        p_business_id: session.businessId,
        p_device_token: session.deviceToken,
        p_action: 'update_avatar',
        p_appointment_id: null,
        p_status: null,
        p_avatar_url: pub.publicUrl,
      })
      if (rpcErr || !rpcRes?.ok) throw new Error(rpcRes?.error || 'No se pudo guardar tu foto.')
      setProfile(prev => (prev ? { ...prev, avatar_url: pub.publicUrl } : prev))
      showToast('Tu foto de perfil se actualizó y ya es visible para clientes.')
    } catch {
      showToast('No pudimos subir tu foto. Intenta nuevamente.')
    } finally {
      setUploadingPhoto(false)
    }
  }

  const handleUploadSelfPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !session) return
    if (!file.type.startsWith('image/')) {
      showToast('Selecciona una imagen válida (JPG, PNG o WebP).')
      return
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast('La foto debe pesar menos de 15 MB.')
      return
    }
    setCropSource(file)
  }

  const handleEndShift = async () => {
    if (!session) return
    if (!window.confirm('¿Deseas finalizar tu turno? Se guardará el resumen inmutable de tus citas atendidas.')) return
    setActionBusyId('end_shift')
    try {
      const { data, error } = await supabase.rpc('end_staff_shift', {
        p_staff_id: session.staffId,
        p_business_id: session.businessId,
        p_ended_by: 'employee',
        p_device_token: session.deviceToken,
      })
      if (!error && data?.ok) {
        clearStoredStaffSession()
        setSession(null)
        setProfile(null)
        setAuthError(`Turno finalizado (${data.completed_count || 0} completadas de ${data.appointments_handled || 0} citas hoy).`)
      } else {
        showToast('No se pudo cerrar el turno.')
      }
    } finally {
      setActionBusyId(null)
    }
  }

  const displayLogo = profile?.business_logo_url || session?.businessLogoUrl || null
  const displayBizName = profile?.business_name || session?.businessName || 'Portal de Equipo'
  const unreadNotifs = notifications.filter(n => !n.is_read).length

  if (!session) {
    return (
      <div className="min-h-screen bg-[#070B14] text-white flex flex-col items-center justify-center p-5">
        <div className="w-full max-w-xs glass-card-gold rounded-3xl p-6 space-y-5 shadow-2xl">
          <div className="flex flex-col items-center text-center gap-2">
            {displayLogo ? (
              <img
                src={displayLogo}
                alt={displayBizName}
                className="w-16 h-16 rounded-2xl object-cover bg-white p-0.5 shadow-lg border border-[#D8B25A]/40"
              />
            ) : (
              <ElevateLogo size="md" showTagline={false} />
            )}
            <h1 className="text-base font-bold text-white mt-1">{displayBizName}</h1>
            <p className="text-[11px] text-[#9AA3B8] flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#D8B25A]" />
              <span>Acceso de Especialista · Ingresa tu PIN</span>
            </p>
          </div>

          <div className="flex items-center justify-center gap-3">
            {[0, 1, 2, 3].map(idx => (
              <div
                key={idx}
                className={`w-4 h-4 rounded-full border-2 transition ${
                  pin.length > idx ? 'bg-[#D8B25A] border-[#D8B25A] scale-110' : 'border-white/25'
                }`}
              />
            ))}
          </div>

          {authError && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300 text-center">
              {authError}
            </div>
          )}

          {authBusy ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#D8B25A]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Validando acceso...</span>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2.5">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                <button
                  key={d}
                  type="button"
                  onClick={() => pressDigit(d)}
                  className="h-12 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-lg font-bold text-white cursor-pointer active:scale-95 transition"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  clearStoredStaffSession()
                  onExitToOwner?.()
                }}
                className="h-12 rounded-2xl bg-white/[0.03] text-[10px] font-semibold text-[#8B93A7] hover:text-white cursor-pointer"
              >
                Soy dueño
              </button>
              <button
                type="button"
                onClick={() => pressDigit('0')}
                className="h-12 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-lg font-bold text-white cursor-pointer active:scale-95 transition"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => setPin(p => p.slice(0, -1))}
                className="h-12 rounded-2xl bg-white/[0.03] flex items-center justify-center text-[#8B93A7] hover:text-white cursor-pointer"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#070B14] text-white pb-24">
      {toast && (
        <div className="fixed top-4 right-4 left-4 sm:left-auto sm:w-80 z-50 glass-card-gold rounded-2xl px-4 py-3 text-xs font-semibold text-white shadow-2xl">
          {toast}
        </div>
      )}

      <header className="sticky top-0 z-30 bg-[#0A101D]/90 backdrop-blur-xl border-b border-white/[0.08] px-4 py-3">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {displayLogo ? (
              <img
                src={displayLogo}
                alt={displayBizName}
                className="w-9 h-9 rounded-xl object-cover bg-white p-0.5 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-[#D8B25A]/15 text-[#D8B25A] flex items-center justify-center font-bold text-xs shrink-0">
                {getInitials(displayBizName)}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">{displayBizName}</p>
              <p className="text-[10px] text-[#D8B25A] truncate">Portal personal · Solo tus citas</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void fetchFeed(session)}
              className="p-2 rounded-xl bg-white/[0.05] text-[#9AA3B8] hover:text-white cursor-pointer"
              title="Actualizar"
            >
              <RefreshCw className={`w-4 h-4 ${loadingFeed ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleEndShift()}
              disabled={actionBusyId === 'end_shift'}
              className="px-2.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Fin turno</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-lg mx-auto px-4 py-5 space-y-4">
        {/* Perfil del especialista + Subir foto propia */}
        <section className="glass-card rounded-2xl p-4 flex items-center gap-3.5">
          <div className="relative shrink-0">
            {profile?.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt={profile.name}
                className="w-16 h-16 rounded-full object-cover border-2 border-[#D8B25A]/50"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-[#D8B25A]/20 border-2 border-[#D8B25A]/40 text-[#F4D584] flex items-center justify-center text-lg font-bold">
                {getInitials(profile?.name || session.staffName)}
              </div>
            )}
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={uploadingPhoto}
              className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#D8B25A] text-[#0A1628] flex items-center justify-center shadow-lg cursor-pointer"
              title="Subir mi foto"
            >
              {uploadingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
            </button>
            {profile?.avatar_url && (
              <button
                type="button"
                onClick={() => setCropSource(profile.avatar_url || null)}
                disabled={uploadingPhoto}
                className="absolute -bottom-1 -left-1 w-6 h-6 rounded-full bg-[#0F1219] border border-[#D8B25A]/60 text-[#F4D584] flex items-center justify-center shadow-lg cursor-pointer"
                title="Encuadrar foto"
              >
                <Crop className="w-3 h-3" />
              </button>
            )}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={e => void handleUploadSelfPhoto(e)}
            />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-bold text-white truncate">{profile?.name || session.staffName}</h2>
            <p className="text-[11px] text-[#9AA3B8] truncate">{profile?.role || 'Especialista'}</p>
            <div className="flex gap-1.5 mt-2.5 flex-wrap">
              {(['disponible', 'ocupado', 'descanso'] as const).map(st => (
                <button
                  key={st}
                  type="button"
                  onClick={() => void runAction('toggle_status', { status: st, successMsg: `Estado actualizado a ${st}.` })}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                    profile?.status === st
                      ? st === 'disponible'
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : st === 'ocupado'
                          ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                          : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      : 'bg-white/[0.04] text-[#8B93A7] border-white/[0.08]'
                  }`}
                >
                  {st === 'disponible' ? 'Disponible' : st === 'ocupado' ? 'En atención' : 'Descanso'}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Sub-tabs */}
        <div className={`grid ${complianceEnabled ? 'grid-cols-3' : 'grid-cols-2'} gap-2`}>
          <button
            type="button"
            onClick={() => setActiveTab('agenda')}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer ${
              activeTab === 'agenda'
                ? 'bg-[#D8B25A]/15 text-[#F4D584] border-[#D8B25A]/40'
                : 'bg-white/[0.03] text-[#8B93A7] border-white/[0.08]'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Mis citas ({appointments.length})</span>
          </button>
          {complianceEnabled && (
            <button
              type="button"
              onClick={() => setActiveTab('sanidad')}
              className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer ${
                activeTab === 'sanidad'
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                  : 'bg-white/[0.03] text-[#8B93A7] border-white/[0.08]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Sanidad ({complianceTasks.filter(t => t.completed_today).length}/{complianceTasks.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setActiveTab('avisos')
              if (unreadNotifs > 0) void runAction('mark_notifications_read')
            }}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer ${
              activeTab === 'avisos'
                ? 'bg-[#D8B25A]/15 text-[#F4D584] border-[#D8B25A]/40'
                : 'bg-white/[0.03] text-[#8B93A7] border-white/[0.08]'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Avisos {unreadNotifs > 0 ? `(${unreadNotifs})` : ''}</span>
          </button>
        </div>

        {activeTab === 'agenda' ? (
          appointments.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center text-xs text-[#8B93A7]">
              No tienes citas asignadas para los próximos 7 días.
            </div>
          ) : (
            <div className="space-y-3">
              {appointments.map(a => (
                <div key={a.id} className="glass-card rounded-2xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{a.client_name}</p>
                      <p className="text-xs text-[#D8B25A] truncate">{a.service_name} · {a.duration_minutes} min</p>
                      <p className="text-[11px] text-[#9AA3B8] flex items-center gap-1.5 mt-1">
                        <Clock className="w-3 h-3" />
                        <span>{a.appointment_date} · {a.time_slot} hrs</span>
                      </p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                      a.status === 'completada'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : a.status === 'en_curso'
                          ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                          : 'bg-[#D8B25A]/15 text-[#F4D584] border-[#D8B25A]/30'
                    }`}>
                      {a.status === 'completada' ? 'Completada' : a.status === 'en_curso' ? 'En atención' : 'Confirmada'}
                    </span>
                  </div>

                  {a.payment_status === 'pending_spei' && (
                    <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Anticipo SPEI en revisión por el propietario.</span>
                    </div>
                  )}

                  {/* Ficha colapsable de historial y preferencias del cliente */}
                  {(() => {
                    const hasNotes = Boolean(a.technical_notes && a.technical_notes.trim().length > 0)
                    const visits = Number(a.total_visits || 0)
                    const isExpanded = expandedNotesId === a.id
                    const lastVisitFormatted = a.last_visit_at
                      ? new Date(a.last_visit_at).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
                      : null
                    return (
                      <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setExpandedNotesId(prev => (prev === a.id ? null : a.id))}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-white/[0.03] transition cursor-pointer"
                        >
                          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#C7CFDF] min-w-0">
                            <FileText className={`w-3.5 h-3.5 shrink-0 ${hasNotes ? 'text-[#D8B25A]' : 'text-[#8B93A7]'}`} />
                            <span className="truncate">
                              Ficha del cliente · {visits > 0 ? `${visits} ${visits === 1 ? 'visita' : 'visitas'}` : 'Cliente nuevo'}
                            </span>
                            {hasNotes && (
                              <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-[#D8B25A]/20 text-[#F4D584] border border-[#D8B25A]/35 shrink-0">
                                Notas
                              </span>
                            )}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5 text-[#8B93A7] shrink-0" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-[#8B93A7] shrink-0" />
                          )}
                        </button>
                        {isExpanded && (
                          <div className="px-3 pb-3 pt-1 border-t border-white/[0.06] space-y-2 text-[11px]">
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#9AA3B8]">
                              <span>Visitas previas: <strong className="text-white">{visits}</strong></span>
                              <span>Última visita: <strong className="text-white">{lastVisitFormatted || 'Primera cita'}</strong></span>
                            </div>
                            <div className="rounded-lg bg-black/25 border border-white/[0.06] p-2.5">
                              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#D8B25A] mb-1">
                                Preferencias / notas técnicas
                              </p>
                              <p className={`text-xs leading-relaxed whitespace-pre-line ${hasNotes ? 'text-[#E5E9F2]' : 'text-[#8B93A7] italic'}`}>
                                {hasNotes ? a.technical_notes : 'Sin notas técnicas registradas aún.'}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })()}

                  {a.status === 'confirmada' && a.payment_status !== 'pending_spei' && (
                    <button
                      type="button"
                      disabled={actionBusyId === a.id}
                      onClick={() => void runAction('checkin', { appointmentId: a.id, successMsg: 'Check-in registrado · Sesión iniciada.' })}
                      className="w-full py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Iniciar atención (Check-in)</span>
                    </button>
                  )}

                  {a.status === 'en_curso' && (
                    <div className="space-y-2">
                      {Number(a.remaining_balance || 0) > 0 && a.final_payment_status === 'none' && (
                        <button
                          type="button"
                          disabled={actionBusyId === a.id}
                          onClick={() => void runAction('request_final_payment', { appointmentId: a.id, successMsg: 'Se notificó al cliente para elegir efectivo o SPEI.' })}
                          className="w-full py-2.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Banknote className="w-3.5 h-3.5" />
                          <span>Pedir pago restante (${Number(a.remaining_balance).toLocaleString()} MXN)</span>
                        </button>
                      )}
                      {Number(a.remaining_balance || 0) > 0 && a.final_payment_status === 'spei_submitted' ? (
                        <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>Comprobante SPEI enviado · Esperando validación en caja.</span>
                        </div>
                      ) : Number(a.remaining_balance || 0) > 0 ? (
                        <button
                          type="button"
                          disabled={actionBusyId === a.id}
                          onClick={() => void runAction('complete_cash', { appointmentId: a.id, successMsg: 'Sesión completada y cobro en efectivo registrado.' })}
                          className="w-full py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Completar · Recibí efectivo</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={actionBusyId === a.id}
                          onClick={() => void runAction('complete_paid', { appointmentId: a.id, successMsg: 'Sesión completada.' })}
                          className="w-full py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Finalizar sesión</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        ) : activeTab === 'sanidad' && complianceEnabled ? (
          complianceTasks.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center text-xs text-[#8B93A7]">
              No hay tareas sanitarias configuradas por el administrador.
            </div>
          ) : (
            <div className="space-y-2.5">
              {complianceTasks.map(task => (
                <div key={task.id} className="glass-card rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white">{task.title}</p>
                      <p className="text-[10px] text-[#9AA3B8] mt-0.5 capitalize">
                        {task.category} · {task.frequency}
                        {task.last_completed_by ? ` · Último: ${task.last_completed_by}` : ''}
                      </p>
                    </div>
                    {task.completed_today && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 shrink-0">
                        Hecho hoy
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={actionBusyId === task.id}
                    onClick={async () => {
                      if (!session) return
                      setActionBusyId(task.id)
                      try {
                        const { data, error } = await supabase.rpc('complete_compliance_task_by_staff', {
                          p_staff_id: session.staffId,
                          p_business_id: session.businessId,
                          p_device_token: session.deviceToken,
                          p_task_id: task.id,
                          p_notes: null,
                        })
                        if (error || !data?.ok) {
                          showToast(data?.error || error?.message || 'No se pudo registrar la tarea.')
                          return
                        }
                        showToast(`Registrado: ${task.title}`)
                        await fetchFeed(session, true)
                      } finally {
                        setActionBusyId(null)
                      }
                    }}
                    className="w-full py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {actionBusyId === task.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>{task.completed_today ? 'Registrar nuevamente' : 'Marcar como completada'}</span>
                  </button>
                </div>
              ))}
            </div>
          )
        ) : notifications.length === 0 ? (
          <div className="glass-card rounded-2xl p-8 text-center text-xs text-[#8B93A7]">
            No tienes avisos personales por ahora.
          </div>
        ) : (
          <div className="space-y-2.5">
            {notifications.map(n => (
              <div key={n.id} className="glass-card rounded-2xl p-4 space-y-1">
                <p className="text-xs font-bold text-[#F4D584]">{n.title}</p>
                <p className="text-xs text-[#D5DAE6] leading-relaxed">{n.body}</p>
                <p className="text-[10px] text-[#8B93A7]">
                  {new Date(n.created_at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
              </div>
            ))}
          </div>
        )}
      </main>

      <ImageCropEditorModal
        isOpen={Boolean(cropSource)}
        source={cropSource}
        title="Encuadrar mi foto de perfil"
        defaultAspect={1}
        shape="circle"
        outputWidth={640}
        onCancel={() => setCropSource(null)}
        onConfirm={async editedFile => {
          setCropSource(null)
          await uploadCroppedSelfPhoto(editedFile)
        }}
      />
    </div>
  )
}
