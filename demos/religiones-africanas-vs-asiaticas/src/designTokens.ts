import { loadFont as loadJakarta } from '@remotion/google-fonts/PlusJakartaSans';
import { loadFont as loadMono } from '@remotion/google-fonts/JetBrainsMono';

export const jakarta = loadJakarta('normal', {
  weights: ['400', '500', '600', '700', '800'],
  subsets: ['latin', 'latin-ext'],
});

export const mono = loadMono('normal', {
  weights: ['400', '500', '600', '700'],
  subsets: ['latin', 'latin-ext'],
});

export const COLORS = {
  bg: '#08080A',
  cardBg: '#111114',
  cardBgActive: '#171312',
  cardBgActiveJade: '#0F1616',
  cardBorder: 'rgba(255,255,255,0.09)',
  cardBorderSoft: 'rgba(255,255,255,0.05)',
  accent: '#FF4D1C',        // Vermilion orange (InzideTech / Africa)
  accentSolid: '#E84314',   // Full-bleed chapter divider orange
  accentGlow: 'rgba(255,77,28,0.22)',
  accentSecondary: '#2DD4BF', // Luminous jade (Asia)
  accentSecondaryGlow: 'rgba(45,212,191,0.20)',
  ink: '#F8FAFC',
  inkMuted: 'rgba(248,250,252,0.62)',
  inkDim: 'rgba(248,250,252,0.24)',
  inkSubtle: 'rgba(248,250,252,0.42)',
};

export const FONT_DISPLAY = jakarta.fontFamily;
export const FONT_MONO = mono.fontFamily;

/** Deterministic pseudo-random in [0, 1) from integer seed — zero Math.random(). */
export function seeded01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}
