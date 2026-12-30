export interface ParsedLocationResult {
  latitude?: number
  longitude?: number
  mapsUrl?: string
  needsRemoteResolve?: boolean
  source?: 'coords' | 'google_pin_3d4d' | 'url_param' | 'url_viewport'
  error?: string
}

const MAPS_SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl'])
const MAPS_ALLOWED_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'www.google.com.mx',
  'google.com.mx',
  'maps.apple.com',
])

export function isValidCoords(lat?: number | null, lng?: number | null): boolean {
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

export function roundCoord(val: number): number {
  return Number(val.toFixed(6))
}

export function parseLocationInput(raw: string): ParsedLocationResult {
  const input = (raw || '').trim()
  if (!input) {
    return { error: 'Pega un enlace de Google Maps o coordenadas (lat, lng).' }
  }

  // 1. Direct coordinates: "25.712997, -100.374620"
  const directMatch = input.match(/^(-?\d{1,3}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/)
  if (directMatch) {
    const lat = Number(directMatch[1])
    const lng = Number(directMatch[2])
    if (isValidCoords(lat, lng)) {
      const rLat = roundCoord(lat)
      const rLng = roundCoord(lng)
      return {
        latitude: rLat,
        longitude: rLng,
        mapsUrl: `https://www.google.com/maps/search/?api=1&query=${rLat},${rLng}`,
        source: 'coords',
      }
    }
    return { error: 'Las coordenadas están fuera de rango válido.' }
  }

  // 2. URL parsing
  let parsed: URL
  try {
    parsed = new URL(input)
  } catch {
    return { error: 'Pega un enlace completo (https://...) de Google Maps o coordenadas "lat, lng".' }
  }

  const host = parsed.hostname.toLowerCase()
  if (!MAPS_ALLOWED_HOSTS.has(host)) {
    return { error: 'Usa un enlace oficial de Google Maps o Apple Maps.' }
  }

  if (MAPS_SHORT_HOSTS.has(host)) {
    return { needsRemoteResolve: true, mapsUrl: parsed.toString() }
  }

  let decoded = input
  try {
    decoded = decodeURIComponent(input)
  } catch {
    decoded = input
  }

  // Priority A: Exact place pin (!3dLAT!4dLNG)
  const pinMatch = decoded.match(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/)
  if (pinMatch) {
    const lat = Number(pinMatch[1])
    const lng = Number(pinMatch[2])
    if (isValidCoords(lat, lng)) {
      return {
        latitude: roundCoord(lat),
        longitude: roundCoord(lng),
        mapsUrl: parsed.toString(),
        source: 'google_pin_3d4d',
      }
    }
  }

  // Priority B: Query params (q, query, ll, destination, daddr, center)
  const paramMatch = input.match(/[?&](?:q|query|ll|destination|daddr|center)=(-?\d{1,3}(?:\.\d+)?)(?:,|%2C)\s*(-?\d{1,3}(?:\.\d+)?)/i)
  if (paramMatch) {
    const lat = Number(paramMatch[1])
    const lng = Number(paramMatch[2])
    if (isValidCoords(lat, lng)) {
      return {
        latitude: roundCoord(lat),
        longitude: roundCoord(lng),
        mapsUrl: parsed.toString(),
        source: 'url_param',
      }
    }
  }

  // Priority C: Viewport /@LAT,LNG
  const atMatch = decoded.match(/\/@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/)
  if (atMatch) {
    const lat = Number(atMatch[1])
    const lng = Number(atMatch[2])
    if (isValidCoords(lat, lng)) {
      return {
        latitude: roundCoord(lat),
        longitude: roundCoord(lng),
        mapsUrl: parsed.toString(),
        source: 'url_viewport',
      }
    }
  }

  // Fallback to remote resolve for full Google Maps links without visible coords
  return { needsRemoteResolve: true, mapsUrl: parsed.toString() }
}

export function buildGoogleEmbedUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat},${lng}&z=17&output=embed`
}

export function buildGoogleDirectionsTestUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`
}

export function buildGoogleSearchHelperUrl(name?: string, address?: string, city?: string): string {
  const parts = [(name || '').trim(), (address || '').trim(), (city || '').trim()].filter(Boolean)
  const q = parts.join(', ') || 'Monterrey, N.L.'
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
}

export interface GeocodeCandidate {
  address: string
  latitude: number
  longitude: number
  score: number
  addrType: string
  isExact: boolean
}

const EXACT_ADDR_TYPES = new Set(['PointAddress', 'StreetAddress', 'StreetAddressExt', 'POI'])
const ROAD_PREFIX_RE = /^(?:av\.?|avenida|calle|c\.|blvd\.?|bulevar|calz\.?|calzada|prol\.?|prolongación|carretera|carr\.?|paseo|circuito|priv\.?|privada)\b/i

