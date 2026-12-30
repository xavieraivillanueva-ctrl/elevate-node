export type B2BThemeId =
  | 'obsidian-gold'
  | 'antigravity-cobalt'
  | 'emerald-noir'
  | 'velvet-amethyst'
  | 'alabaster-studio'
  | 'crimson-velvet'
  | 'champagne-rose'
  | 'nordic-slate'
  | 'copper-espresso'
  | 'porcelain-mint'

export interface B2BThemePreset {
  id: B2BThemeId
  name: string
  mode: 'dark' | 'light'
  preview: {
    bg: string
    card: string
    accent: string
    accentHi: string
    text: string
  }
}

export const DEFAULT_B2B_THEME: B2BThemeId = 'obsidian-gold'
export const B2B_THEME_STORAGE_KEY = 'elevate_b2b_theme'
export const B2B_THEME_STORAGE_PREFIX = 'elevate_b2b_theme_biz_'
export const B2B_ACTIVE_BIZ_THEME_KEY = 'elevate_b2b_theme_active_biz'

export const B2B_THEMES: B2BThemePreset[] = [
  {
    id: 'obsidian-gold',
    name: 'Obsidian Gold',
    mode: 'dark',
    preview: { bg: '#0B0C10', card: '#161922', accent: '#D8B25A', accentHi: '#E8C875', text: '#F1F5F9' },
  },
  {
    id: 'antigravity-cobalt',
    name: 'Antigravity Cobalt',
    mode: 'dark',
    preview: { bg: '#060A14', card: '#0D1526', accent: '#38BDF8', accentHi: '#7DD3FC', text: '#F0F9FF' },
  },
  {
    id: 'emerald-noir',
    name: 'Emerald Private',
    mode: 'dark',
    preview: { bg: '#06110E', card: '#0C1C17', accent: '#10B981', accentHi: '#34D399', text: '#ECFDF5' },
  },
  {
    id: 'velvet-amethyst',
    name: 'Velvet Amethyst',
    mode: 'dark',
    preview: { bg: '#0D0916', card: '#161026', accent: '#C084FC', accentHi: '#E879F9', text: '#FAF5FF' },
  },
  {
    id: 'alabaster-studio',
    name: 'Alabaster Studio',
    mode: 'light',
    preview: { bg: '#F3F5F9', card: '#FFFFFF', accent: '#B8860B', accentHi: '#D4A12D', text: '#0F172A' },
  },
  {
    id: 'crimson-velvet',
    name: 'Crimson Velvet',
    mode: 'dark',
    preview: { bg: '#12070B', card: '#1E0E14', accent: '#F43F5E', accentHi: '#FB7185', text: '#FFF1F2' },
  },
  {
    id: 'champagne-rose',
    name: 'Champagne Rose',
    mode: 'dark',
    preview: { bg: '#130D10', card: '#1F161B', accent: '#F2A6B3', accentHi: '#F9C9D2', text: '#FDF2F4' },
  },
  {
    id: 'nordic-slate',
    name: 'Nordic Slate',
    mode: 'dark',
    preview: { bg: '#0C1118', card: '#141C27', accent: '#94A3B8', accentHi: '#CBD5E1', text: '#F1F5F9' },
  },
  {
    id: 'copper-espresso',
    name: 'Copper Espresso',
    mode: 'dark',
    preview: { bg: '#120D0A', card: '#1D1510', accent: '#E08E55', accentHi: '#F2B180', text: '#FDF4ED' },
  },
  {
    id: 'porcelain-mint',
    name: 'Porcelain Mint',
    mode: 'light',
    preview: { bg: '#F1F7F6', card: '#FFFFFF', accent: '#0D9488', accentHi: '#0F766E', text: '#0F172A' },
  },
]

const VALID_THEME_IDS = new Set<string>(B2B_THEMES.map(t => t.id))

export function isValidB2BTheme(value?: string | null): value is B2BThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value)
}

export function getB2BThemePreset(themeId: B2BThemeId): B2BThemePreset {
  return B2B_THEMES.find(t => t.id === themeId) || B2B_THEMES[0]
}

export function getStoredB2BTheme(businessId?: string | null): B2BThemeId {
  if (typeof window === 'undefined') return DEFAULT_B2B_THEME
  try {
    const cleanScope = typeof businessId === 'string' ? businessId.trim() : ''
    if (cleanScope) {
      const scoped = window.localStorage.getItem(`${B2B_THEME_STORAGE_PREFIX}${cleanScope}`)
      return isValidB2BTheme(scoped) ? scoped : DEFAULT_B2B_THEME
    }
    const activeBizId = window.localStorage.getItem(B2B_ACTIVE_BIZ_THEME_KEY)
    if (activeBizId) {
      const scoped = window.localStorage.getItem(`${B2B_THEME_STORAGE_PREFIX}${activeBizId}`)
      return isValidB2BTheme(scoped) ? scoped : DEFAULT_B2B_THEME
    }
    return DEFAULT_B2B_THEME
  } catch {
    return DEFAULT_B2B_THEME
  }
}

export function applyB2BTheme(
  themeId: B2BThemeId,
  options: boolean | { persistLocal?: boolean; businessId?: string | null } = true,
): void {
  const safeTheme = isValidB2BTheme(themeId) ? themeId : DEFAULT_B2B_THEME
  const preset = getB2BThemePreset(safeTheme)
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-b2b-theme', safeTheme)
    document.documentElement.style.colorScheme = preset.mode
  }
  const persistLocal = typeof options === 'boolean' ? options : Boolean(options?.persistLocal)
  const businessId = typeof options === 'object' ? (options?.businessId || '').trim() : ''
  if (persistLocal && businessId && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${B2B_THEME_STORAGE_PREFIX}${businessId}`, safeTheme)
      window.localStorage.setItem(B2B_ACTIVE_BIZ_THEME_KEY, businessId)
      window.localStorage.removeItem(B2B_THEME_STORAGE_KEY)
    } catch {
      // Ignore storage quota or private mode restrictions
    }
  }
}

export function resetB2BThemeForLoggedOut(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(B2B_ACTIVE_BIZ_THEME_KEY)
      window.localStorage.removeItem(B2B_THEME_STORAGE_KEY)
    } catch {
      // ignore
    }
  }
  applyB2BTheme(DEFAULT_B2B_THEME, false)
}
