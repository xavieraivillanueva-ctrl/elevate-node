import React, { useState } from 'react'
import { Navigation, MapPin, X, Check } from 'lucide-react'
import {
  hasNavigableLocation,
  isAppleDevice,
  getPreferredMapProvider,
  setPreferredMapProvider,
  openDirections,
  type MapDestination,
  type MapProvider,
} from '../lib/navigation'

interface DirectionsButtonProps {
  destination: MapDestination
  label?: string
  className?: string
  showSwitchHint?: boolean
}

export const DirectionsButton: React.FC<DirectionsButtonProps> = ({
  destination,
  label = 'Cómo llegar',
  className = 'px-3 py-2 rounded-xl bg-[#0A1628] text-[#F4D584] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer',
  showSwitchHint = true,
}) => {
  const [open, setOpen] = useState(false)
  const [remember, setRemember] = useState(true)
  const [savedPref, setSavedPref] = useState<MapProvider | null>(() => getPreferredMapProvider())

  if (!hasNavigableLocation(destination)) return null

  const apple = isAppleDevice()

  const handlePrimaryClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    const currentPref = getPreferredMapProvider()
    if (currentPref) {
      openDirections(destination, currentPref)
    } else {
      setOpen(true)
    }
  }

  const handleChoose = (provider: MapProvider) => {
    if (remember) {
      setPreferredMapProvider(provider)
      setSavedPref(provider)
    }
    openDirections(destination, provider)
    setOpen(false)
  }

  const handleResetPref = () => {
    setPreferredMapProvider(null)
    setSavedPref(null)
  }

  const addressLabel = [destination.address, destination.city]
    .filter(Boolean)
    .join(', ')
    .trim()

  const isFullWidth = /\bw-full\b/.test(className)

  return (
    <>
      <div className={`${isFullWidth ? 'flex w-full' : 'inline-flex'} items-center gap-1.5 flex-wrap`}>
        <button type="button" onClick={handlePrimaryClick} className={className}>
          <Navigation className="w-3.5 h-3.5 shrink-0" />
          <span>{label}</span>
        </button>
        {showSwitchHint && savedPref && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setOpen(true)
            }}
            className="text-[10px] font-semibold text-[#5C6D85] hover:text-[#0A1628] underline cursor-pointer"
          >
            {savedPref === 'apple' ? 'Apple Maps' : 'Google Maps'}
          </button>
        )}
      </div>

      {open && (
        <div
          className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-3xl p-5 space-y-4 shadow-2xl border border-[#0A1628]/10 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#0A1628] flex items-center gap-1.5">
                  <Navigation className="w-4 h-4 text-[#C89624]" />
                  <span>Elige tu app de mapas</span>
                </h3>
                {addressLabel && (
                  <p className="text-[11px] text-[#5C6D85] mt-1 flex items-start gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#C89624] shrink-0 mt-0.5" />
                    <span className="leading-snug">{addressLabel}</span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar"
                className="p-1 text-[#8E9DB3] hover:text-[#0A1628] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              {apple && (
                <button
                  type="button"
                  onClick={() => handleChoose('apple')}
                  className="w-full p-3.5 rounded-2xl border border-[#0A1628]/15 bg-[#0A1628]/[0.03] hover:bg-[#0A1628] hover:text-white transition flex items-center justify-between gap-3 cursor-pointer group"
                >
                  <div className="flex items-center gap-2.5">
                    <Navigation className="w-4 h-4 text-[#C89624]" />
                    <div className="text-left">
                      <p className="text-xs font-bold">Apple Maps</p>
                      <p className="text-[10px] opacity-75">Recomendado en iPhone / iPad</p>
                    </div>
                  </div>
                  {savedPref === 'apple' && <Check className="w-4 h-4 text-emerald-500" />}
                </button>
              )}

              <button
                type="button"
                onClick={() => handleChoose('google')}
                className="w-full p-3.5 rounded-2xl border border-[#0A1628]/15 bg-[#0A1628]/[0.03] hover:bg-[#0A1628] hover:text-white transition flex items-center justify-between gap-3 cursor-pointer group"
              >
                <div className="flex items-center gap-2.5">
                  <Navigation className="w-4 h-4 text-emerald-600 group-hover:text-[#F4D584]" />
                  <div className="text-left">
                    <p className="text-xs font-bold">Google Maps</p>
                    <p className="text-[10px] opacity-75">Ruta guiada con tráfico en vivo</p>
                  </div>
                </div>
                {savedPref === 'google' && <Check className="w-4 h-4 text-emerald-500" />}
              </button>

              {!apple && (
                <button
                  type="button"
                  onClick={() => handleChoose('apple')}
                  className="w-full p-3.5 rounded-2xl border border-[#0A1628]/12 bg-white hover:bg-[#0A1628]/[0.05] transition flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 text-[#0A1628]">
                    <Navigation className="w-4 h-4 text-[#5C6D85]" />
                    <div className="text-left">
                      <p className="text-xs font-bold">Apple Maps</p>
                      <p className="text-[10px] text-[#5C6D85]">Abrir en mapas de Apple</p>
                    </div>
                  </div>
                  {savedPref === 'apple' && <Check className="w-4 h-4 text-emerald-500" />}
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <label className="flex items-center gap-2 text-[11px] text-[#5C6D85] cursor-pointer">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="accent-[#0A1628] rounded"
                />
                <span>Recordar mi preferencia</span>
              </label>
              {savedPref && (
                <button
                  type="button"
                  onClick={handleResetPref}
                  className="text-[10px] font-semibold text-rose-600 hover:underline cursor-pointer"
                >
                  Preguntar siempre
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