function normalizeTextForGeo(raw: string): string {
  return (raw || '')
    .replace(/#/g, ' ')
    .replace(/(\d+)\s*[°º]/g, '$1')
    .replace(/\bcol\.?\s+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function stripDiacritics(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function extractCityTokens(city?: string): string[] {
  if (!city) return []
  const cleaned = stripDiacritics(city)
    .replace(/\bn\.?l\.?\b/g, 'nuevo leon')
    .replace(/\bcdmx\b/g, 'ciudad de mexico')
    .replace(/\bjal\.?\b/g, 'jalisco')
    .replace(/\bedomex\b/g, 'mexico')
  return cleaned
    .split(/[,\s]+/)
    .map(t => t.trim())
    .filter(t => t.length >= 4 && t !== 'mexico')
}

function buildSearchQueriesMX(address: string, city?: string): string[] {
  const normAddr = normalizeTextForGeo(address)
  const normCity = normalizeTextForGeo(city || '')
  const parts = normAddr.split(',').map(p => p.trim()).filter(Boolean)
  const queries: string[] = []

  // If the first part looks like a plaza/mall name and the second starts with a street prefix,
  // prioritize the street address directly so geocoders don't match another mall with a similar name.
  if (parts.length >= 2 && !ROAD_PREFIX_RE.test(parts[0]) && ROAD_PREFIX_RE.test(parts[1])) {
    const streetFirst = parts.slice(1).join(', ')
    queries.push([streetFirst, normCity && !stripDiacritics(streetFirst).includes(stripDiacritics(normCity.split(',')[0])) ? normCity : ''].filter(Boolean).join(', '))
  }

  // Full normalized address + city
  const full = [normAddr, normCity && !stripDiacritics(normAddr).includes(stripDiacritics(normCity.split(',')[0])) ? normCity : '']
    .filter(Boolean)
    .join(', ')
  if (full) queries.push(full)

  // Fallback without colonia (street segment containing number + city/state)
  const streetWithNumber = parts.find(p => /\d/.test(p) && ROAD_PREFIX_RE.test(p)) || parts.find(p => /\d/.test(p))
  if (streetWithNumber && normCity) {
    queries.push(`${streetWithNumber}, ${normCity}`)
  }

  return Array.from(new Set(queries.filter(q => q.length >= 4)))
}

async function fetchArcgisCandidates(singleLine: string): Promise<Array<{
  address: string
  latitude: number
  longitude: number
  score: number
  addrType: string
  city: string
  region: string
}>> {
  const url =
    'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates' +
    `?f=json&countryCode=MEX&maxLocations=5&outFields=Match_addr,Addr_type,City,Region,Postal&SingleLine=${encodeURIComponent(singleLine)}`
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) return []
  const data = (await res.json().catch(() => null)) as {
    candidates?: Array<{
      address?: string
      score?: number
      location?: { x?: number; y?: number }
      attributes?: { Match_addr?: string; Addr_type?: string; City?: string; Region?: string }
    }>
  } | null
  if (!Array.isArray(data?.candidates)) return []

  const out: Array<{
    address: string
    latitude: number
    longitude: number
    score: number
    addrType: string
    city: string
    region: string
  }> = []

  for (const c of data.candidates) {
    const lat = Number(c.location?.y)
    const lng = Number(c.location?.x)
    if (!isValidCoords(lat, lng)) continue
    out.push({
      address: String(c.attributes?.Match_addr || c.address || '').trim(),
      latitude: roundCoord(lat),
      longitude: roundCoord(lng),
      score: Number(c.score ?? 0),
      addrType: String(c.attributes?.Addr_type || ''),
      city: String(c.attributes?.City || ''),
      region: String(c.attributes?.Region || ''),
    })
  }
  return out
}

export async function geocodeAddressMX(address: string, city?: string): Promise<GeocodeCandidate[]> {
  const queries = buildSearchQueriesMX(address, city)
  if (queries.length === 0) return []

  const cityTokens = extractCityTokens(city || address)
  const matchesTargetCity = (item: { address: string; city: string; region: string }) => {
    if (cityTokens.length === 0) return true
    const hay = stripDiacritics(`${item.address} ${item.city} ${item.region}`)
    return cityTokens.some(tok => hay.includes(tok))
  }

  const collected: Array<{
    address: string
    latitude: number
    longitude: number
    score: number
    addrType: string
    cityMatch: boolean
    isExact: boolean
  }> = []

  for (let i = 0; i < queries.length; i++) {
    const batch = await fetchArcgisCandidates(queries[i]).catch(() => [])
    for (const item of batch) {
      collected.push({
        address: item.address,
        latitude: item.latitude,
        longitude: item.longitude,
        score: item.score,
        addrType: item.addrType,
        cityMatch: matchesTargetCity(item),
        isExact: EXACT_ADDR_TYPES.has(item.addrType),
      })
    }
    // Stop early if we already found a high-confidence exact address in the target city
    if (collected.some(c => c.cityMatch && c.isExact && c.score >= 95)) {
      break
    }
  }

  // Sort: target city first, then exact address types, then score descending
  collected.sort((a, b) => {
    if (a.cityMatch !== b.cityMatch) return a.cityMatch ? -1 : 1
    if (a.isExact !== b.isExact) return a.isExact ? -1 : 1
    return b.score - a.score
  })

  // Deduplicate nearby coordinates (rounded to 4 decimals ~11m)
  const seen = new Set<string>()
  const result: GeocodeCandidate[] = []
  for (const item of collected) {
    const key = `${item.latitude.toFixed(4)},${item.longitude.toFixed(4)}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({
      address: item.address,
      latitude: item.latitude,
      longitude: item.longitude,
      score: item.score,
      addrType: item.addrType,
      isExact: item.isExact,
    })
    if (result.length >= 5) break
  }

  return result
}
