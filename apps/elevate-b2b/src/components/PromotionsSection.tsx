import React, { useState, useRef, useMemo } from 'react'
import { Tag, Plus, Trash2, Upload, Loader2, Film, Image as ImageIcon, AlertTriangle, Calendar, Pencil, X, Crop } from 'lucide-react'
import { useManagePromotions } from '../hooks/useManagePromotions'
import { useStorageUpload } from '../hooks/useStorageUpload'
import { isVideoFile } from '../lib/mediaUtils'
import { ImageCropEditorModal } from './ImageCropEditorModal'
import type { MediaType, PromoRulesConfig, PromoType } from '../types'
import type { VerticalPersonality } from '../data/verticalPersonalities'

interface PromotionsSectionProps {
  businessId?: string
  services?: Array<{ id: string; name: string; price: number }>
  personality: VerticalPersonality
  isDemoMode?: boolean
  onPromotionsChanged?: () => void
}

const PROMO_TEMPLATES: Array<{
  id: PromoType
  emoji: string
  label: string
  shortDesc: string
  badgeCls: string
}> = [
  { id: 'referral',    emoji: '🤝', label: 'Trae referidos y gana',  shortDesc: 'Link/código único para compartir en WhatsApp', badgeCls: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-400/35' },
  { id: 'birthday',    emoji: '🎂', label: 'Cumpleaños (INE)',       shortDesc: 'Pide foto privada de identificación oficial', badgeCls: 'bg-sky-500/15 text-sky-300 border-sky-400/35' },
  { id: 'loyalty',     emoji: '⭐', label: 'Tarjeta de lealtad',     shortDesc: 'Suma sellos automáticos por cada visita',     badgeCls: 'bg-amber-500/15 text-amber-300 border-amber-400/35' },
  { id: 'first_visit', emoji: '👋', label: '1ra visita (Nuevos)',    shortDesc: 'Descuento exclusivo para primera visita',     badgeCls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35' },
  { id: 'discount',    emoji: '🏷️', label: 'Precio especial',        shortDesc: 'Descuento directo o paquete con vigencia',    badgeCls: 'bg-[#D8B25A]/15 text-[#F4D584] border-[#D8B25A]/35' },
]

type DurationPreset = '7d' | '15d' | '30d' | 'custom' | 'none'

function addDaysIso(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getTodayMxIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Monterrey',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export const PromotionsSection: React.FC<PromotionsSectionProps> = ({
  businessId,
  services = [],
  personality,
  isDemoMode = false,
  onPromotionsChanged,
}) => {
  const { promotions, loading, saving, error, createPromotion, updatePromotion, togglePromotionActive, deletePromotion } =
    useManagePromotions(businessId)
  const { uploadRichMedia, uploading, error: uploadError } = useStorageUpload()

  const [showForm, setShowForm] = useState(false)
  const [editingPromoId, setEditingPromoId] = useState<string | null>(null)
  const [promoType, setPromoType] = useState<PromoType>('referral')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [promoPrice, setPromoPrice] = useState('')
  const [discountLabel, setDiscountLabel] = useState('')
  const [durationPreset, setDurationPreset] = useState<DurationPreset>('15d')
  const [validUntil, setValidUntil] = useState(() => addDaysIso(15))
  const [requiresIdVerification, setRequiresIdVerification] = useState(false)
  const [requiredReferrals, setRequiredReferrals] = useState(3)
  const [requiredVisits, setRequiredVisits] = useState(5)
  const [rewardType, setRewardType] = useState<'free_service' | 'percent' | 'fixed'>('free_service')
  const [rewardValue, setRewardValue] = useState('100')
  const [rewardServiceId, setRewardServiceId] = useState('')
  const [rewardExpiryDays, setRewardExpiryDays] = useState('60')
  const [friendBenefitLabel, setFriendBenefitLabel] = useState('')
  const [discountPercent, setDiscountPercent] = useState('')
  const [discountFixed, setDiscountFixed] = useState('')
  const [mediaUrl, setMediaUrl] = useState('')
  const [mediaType, setMediaType] = useState<MediaType>('image')
  const [demoNotice, setDemoNotice] = useState<string | null>(null)
  const [cropSource, setCropSource] = useState<File | string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const todayMx = useMemo(() => getTodayMxIso(), [])

  const applyTemplateDefaults = (nextType: PromoType) => {
    setPromoType(nextType)
    if (nextType === 'birthday') {
      setRequiresIdVerification(true)
      if (!title.trim()) setTitle('Promoción de cumpleaños')
      if (!discountLabel.trim()) setDiscountLabel('Presenta tu INE')
    } else if (nextType === 'referral') {
      setRequiresIdVerification(false)
      setRequiredReferrals(prev => prev || 3)
      setRewardType('free_service')
      setRewardValue('100')
      setRewardExpiryDays('60')
      if (!title.trim()) {
        setTitle(
          personality.supportsRetouches
            ? 'Tus recomendadas valen · 3 amigas = Retoque gratis'
            : 'Trae 3 referidos = Servicio gratis'
        )
      }
      if (!discountLabel.trim()) {
        setDiscountLabel(personality.supportsRetouches ? '3 referidas = Gratis' : '3 referidos = Gratis')
      }
      setDurationPreset('none')
      setValidUntil('')
    } else if (nextType === 'loyalty') {
      setRequiresIdVerification(false)
      setRequiredVisits(prev => prev || 5)
      setRewardType('free_service')
      setRewardValue('100')
      if (!title.trim()) setTitle('Tarjeta de lealtad · 5 visitas = Premio')
      if (!discountLabel.trim()) setDiscountLabel('5 sellos')
      setDurationPreset('none')
      setValidUntil('')
    } else if (nextType === 'first_visit') {
      setRequiresIdVerification(false)
      if (!discountLabel.trim()) setDiscountLabel('1ra visita')
    } else {
      setRequiresIdVerification(false)
    }
  }

  const resetForm = () => {
    setEditingPromoId(null)
    setPromoType('referral')
    setTitle('')
    setDescription('')
    setPromoPrice('')
    setDiscountLabel('')
    setDurationPreset('15d')
    setValidUntil(addDaysIso(15))
    setRequiresIdVerification(false)
    setRequiredReferrals(3)
    setRequiredVisits(5)
    setRewardType('free_service')
    setRewardValue('100')
    setRewardServiceId('')
    setRewardExpiryDays('60')
    setFriendBenefitLabel('')
    setDiscountPercent('')
    setDiscountFixed('')
    setMediaUrl('')
    setMediaType('image')
    setShowForm(false)
  }

  const startEdit = (p: (typeof promotions)[number]) => {
    if (guardDemo()) return
    const rc = p.rulesConfig || {}
    setEditingPromoId(p.id)
    setPromoType((p.promoType || 'discount') as PromoType)
    setTitle(p.title)
    setDescription(p.description || '')
    setPromoPrice(p.promoPrice !== null && p.promoPrice !== undefined ? String(p.promoPrice) : '')
    setDiscountLabel(p.discountLabel || '')
    if (p.validUntil) {
      setDurationPreset('custom')
      setValidUntil(p.validUntil)
    } else {
      setDurationPreset('none')
      setValidUntil('')
    }
    setMediaUrl(p.mediaUrl || '')
    setMediaType(p.mediaType || 'image')
    setRequiresIdVerification(Boolean(p.requiresIdVerification))
    setRequiredReferrals(Number(rc.requiredReferrals || 3))
    setRequiredVisits(Number(rc.requiredVisits || 5))
    setRewardType(rc.rewardType || 'free_service')
    setRewardValue(String(rc.rewardValue ?? 100))
    setRewardServiceId(rc.rewardServiceIds?.[0] || '')
    setRewardExpiryDays(String(rc.rewardExpiryDays ?? 60))
    setFriendBenefitLabel(rc.friendBenefitLabel || '')
    setDiscountPercent(rc.discountPercent !== undefined ? String(rc.discountPercent) : '')
    setDiscountFixed(rc.discountFixed !== undefined ? String(rc.discountFixed) : '')
    setShowForm(true)
  }

  const applyDurationPreset = (preset: DurationPreset) => {
    setDurationPreset(preset)
    if (preset === '7d') setValidUntil(addDaysIso(7))
    else if (preset === '15d') setValidUntil(addDaysIso(15))
    else if (preset === '30d') setValidUntil(addDaysIso(30))
    else if (preset === 'none') setValidUntil('')
  }

  const guardDemo = () => {
    if (!isDemoMode) return false
    setDemoNotice('Estás explorando la demostración. Inicia sesión con tu cuenta para publicar promociones.')
    setTimeout(() => setDemoNotice(null), 4000)
    return true
  }

  const uploadPromoImageFile = async (file: File) => {
    const res = await uploadRichMedia(file, 'promotions')
    if (res) {
      setMediaUrl(res.url)
      setMediaType(res.mediaType)
    }
  }

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (isVideoFile(f)) {
      await uploadPromoImageFile(f)
      return
    }
    setCropSource(f)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo() || !title.trim()) return
    const parsedPrice = promoPrice.trim() !== '' ? Number(promoPrice) : null
    const selectedSvc = services.find(s => s.id === rewardServiceId)
    const rulesConfig: PromoRulesConfig = {}
    if (promoType === 'referral') {
      rulesConfig.requiredReferrals = Math.max(1, Number(requiredReferrals) || 3)
      rulesConfig.rewardType = rewardType
      rulesConfig.rewardValue = rewardType === 'free_service' ? 100 : Math.max(1, Number(rewardValue) || 100)
      rulesConfig.rewardExpiryDays = Math.max(7, Number(rewardExpiryDays) || 60)
      if (selectedSvc) {
        rulesConfig.rewardServiceIds = [selectedSvc.id]
        rulesConfig.rewardServiceNames = [selectedSvc.name]
      }
      if (friendBenefitLabel.trim()) rulesConfig.friendBenefitLabel = friendBenefitLabel.trim()
    } else if (promoType === 'loyalty') {
      rulesConfig.requiredVisits = Math.max(2, Number(requiredVisits) || 5)
      rulesConfig.rewardType = rewardType
      rulesConfig.rewardValue = rewardType === 'free_service' ? 100 : Math.max(1, Number(rewardValue) || 100)
      rulesConfig.rewardExpiryDays = Math.max(7, Number(rewardExpiryDays) || 60)
      if (selectedSvc) {
        rulesConfig.rewardServiceIds = [selectedSvc.id]
        rulesConfig.rewardServiceNames = [selectedSvc.name]
      }
    } else if (promoType === 'first_visit' || promoType === 'discount') {
      if (discountPercent.trim() !== '') rulesConfig.discountPercent = Math.min(100, Math.max(1, Number(discountPercent)))
      if (discountFixed.trim() !== '') rulesConfig.discountFixed = Math.max(1, Number(discountFixed))
    }

    const ok = editingPromoId
      ? await updatePromotion(editingPromoId, {
          title,
          description,
          promoPrice: parsedPrice,
          discountLabel,
          mediaUrl: mediaUrl || null,
          mediaType,
          validUntil: validUntil || null,
          requiresIdVerification: promoType === 'birthday' ? true : requiresIdVerification,
          promoType,
          rulesConfig,
        })
      : await createPromotion({
          title,
          description,
          promoPrice: parsedPrice,
          discountLabel,
          mediaUrl: mediaUrl || undefined,
          mediaType,
          validUntil: validUntil || null,
          requiresIdVerification: promoType === 'birthday' ? true : requiresIdVerification,
          promoType,
          rulesConfig,
        })
    if (ok) {
      resetForm()
      onPromotionsChanged?.()
    }
  }

  return (
    <div className="glass-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Tag className="w-4 h-4 text-[#D8B25A]" />
            <span>Promociones activas</span>
          </h3>
          <p className="text-xs text-[#8B93A7] mt-0.5">
            Se muestran en una pestaña dedicada de <strong>Promociones activas</strong> en tu app de clientes (separada de tu portada). Si no tienes promociones vigentes, esa pestaña se oculta automáticamente.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (showForm && !editingPromoId) {
              resetForm()
            } else {
              resetForm()
              setShowForm(true)
            }
          }}
          className="px-3.5 py-2 rounded-xl btn-gold text-xs flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nueva promoción</span>
        </button>
      </div>

      {(error || uploadError || demoNotice) && (
        <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200 font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{demoNotice || error || uploadError}</span>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="glass-subcard rounded-2xl p-4 space-y-3 border border-[#D8B25A]/30">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-[#E8C875]">
              {editingPromoId ? 'Editar promoción' : 'Elige una plantilla inteligente'}
            </h4>
            <button
              type="button"
              onClick={resetForm}
              className="p-1 rounded-lg text-[#8B93A7] hover:text-white cursor-pointer"
              title="Cerrar formulario"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Selector de 5 plantillas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {PROMO_TEMPLATES.map(tpl => {
              const active = promoType === tpl.id
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplateDefaults(tpl.id)}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    active
                      ? 'bg-[#D8B25A]/15 border-[#D8B25A] text-white'
                      : 'bg-white/[0.03] border-white/10 text-[#C7CFDF] hover:border-white/25'
                  }`}
                >
                  <p className="text-xs font-bold flex items-center gap-1.5">
                    <span>{tpl.emoji}</span>
                    <span className="truncate">{tpl.label}</span>
                  </p>
                  <p className="text-[10px] text-[#8B93A7] mt-0.5 leading-snug">{tpl.shortDesc}</p>
                </button>
              )
            })}
          </div>

          {/* Configuración automática según plantilla */}
          {(promoType === 'referral' || promoType === 'loyalty') && (
            <div className="rounded-xl bg-white/[0.03] border border-[#D8B25A]/25 p-3 space-y-2.5">
              <p className="text-[11px] font-bold text-[#F4D584]">
                {promoType === 'referral'
                  ? 'Regla automática de referidas (solo cuenta cuando la amiga completa su cita)'
                  : 'Regla automática de tarjeta de lealtad (se sella al marcar la cita como completada)'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {promoType === 'referral' ? (
                  <div>
                    <label className="text-[10px] text-[#9AA3B8] block mb-1">
                      {personality.clientSingular === 'Clienta' ? 'Amigas nuevas requeridas' : 'Referidos nuevos requeridos'}
                    </label>
                    <select
                      value={requiredReferrals}
                      onChange={e => setRequiredReferrals(Number(e.target.value))}
                      className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                    >
                      {[1, 2, 3, 4, 5].map(n => (
                        <option key={n} value={n}>
                          {n} {n === 1
                            ? `${personality.clientSingular.toLowerCase()} ${personality.clientSingular === 'Clienta' ? 'nueva' : 'nuevo'}`
                            : `${personality.clientPlural.toLowerCase()} ${personality.clientSingular === 'Clienta' ? 'nuevas' : 'nuevos'}`}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="text-[10px] text-[#9AA3B8] block mb-1">Visitas para desbloquear premio</label>
                    <select
                      value={requiredVisits}
                      onChange={e => setRequiredVisits(Number(e.target.value))}
                      className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                    >
                      {[3, 4, 5, 6, 8, 10].map(n => (
                        <option key={n} value={n}>{n} visitas completadas</option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-[10px] text-[#9AA3B8] block mb-1">Premio automático</label>
                  <select
                    value={rewardType}
                    onChange={e => setRewardType(e.target.value as 'free_service' | 'percent' | 'fixed')}
                    className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                  >
                    <option value="free_service">Servicio gratis (100%)</option>
                    <option value="percent">% de descuento</option>
                    <option value="fixed">$ MXN de descuento</option>
                  </select>
                </div>

                {rewardType !== 'free_service' && (
                  <div>
                    <label className="text-[10px] text-[#9AA3B8] block mb-1">
                      {rewardType === 'percent' ? 'Porcentaje (%)' : 'Monto ($ MXN)'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={rewardType === 'percent' ? 100 : undefined}
                      value={rewardValue}
                      onChange={e => setRewardValue(e.target.value)}
                      className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                    />
                  </div>
                )}

                {services.length > 0 && (
                  <div>
                    <label className="text-[10px] text-[#9AA3B8] block mb-1">Aplica en servicio (opcional)</label>
                    <select
                      value={rewardServiceId}
                      onChange={e => setRewardServiceId(e.target.value)}
                      className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                    >
                      <option value="">Cualquier servicio</option>
                      {services.map(s => (
                        <option key={s.id} value={s.id}>{s.name} (${s.price})</option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-[10px] text-[#9AA3B8] block mb-1">Días para canjear premio</label>
                  <input
                    type="number"
                    min={7}
                    value={rewardExpiryDays}
                    onChange={e => setRewardExpiryDays(e.target.value)}
                    className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                  />
                </div>

                {promoType === 'referral' && (
                  <div>
                    <label className="text-[10px] text-[#9AA3B8] block mb-1">
                      {personality.clientSingular === 'Clienta' ? 'Beneficio extra para la amiga (opcional)' : 'Beneficio extra para el referido (opcional)'}
                    </label>
                    <input
                      type="text"
                      placeholder="Ej. $50 OFF en su 1ra visita"
                      value={friendBenefitLabel}
                      onChange={e => setFriendBenefitLabel(e.target.value)}
                      className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {(promoType === 'first_visit' || promoType === 'discount') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl bg-white/[0.03] border border-white/10 p-3">
              <div>
                <label className="text-[10px] text-[#9AA3B8] block mb-1">% de descuento automático (opcional)</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  placeholder="Ej. 15"
                  value={discountPercent}
                  onChange={e => {
                    setDiscountPercent(e.target.value)
                    if (e.target.value) setDiscountFixed('')
                  }}
                  className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#9AA3B8] block mb-1">$ MXN de descuento (opcional)</label>
                <input
                  type="number"
                  min={1}
                  placeholder="Ej. 100"
                  value={discountFixed}
                  onChange={e => {
                    setDiscountFixed(e.target.value)
                    if (e.target.value) setDiscountPercent('')
                  }}
                  className="w-full glass-input rounded-lg px-2.5 py-2 text-xs"
                />
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder={personality.promoPlaceholder}
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="glass-input rounded-xl px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder="Etiqueta (ej. 20% de descuento o Mes de apertura)"
              value={discountLabel}
              onChange={e => setDiscountLabel(e.target.value)}
              className="glass-input rounded-xl px-3 py-2 text-xs"
            />
            <input
              type="number"
              min={0}
              placeholder="Precio promocional MXN (opcional)"
              value={promoPrice}
              onChange={e => setPromoPrice(e.target.value)}
              className="glass-input rounded-xl px-3 py-2 text-xs"
            />
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-[11px] font-medium text-[#C7CFDF] flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#D8B25A]" />
                <span>Duración de la promoción</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: '7d', label: '7 días' },
                  { id: '15d', label: '15 días' },
                  { id: '30d', label: '30 días' },
                  { id: 'custom', label: 'Fecha exacta' },
                  { id: 'none', label: 'Sin vencimiento' },
                ] as { id: DurationPreset; label: string }[]).map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => applyDurationPreset(opt.id)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                      durationPreset === opt.id
                        ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A]'
                        : 'btn-glass text-[#C7CFDF] border-white/10 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {durationPreset !== 'none' && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="date"
                    value={validUntil}
                    onChange={e => {
                      setDurationPreset('custom')
                      setValidUntil(e.target.value)
                    }}
                    title="Fecha de vencimiento"
                    className="glass-input rounded-xl px-3 py-2 text-xs"
                  />
                  <span className="text-[11px] text-[#8B93A7]">
                    {validUntil ? `Vigente hasta el ${validUntil}` : 'Selecciona la fecha de término'}
                  </span>
                </div>
              )}
            </div>
          </div>

          <textarea
            rows={2}
            placeholder="Describe brevemente qué incluye esta promoción..."
            value={description}
            onChange={e => setDescription(e.target.value)}
            className="w-full glass-input rounded-xl px-3 py-2 text-xs"
          />

          <label className="flex items-start gap-2.5 glass-subcard rounded-xl px-3.5 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={requiresIdVerification || promoType === 'birthday'}
              disabled={promoType === 'birthday'}
              onChange={e => setRequiresIdVerification(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#D8B25A] shrink-0"
            />
            <span className="text-xs text-white font-semibold leading-snug">
              Requiere identificación oficial (ej. promoción de cumpleaños)
              <span className="block text-[11px] font-normal text-[#8B93A7]">
                Al agendar, deberá tomar foto o subir su INE desde galería para que la valides en Agenda.
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/mp4,video/webm"
              onChange={handleUpload}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="px-3.5 py-2 rounded-xl btn-glass text-xs text-white font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D8B25A]" /> : <Upload className="w-3.5 h-3.5 text-[#D8B25A]" />}
              <span>{uploading ? 'Optimizando archivo...' : 'Subir foto o video'}</span>
            </button>

            {mediaUrl && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-emerald-400 flex items-center gap-1">
                  {mediaType === 'video' ? <Film className="w-3.5 h-3.5" /> : <ImageIcon className="w-3.5 h-3.5" />}
                  <span>{mediaType === 'video' ? 'Video listo' : 'Imagen lista'}</span>
                </span>
                {mediaType === 'image' && (
                  <button
                    type="button"
                    onClick={() => setCropSource(mediaUrl)}
                    className="px-2 py-1 rounded-lg bg-[#D8B25A]/15 hover:bg-[#D8B25A]/25 text-[#F4D584] text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Crop className="w-3 h-3" />
                    <span>Encuadrar</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setMediaUrl(''); setMediaType('image') }}
                  className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Quitar imagen/video</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving || uploading}
              className="px-4 py-2 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Guardando...' : editingPromoId ? 'Guardar cambios' : 'Publicar promoción'}
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2 rounded-xl btn-glass text-[#8B93A7] text-xs font-semibold cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-6 flex justify-center text-[#8B93A7]">
          <Loader2 className="w-5 h-5 animate-spin text-[#D8B25A]" />
        </div>
      ) : promotions.length === 0 ? (
        <p className="text-xs text-[#8B93A7] text-center py-4">
          Aún no tienes promociones publicadas. Crea una para destacarla en tu página de reservas.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {promotions.map(p => (
            <div key={p.id} className="glass-subcard rounded-2xl p-3.5 flex gap-3 items-start">
              {p.mediaUrl && (
                <div className="w-16 h-16 rounded-xl overflow-hidden bg-black/50 shrink-0 border border-white/10">
                  {p.mediaType === 'video' ? (
                    <video src={p.mediaUrl} autoPlay muted loop playsInline controls={false} className="w-full h-full object-cover" />
                  ) : (
                    <img src={p.mediaUrl} alt={p.title} className="w-full h-full object-cover" />
                  )}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-xs font-bold text-white truncate">{p.title}</p>
                  {(() => {
                    const tpl = PROMO_TEMPLATES.find(t => t.id === (p.promoType || 'discount'))
                    if (!tpl) return null
                    return (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${tpl.badgeCls}`}>
                        {tpl.emoji} {tpl.label}
                      </span>
                    )
                  })()}
                  {p.discountLabel && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D8B25A] text-[#0B0C10]">
                      {p.discountLabel}
                    </span>
                  )}
                  {p.requiresIdVerification && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-400/35">
                      Requiere INE/ID
                    </span>
                  )}
                </div>
                {p.description && <p className="text-[11px] text-[#8B93A7] line-clamp-2 mt-0.5">{p.description}</p>}
                {p.promoPrice !== null && p.promoPrice !== undefined && (
                  <p className="text-xs font-bold text-[#E8C875] mt-1 tabular-nums">${p.promoPrice.toLocaleString()} MXN</p>
                )}
                <p className="text-[10px] mt-1 font-medium">
                  {p.validUntil ? (
                    p.validUntil < todayMx ? (
                      <span className="text-rose-400">Vencida el {p.validUntil} (oculta en app de clientes)</span>
                    ) : (
                      <span className="text-[#9AA3B8]">Vigente hasta el {p.validUntil}</span>
                    )
                  ) : (
                    <span className="text-emerald-400/90">Sin vencimiento</span>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      if (!guardDemo()) {
                        const ok = await togglePromotionActive(p.id, !p.isActive)
                        if (ok) onPromotionsChanged?.()
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border cursor-pointer ${
                      p.isActive
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                        : 'bg-rose-500/15 text-rose-300 border-rose-400/35'
                    }`}
                  >
                    {p.isActive ? 'Activa' : 'Pausada'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => startEdit(p)}
                    className="px-2.5 py-1 rounded-lg btn-glass text-[#E8C875] text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                    title="Editar promoción"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Editar</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      if (!guardDemo() && window.confirm(`¿Eliminar permanentemente la promoción "${p.title}"?`)) {
                        void deletePromotion(p.id).then(ok => {
                          if (ok) onPromotionsChanged?.()
                        })
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 text-[10px] font-semibold flex items-center gap-1 ml-auto cursor-pointer"
                    title="Eliminar promoción"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Eliminar</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <ImageCropEditorModal
        isOpen={Boolean(cropSource)}
        source={cropSource}
        title="Encuadrar imagen de promoción"
        defaultAspect={16 / 9}
        allowAspectSwitch
        outputWidth={1440}
        onCancel={() => setCropSource(null)}
        onSkip={cropSource instanceof File ? async () => {
          const f = cropSource
          setCropSource(null)
          await uploadPromoImageFile(f)
        } : undefined}
        onConfirm={async editedFile => {
          setCropSource(null)
          await uploadPromoImageFile(editedFile)
        }}
      />
    </div>
  )
}
