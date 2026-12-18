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

function buildTextQuery(dest: MapDestination): string {
  const addr = (dest.address || '').trim()
  const city = (dest.city || '').trim()
  if (addr && city && !addr.toLowerCase().includes(city.toLowerCase())) {
    return `${addr}, ${city}`
  }
  return addr || city || (dest.name || '').trim()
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
  const hasCoords = isValidCoord(dest.latitude, dest.longitude)
  const textQuery = buildTextQuery(dest)

  if (!hasCoords && !textQuery && !dest.mapsUrl) return null

  const target = hasCoords ? `${dest.latitude},${dest.longitude}` : textQuery

  if (provider === 'apple') {
    if (target) {
      return `https://maps.apple.com/?daddr=${encodeURIComponent(target)}&dirflg=d`
    }
    return dest.mapsUrl || null
  }

  // Google Maps Universal Directions Link
  if (target) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target)}&travelmode=driving`
  }
  return dest.mapsUrl || null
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
