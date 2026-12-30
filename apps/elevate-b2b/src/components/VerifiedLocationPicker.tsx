import React, { useState } from 'react'
import {
  MapPin, CheckCircle2, AlertTriangle, ExternalLink, Navigation,
  Loader2, Search, Link2, ChevronDown, ChevronUp, ShieldCheck,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  isValidCoords,
  roundCoord,
  parseLocationInput,
  geocodeAddressMX,
  buildGoogleEmbedUrl,
  buildGoogleDirectionsTestUrl,
  buildGoogleSearchHelperUrl,
  type GeocodeCandidate,
} from '../lib/locationParser'

export interface VerifiedLocationValue {
  latitude: number | null
  longitude: number | null
  mapsUrl: string
  verified: boolean
}

interface VerifiedLocationPickerProps {
  id?: string
  businessName?: string
  address: string
  city: string
  latitude: string
  longitude: string
  mapsUrl: string
  verified: boolean
  error?: string | null
  compact?: boolean
  onChange: (next: {
    latitude: string
    longitude: string
    mapsUrl: string
    verified: boolean
  }) => void
}

function isPlaceholderAddress(raw?: string | null): boolean {
  const clean = (raw || '').trim().toLowerCase()
  return !clean || clean === 'dirección por configurar' || clean === 'ingresa tu dirección en ajustes'
}

