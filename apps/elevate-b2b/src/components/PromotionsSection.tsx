import React, { useState, useRef } from 'react'
import { Tag, Plus, Trash2, Upload, Loader2, Film, Image as ImageIcon, AlertTriangle } from 'lucide-react'
import { useManagePromotions } from '../hooks/useManagePromotions'
import { useStorageUpload } from '../hooks/useStorageUpload'
import type { MediaType } from '../types'
import type { VerticalPersonality } from '../data/verticalPersonalities'

interface PromotionsSectionProps {
  businessId?: string
  personality: VerticalPersonality
  isDemoMode?: boolean
}

export const PromotionsSection: React.FC<PromotionsSectionProps> = ({
  businessId,
  personality,
  isDemoMode = false,
}) => {
  const { promotions, loading, saving, error, createPromotion, togglePromotionActive, deletePromotion } =
    useManagePromotions(businessId)
  const { uploadRichMedia, uploading, error: uploadError } = useStorageUpload()

  const [showForm, setShowForm] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [promoPrice, setPromoPrice] = useState('')
  const [discountLabel, setDiscountLabel] = useState('')
  const [validUntil, setValidUntil] = useState('')
  const [mediaUrl, setMediaUrl] = useState('')
  const [mediaType, setMediaType] = useState<MediaType>('image')
  const [demoNotice, setDemoNotice] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const guardDemo = () => {
    if (!isDemoMode) return false
    setDemoNotice('Estás explorando la demostración. Inicia sesión con tu cuenta para publicar promociones.')
    setTimeout(() => setDemoNotice(null), 4000)
    return true
  }

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (guardDemo()) return
    const f = e.target.files?.[0]
    if (!f) return
    const res = await uploadRichMedia(f, 'promotions')
    if (res) {
      setMediaUrl(res.url)
      setMediaType(res.mediaType)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (guardDemo() || !title.trim()) return
    const ok = await createPromotion({
      title,
      description,
      promoPrice: promoPrice ? Number(promoPrice) : null,
      discountLabel,
      mediaUrl: mediaUrl || undefined,
      mediaType,
      validUntil: validUntil || null,
    })
    if (ok) {
      setTitle('')
      setDescription('')
      setPromoPrice('')
      setDiscountLabel('')
      setValidUntil('')
      setMediaUrl('')
      setMediaType('image')
      setShowForm(false)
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
          <p className="text-xs text-[#8EA3BE] mt-0.5">
            Se muestran automáticamente en tu página de reservas antes de tu catálogo de servicios.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm(v => !v)}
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
            <input
              type="date"
              value={validUntil}
              onChange={e => setValidUntil(e.target.value)}
              title="Vigencia"
              className="glass-input rounded-xl px-3 py-2 text-xs"
            />
          </div>

          <textarea
            rows={2}
            placeholder="Describe brevemente qué incluye esta promoción..."
            value={description}
            onChange={e => setDescription(e.target.value)}
            className="w-full glass-input rounded-xl px-3 py-2 text-xs"
          />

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
              <span className="text-[11px] font-semibold text-emerald-400 flex items-center gap-1">
                {mediaType === 'video' ? <Film className="w-3.5 h-3.5" /> : <ImageIcon className="w-3.5 h-3.5" />}
                <span>{mediaType === 'video' ? 'Video listo' : 'Imagen lista'}</span>
              </span>
            )}
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving || uploading}
              className="px-4 py-2 rounded-xl btn-gold text-xs cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Publicando...' : 'Publicar promoción'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-xl btn-glass text-[#8EA3BE] text-xs font-semibold cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-6 flex justify-center text-[#8EA3BE]">
          <Loader2 className="w-5 h-5 animate-spin text-[#D8B25A]" />
        </div>
      ) : promotions.length === 0 ? (
        <p className="text-xs text-[#8EA3BE] text-center py-4">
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
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#D8B25A] text-[#070D19]">
                      {p.discountLabel}
                    </span>
                  )}
                </div>
                {p.description && <p className="text-[11px] text-[#8EA3BE] line-clamp-2 mt-0.5">{p.description}</p>}
                {p.promoPrice !== null && p.promoPrice !== undefined && (
                  <p className="text-xs font-bold text-[#E8C875] mt-1 tabular-nums">${p.promoPrice.toLocaleString()} MXN</p>
                )}
                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => !guardDemo() && togglePromotionActive(p.id, !p.isActive)}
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
                    onClick={() => !guardDemo() && deletePromotion(p.id)}
                    className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 ml-auto cursor-pointer"
                    title="Eliminar promoción"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
