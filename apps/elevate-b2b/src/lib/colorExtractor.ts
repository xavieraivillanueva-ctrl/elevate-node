/**
 * Extrae una paleta sugerida de color principal y secundario a partir de una imagen
 * (File local o URL pública) usando un canvas fuera de pantalla en el navegador.
 */
export interface ExtractedPalette {
  primaryColor: string
  accentColor: string
  swatches: string[]
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)))
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map(v => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  )
}

function colorSaturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === 0) return 0
  return (max - min) / max
}

function colorLuminance(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

function colorDistance(a: [number, number, number], b: [number, number, number]): number {
  return Math.sqrt(
    Math.pow(a[0] - b[0], 2) +
    Math.pow(a[1] - b[1], 2) +
    Math.pow(a[2] - b[2], 2)
  )
}

function sampleImageColors(img: HTMLImageElement): ExtractedPalette | null {
  const canvas = document.createElement('canvas')
  const size = 64
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  ctx.drawImage(img, 0, 0, size, size)
  let imageData: ImageData
  try {
    imageData = ctx.getImageData(0, 0, size, size)
  } catch {
    // Tainted canvas (CORS blocked)
    return null
  }

  const data = imageData.data
  const buckets = new Map<string, { sumR: number; sumG: number; sumB: number; count: number }>()

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    if (a < 180) continue // Ignorar píxeles transparentes
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const lum = colorLuminance(r, g, b)
    // Ignorar blancos puros de fondo
    if (lum > 0.94) continue

    const br = Math.round(r / 24) * 24
    const bg = Math.round(g / 24) * 24
    const bb = Math.round(b / 24) * 24
    const key = `${br},${bg},${bb}`
    const prev = buckets.get(key)
    if (prev) {
      prev.sumR += r
      prev.sumG += g
      prev.sumB += b
      prev.count += 1
    } else {
      buckets.set(key, { sumR: r, sumG: g, sumB: b, count: 1 })
    }
  }

  if (buckets.size === 0) return null

  const sorted = Array.from(buckets.values())
    .map(b => ({
      rgb: [b.sumR / b.count, b.sumG / b.count, b.sumB / b.count] as [number, number, number],
      count: b.count,
      sat: colorSaturation(b.sumR / b.count, b.sumG / b.count, b.sumB / b.count),
      lum: colorLuminance(b.sumR / b.count, b.sumG / b.count, b.sumB / b.count),
    }))
    .sort((a, b) => b.count - a.count)

  const distinct: typeof sorted = []
  for (const item of sorted) {
    if (distinct.every(d => colorDistance(d.rgb, item.rgb) > 48)) {
      distinct.push(item)
    }
    if (distinct.length >= 6) break
  }

  if (distinct.length === 0) return null

  // Primario: priorizamos un tono oscuro/elegante o el más dominante
  const darkCandidate = distinct.find(d => d.lum < 0.42 && d.count >= sorted[0].count * 0.15)
  const primary = darkCandidate || distinct[0]

  // Secundario/acento: el color distinto más vibrante/saturado
  const accentCandidates = distinct.filter(d => colorDistance(d.rgb, primary.rgb) > 55)
  accentCandidates.sort((a, b) => (b.sat * 2 + (b.lum > 0.35 && b.lum < 0.85 ? 0.5 : 0)) - (a.sat * 2 + (a.lum > 0.35 && a.lum < 0.85 ? 0.5 : 0)))

  const accent = accentCandidates[0] || distinct[1] || primary
  const primaryHex = rgbToHex(primary.rgb[0], primary.rgb[1], primary.rgb[2])
  const accentHex = accent === primary
    ? (primary.lum < 0.5 ? '#D8B25A' : '#0A1628')
    : rgbToHex(accent.rgb[0], accent.rgb[1], accent.rgb[2])

  const swatches = distinct.slice(0, 5).map(d => rgbToHex(d.rgb[0], d.rgb[1], d.rgb[2]))
  return { primaryColor: primaryHex, accentColor: accentHex, swatches }
}

export function extractPaletteFromFile(file: File): Promise<ExtractedPalette | null> {
  return new Promise(resolve => {
    if (!file.type.startsWith('image/')) {
      resolve(null)
      return
    }
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      try {
        resolve(sampleImageColors(img))
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(null)
    }
    img.src = url
  })
}

export function extractPaletteFromUrl(imageUrl: string): Promise<ExtractedPalette | null> {
  return new Promise(resolve => {
    if (!imageUrl) {
      resolve(null)
      return
    }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      resolve(sampleImageColors(img))
    }
    img.onerror = () => resolve(null)
    img.src = imageUrl
  })
}
