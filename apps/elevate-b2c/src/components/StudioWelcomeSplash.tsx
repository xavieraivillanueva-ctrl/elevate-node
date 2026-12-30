import React, { useEffect, useMemo, useRef, useState } from 'react'

interface StudioWelcomeSplashProps {
  slug: string
  businessName: string
  logoUrl?: string | null
  tagline?: string | null
  verticalKey?: string | null
  primaryColor?: string | null
  accentColor?: string | null
  onFinish: () => void
}

const FEMININE_VERTICALS = new Set(['lashes', 'nails', 'estetica', 'spa', 'salon'])
const GOLD_HEX = '#D8B25A'
const RING_HEX = '#F4D584'

function normalizeHexColor(val?: string | null, fallback = '#24131D'): string {
  const raw = (val || '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
  }
  return fallback
}

function getInitials(name: string): string {
  const words = (name || '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 'EN'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase()
}

export const StudioWelcomeSplash: React.FC<StudioWelcomeSplashProps> = ({
  businessName,
  logoUrl,
  tagline,
  verticalKey,
  primaryColor,
  accentColor,
  onFinish,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const finishedRef = useRef(false)
  const [exiting, setExiting] = useState(false)

  const greeting = useMemo(() => {
    const key = (verticalKey || '').toLowerCase()
    if (FEMININE_VERTICALS.has(key)) return 'BIENVENIDA'
    if (key === 'barberia') return 'BIENVENIDO'
    return 'TE DAMOS LA BIENVENIDA'
  }, [verticalKey])

  const tintHex = useMemo(() => normalizeHexColor(primaryColor, '#24131D'), [primaryColor])
  const accentHex = useMemo(() => normalizeHexColor(accentColor, '#E8B8A8'), [accentColor])
  const initials = useMemo(() => getInitials(businessName), [businessName])

  const triggerExit = () => {
    if (finishedRef.current || exiting) return
    setExiting(true)
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.setTimeout(() => {
      if (!finishedRef.current) {
        finishedRef.current = true
        onFinish()
      }
    }, reduceMotion ? 260 : 600)
  }

  // Lock body scroll while splash is visible
  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [])

  // 3.0s auto-dismiss timer
  useEffect(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(() => {
      setExiting(true)
      window.setTimeout(() => {
        if (!finishedRef.current) {
          finishedRef.current = true
          onFinish()
        }
      }, reduceMotion ? 260 : 600)
    }, reduceMotion ? 1100 : 3000)
    return () => window.clearTimeout(timer)
  }, [onFinish])

  // Rising golden/accent light particles (Estilo 02)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let rafId = 0
    let width = 0
    let height = 0

    type Particle = {
      x: number
      y: number
      r: number
      vy: number
      vx: number
      a: number
      color: string
    }

    let pts: Particle[] = []

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const count = width < 640 ? 36 : 54
      pts = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: Math.random() * 2.5 + 0.9,
        vy: -(Math.random() * 0.95 + 0.35),
        vx: (Math.random() - 0.5) * 0.4,
        a: Math.random() * 0.65 + 0.25,
        color: i % 4 === 0 ? accentHex : RING_HEX,
      }))
    }

    resize()
    window.addEventListener('resize', resize)

    const draw = () => {
      ctx.clearRect(0, 0, width, height)
      for (const p of pts) {
        p.y += p.vy
        p.x += p.vx
        if (p.y < -12) {
          p.y = height + 12
          p.x = Math.random() * width
        }
        if (p.x < -12) p.x = width + 12
        if (p.x > width + 12) p.x = -12
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
        ctx.fillStyle = p.color
        ctx.globalAlpha = p.a
        ctx.fill()
      }
      ctx.globalAlpha = 1
      rafId = window.requestAnimationFrame(draw)
    }

    rafId = window.requestAnimationFrame(draw)

    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
    }
  }, [accentHex])

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`${greeting} a ${businessName}`}
      className={`fixed inset-0 z-[120] flex flex-col items-center justify-center overflow-hidden select-none ${
        exiting ? 'splash-exit-blur pointer-events-none' : ''
      }`}
      style={{
        background: `radial-gradient(circle at 50% 34%, ${tintHex}70, #0B090E 72%)`,
        backgroundColor: '#0B090E',
      }}
    >
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />

      <div
        className="absolute w-80 h-80 rounded-full blur-3xl opacity-30 pointer-events-none"
        style={{ background: `radial-gradient(circle, ${GOLD_HEX}, transparent 68%)` }}
      />

      <button
        type="button"
        onClick={triggerExit}
        className="absolute z-30 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-[11px] font-semibold text-white/90 backdrop-blur-md transition cursor-pointer"
        style={{
          top: 'max(1.25rem, env(safe-area-inset-top))',
          right: 'max(1.25rem, env(safe-area-inset-right))',
        }}
      >
        Saltar
      </button>

      <div className="relative z-10 flex flex-col items-center text-center px-6 max-w-sm">
        <div className="relative w-36 h-36 flex items-center justify-center splash-logo-rise">
          <div
            className="absolute inset-0 rounded-full splash-spin-slow"
            style={{
              background: `conic-gradient(from 0deg, ${GOLD_HEX}, transparent 45%, ${accentHex}, transparent 90%, ${GOLD_HEX})`,
              padding: '2.5px',
            }}
          >
            <div className="w-full h-full rounded-full" style={{ backgroundColor: '#0B090E' }} />
          </div>

          <div className="relative w-[120px] h-[120px] rounded-full splash-medallion p-2 flex items-center justify-center">
            {logoUrl ? (
              <div className="w-full h-full rounded-full bg-white/95 overflow-hidden flex items-center justify-center shadow-inner border border-white/40">
                <img
                  src={logoUrl}
                  alt={businessName}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div
                className="w-full h-full rounded-full flex items-center justify-center border border-[#D8B25A]/50"
                style={{ background: `linear-gradient(145deg, ${tintHex}, #0B090E)` }}
              >
                <span className="font-display text-3xl font-bold tracking-tight text-[#F4D584]">
                  {initials}
                </span>
              </div>
            )}
          </div>
        </div>

        <p
          className="mt-7 text-xs font-bold uppercase splash-text-up"
          style={{ color: accentHex }}
        >
          {greeting}
        </p>
        <h2 className="mt-2 font-display text-3xl sm:text-4xl font-bold text-white tracking-tight leading-tight splash-sub-up">
          {businessName}
        </h2>
        <p className="mt-1.5 text-sm text-white/75 splash-sub-up">
          {tagline?.trim() || 'Tu espacio, tu momento'}
        </p>
      </div>

      <div
        className="absolute left-10 right-10 max-w-xs mx-auto z-20"
        style={{ bottom: 'max(2rem, env(safe-area-inset-bottom))' }}
      >
        <div className="h-1 rounded-full bg-white/15 overflow-hidden">
          <div
            className="h-full rounded-full splash-bar"
            style={{ background: `linear-gradient(90deg, ${GOLD_HEX}, ${accentHex})` }}
          />
        </div>
        <p className="mt-2.5 text-center text-[10px] font-semibold text-white/55 tracking-[0.22em] uppercase">
          Cargando experiencia
        </p>
      </div>
    </div>
  )
}
