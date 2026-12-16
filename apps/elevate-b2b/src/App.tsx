import React, { useState, useEffect, Suspense, lazy } from 'react'
import './index.css'
import { LoginPage } from './pages/LoginPage'
import { supabase } from './lib/supabase'

const CockpitPage = lazy(() => import('./pages/CockpitPage').then(m => ({ default: m.CockpitPage })))

export default function App() {
  const [session, setSession] = useState<any>(null)
  const [demoUser, setDemoUser] = useState<string | null>(null)
  const [partnerData, setPartnerData] = useState<{ name: string; business: string; email: string; type?: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [recoveryMsg, setRecoveryMsg] = useState('')
  const [recoverySaving, setRecoverySaving] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setLoading(false)
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session)
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true)
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  const [initialSection, setInitialSection] = useState<'cockpit' | 'agenda' | 'clientas' | 'escaparate' | 'servicios' | 'staff' | 'contabilidad' | 'inventario' | 'perfil' | 'ajustes'>('cockpit')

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

  if (loading) {
    return <div className="min-h-screen bg-[#070E1A] flex items-center justify-center text-[#00F0FF]">Cargando...</div>
  }

  if (recoveryMode) {
    return (
      <div className="min-h-screen bg-[#070E1A] flex items-center justify-center px-4">
        <form onSubmit={handleUpdateRecoveredPassword} className="w-full max-w-sm bg-[#0D1B2E] border border-[#1C2F4A] rounded-3xl p-6 space-y-4">
          <h1 className="text-lg font-black text-white">Nueva Contraseña</h1>
          <p className="text-xs text-[#8CA4C0]">Ingresa tu nueva contraseña para acceder a tu Cockpit.</p>
          <input
            type="password"
            minLength={6}
            required
            placeholder="Mínimo 6 caracteres"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            className="w-full bg-[#111D35] border border-[#1C2F4A] rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-[#00F0FF]"
          />
          {recoveryMsg && <p className="text-xs text-red-400 font-bold">{recoveryMsg}</p>}
          <button
            type="submit"
            disabled={recoverySaving}
            className="w-full py-3 rounded-xl bg-[#00F0FF] text-[#070E1A] text-xs font-black uppercase cursor-pointer disabled:opacity-50"
          >
            {recoverySaving ? 'Actualizando...' : 'Guardar Nueva Contraseña'}
          </button>
        </form>
      </div>
    )
  }

  if (!session && !demoUser) {
    return (
      <LoginPage
        onLogin={(partner, targetSection) => {
          if (targetSection) setInitialSection(targetSection)
          setPartnerData(partner)
          setDemoUser(partner.name || partner.email)
        }}
      />
    )
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#070E1A] flex items-center justify-center text-[#00F0FF]">Cargando Cockpit...</div>}>
      <CockpitPage
        partnerName={partnerData?.name || session?.user?.user_metadata?.business_name || session?.user?.email?.split('@')[0] || demoUser || 'Socio'}
        partnerBusiness={partnerData?.business || session?.user?.user_metadata?.business_name}
        partnerType={partnerData?.type || session?.user?.user_metadata?.business_type || session?.user?.user_metadata?.category_key}
        initialSection={initialSection}
        isDemoMode={!session && Boolean(demoUser)}
        onLogout={async () => {
          setDemoUser(null)
          setPartnerData(null)
          setInitialSection('cockpit')
          await supabase.auth.signOut()
        }}
      />
    </Suspense>
  )
}
