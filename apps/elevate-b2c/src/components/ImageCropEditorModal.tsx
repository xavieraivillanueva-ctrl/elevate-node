import React, { useEffect, useRef, useState, useCallback } from 'react'
import {
  X, ZoomIn, ZoomOut, RotateCcw, RotateCw, FlipHorizontal2,
  AlignCenter, RefreshCw, Check, Loader2, Move,
} from 'lucide-react'

export type CropBackgroundMode = 'dark' | 'light' | 'transparent'

export interface ImageCropEditorModalProps {
  isOpen: boolean
  source: File | string | null
  title?: string
  defaultAspect?: number
  allowAspectSwitch?: boolean
  shape?: 'rect' | 'rounded' | 'circle'
  outputWidth?: number
  defaultBackground?: CropBackgroundMode
  onCancel: () => void
  onConfirm: (editedFile: File) => void | Promise<void>
}

const ASPECT_OPTIONS: Array<{ label: string; value: number }> = [
  { label: '1:1', value: 1 },
  { label: '4:3', value: 4 / 3 },
  { label: '16:9', value: 16 / 9 },
]

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function normalizeDeg(deg: number): number {
  let d = deg % 360
  if (d > 180) d -= 360
  if (d <= -180) d += 360
  return d
}

export const ImageCropEditorModal: React.FC<ImageCropEditorModalProps> = ({
  isOpen,
  source,
  title = 'Ajustar foto',
  defaultAspect = 1,
  allowAspectSwitch = false,
  shape = 'circle',
  outputWidth = 640,
  defaultBackground = 'dark',
  onCancel,
  onConfirm,
}) => {
  const frameRef = useRef<HTMLDivElement | null>(null)
  const imgElRef = useRef<HTMLImageElement | null>(null)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null)
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  const [imgSrc, setImgSrc] = useState<string | null>(null)
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null)
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 280, h: 280 })
  const [loadingSrc, setLoadingSrc] = useState(false)
  const [srcError, setSrcError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const [aspect, setAspect] = useState<number>(defaultAspect)
  const [zoom, setZoom] = useState<number>(1)
  const [baseRotation, setBaseRotation] = useState<number>(0)
  const [fineAngle, setFineAngle] = useState<number>(0)
  const [flipX, setFlipX] = useState<boolean>(false)
  const [offsetX, setOffsetX] = useState<number>(0)
  const [offsetY, setOffsetY] = useState<number>(0)
  const [bgMode, setBgMode] = useState<CropBackgroundMode>(defaultBackground)

  const totalRotation = baseRotation + fineAngle

  useEffect(() => {
    if (!isOpen) return
    setAspect(defaultAspect)
    setZoom(1)
    setBaseRotation(0)
    setFineAngle(0)
    setFlipX(false)
    setOffsetX(0)
    setOffsetY(0)
    setBgMode(defaultBackground)
    setNaturalSize(null)
    setSrcError(null)
  }, [isOpen, source, defaultAspect, defaultBackground])

  useEffect(() => {
    if (!isOpen || !source) {
      setImgSrc(null)
      return
    }
    let revokedUrl: string | null = null
    let cancelled = false

    const load = async () => {
      setLoadingSrc(true)
      setSrcError(null)
      try {
        if (source instanceof File) {
          const obj = URL.createObjectURL(source)
          revokedUrl = obj
          if (!cancelled) setImgSrc(obj)
        } else if (typeof source === 'string') {
          if (source.startsWith('data:') || source.startsWith('blob:')) {
            if (!cancelled) setImgSrc(source)
          } else {
            const res = await fetch(source, { mode: 'cors' })
            if (!res.ok) throw new Error('No se pudo cargar la imagen.')
            const blob = await res.blob()
            const obj = URL.createObjectURL(blob)
            revokedUrl = obj
            if (!cancelled) setImgSrc(obj)
          }
        }
      } catch {
        if (!cancelled) setSrcError('No pudimos cargar tu foto para editarla. Sube el archivo nuevamente.')
      } finally {
        if (!cancelled) setLoadingSrc(false)
      }
    }

    void load()
    return () => {
      cancelled = true
      if (revokedUrl) URL.revokeObjectURL(revokedUrl)
    }
  }, [isOpen, source])

  const measureFrame = useCallback(() => {
    const el = frameRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width > 10 && rect.height > 10) {
      setFrameSize({ w: rect.width, h: rect.height })
    }
  }, [])

  useEffect(() => {
    if (!isOpen) return
    measureFrame()
    const id = window.setTimeout(measureFrame, 50)
    window.addEventListener('resize', measureFrame)
    return () => {
      window.clearTimeout(id)
      window.removeEventListener('resize', measureFrame)
    }
  }, [isOpen, aspect, measureFrame])

  useEffect(() => {
    if (!isOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen, exporting, onCancel])

  if (!isOpen || !source) return null

  const baseScale = naturalSize
    ? Math.max(frameSize.w / naturalSize.w, frameSize.h / naturalSize.h)
    : 1
  const drawW = naturalSize ? naturalSize.w * baseScale : 0
  const drawH = naturalSize ? naturalSize.h * baseScale : 0

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!naturalSize) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 1) {
      dragStartRef.current = { x: e.clientX, y: e.clientY, ox: offsetX, oy: offsetY }
      pinchStartRef.current = null
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      pinchStartRef.current = { dist: Math.max(10, dist), zoom }
      dragStartRef.current = null
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      const factor = dist / pinchStartRef.current.dist
      setZoom(clamp(Number((pinchStartRef.current.zoom * factor).toFixed(2)), 0.5, 3))
      return
    }

    if (pointersRef.current.size === 1 && dragStartRef.current) {
      const dx = e.clientX - dragStartRef.current.x
      const dy = e.clientY - dragStartRef.current.y
      setOffsetX(dragStartRef.current.ox + dx)
      setOffsetY(dragStartRef.current.oy + dy)
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) pinchStartRef.current = null
    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0]
      dragStartRef.current = { x: remaining.x, y: remaining.y, ox: offsetX, oy: offsetY }
    } else {
      dragStartRef.current = null
    }
  }

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    setZoom(prev => clamp(Number((prev + (e.deltaY < 0 ? 0.08 : -0.08)).toFixed(2)), 0.5, 3))
  }

  const handleApply = async () => {
    const img = imgElRef.current
    if (!img || !naturalSize || frameSize.w < 10 || frameSize.h < 10) return
    setExporting(true)
    setSrcError(null)
    try {
      const outW = Math.max(320, Math.round(outputWidth))
      const outH = Math.max(320, Math.round(outW / aspect))
      const ratio = outW / frameSize.w

      const canvas = document.createElement('canvas')
      canvas.width = outW
      canvas.height = outH
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas no disponible')

      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'

      if (bgMode === 'dark') {
        ctx.fillStyle = '#0A1628'
        ctx.fillRect(0, 0, outW, outH)
      } else if (bgMode === 'light') {
        ctx.fillStyle = '#FFFFFF'
        ctx.fillRect(0, 0, outW, outH)
      } else {
        ctx.clearRect(0, 0, outW, outH)
      }

      ctx.save()
      ctx.translate(outW / 2 + offsetX * ratio, outH / 2 + offsetY * ratio)
      ctx.scale(zoom, zoom)
      ctx.rotate((totalRotation * Math.PI) / 180)
      if (flipX) ctx.scale(-1, 1)
      ctx.drawImage(img, -(drawW * ratio) / 2, -(drawH * ratio) / 2, drawW * ratio, drawH * ratio)
      ctx.restore()

      const blob = await new Promise<Blob | null>(resolve => {
        canvas.toBlob(b => {
          if (b) resolve(b)
          else canvas.toBlob(resolve, 'image/png', 0.92)
        }, 'image/webp', 0.9)
      })
      if (!blob) throw new Error('No se pudo exportar la foto.')
      const ext = blob.type === 'image/png' ? 'png' : 'webp'
      const baseName = source instanceof File ? source.name.replace(/\.[^.]+$/, '') : 'perfil'
      await onConfirm(new File([blob], `${baseName}-crop.${ext}`, { type: blob.type || 'image/webp' }))
    } catch (err: any) {
      setSrcError(err?.message || 'No pudimos guardar el ajuste.')
    } finally {
      setExporting(false)
    }
  }

  const frameRadiusClass = shape === 'circle' ? 'rounded-full' : shape === 'rounded' ? 'rounded-3xl' : 'rounded-2xl'
  const checkerboardStyle =
    bgMode === 'transparent'
      ? {
          backgroundImage:
            'linear-gradient(45deg, rgba(10,22,40,0.08) 25%, transparent 25%), linear-gradient(-45deg, rgba(10,22,40,0.08) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(10,22,40,0.08) 75%), linear-gradient(-45deg, transparent 75%, rgba(10,22,40,0.08) 75%)',
          backgroundSize: '16px 16px',
          backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
          backgroundColor: '#F3F4F6',
        }
      : { backgroundColor: bgMode === 'light' ? '#FFFFFF' : '#0A1628' }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={() => !exporting && onCancel()}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-md bg-white border border-[#0A1628]/10 rounded-3xl p-4 sm:p-5 shadow-2xl space-y-4 my-auto text-[#0A1628]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#0A1628]">{title}</h3>
            <p className="text-[11px] text-[#5C6D85] mt-0.5 flex items-center gap-1">
              <Move className="w-3 h-3 text-[#C89624]" />
              <span>Arrastra para centrar · pellizca o usa el zoom</span>
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={onCancel}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg bg-[#0A1628]/[0.05] hover:bg-[#0A1628]/10 text-[#5C6D85] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {allowAspectSwitch && (
          <div className="flex items-center justify-center gap-2">
            {ASPECT_OPTIONS.map(opt => (
              <button
                key={opt.label}
                type="button"
                onClick={() => { setAspect(opt.value); setOffsetX(0); setOffsetY(0) }}
                className={`px-3 py-1 rounded-full text-[11px] font-bold border cursor-pointer ${
                  Math.abs(aspect - opt.value) < 0.05
                    ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628]'
                    : 'bg-white text-[#5C6D85] border-[#0A1628]/15'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center justify-center py-1">
          <div
            ref={frameRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            style={{ width: '100%', maxWidth: '280px', aspectRatio: String(aspect), touchAction: 'none', ...checkerboardStyle }}
            className={`relative overflow-hidden border-2 border-[#D8B25A] shadow-lg select-none cursor-grab active:cursor-grabbing ${frameRadiusClass}`}
          >
            {loadingSrc && (
              <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-[#0A1628] bg-white/80">
                <Loader2 className="w-4 h-4 animate-spin text-[#C89624]" />
                <span>Cargando…</span>
              </div>
            )}
            {imgSrc && (
              <img
                ref={imgElRef}
                src={imgSrc}
                alt="Vista previa"
                draggable={false}
                crossOrigin="anonymous"
                onLoad={e => {
                  setNaturalSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
                  measureFrame()
                }}
                onError={() => setSrcError('No se pudo leer la imagen.')}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: naturalSize ? `${drawW}px` : 'auto',
                  height: naturalSize ? `${drawH}px` : 'auto',
                  maxWidth: 'none',
                  maxHeight: 'none',
                  transform: `translate(calc(-50% + ${offsetX}px), calc(-50% + ${offsetY}px)) scale(${zoom}) rotate(${totalRotation}deg) scaleX(${flipX ? -1 : 1})`,
                  transformOrigin: 'center center',
                }}
              />
            )}
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute top-0 bottom-0 left-1/3 w-px bg-white/35" />
              <div className="absolute top-0 bottom-0 left-2/3 w-px bg-white/35" />
              <div className="absolute left-0 right-0 top-1/3 h-px bg-white/35" />
              <div className="absolute left-0 right-0 top-2/3 h-px bg-white/35" />
            </div>
          </div>
        </div>

        {srcError && (
          <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 text-center">
            {srcError}
          </div>
        )}

        <div className="space-y-3 bg-[#0A1628]/[0.03] border border-[#0A1628]/10 rounded-2xl p-3.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#334155]">Zoom</span>
              <span className="font-mono font-bold text-[#0A1628]">{Math.round(zoom * 100)}%</span>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setZoom(z => clamp(Number((z - 0.1).toFixed(2)), 0.5, 3))} className="p-1.5 rounded-lg bg-white border border-[#0A1628]/10 cursor-pointer">
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <input type="range" min={0.5} max={3} step={0.01} value={zoom} onChange={e => setZoom(Number(e.target.value))} className="flex-1 accent-[#0A1628] cursor-pointer" />
              <button type="button" onClick={() => setZoom(z => clamp(Number((z + 0.1).toFixed(2)), 0.5, 3))} className="p-1.5 rounded-lg bg-white border border-[#0A1628]/10 cursor-pointer">
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#334155]">Ángulo</span>
              <span className="font-mono font-bold text-[#0A1628]">{Math.round(normalizeDeg(totalRotation))}°</span>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setBaseRotation(r => r - 90)} className="px-2 py-1 rounded-lg bg-white border border-[#0A1628]/10 text-[10px] font-bold flex items-center gap-1 cursor-pointer">
                <RotateCcw className="w-3 h-3" /><span>-90°</span>
              </button>
              <input type="range" min={-45} max={45} step={1} value={fineAngle} onChange={e => setFineAngle(Number(e.target.value))} className="flex-1 accent-[#0A1628] cursor-pointer" />
              <button type="button" onClick={() => setBaseRotation(r => r + 90)} className="px-2 py-1 rounded-lg bg-white border border-[#0A1628]/10 text-[10px] font-bold flex items-center gap-1 cursor-pointer">
                <RotateCw className="w-3 h-3" /><span>+90°</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#0A1628]/10">
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setFlipX(v => !v)} className={`px-2 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer ${flipX ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628]' : 'bg-white text-[#334155] border-[#0A1628]/15'}`}>
                <FlipHorizontal2 className="w-3 h-3" /><span>Voltear</span>
              </button>
              <button type="button" onClick={() => { setOffsetX(0); setOffsetY(0) }} className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white border border-[#0A1628]/15 text-[#334155] flex items-center gap-1 cursor-pointer">
                <AlignCenter className="w-3 h-3" /><span>Centrar</span>
              </button>
              <button type="button" onClick={() => { setZoom(1); setBaseRotation(0); setFineAngle(0); setFlipX(false); setOffsetX(0); setOffsetY(0) }} className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white border border-[#0A1628]/15 text-[#334155] flex items-center gap-1 cursor-pointer">
                <RefreshCw className="w-3 h-3" /><span>Reset</span>
              </button>
            </div>
            <div className="flex items-center gap-1 text-[10px]">
              {(['dark', 'light', 'transparent'] as const).map(m => (
                <button key={m} type="button" onClick={() => setBgMode(m)} className={`px-1.5 py-0.5 rounded border font-bold cursor-pointer ${bgMode === m ? 'bg-[#0A1628] text-[#F4D584] border-[#0A1628]' : 'bg-white text-[#5C6D85] border-[#0A1628]/15'}`}>
                  {m === 'dark' ? 'Oscuro' : m === 'light' ? 'Blanco' : 'Transp.'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button type="button" disabled={exporting} onClick={onCancel} className="px-4 py-2 rounded-xl bg-[#0A1628]/[0.06] text-xs font-semibold text-[#334155] cursor-pointer">
            Cancelar
          </button>
          <button type="button" disabled={exporting || !naturalSize || loadingSrc} onClick={() => void handleApply()} className="px-5 py-2 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            <span>{exporting ? 'Guardando…' : 'Aplicar y guardar'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
