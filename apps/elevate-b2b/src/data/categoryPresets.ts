import { VERTICAL_PERSONALITIES, type VerticalPersonality } from './verticalPersonalities'
import type { CategoryIconKey } from '../types'

export interface CategoryPreset {
  id: string
  label: string
  iconKey: CategoryIconKey
  primaryColor: string
  accentColor: string
  defaultCtaText: string
  defaultBanners: Array<{ title: string; subtitle: string; tag: string; price?: string; bgStyle: 'gold' | 'navy' | 'teal' }>
}

function buildPreset(p: VerticalPersonality): CategoryPreset {
  return {
    id: p.id,
    label: p.label,
    iconKey: p.iconKey,
    primaryColor: p.primaryColor,
    accentColor: p.accentColor,
    defaultCtaText: p.defaultCtaText,
    defaultBanners: [
      {
        title: 'Primera visita',
        subtitle: `${p.description}`,
        tag: 'Destacado',
        bgStyle: 'gold',
      },
      {
        title: 'Reserva tu horario en línea',
        subtitle: `Atención personalizada en nuestro ${p.venueNoun}`,
        tag: 'Disponible hoy',
        bgStyle: 'navy',
      },
    ],
  }
}

export const CATEGORY_PRESETS: Record<string, CategoryPreset> = Object.fromEntries(
  Object.values(VERTICAL_PERSONALITIES).map(p => [p.id, buildPreset(p)])
)
