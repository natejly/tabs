/** Bot colors: soft, mid-saturation, solid; picked from the agent id. */
export const COLORS = { teal: '#2BB3A3', coral: '#F07B6B', lilac: '#9B8CF2', sage: '#7FB685', sky: '#5DA9E9', butter: '#F2C14E', rose: '#E58FB5', tangerine: '#F39A4B' } as const
export type BladeColor = keyof typeof COLORS
export interface Blade { base: BladeColor }

export const CALLS = { idle: 'Easy oar', thinking: 'Coming forward', working: 'Drive', waiting: 'Hold water' } as const

export function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

const NAMES = Object.keys(COLORS) as BladeColor[]

/** Eye ink: dark on light fills, light on darker ones. */
export const inkFor = (hex: string): string => (lum(hex) < .25 ? '#F7F5EE' : '#1B1D22')

/** FNV-1a of the id picks the color. */
export function deriveBlade(id: string): Blade {
  let h = 2166136261
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0
  return { base: NAMES[(h >>> 4) % NAMES.length] }
}

/** The agent's chosen palette color if it has one (the default gray is not in the palette), else the id-derived one. */
export function bladeFor(agent: { id?: string; name?: string; color?: string }): Blade {
  const hit = NAMES.find((n) => COLORS[n].toLowerCase() === agent.color?.toLowerCase())
  return hit ? { base: hit } : deriveBlade(agent.id ?? agent.name ?? 'bot')
}
