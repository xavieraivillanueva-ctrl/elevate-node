import React, { useState, useEffect } from 'react'
import { Lock, X, Loader2, Delete } from 'lucide-react'
import { supabase } from '../lib/supabase'

interface OwnerPinModalProps {
  isOpen: boolean
  businessId: string
  businessName?: string
  targetLabel?: string
  onUnlocked: () => void
  onClose: () => void
}

export const OwnerPinModal: React.FC<OwnerPinModalProps> = ({
  isOpen,
  businessId,
  businessName,
  targetLabel,
  onUnlocked,
  onClose,
}) => {
  const [pin, setPin] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (isOpen) {
      setPin('')
      setError(null)
    }
  }, [isOpen])

  if (!isOpen) return null

  const submitPin = async (candidate: string) => {
    if (candidate.length !== 4 || verifying) return
    setVerifying(true)
    setError(null)
    try {
      const { data, error: rpcErr } = await supabase.rpc('verify_owner_pin', {
        p_business_id: businessId,
        p_pin: candidate,
      })
      if (rpcErr || !data?.ok) {
        setError(data?.error || 'PIN de propietario incorrecto.')
        setPin('')
        return
      }
      onUnlocked()
    } catch {
      setError('No se pudo validar el PIN. Intenta nuevamente.')
      setPin('')
    } finally {
      setVerifying(false)
    }
  }

  const pressDigit = (d: string) => {
    if (verifying || pin.length >= 4) return
    const next = pin + d
    setPin(next)
    setError(null)
    if (next.length === 4) {
      void submitPin(next)
    }
  }

  const pressBack = () => {
    if (verifying) return
    setPin(prev => prev.slice(0, -1))
    setError(null)
  }

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xs glass-card-gold rounded-3xl p-6 space-y-5 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#D8B25A]/15 text-[#D8B25A] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">PIN de Propietario</h3>
              <p className="text-[11px] text-[#9AA3B8]">
                {targetLabel ? `Acceder a ${targetLabel}` : (businessName || 'Sección protegida')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8B93A7] hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-center gap-3 py-1">
          {[0, 1, 2, 3].map(idx => (
            <div
              key={idx}
              className={`w-4 h-4 rounded-full border-2 transition ${
                pin.length > idx
                  ? 'bg-[#D8B25A] border-[#D8B25A] scale-110'
                  : 'border-white/25 bg-transparent'
              }`}
            />
          ))}
        </div>

        {error && (
          <p className="text-xs text-rose-400 font-semibold text-center">{error}</p>
        )}

        {verifying ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#D8B25A]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Verificando...</span>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
              <button
                key={d}
                type="button"
                onClick={() => pressDigit(d)}
                className="h-12 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-lg font-bold text-white transition active:scale-95 cursor-pointer"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={onClose}
              className="h-12 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] text-[11px] font-semibold text-[#8B93A7] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => pressDigit('0')}
              className="h-12 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-lg font-bold text-white transition active:scale-95 cursor-pointer"
            >
              0
            </button>
            <button
              type="button"
              onClick={pressBack}
              className="h-12 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] flex items-center justify-center text-[#8B93A7] hover:text-white cursor-pointer"
              aria-label="Borrar"
            >
              <Delete className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
