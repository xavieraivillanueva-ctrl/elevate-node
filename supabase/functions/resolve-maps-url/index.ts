import { serve } from "https://deno.land/std@0.168.0/http/server.ts"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const ALLOWED_HOSTNAMES = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'www.google.com',
  'google.com',
  'maps.google.com',
  'www.google.com.mx',
  'google.com.mx',
  'maps.apple.com',
])

const SHORT_HOSTNAMES = new Set(['maps.app.goo.gl', 'goo.gl'])

function isAllowedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().trim()
  if (!h) return false
  if (h === 'localhost' || /^(\d{1,3}\.){3}\d{1,3}$/.test(h) || h.includes(':')) return false
  return ALLOWED_HOSTNAMES.has(h)
}

function isValidCoordPair(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  )
}

interface ExtractedCoords {
  latitude: number
  longitude: number
  source: string
}

function extractCoordsFromString(raw: string): ExtractedCoords | null {
  if (!raw) return null
  let text = raw
  try {
    text = decodeURIComponent(raw)
  } catch {
    text = raw
  }

  // 1. Exact place pin in Google Maps (!3dLAT!4dLNG)
  const pinMatch = text.match(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/)
  if (pinMatch) {
    const lat = Number(pinMatch[1])
    const lng = Number(pinMatch[2])
    if (isValidCoordPair(lat, lng)) {
      return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)), source: 'google_pin_3d4d' }
    }
  }

  // 2. Explicit query parameters (q, query, ll, destination, daddr, center)
  const paramMatch = raw.match(/[?&](?:q|query|ll|destination|daddr|center)=(-?\d{1,3}(?:\.\d+)?)(?:,|%2C)\s*(-?\d{1,3}(?:\.\d+)?)/i)
  if (paramMatch) {
    const lat = Number(paramMatch[1])
    const lng = Number(paramMatch[2])
    if (isValidCoordPair(lat, lng)) {
      return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)), source: 'url_param' }
    }
  }

  // 3. Viewport coordinates (/@LAT,LNG)
  const atMatch = text.match(/\/@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/)
  if (atMatch) {
    const lat = Number(atMatch[1])
    const lng = Number(atMatch[2])
    if (isValidCoordPair(lat, lng)) {
      return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)), source: 'url_viewport' }
    }
  }

  return null
}

function extractCoordsFromHtml(html: string): ExtractedCoords | null {
  if (!html) return null
  const slice = html.slice(0, 150_000)

  const pinMatch = slice.match(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/)
  if (pinMatch) {
    const lat = Number(pinMatch[1])
    const lng = Number(pinMatch[2])
    if (isValidCoordPair(lat, lng)) {
      return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)), source: 'html_pin_3d4d' }
    }
  }

  const centerMatch = slice.match(/center=(-?\d{1,3}(?:\.\d+)?)(?:%2C|,)(-?\d{1,3}(?:\.\d+)?)/i)
  if (centerMatch) {
    const lat = Number(centerMatch[1])
    const lng = Number(centerMatch[2])
    if (isValidCoordPair(lat, lng)) {
      return { latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)), source: 'html_center' }
    }
  }

  return null
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const body = await req.json().catch(() => null)
    const rawUrl = String(body?.url ?? '').trim()

    if (!rawUrl) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Proporciona un enlace válido de Google Maps o Apple Maps.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    let parsed: URL
    try {
      parsed = new URL(rawUrl)
    } catch {
      return new Response(
        JSON.stringify({ ok: false, error: 'El enlace proporcionado no tiene un formato URL válido.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    if (parsed.protocol !== 'https:') {
      return new Response(
        JSON.stringify({ ok: false, error: 'Solo se permiten enlaces HTTPS de Google Maps o Apple Maps.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    if (!isAllowedHost(parsed.hostname)) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Dominio no permitido. Usa un enlace oficial de Google Maps o Apple Maps.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    // Try direct extraction first (unless it's a known shortener)
    if (!SHORT_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
      const direct = extractCoordsFromString(parsed.toString())
      if (direct) {
        return new Response(
          JSON.stringify({
            ok: true,
            resolvedUrl: parsed.toString(),
            latitude: direct.latitude,
            longitude: direct.longitude,
            source: direct.source,
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
        )
      }
    }

    // Follow redirects to resolve short links or fetch HTML metadata
    const res = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ElevateNodeLocationVerifier/1.0)',
        'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(8000),
    })

    let finalParsed: URL
    try {
      finalParsed = new URL(res.url || parsed.toString())
    } catch {
      return new Response(
        JSON.stringify({ ok: false, error: 'No se pudo validar la URL de destino.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    if (finalParsed.protocol !== 'https:' || !isAllowedHost(finalParsed.hostname)) {
      return new Response(
        JSON.stringify({ ok: false, error: 'La redirección no apunta a un dominio válido de Google o Apple Maps.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    const fromFinalUrl = extractCoordsFromString(finalParsed.toString())
    if (fromFinalUrl) {
      return new Response(
        JSON.stringify({
          ok: true,
          resolvedUrl: finalParsed.toString(),
          latitude: fromFinalUrl.latitude,
          longitude: fromFinalUrl.longitude,
          source: fromFinalUrl.source,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    const html = await res.text().catch(() => '')
    const fromHtml = extractCoordsFromHtml(html)
    if (fromHtml) {
      return new Response(
        JSON.stringify({
          ok: true,
          resolvedUrl: finalParsed.toString(),
          latitude: fromHtml.latitude,
          longitude: fromHtml.longitude,
          source: fromHtml.source,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      )
    }

    return new Response(
      JSON.stringify({
        ok: false,
        resolvedUrl: finalParsed.toString(),
        error: 'No pudimos extraer coordenadas exactas de ese enlace. Copia el enlace del pin en Google Maps o usa tu GPS.',
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? `No se pudo resolver el enlace: ${err.message}` : 'Error al resolver el enlace de mapas.',
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    )
  }
})
