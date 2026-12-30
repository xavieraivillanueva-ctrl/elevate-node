import React, { useState, useRef, useMemo } from 'react'
import { Tag, Plus, Trash2, Upload, Loader2, Film, Image as ImageIcon, AlertTriangle, Calendar, Pencil, X, Crop } from 'lucide-react'
import { useManagePromotions } from '../hooks/useManagePromotions'
import { useStorageUpload } from '../hooks/useStorageUpload'
import { isVideoFile } from '../lib/mediaUtils'
import { ImageCropEditorModal } from './ImageCropEditorModal'
import type { MediaType } from '../types'
import type { VerticalPersonality } from '../data/verticalPersonalities'

interface PromotionsSectionProps {
  businessId?: string
  personality: VerticalPersonality
  isDemoMode?: boolean
  onPromotionsChanged?: () => void
}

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
  personality,
  isDemoMode = false,
  onPromotionsChanged,
}) => {
  const { promotions, loading, saving, error, createPromotion, updatePromotion, togglePromotionActive, deletePromotion } =
    useManagePromotions(businessId)
  const { uploadRichMedia, uploading, error: uploadError } = useStorageUpload()

  const [showForm, setShowForm] = useState(false)
  const [editingPromoId, setEditingPromoId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [promoPrice, setPromoPrice] = useState('')
  const [discountLabel, setDiscountLabel] = useState('')
  const [durationPreset, setDurationPreset] = useState<DurationPreset>('15d')
  const [validUntil, setValidUntil] = useState(() => addDaysIso(15))
  const [requiresIdVerification, setRequiresIdVerification] = useState(false)
  const [idFlagTouched, setIdFlagTouched] = useState(false)
  const [mediaUrl, setMediaUrl] = useState('')
  const [mediaType, setMediaType] = useState<MediaType>('image')
  const [demoNotice, setDemoNotice] = useState<string | null>(null)
  const [cropSource, setCropSource] = useState<File | string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const todayMx = useMemo(() => getTodayMxIso(), [])

  const resetForm = () => {
    setEditingPromoId(null)
    setTitle('')
    setDescription('')
    setPromoPrice('')
    setDiscountLabel('')
    setDurationPreset('15d')
    setValidUntil(addDaysIso(15))
    setRequiresIdVerification(false)
    setIdFlagTouched(false)
    setMediaUrl('')
    setMediaType('image')
    setShowForm(false)
  }

  const startEdit = (p: (typeof promotions)[number]) => {
    if (guardDemo()) return
    setEditingPromoId(p.id)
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
    setIdFlagTouched(true)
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
    const ok = editingPromoId
      ? await updatePromotion(editingPromoId, {
          title,
          description,
          promoPrice: parsedPrice,
          discountLabel,
          mediaUrl: mediaUrl || null,
          mediaType,
          validUntil: validUntil || null,
          requiresIdVerification,
        })
      : await createPromotion({
          title,
          description,
          promoPrice: parsedPrice,
          discountLabel,
          mediaUrl: mediaUrl || undefined,
          mediaType,
          validUntil: validUntil || null,
          requiresIdVerification,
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
              {editingPromoId ? 'Editar promoción' : 'Nueva promoción'}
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
              checked={requiresIdVerification}
              onChange={e => {
                setIdFlagTouched(true)
                setRequiresIdVerification(e.target.checked)
              }}
              className="mt-0.5 w-4 h-4 accent-[#D8B25A] shrink-0"
            />
            <span className="text-xs text-white font-semibold leading-snug">
              Requiere identificación oficial (ej. promoción de cumpleaños)
              <span className="block text-[11px] font-normal text-[#8B93A7]">
                Al agendar, la clienta deberá tomar foto o subir su INE desde galería para que la valides en Agenda.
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
