import React, { useState, useRef } from 'react'
import { Tag, Plus, Trash2, Upload, Loader2, Film, Image as ImageIcon } from 'lucide-react'
import { useManagePromotions } from '../hooks/useManagePromotions'
import { useStorageUpload } from '../hooks/useStorageUpload'
import type { MediaType } from '../types'

interface PromotionsSectionProps {
  businessId?: string
}

export const PromotionsSection: React.FC<PromotionsSectionProps> = ({ businessId }) => {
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
  const fileRef = useRef<HTMLInputElement>(null)

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
    if (!title.trim()) return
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
    <div className="bg-[#0D1B2E] border border-[#1C2F4A] rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-white flex items-center gap-2">
            <Tag className="w-4 h-4 text-[#E5A93C]" />
            <span>Promociones Activas (Foto WebP / Video ≤ 20 MB)</span>
          </h3>
          <p className="text-[11px] text-[#8CA4C0] mt-0.5">
            Se muestran automáticamente en tu escaparate B2C antes del catálogo de servicios.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowForm(v => !v)}
          className="px-3.5 py-2 rounded-xl bg-[#E5A93C] text-[#070E1A] text-xs font-black flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nueva Promoción</span>
        </button>
      </div>

      {(error || uploadError) && (
        <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300 font-bold">
          ⚠️ {error || uploadError}
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-[#111D35] border border-[#E5A93C]/40 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Título (ej. Paquete Mirada + Ceja HD)"
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="bg-[#070E1A] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#E5A93C]"
            />
            <input
              type="text"
              placeholder="Etiqueta (ej. 20% OFF / Mes de Lanzamiento)"
              value={discountLabel}
              onChange={e => setDiscountLabel(e.target.value)}
              className="bg-[#070E1A] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#E5A93C]"
            />
            <input
              type="number"
              min={0}
              placeholder="Precio promo MXN (opcional)"
              value={promoPrice}
              onChange={e => setPromoPrice(e.target.value)}
              className="bg-[#070E1A] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#E5A93C]"
            />
            <input
              type="date"
              value={validUntil}
              onChange={e => setValidUntil(e.target.value)}
              title="Válida hasta"
              className="bg-[#070E1A] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#E5A93C]"
            />
          </div>

          <textarea
            rows={2}
            placeholder="Descripción breve de la promoción..."
            value={description}
            onChange={e => setDescription(e.target.value)}
            className="w-full bg-[#070E1A] border border-[#1C2F4A] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-[#E5A93C]"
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
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs text-white font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00F0FF]" /> : <Upload className="w-3.5 h-3.5 text-[#00F0FF]" />}
              <span>{uploading ? 'Optimizando y subiendo...' : 'Subir Foto (WebP) o Video (MP4/WebM)'}</span>
            </button>

            {mediaUrl && (
              <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1">
                {mediaType === 'video' ? <Film className="w-3.5 h-3.5" /> : <ImageIcon className="w-3.5 h-3.5" />}
                <span>Archivo listo ({mediaType.toUpperCase()})</span>
              </span>
            )}
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving || uploading}
              className="px-4 py-2 rounded-xl bg-[#E5A93C] text-[#070E1A] text-xs font-black cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Publicando...' : 'Publicar Promoción'}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-xl border border-[#1C2F4A] text-[#8CA4C0] text-xs font-bold cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="py-6 flex justify-center text-[#8CA4C0]">
          <Loader2 className="w-5 h-5 animate-spin text-[#00F0FF]" />
        </div>
      ) : promotions.length === 0 ? (
        <p className="text-xs text-[#7D90A8] text-center py-4">
          Aún no has publicado promociones. Crea una para destacarla en tu tienda B2C.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {promotions.map(p => (
            <div key={p.id} className="bg-[#111D35] border border-[#1C2F4A] rounded-2xl p-3.5 flex gap-3 items-start">
              {p.mediaUrl && (
                <div className="w-16 h-16 rounded-xl overflow-hidden bg-black shrink-0 border border-[#1C2F4A]">
                  {p.mediaType === 'video' ? (
                    <video src={p.mediaUrl} autoPlay muted loop playsInline controls={false} className="w-full h-full object-cover" />
                  ) : (
                    <img src={p.mediaUrl} alt={p.title} className="w-full h-full object-cover" />
                  )}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-xs font-black text-white truncate">{p.title}</p>
                  {p.discountLabel && (
                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-[#E5A93C] text-[#070E1A]">
                      {p.discountLabel}
                    </span>
                  )}
                </div>
                {p.description && <p className="text-[11px] text-[#8CA4C0] line-clamp-2 mt-0.5">{p.description}</p>}
                {p.promoPrice !== null && p.promoPrice !== undefined && (
                  <p className="text-xs font-black text-[#E5A93C] mt-1">${p.promoPrice.toLocaleString()} MXN</p>
                )}
                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => togglePromotionActive(p.id, !p.isActive)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                      p.isActive
                        ? 'bg-[#00D4AA]/15 text-[#00D4AA] border-[#00D4AA]/40'
                        : 'bg-red-500/15 text-red-300 border-red-500/40'
                    }`}
                  >
                    {p.isActive ? 'Activa' : 'Pausada'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => deletePromotion(p.id)}
                    className="p-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 ml-auto cursor-pointer"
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
