export type B2BThemeId =
  | 'obsidian-gold'
  | 'antigravity-cobalt'
  | 'emerald-noir'
  | 'velvet-amethyst'
  | 'alabaster-studio'

export interface B2BThemePreset {
  id: B2BThemeId
  name: string
  badge: string
  mode: 'dark' | 'light'
  tagline: string
  preview: {
    bg: string
    sidebar: string
    card: string
    border: string
    accent: string
    accentHi: string
    text: string
    muted: string
  }
}

export const DEFAULT_B2B_THEME: B2BThemeId = 'obsidian-gold'
export const B2B_THEME_STORAGE_KEY = 'elevate_b2b_theme'

export const B2B_THEMES: B2BThemePreset[] = [
  {
    id: 'obsidian-gold',
    name: 'Obsidian Gold',
    badge: 'Oscuro · Clásico Elevate',
    mode: 'dark',
    tagline: 'Obsidiana profunda y oro Elevate de alta precisión.',
    preview: {
      bg: '#0B0C10',
      sidebar: '#0F1117',
      card: '#161922',
      border: '#222631',
      accent: '#D8B25A',
      accentHi: '#E8C875',
      text: '#F1F5F9',
      muted: '#8B93A7',
    },
  },
  {
    id: 'antigravity-cobalt',
    name: 'Antigravity Cobalt',
    badge: 'Oscuro · Estilo Antigravity',
    mode: 'dark',
    tagline: 'Estética espacial oscura con acentos cian eléctricos.',
    preview: {
      bg: '#060A14',
      sidebar: '#080E1C',
      card: '#0D1526',
      border: '#1B2A47',
      accent: '#38BDF8',
      accentHi: '#7DD3FC',
      text: '#F0F9FF',
      muted: '#869BB8',
    },
  },
  {
    id: 'emerald-noir',
    name: 'Emerald Private',
    badge: 'Oscuro · Banca Privada',
    mode: 'dark',
    tagline: 'Elegancia ejecutiva en ónix profundo y esmeralda.',
    preview: {
      bg: '#06110E',
      sidebar: '#081612',
      card: '#0C1C17',
      border: '#1B362C',
      accent: '#10B981',
      accentHi: '#34D399',
      text: '#ECFDF5',
      muted: '#7CA395',
    },
  },
  {
    id: 'velvet-amethyst',
    name: 'Velvet Amethyst',
    badge: 'Oscuro · Atelier Editorial',
    mode: 'dark',
    tagline: 'Sofisticación nocturna con reflejos amatista y violeta.',
    preview: {
      bg: '#0D0916',
      sidebar: '#110C1D',
      card: '#161026',
      border: '#2D2147',
      accent: '#C084FC',
      accentHi: '#E879F9',
      text: '#FAF5FF',
      muted: '#9D8EB8',
    },
  },
  {
    id: 'alabaster-studio',
    name: 'Alabaster Studio',
    badge: 'Claro · Editorial Día',
    mode: 'light',
    tagline: 'Claridad de estudio diurno con alto contraste y tarjetas cristal.',
    preview: {
      bg: '#F3F5F9',
      sidebar: '#EAEFF6',
      card: '#FFFFFF',
      border: '#D5DCE6',
      accent: '#B8860B',
      accentHi: '#D4A12D',
      text: '#0F172A',
      muted: '#475569',
    },
  },
]

const VALID_THEME_IDS = new Set<string>(B2B_THEMES.map(t => t.id))

export function isValidB2BTheme(value?: string | null): value is B2BThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value)
}

export function getB2BThemePreset(themeId: B2BThemeId): B2BThemePreset {
  return B2B_THEMES.find(t => t.id === themeId) || B2B_THEMES[0]
}

export function getStoredB2BTheme(): B2BThemeId {
  if (typeof window === 'undefined') return DEFAULT_B2B_THEME
  try {
    const raw = window.localStorage.getItem(B2B_THEME_STORAGE_KEY)
    return isValidB2BTheme(raw) ? raw : DEFAULT_B2B_THEME
  } catch {
    return DEFAULT_B2B_THEME
  }
}

export function applyB2BTheme(themeId: B2BThemeId, persistLocal = true): void {
  const safeTheme = isValidB2BTheme(themeId) ? themeId : DEFAULT_B2B_THEME
  const preset = getB2BThemePreset(safeTheme)
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-b2b-theme', safeTheme)
    document.documentElement.style.colorScheme = preset.mode
  }
  if (persistLocal && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(B2B_THEME_STORAGE_KEY, safeTheme)
    } catch {
      // Ignore storage quota or private mode restrictions
    }
  }
}
