/** Bot colors: soft, mid-saturation, solid; picked from the agent id. */
import { BLADE_COLORS as COLORS, BLADE_PATTERNS, type BladePattern } from '@boathouse/protocol'
import { BEAN_DARK, BEAN_LIGHT } from './artColors'
export { COLORS }
export type BladeColor = keyof typeof COLORS
export interface Blade { base: BladeColor; pattern: BladePattern }

export const CALLS = { idle: 'Ready', thinking: 'Thinking', working: 'Working', waiting: 'Needs you' } as const

/** The one word for a run in progress, shared by the work-item band and the plan chip: an approval beats all; Thinking = generating with no tool running; otherwise Working. */
export const runWord = (needs: boolean, agentStatus: string): 'Needs you' | 'Thinking' | 'Working' => (needs ? CALLS.waiting : agentStatus === 'thinking' ? CALLS.thinking : CALLS.working)

export function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

const NAMES = Object.keys(COLORS) as BladeColor[]

/** Eye ink: dark on light fills, light on darker ones. */
export const inkFor = (hex: string): string => (lum(hex) < .25 ? BEAN_LIGHT : BEAN_DARK)

/** FNV-1a of the id picks the color. */
export function deriveBlade(id: string): Omit<Blade, 'pattern'> {
  let h = 2166136261
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0
  return { base: NAMES[(h >>> 4) % NAMES.length] }
}

/** The agent's chosen palette color if it has one (the default gray is not in the palette), else the id-derived one. */
export function bladeFor(agent: { id?: string; name?: string; color?: string; blade?: string }): Blade {
  const hit = NAMES.find((n) => COLORS[n].toLowerCase() === agent.color?.toLowerCase())
  const pattern = BLADE_PATTERNS.find((p) => p === agent.blade) ?? 'solid'
  return { ...(hit ? { base: hit } : deriveBlade(agent.id ?? agent.name ?? 'bot')), pattern }
}

const mix = (hex: string, to: number, t: number): string =>
  '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + to * t).toString(16).padStart(2, '0')).join('')

/** Pattern ink for a fill: a darker shade on light fills, a lighter one on dark fills; the fill is the same in both themes. */
export const patternInk = (hex: string): string => (lum(hex) >= .2 ? mix(hex, 0, .3) : mix(hex, 255, .45))
