export type MapProvider = 'google' | 'apple'

export interface MapDestination {
  name?: string | null
  address?: string | null
  city?: string | null
  latitude?: number | null
  longitude?: number | null
  mapsUrl?: string | null
}

const PREF_KEY = 'elevate_preferred_map_provider'

function isValidCoord(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  )
}

export function extractCoordsFromMapsUrl(url?: string | null): { lat: number; lng: number } | null {
  if (!url || typeof url !== 'string') return null
  const raw = url.trim()
  if (!raw) return null

  let decoded = raw
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    decoded = raw
  }

  // 1. Exact place pin in Google Maps (!3dLAT!4dLNG)
  const pinMatch = decoded.match(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/)
  if (pinMatch) {
    const lat = Number(pinMatch[1])
    const lng = Number(pinMatch[2])
    if (isValidCoord(lat, lng)) return { lat, lng }
  }

  // 2. Explicit query parameters (q, query, ll, destination, daddr, center)
  const paramMatch = raw.match(/[?&](?:q|query|ll|destination|daddr|center)=(-?\d{1,3}(?:\.\d+)?)(?:,|%2C)\s*(-?\d{1,3}(?:\.\d+)?)/i)
  if (paramMatch) {
    const lat = Number(paramMatch[1])
    const lng = Number(paramMatch[2])
    if (isValidCoord(lat, lng)) return { lat, lng }
  }

  // 3. Viewport coordinates (/@LAT,LNG)
  const atMatch = decoded.match(/\/@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/)
  if (atMatch) {
    const lat = Number(atMatch[1])
    const lng = Number(atMatch[2])
    if (isValidCoord(lat, lng)) return { lat, lng }
  }

  return null
}

function buildTextQuery(dest: MapDestination): string {
  const name = (dest.name || '').trim()
  const addr = (dest.address || '').trim()
  const city = (dest.city || '').trim()
  const parts: string[] = []
  if (name && !addr.toLowerCase().includes(name.toLowerCase())) {
    parts.push(name)
  }
  if (addr) parts.push(addr)
  if (city && !addr.toLowerCase().includes(city.toLowerCase())) {
    parts.push(city)
  }
  return parts.join(', ').trim()
}

export function isAppleDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  const platform = navigator.platform || ''
  return /iPhone|iPad|iPod|Macintosh/i.test(ua) || /iPhone|iPad|iPod|Mac/i.test(platform)
}

export function getPreferredMapProvider(): MapProvider | null {
  try {
    const val = localStorage.getItem(PREF_KEY)
    if (val === 'google' || val === 'apple') return val
  } catch {
    // ignore storage errors
  }
  return null
}

export function setPreferredMapProvider(provider: MapProvider | null): void {
  try {
    if (provider === null) {
      localStorage.removeItem(PREF_KEY)
    } else {
      localStorage.setItem(PREF_KEY, provider)
    }
  } catch {
    // ignore storage errors
  }
}

export function buildDirectionsUrl(
  dest: MapDestination,
  provider: MapProvider = 'google'
): string | null {
  const directCoords = isValidCoord(dest.latitude, dest.longitude)
    ? { lat: dest.latitude as number, lng: dest.longitude as number }
    : null
  const urlCoords = directCoords ? null : extractCoordsFromMapsUrl(dest.mapsUrl)
  const coords = directCoords || urlCoords
  const textQuery = buildTextQuery(dest)
  const safeMapsUrl = dest.mapsUrl && /^https?:\/\//i.test(dest.mapsUrl.trim()) ? dest.mapsUrl.trim() : null

  if (!coords && !textQuery && !safeMapsUrl) return null

  if (coords) {
    if (provider === 'apple') {
      const qParam = dest.name?.trim() ? `&q=${encodeURIComponent(dest.name.trim())}` : ''
      return `https://maps.apple.com/?daddr=${coords.lat},${coords.lng}${qParam}&dirflg=d`
    }
    return `https://www.google.com/maps/dir/?api=1&destination=${coords.lat},${coords.lng}&travelmode=driving`
  }

  // If no coordinates are available yet, preserve explicit mapsUrl for Google Maps
  if (safeMapsUrl && provider === 'google') {
    return safeMapsUrl
  }

  if (provider === 'apple') {
    if (textQuery) {
      return `https://maps.apple.com/?daddr=${encodeURIComponent(textQuery)}&dirflg=d`
    }
    return safeMapsUrl
  }

  if (textQuery) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(textQuery)}&travelmode=driving`
  }
  return safeMapsUrl
}

export function openDirections(
  dest: MapDestination,
  provider: MapProvider = 'google'
): boolean {
  const url = buildDirectionsUrl(dest, provider)
  if (!url) return false
  window.open(url, '_blank', 'noopener,noreferrer')
  return true
}

export function hasNavigableLocation(dest: MapDestination): boolean {
  return Boolean(isValidCoord(dest.latitude, dest.longitude) || buildTextQuery(dest) || dest.mapsUrl)
}