export const VerifiedLocationPicker: React.FC<VerifiedLocationPickerProps> = ({
  id = 'verified-location-section',
  businessName,
  address,
  city,
  latitude,
  longitude,
  mapsUrl,
  verified,
  error,
  compact = false,
  onChange,
}) => {
  const [linkInput, setLinkInput] = useState(mapsUrl || '')
  const [geoLoading, setGeoLoading] = useState(false)
  const [geoCandidates, setGeoCandidates] = useState<GeocodeCandidate[]>([])
  const [resolving, setResolving] = useState(false)
  const [gpsLoading, setGpsLoading] = useState(false)
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err' | 'warn'; text: string } | null>(null)
  const [showManual, setShowManual] = useState(false)

  const parsedLat = latitude.trim() ? Number(latitude) : null
  const parsedLng = longitude.trim() ? Number(longitude) : null
  const hasCoords = isValidCoords(parsedLat, parsedLng)

  const applyResolvedCoords = (lat: number, lng: number, nextMapsUrl: string, note: string) => {
    const rLat = roundCoord(lat)
    const rLng = roundCoord(lng)
    setLinkInput(nextMapsUrl)
    onChange({
      latitude: String(rLat),
      longitude: String(rLng),
      mapsUrl: nextMapsUrl,
      verified: false, // Force explicit visual confirmation whenever coords change
    })
    setFeedback({ tone: 'ok', text: note })
  }

  const handleGeocodeAddress = async () => {
    const cleanAddr = address.trim()
    if (isPlaceholderAddress(cleanAddr)) {
      setFeedback({ tone: 'warn', text: 'Primero escribe tu calle, número, colonia y ciudad arriba.' })
      return
    }
    setGeoLoading(true)
    setGeoCandidates([])
    setFeedback(null)
    try {
      const candidates = await geocodeAddressMX(cleanAddr, city)
      if (candidates.length === 0) {
        setFeedback({
          tone: 'warn',
          text: 'No encontramos esa dirección exacta automáticamente. Usa el enlace de Google Maps o tu GPS abajo.',
        })
        return
      }
      setGeoCandidates(candidates)
      const top = candidates[0]
      if (top.isExact && top.score >= 95) {
        const url = `https://www.google.com/maps/search/?api=1&query=${top.latitude},${top.longitude}`
        applyResolvedCoords(
          top.latitude,
          top.longitude,
          url,
          `Dirección ubicada: "${top.address}". Verifica en el mapa que el pin caiga en tu local y marca la confirmación.`,
        )
      } else {
        setFeedback({
          tone: 'warn',
          text: 'Encontramos estas coincidencias. Elige la correcta para verla en el mapa y confirmar el pin.',
        })
      }
    } catch {
      setFeedback({
        tone: 'err',
        text: 'No se pudo consultar el ubicador automático. Pega tu enlace de Google Maps o usa tu GPS.',
      })
    } finally {
      setGeoLoading(false)
    }
  }

  const handleResolveLink = async () => {
    const raw = (linkInput || mapsUrl || '').trim()
    setFeedback(null)
    const parsed = parseLocationInput(raw)

    if (parsed.error) {
      setFeedback({ tone: 'err', text: parsed.error })
      return
    }

    if (!parsed.needsRemoteResolve && parsed.latitude !== undefined && parsed.longitude !== undefined) {
      const nextUrl = parsed.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${parsed.latitude},${parsed.longitude}`
      setGeoCandidates([])
      applyResolvedCoords(
        parsed.latitude,
        parsed.longitude,
        nextUrl,
        parsed.source === 'google_pin_3d4d'
          ? 'Pin exacto detectado. Revisa el mapa abajo y marca la casilla de confirmación.'
          : 'Coordenadas detectadas. Verifica visualmente que el pin caiga en la entrada de tu local.',
      )
      return
    }

    if (parsed.needsRemoteResolve && parsed.mapsUrl) {
      setResolving(true)
      try {
        const { data, error: fnErr } = await supabase.functions.invoke('resolve-maps-url', {
          body: { url: parsed.mapsUrl },
        })
        if (fnErr || !data?.ok || typeof data.latitude !== 'number' || typeof data.longitude !== 'number') {
          setFeedback({
            tone: 'err',
            text: data?.error || 'No pudimos extraer el pin de ese enlace. Copia el enlace completo desde Google Maps o usa tu GPS.',
          })
          return
        }
        setGeoCandidates([])
        applyResolvedCoords(
          data.latitude,
          data.longitude,
          data.resolvedUrl || parsed.mapsUrl,
          'Enlace resuelto correctamente. Confirma en el mapa que el pin sea exacto.',
        )
      } catch {
        setFeedback({
          tone: 'err',
          text: 'Error al conectar con el verificador de mapas. Intenta con tu GPS o pega las coordenadas.',
        })
      } finally {
        setResolving(false)
      }
    }
  }

  const handleUseGps = () => {
    if (!navigator.geolocation) {
      setFeedback({ tone: 'err', text: 'Tu navegador no soporta geolocalización.' })
      return
    }
    setGpsLoading(true)
    setFeedback(null)
    navigator.geolocation.getCurrentPosition(
      pos => {
        const lat = roundCoord(pos.coords.latitude)
        const lng = roundCoord(pos.coords.longitude)
        const url = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
        setGeoCandidates([])
        applyResolvedCoords(lat, lng, url, 'GPS capturado. Verifica el pin en el mapa y marca la confirmación.')
        setGpsLoading(false)
      },
      () => {
        setGpsLoading(false)
        setFeedback({
          tone: 'err',
          text: 'No se pudo obtener tu GPS. Revisa los permisos de ubicación o pega tu link de Google Maps.',
        })
      },
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  const cleanAddressForMaps = isPlaceholderAddress(address) ? '' : address
  const searchHelperUrl = buildGoogleSearchHelperUrl(businessName, cleanAddressForMaps, city)

  return (
    <div
      id={id}
      className={`rounded-2xl border ${
        verified && hasCoords
          ? 'border-emerald-400/35 bg-emerald-500/[0.04]'
          : error
            ? 'border-rose-400/45 bg-rose-500/[0.05]'
            : 'border-amber-400/35 bg-amber-500/[0.04]'
      } ${compact ? 'p-3.5 space-y-3' : 'p-4 space-y-3.5'}`}
    >
      {/* Header & Status Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-white flex items-center gap-1.5">
            <MapPin className={`w-4 h-4 shrink-0 ${verified && hasCoords ? 'text-emerald-400' : 'text-amber-400'}`} />
            <span>Verificación exacta en mapa</span>
          </p>
          <p className="text-[11px] text-[#9AA3B8] mt-0.5 leading-snug">
            Ubica automáticamente tu dirección en el mapa y confirma que el pin caiga en la entrada de tu local.
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 ${
            verified && hasCoords
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
              : 'bg-amber-500/15 text-amber-200 border-amber-400/35'
          }`}
        >
          {verified && hasCoords ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Ubicación verificada en mapa</span>
            </>
          ) : (
            <>
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Verificación obligatoria pendiente</span>
            </>
          )}
        </span>
      </div>

      {/* Method 1 (Primary): Auto-locate from written address */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={geoLoading || isPlaceholderAddress(address)}
            onClick={() => void handleGeocodeAddress()}
            className="px-4 py-2.5 rounded-xl bg-[#D8B25A] hover:bg-[#E8C875] text-[#0B0C10] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {geoLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>{geoLoading ? 'Buscando dirección…' : '1. Ubicar mi dirección en el mapa'}</span>
          </button>

          <button
            type="button"
            disabled={gpsLoading}
            onClick={handleUseGps}
            className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#D8B25A]/15 hover:bg-[#D8B25A]/25 border border-[#D8B25A]/40 text-xs font-bold text-[#F4D584] cursor-pointer disabled:opacity-50"
          >
            {gpsLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Navigation className="w-3.5 h-3.5" />}
            <span>Estoy en mi local (GPS)</span>
          </button>
        </div>

        {/* Geocoder candidates list */}
        {geoCandidates.length > 0 && (
          <div className="space-y-1.5 pt-0.5">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[#9AA3B8]">
              Coincidencias encontradas ({geoCandidates.length})
            </p>
            {geoCandidates.map((c, idx) => {
              const selected =
                hasCoords &&
                parsedLat !== null &&
                parsedLng !== null &&
                Math.abs(parsedLat - c.latitude) < 0.0002 &&
                Math.abs(parsedLng - c.longitude) < 0.0002
              return (
                <button
                  key={`${c.latitude}-${c.longitude}-${idx}`}
                  type="button"
                  onClick={() => {
                    const url = `https://www.google.com/maps/search/?api=1&query=${c.latitude},${c.longitude}`
                    applyResolvedCoords(
                      c.latitude,
                      c.longitude,
                      url,
                      `Pin seleccionado: "${c.address}". Confirma abajo que corresponda a tu entrada.`,
                    )
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl border text-[11px] flex items-center justify-between gap-2 transition cursor-pointer ${
                    selected
                      ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-100'
                      : 'bg-white/[0.04] hover:bg-[#D8B25A]/15 border-white/10 text-[#E2E8F0]'
                  }`}
                >
                  <span className="leading-snug min-w-0">{c.address}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[9px] font-bold shrink-0 border ${
                      c.isExact
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                        : 'bg-amber-500/15 text-amber-200 border-amber-400/35'
                    }`}
                  >
                    {c.isExact ? 'Dirección exacta' : 'Calle / Ref.'}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Method 2: Paste Google Maps Link */}
      <div className="space-y-2 border-t border-white/[0.08] pt-2.5">
        <label className="text-[11px] font-semibold text-[#C7CFDF] flex items-center gap-1.5">
          <Link2 className="w-3.5 h-3.5 text-[#D8B25A]" />
          <span>2. O pega tu enlace exacto de Google Maps</span>
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={linkInput}
            onChange={e => setLinkInput(e.target.value)}
            placeholder="https://maps.app.goo.gl/... o enlace de Google Maps"
            className="flex-1 glass-input rounded-xl px-3.5 py-2 text-xs"
          />
          <button
            type="button"
            disabled={resolving || !linkInput.trim()}
            onClick={() => void handleResolveLink()}
            className="px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
          >
            {resolving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 text-[#D8B25A]" />}
            <span>{resolving ? 'Verificando…' : 'Verificar enlace'}</span>
          </button>
        </div>
        <a
          href={searchHelperUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E8C875] hover:underline"
        >
          <ExternalLink className="w-3 h-3" />
          <span>Abrir búsqueda en Google Maps</span>
        </a>
      </div>

      {/* Method 3: Collapsible manual lat/lng */}
      <div className="border-t border-white/[0.08] pt-2">
        <button
          type="button"
          onClick={() => setShowManual(v => !v)}
          className="text-[11px] font-semibold text-[#C7CFDF] hover:text-white flex items-center gap-1.5 cursor-pointer"
        >
          {showManual ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>3. Ajuste fino de coordenadas (opcional)</span>
        </button>

        {showManual && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-2">
            <div>
              <label className="text-[10px] text-[#8B93A7] block mb-1">Latitud</label>
              <input
                type="number"
                step="any"
                value={latitude}
                onChange={e => onChange({ latitude: e.target.value, longitude, mapsUrl, verified: false })}
                placeholder="ej. 25.700278"
                className="w-full glass-input rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="text-[10px] text-[#8B93A7] block mb-1">Longitud</label>
              <input
                type="number"
                step="any"
                value={longitude}
                onChange={e => onChange({ latitude, longitude: e.target.value, mapsUrl, verified: false })}
                placeholder="ej. -100.362880"
                className="w-full glass-input rounded-xl px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
        )}
      </div>

      {/* Inline Feedback / Validation Error */}
      {(feedback || error) && (
        <div
          className={`px-3 py-2 rounded-xl text-[11px] font-medium border ${
            error || feedback?.tone === 'err'
              ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
              : feedback?.tone === 'warn'
                ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
          }`}
        >
          {error || feedback?.text}
        </div>
      )}

      {/* Mandatory Live Map Preview */}
      {hasCoords && parsedLat !== null && parsedLng !== null && (
        <div className="space-y-2.5 pt-1">
          <div className="overflow-hidden rounded-xl border border-white/15 bg-[#0B0C10]">
            <iframe
              title="Vista previa del pin exacto"
              src={buildGoogleEmbedUrl(roundCoord(parsedLat), roundCoord(parsedLng))}
              className={`w-full ${compact ? 'h-44' : 'h-52'} border-0`}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-mono text-[#C7CFDF]">
              Pin: {roundCoord(parsedLat)}, {roundCoord(parsedLng)}
            </span>
            <a
              href={buildGoogleDirectionsTestUrl(roundCoord(parsedLat), roundCoord(parsedLng))}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#E8C875] font-semibold hover:underline"
            >
              <Navigation className="w-3 h-3" />
              <span>Probar ruta en Google Maps</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <label
            className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
              verified
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-100'
                : 'bg-white/[0.04] border-amber-400/40 text-[#F1F5F9]'
            }`}
          >
            <input
              type="checkbox"
              checked={verified}
              onChange={e => onChange({ latitude, longitude, mapsUrl, verified: e.target.checked })}
              className="mt-0.5 accent-emerald-500 rounded shrink-0"
            />
            <span className="text-[11px] font-semibold leading-snug">
              Confirmo que el pin en el mapa corresponde exactamente a la entrada de mi local.
            </span>
          </label>
        </div>
      )}
    </div>
  )
}
