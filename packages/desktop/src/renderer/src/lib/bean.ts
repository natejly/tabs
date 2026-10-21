/** Bean-rower blade colors, derived from the agent id (ported from docs/branding/boathouse-avatars.html). */
export const COLORS = { navy: '#14274E', cardinal: '#B3202A', green: '#1F5A3A', sky: '#7FB7E0', gold: '#E2B33C', pink: '#F08BB0', black: '#16181B', white: '#F4F4EF', purple: '#5B2C83' } as const
export type BladeColor = keyof typeof COLORS
export const PATTERNS = ['plain', 'tipped', 'hooped', 'double-hooped', 'striped', 'chevron', 'halves', 'quarters', 'spots'] as const
export type BladePattern = (typeof PATTERNS)[number]
export interface Blade { pattern: BladePattern; base: BladeColor; accent: BladeColor }

export const CALLS = { idle: 'Easy oar', thinking: 'Coming forward', working: 'Drive', waiting: 'Hold water' } as const

export function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

export const contrast = (a: BladeColor, b: BladeColor): number => {
  const [x, y] = [lum(COLORS[a]), lum(COLORS[b])].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

const NAMES = Object.keys(COLORS) as BladeColor[]
export const okAccents = (base: BladeColor): BladeColor[] => NAMES.filter((c) => c !== base && contrast(c, base) >= 2)

/** FNV-1a of the id picks pattern, base and a contrasting accent. */
export function deriveBlade(id: string): Blade {
  let h = 2166136261
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0
  const base = NAMES[(h >>> 4) % NAMES.length]
  const ok = okAccents(base)
  return { pattern: PATTERNS[h % PATTERNS.length], base, accent: ok[(h >>> 9) % ok.length] }
}
