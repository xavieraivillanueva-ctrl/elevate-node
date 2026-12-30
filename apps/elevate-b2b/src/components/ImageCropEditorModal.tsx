import React, { useEffect, useRef, useState, useCallback } from 'react'
import {
  X, ZoomIn, ZoomOut, RotateCcw, RotateCw, FlipHorizontal2,
  AlignCenter, RefreshCw, Check, Loader2, Move, SkipForward,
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
  queueInfo?: { current: number; total: number }
  onCancel: () => void
  onSkip?: () => void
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
  title = 'Encuadrar imagen',
  defaultAspect = 16 / 9,
  allowAspectSwitch = false,
  shape = 'rect',
  outputWidth = 1200,
  defaultBackground = 'dark',
  queueInfo,
  onCancel,
  onSkip,
  onConfirm,
}) => {
  const frameRef = useRef<HTMLDivElement | null>(null)
  const imgElRef = useRef<HTMLImageElement | null>(null)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null)
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  const [imgSrc, setImgSrc] = useState<string | null>(null)
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null)
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 320, h: 180 })
  const [loadingSrc, setLoadingSrc] = useState(false)
  const [srcError, setSrcError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const [aspect, setAspect] = useState<number>(defaultAspect)
  const [zoom, setZoom] = useState<number>(1)
  const [baseRotation, setBaseRotation] = useState<number>(0) // multiples of 90
  const [fineAngle, setFineAngle] = useState<number>(0) // -45 to +45
  const [flipX, setFlipX] = useState<boolean>(false)
  const [offsetX, setOffsetX] = useState<number>(0)
  const [offsetY, setOffsetY] = useState<number>(0)
  const [bgMode, setBgMode] = useState<CropBackgroundMode>(defaultBackground)

  const totalRotation = baseRotation + fineAngle

  // Reset transform state when opening a new source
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

  // Load File or remote URL safely (CORS-clean blob URL so canvas.toBlob never taints)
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
            if (!res.ok) throw new Error('No se pudo cargar la imagen para editar.')
            const blob = await res.blob()
            const obj = URL.createObjectURL(blob)
            revokedUrl = obj
            if (!cancelled) setImgSrc(obj)
          }
        }
      } catch {
        if (!cancelled) {
          setSrcError('No pudimos cargar esta imagen para re-encuadrar. Intenta subir el archivo nuevamente.')
        }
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

  // Measure actual rendered crop frame for 100% WYSIWYG export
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

  // Close with Escape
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
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null
    }
    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0]
      dragStartRef.current = { x: remaining.x, y: remaining.y, ox: offsetX, oy: offsetY }
    } else {
      dragStartRef.current = null
    }
  }

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    const delta = e.deltaY < 0 ? 0.08 : -0.08
    setZoom(prev => clamp(Number((prev + delta).toFixed(2)), 0.5, 3))
  }

  const handleCenter = () => {
    setOffsetX(0)
    setOffsetY(0)
  }

  const handleReset = () => {
    setZoom(1)
    setBaseRotation(0)
    setFineAngle(0)
    setFlipX(false)
    setOffsetX(0)
    setOffsetY(0)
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
        ctx.fillStyle = '#0B0C10'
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
      const finalDrawW = drawW * ratio
      const finalDrawH = drawH * ratio
      ctx.drawImage(img, -finalDrawW / 2, -finalDrawH / 2, finalDrawW, finalDrawH)
      ctx.restore()

      const preferMime = bgMode === 'transparent' ? 'image/webp' : 'image/webp'
      const blob = await new Promise<Blob | null>(resolve => {
        canvas.toBlob(b => {
          if (b) {
            resolve(b)
          } else {
            canvas.toBlob(resolve, 'image/png', 0.92)
          }
        }, preferMime, 0.9)
      })

      if (!blob) throw new Error('No se pudo exportar la imagen recortada.')
      const ext = blob.type === 'image/png' ? 'png' : 'webp'
      const baseName = source instanceof File
        ? source.name.replace(/\.[^.]+$/, '')
        : 'imagen-editada'
      const file = new File([blob], `${baseName}-crop.${ext}`, { type: blob.type || 'image/webp' })
      await onConfirm(file)
    } catch (err: any) {
      setSrcError(err?.message || 'No pudimos guardar el recorte. Intenta con otra imagen.')
    } finally {
      setExporting(false)
    }
  }

  const frameRadiusClass = shape === 'circle' ? 'rounded-full' : shape === 'rounded' ? 'rounded-3xl' : 'rounded-2xl'
  const checkerboardStyle =
    bgMode === 'transparent'
      ? {
          backgroundImage:
            'linear-gradient(45deg, rgba(255,255,255,0.08) 25%, transparent 25%), linear-gradient(-45deg, rgba(255,255,255,0.08) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(255,255,255,0.08) 75%), linear-gradient(-45deg, transparent 75%, rgba(255,255,255,0.08) 75%)',
          backgroundSize: '18px 18px',
          backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0px',
          backgroundColor: '#12151E',
        }
      : { backgroundColor: bgMode === 'light' ? '#FFFFFF' : '#0B0C10' }

  const maxFrameW = shape === 'circle' ? 280 : aspect < 1.1 ? 300 : aspect < 1.5 ? 400 : 480

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={() => !exporting && onCancel()}
    >
      <div
        onClick={e => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#0F1219] border border-[#D8B25A]/30 rounded-3xl p-4 sm:p-6 shadow-2xl space-y-4 my-auto text-white"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-white">{title}</h3>
              {queueInfo && queueInfo.total > 1 && (
                <span className="px-2 py-0.5 rounded-full bg-[#D8B25A]/20 border border-[#D8B25A]/40 text-[#F4D584] text-[10px] font-bold">
                  Foto {queueInfo.current} de {queueInfo.total}
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#9AA3B8] mt-0.5 flex items-center gap-1.5">
              <Move className="w-3 h-3 text-[#D8B25A] shrink-0" />
              <span>Arrastra para mover y centrar · pellizca o desliza para hacer zoom</span>
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={onCancel}
            aria-label="Cerrar editor"
            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#9AA3B8] hover:text-white cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Aspect ratio switch */}
        {allowAspectSwitch && (
          <div className="flex items-center justify-center gap-2">
            {ASPECT_OPTIONS.map(opt => (
              <button
                key={opt.label}
                type="button"
                onClick={() => {
                  setAspect(opt.value)
                  setOffsetX(0)
                  setOffsetY(0)
                }}
                className={`px-3 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                  Math.abs(aspect - opt.value) < 0.05
                    ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A]'
                    : 'bg-white/[0.05] text-[#C7CFDF] border-white/10 hover:border-white/25'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {/* Interactive Crop Canvas Area */}
        <div className="flex items-center justify-center w-full py-2">
          <div
            ref={frameRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            style={{
              width: '100%',
              maxWidth: `${maxFrameW}px`,
              aspectRatio: String(aspect),
              touchAction: 'none',
              ...checkerboardStyle,
            }}
            className={`relative overflow-hidden border-2 border-[#D8B25A]/70 shadow-[0_0_0_1px_rgba(0,0,0,0.6),0_12px_36px_rgba(0,0,0,0.55)] select-none cursor-grab active:cursor-grabbing ${frameRadiusClass}`}
          >
            {loadingSrc && (
              <div className="absolute inset-0 flex items-center justify-center gap-2 text-xs text-[#C7CFDF] bg-[#0B0C10]/70">
                <Loader2 className="w-4 h-4 animate-spin text-[#D8B25A]" />
                <span>Cargando imagen…</span>
              </div>
            )}

            {imgSrc && (
              <img
                ref={imgElRef}
                src={imgSrc}
                alt="Vista previa de recorte"
                draggable={false}
                crossOrigin="anonymous"
                onLoad={e => {
                  const target = e.currentTarget
                  setNaturalSize({ w: target.naturalWidth, h: target.naturalHeight })
                  measureFrame()
                }}
                onError={() => setSrcError('No se pudo leer la imagen seleccionada.')}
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
                  willChange: 'transform',
                }}
              />
            )}

            {/* 3x3 Rule-of-thirds & center crosshair guide */}
            <div className="pointer-events-none absolute inset-0">
              <div className="absolute top-0 bottom-0 left-1/3 w-px bg-white/25" />
              <div className="absolute top-0 bottom-0 left-2/3 w-px bg-white/25" />
              <div className="absolute left-0 right-0 top-1/3 h-px bg-white/25" />
              <div className="absolute left-0 right-0 top-2/3 h-px bg-white/25" />
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5">
                <div className="absolute left-1/2 top-0 bottom-0 -translate-x-1/2 w-px bg-[#D8B25A]/75" />
                <div className="absolute top-1/2 left-0 right-0 -translate-y-1/2 h-px bg-[#D8B25A]/75" />
              </div>
            </div>
          </div>
        </div>

        {srcError && (
          <div className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200 text-center">
            {srcError}
          </div>
        )}

        {/* Controls */}
        <div className="space-y-3 bg-white/[0.03] border border-white/[0.08] rounded-2xl p-3.5">
          {/* Zoom slider (0.5x to 3.0x) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#C7CFDF]">Zoom (acercar / alejar)</span>
              <span className="font-mono font-bold text-[#F4D584]">{Math.round(zoom * 100)}%</span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setZoom(z => clamp(Number((z - 0.1).toFixed(2)), 0.5, 3))}
                className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white cursor-pointer"
                title="Alejar"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                min={0.5}
                max={3}
                step={0.01}
                value={zoom}
                onChange={e => setZoom(Number(e.target.value))}
                className="flex-1 accent-[#D8B25A] cursor-pointer"
              />
              <button
                type="button"
                onClick={() => setZoom(z => clamp(Number((z + 0.1).toFixed(2)), 0.5, 3))}
                className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white cursor-pointer"
                title="Acercar"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Fine angle slider (-45 to +45 deg) */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#C7CFDF]">Ángulo / inclinación</span>
              <span className="font-mono font-bold text-[#F4D584]">{Math.round(normalizeDeg(totalRotation))}°</span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setBaseRotation(r => r - 90)}
                className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-white flex items-center gap-1 cursor-pointer"
                title="Girar 90° izquierda"
              >
                <RotateCcw className="w-3 h-3" />
                <span>-90°</span>
              </button>
              <input
                type="range"
                min={-45}
                max={45}
                step={1}
                value={fineAngle}
                onChange={e => setFineAngle(Number(e.target.value))}
                className="flex-1 accent-[#D8B25A] cursor-pointer"
              />
              <button
                type="button"
                onClick={() => setBaseRotation(r => r + 90)}
                className="px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-white flex items-center gap-1 cursor-pointer"
                title="Girar 90° derecha"
              >
                <RotateCw className="w-3 h-3" />
                <span>+90°</span>
              </button>
            </div>
          </div>

          {/* Quick transforms & background */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.08]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFlipX(v => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1 cursor-pointer transition ${
                  flipX
                    ? 'bg-[#D8B25A]/20 border-[#D8B25A]/50 text-[#F4D584]'
                    : 'bg-white/[0.05] border-white/10 text-[#C7CFDF] hover:text-white'
                }`}
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
                <span>Voltear</span>
              </button>
              <button
                type="button"
                onClick={handleCenter}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-[#C7CFDF] hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <AlignCenter className="w-3.5 h-3.5" />
                <span>Centrar</span>
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-[#C7CFDF] hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Restablecer</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-[10px]">
              <span className="text-[#8B93A7] font-semibold">Fondo:</span>
              {([
                { id: 'dark', label: 'Oscuro' },
                { id: 'light', label: 'Blanco' },
                { id: 'transparent', label: 'Sin fondo' },
              ] as const).map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBgMode(opt.id)}
                  className={`px-2 py-1 rounded-md border font-bold cursor-pointer transition ${
                    bgMode === opt.id
                      ? 'bg-[#D8B25A] text-[#0B0C10] border-[#D8B25A]'
                      : 'bg-white/[0.05] text-[#C7CFDF] border-white/10 hover:border-white/25'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={exporting}
            onClick={onCancel}
            className="px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-[#C7CFDF] hover:text-white cursor-pointer disabled:opacity-40"
          >
            Cancelar
          </button>
          {onSkip && (
            <button
              type="button"
              disabled={exporting}
              onClick={onSkip}
              className="px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>Subir sin recortar</span>
            </button>
          )}
          <button
            type="button"
            disabled={exporting || !naturalSize || loadingSrc}
            onClick={() => void handleApply()}
            className="px-5 py-2.5 rounded-xl bg-[#D8B25A] hover:bg-[#E8C875] text-[#0B0C10] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            <span>{exporting ? 'Guardando…' : 'Aplicar y guardar'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
