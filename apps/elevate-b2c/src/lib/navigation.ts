export interface MapDestination {
  name?: string | null
  address?: string | null
  city?: string | null
  latitude?: number | null
  longitude?: number | null
  mapsUrl?: string | null
}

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
  return [dest.address, dest.city].filter(Boolean).join(', ').trim() || dest.name || ''
}

export function buildDirectionsUrl(
  dest: MapDestination,
  provider: 'google' | 'waze' | 'apple' = 'google'
): string | null {
  const hasCoords = isValidCoord(dest.latitude, dest.longitude)
  const textQuery = buildTextQuery(dest)

  if (!hasCoords && !textQuery && !dest.mapsUrl) return null

  if (provider === 'waze') {
    if (hasCoords) {
      return `https://waze.com/ul?ll=${encodeURIComponent(`${dest.latitude},${dest.longitude}`)}&navigate=yes`
    }
    if (textQuery) {
      return `https://waze.com/ul?q=${encodeURIComponent(textQuery)}&navigate=yes`
    }
    return dest.mapsUrl || null
  }

  if (provider === 'apple') {
    if (hasCoords) {
      return `https://maps.apple.com/?daddr=${encodeURIComponent(`${dest.latitude},${dest.longitude}`)}&dirflg=d`
    }
    if (textQuery) {
      return `https://maps.apple.com/?daddr=${encodeURIComponent(textQuery)}&dirflg=d`
    }
    return dest.mapsUrl || null
  }

  // Google Maps Universal Directions Link
  if (hasCoords) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${dest.latitude},${dest.longitude}`)}&travelmode=driving`
  }
  if (textQuery) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(textQuery)}&travelmode=driving`
  }
  return dest.mapsUrl || null
}

export function openDirections(
  dest: MapDestination,
  provider: 'google' | 'waze' | 'apple' = 'google'
): boolean {
  const url = buildDirectionsUrl(dest, provider)
  if (!url) return false
  window.open(url, '_blank', 'noopener,noreferrer')
  return true
}

export function hasNavigableLocation(dest: MapDestination): boolean {
  return Boolean(isValidCoord(dest.latitude, dest.longitude) || buildTextQuery(dest) || dest.mapsUrl)
}
