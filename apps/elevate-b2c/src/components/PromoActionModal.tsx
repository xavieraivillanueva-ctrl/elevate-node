import React, { useEffect, useState } from 'react'
import { X, Copy, Check, Share2, Gift, Star, Loader2, Users, Sparkles } from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { Promotion } from '../types'

interface ReferralRow {
  id: string
  referred_name: string
  status: 'registered' | 'booked' | 'qualified' | 'rejected'
  created_at: string
  qualified_at?: string | null
}

export interface PromoRewardItem {
  id: string
  promotion_id?: string | null
  reward_title: string
  reward_type: 'free_service' | 'percent' | 'fixed'
  reward_value: number
  applicable_service_ids?: string[] | null
  status: string
  expires_at?: string | null
  source_type?: string
}

interface PromoActionModalProps {
  open: boolean
  mode: 'referral' | 'loyalty'
  businessId: string
  businessSlug: string
  businessName: string
  promotion?: Promotion | null
  loyaltyCompletedVisits?: number
  loyaltyRequiredVisits?: number
  userId?: string
  onClose: () => void
  onUseReward: (rewardId?: string) => void
  onBookNow: () => void
}

const REF_STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  registered: { text: 'En registro', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  booked:     { text: 'Cita agendada', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  qualified:  { text: 'Completada ✓', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected:   { text: 'No aplica', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
}

export const PromoActionModal: React.FC<PromoActionModalProps> = ({
  open,
  mode,
  businessId,
  businessSlug,
  businessName,
  promotion,
  loyaltyCompletedVisits = 0,
  loyaltyRequiredVisits = 5,
  userId,
  onClose,
  onUseReward,
  onBookNow,
}) => {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [requiredReferrals, setRequiredReferrals] = useState(3)
  const [qualifiedCount, setQualifiedCount] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)
  const [cycleProgress, setCycleProgress] = useState(0)
  const [rewardLabel, setRewardLabel] = useState('Premio por referidos')
  const [friendBenefit, setFriendBenefit] = useState<string | null>(null)
  const [referrals, setReferrals] = useState<ReferralRow[]>([])
  const [rewards, setRewards] = useState<PromoRewardItem[]>([])
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | null>(null)

  useEffect(() => {
    if (!open || mode !== 'referral' || !userId || !businessId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    supabase
      .rpc('get_or_create_client_referral_code', {
        p_business_id: businessId,
        p_promotion_id: promotion?.id || null,
      })
      .then(({ data, error: rpcErr }) => {
        if (cancelled) return
        setLoading(false)
        if (rpcErr || !data?.ok) {
          setError(data?.error || rpcErr?.message || 'No pudimos generar tu código.')
          return
        }
        setCode(String(data.code || ''))
        setRequiredReferrals(Number(data.required_referrals || 3))
        setQualifiedCount(Number(data.qualified_count || 0))
        setPendingCount(Number(data.pending_count || 0))
        setCycleProgress(Number(data.cycle_progress || 0))
        setRewardLabel(String(data.reward_label || promotion?.title || 'Premio por referidos'))
        setFriendBenefit(data.friend_benefit_label || null)
        setReferrals(Array.isArray(data.referrals) ? data.referrals : [])
        setRewards(Array.isArray(data.available_rewards) ? data.available_rewards : [])
      })
    return () => { cancelled = true }
  }, [open, mode, userId, businessId, promotion?.id, promotion?.title])

  if (!open) return null

  const shareUrl = typeof window !== 'undefined' && code
    ? `${window.location.origin}/${encodeURIComponent(businessSlug)}?ref=${encodeURIComponent(code)}`
    : ''

  const waMessage = `¡Te recomiendo ${businessName}! Agenda desde mi enlace y si es tu primera visita nos apoyas a desbloquear mi premio${friendBenefit ? ` (y además tienes: ${friendBenefit})` : ''}: ${shareUrl} — Código: ${code}`

  const handleCopy = async (text: string, key: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey(null), 2200)
    } catch {
      // ignore clipboard errors
    }
  }

  const loyaltyCycle = Math.max(1, loyaltyRequiredVisits)
  const loyaltyFilled = loyaltyCompletedVisits % loyaltyCycle
  const progressPct = mode === 'referral'
    ? Math.min(100, (cycleProgress / Math.max(1, requiredReferrals)) * 100)
    : Math.min(100, (loyaltyFilled / loyaltyCycle) * 100)

  return (
    <div
      className="fixed inset-0 z-[92] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl p-5 space-y-4 text-[#0A1628]"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#0A1628] text-[#F4D584] flex items-center justify-center shrink-0">
              {mode === 'referral' ? <Gift className="w-5 h-5" /> : <Star className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#9E7312]">
                {mode === 'referral' ? 'Promoción de referidos' : 'Tarjeta de lealtad'}
              </p>
              <h3 className="text-base font-bold leading-snug truncate">
                {promotion?.title || (mode === 'referral' ? 'Tus recomendaciones valen' : 'Acumula sellos y gana')}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-9 h-9 rounded-full bg-[#F4F6FA] hover:bg-[#E4E9F2] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === 'referral' ? (
          !userId ? (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Inicia sesión para generar tu código personal y sumar a tus personas recomendadas.
            </div>
          ) : loading ? (
            <div className="py-10 flex flex-col items-center gap-2 text-[#5C6D85]">
              <Loader2 className="w-6 h-6 animate-spin text-[#C89624]" />
              <span className="text-xs font-medium">Generando tu enlace personal...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
              {error}
            </div>
          ) : (
            <>
              {/* Premios disponibles listos para canjear */}
              {rewards.length > 0 && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 space-y-2">
                  <p className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-emerald-600" />
                    <span>¡Tienes {rewards.length} premio{rewards.length === 1 ? '' : 's'} listo{rewards.length === 1 ? '' : 's'} para canjear!</span>
                  </p>
                  {rewards.map(rw => (
                    <div key={rw.id} className="bg-white rounded-xl p-2.5 border border-emerald-200/80 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0A1628] truncate">{rw.reward_title}</p>
                        <p className="text-[10px] text-emerald-700 font-semibold">
                          {rw.reward_type === 'free_service'
                            ? '100% gratis'
                            : rw.reward_type === 'percent'
                              ? `${rw.reward_value}% de descuento`
                              : `$${rw.reward_value} MXN de descuento`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onUseReward(rw.id)}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                      >
                        Usar ahora →
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Progreso */}
              <div className="rounded-2xl bg-[#F7F8FC] border border-[#0A1628]/8 p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#0A1628] flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#C89624]" />
                    <span>Tu progreso</span>
                  </span>
                  <span className="font-bold text-[#9E7312] tabular-nums">
                    {cycleProgress} / {requiredReferrals} citas
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-[#E4E9F2] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${progressPct}%`,
                      background: 'linear-gradient(90deg, #0A1628, #D8B25A)',
                    }}
                  />
                </div>
                <p className="text-[11px] text-[#5C6D85] leading-snug">
                  Meta: <strong>{requiredReferrals} {requiredReferrals === 1 ? 'cliente nuevo' : 'clientes nuevos'}</strong> que asistan y completen su cita para ganar <strong>{rewardLabel}</strong>.
                  {pendingCount > 0 ? ` (${pendingCount} en proceso)` : ''}
                  {qualifiedCount >= requiredReferrals ? ` · Total acumulado: ${qualifiedCount}` : ''}
                </p>
                {friendBenefit && (
                  <p className="text-[11px] font-semibold text-emerald-700">
                    Para tus invitados: {friendBenefit}
                  </p>
                )}
              </div>

              {/* Código y botones virales */}
              <div className="rounded-2xl bg-[#0A1628] text-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider text-white/60">Tu código personal</p>
                    <p className="text-xl font-mono font-bold tracking-widest text-[#F4D584]">{code}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(code, 'code')}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'code' ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey === 'code' ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(waMessage)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>Compartir en WhatsApp</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => handleCopy(shareUrl, 'link')}
                    className="py-2.5 px-3 rounded-xl bg-[#D8B25A] hover:bg-[#E5C470] text-[#0A1628] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                  >
                    {copiedKey === 'link' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedKey === 'link' ? 'Enlace copiado' : 'Copiar enlace'}</span>
                  </button>
                </div>
              </div>

              {/* Lista de amigas */}
              {referrals.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-[#0A1628]">Amigas que usaron tu enlace</p>
                  <div className="divide-y divide-[#0A1628]/8 rounded-2xl border border-[#0A1628]/8 bg-[#F7F8FC]/60 px-3">
                    {referrals.map(r => {
                      const st = REF_STATUS_LABEL[r.status] || REF_STATUS_LABEL.registered
                      return (
                        <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#0A1628] truncate">{r.referred_name}</span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${st.cls}`}>
                            {st.text}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={onBookNow}
                className="w-full py-2.5 rounded-xl border border-[#0A1628]/15 text-xs font-bold text-[#0A1628] hover:bg-[#F4F6FA] cursor-pointer"
              >
                Agendar mi propia cita →
              </button>
            </>
          )
        ) : (
          /* Loyalty Card */
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F7F8FC] border border-[#0A1628]/8 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#0A1628]">Tus sellos de visita</span>
                <span className="font-bold text-[#9E7312] tabular-nums">{loyaltyFilled} / {loyaltyCycle}</span>
              </div>
              <div className="flex flex-wrap gap-2 justify-center py-1">
                {Array.from({ length: loyaltyCycle }).map((_, i) => {
                  const filled = i < loyaltyFilled
                  return (
                    <div
                      key={i}
                      className={`w-10 h-10 rounded-full border-2 flex items-center justify-center transition ${
                        filled
                          ? 'bg-[#0A1628] border-[#D8B25A] text-[#F4D584]'
                          : 'bg-white border-dashed border-[#CBD5E1] text-[#CBD5E1]'
                      }`}
                    >
                      <Star className={`w-4 h-4 ${filled ? 'fill-[#F4D584]' : ''}`} />
                    </div>
                  )
                })}
              </div>
              <p className="text-[11px] text-[#5C6D85] text-center">
                Llevas <strong>{loyaltyCompletedVisits}</strong> visita{loyaltyCompletedVisits === 1 ? '' : 's'} completada{loyaltyCompletedVisits === 1 ? '' : 's'}. Al completar <strong>{loyaltyCycle}</strong> se desbloquea tu premio en automático.
              </p>
            </div>
            <button
              type="button"
              onClick={onBookNow}
              className="btn-cta w-full py-3 rounded-xl text-xs cursor-pointer"
            >
              Agendar mi siguiente visita →
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
