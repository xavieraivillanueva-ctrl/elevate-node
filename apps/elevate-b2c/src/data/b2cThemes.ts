export type B2CThemeId =
  | 'alabaster-studio'
  | 'porcelain-mint'
  | 'obsidian-gold'
  | 'antigravity-cobalt'
  | 'emerald-noir'
  | 'velvet-amethyst'
  | 'crimson-velvet'
  | 'champagne-rose'
  | 'nordic-slate'
  | 'copper-espresso'

export interface B2CThemePreset {
  id: B2CThemeId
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

export const DEFAULT_B2C_THEME: B2CThemeId = 'alabaster-studio'
export const B2C_THEME_STORAGE_KEY = 'elevate_b2c_theme'
export const B2C_THEME_STORAGE_PREFIX = 'elevate_b2c_theme_user_'
export const B2C_ACTIVE_USER_THEME_KEY = 'elevate_b2c_theme_active_user'

export const B2C_THEMES: B2CThemePreset[] = [
  {
    id: 'alabaster-studio',
    name: 'Alabaster Studio',
    mode: 'light',
    preview: { bg: '#F3F5F9', card: '#FFFFFF', accent: '#B8860B', accentHi: '#D4A12D', text: '#0F172A' },
  },
  {
    id: 'porcelain-mint',
    name: 'Porcelain Mint',
    mode: 'light',
    preview: { bg: '#F1F7F6', card: '#FFFFFF', accent: '#0D9488', accentHi: '#0F766E', text: '#0F172A' },
  },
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
]

const VALID_THEME_IDS = new Set<string>(B2C_THEMES.map(t => t.id))

export function isValidB2CTheme(value?: string | null): value is B2CThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value)
}

export function getB2CThemePreset(themeId: B2CThemeId): B2CThemePreset {
  return B2C_THEMES.find(t => t.id === themeId) || B2C_THEMES[0]
}

export function getStoredB2CTheme(userId?: string | null): B2CThemeId {
  if (typeof window === 'undefined') return DEFAULT_B2C_THEME
  try {
    const cleanScope = typeof userId === 'string' ? userId.trim() : ''
    if (cleanScope) {
      const scoped = window.localStorage.getItem(`${B2C_THEME_STORAGE_PREFIX}${cleanScope}`)
      return isValidB2CTheme(scoped) ? scoped : DEFAULT_B2C_THEME
    }
    const activeUserId = window.localStorage.getItem(B2C_ACTIVE_USER_THEME_KEY)
    if (activeUserId) {
      const scoped = window.localStorage.getItem(`${B2C_THEME_STORAGE_PREFIX}${activeUserId}`)
      return isValidB2CTheme(scoped) ? scoped : DEFAULT_B2C_THEME
    }
    return DEFAULT_B2C_THEME
  } catch {
    return DEFAULT_B2C_THEME
  }
}

export function applyB2CTheme(
  themeId: B2CThemeId,
  options: boolean | { persistLocal?: boolean; userId?: string | null } = true,
): void {
  const safeTheme = isValidB2CTheme(themeId) ? themeId : DEFAULT_B2C_THEME
  const preset = getB2CThemePreset(safeTheme)
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-b2c-theme', safeTheme)
    document.documentElement.setAttribute('data-b2c-mode', preset.mode)
    document.documentElement.style.colorScheme = preset.mode
  }
  const persistLocal = typeof options === 'boolean' ? options : Boolean(options?.persistLocal)
  const userId = typeof options === 'object' ? (options?.userId || '').trim() : ''
  if (persistLocal && userId && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${B2C_THEME_STORAGE_PREFIX}${userId}`, safeTheme)
      window.localStorage.setItem(B2C_ACTIVE_USER_THEME_KEY, userId)
      window.localStorage.removeItem(B2C_THEME_STORAGE_KEY)
    } catch {
      // Ignore storage restrictions
    }
  }
}

export function resetB2CThemeForGuest(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(B2C_ACTIVE_USER_THEME_KEY)
      window.localStorage.removeItem(B2C_THEME_STORAGE_KEY)
    } catch {
      // ignore
    }
  }
  applyB2CTheme(getStoredB2CTheme('guest'), false)
}
