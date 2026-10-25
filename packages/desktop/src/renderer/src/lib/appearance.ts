import type { Settings } from '@boathouse/protocol'

type Look = Pick<Settings, 'fontFamily' | 'density' | 'accent' | 'radius' | 'chatWidth'>

export const ACCENTS = {
  blue: { l: ['#0a63d6', '#074fae'], d: ['#62a8ff', '#8cc0ff'] },
  purple: { l: ['#7b3fd0', '#6430b3'], d: ['#b48cff', '#c7a8ff'] },
  pink: { l: ['#c42a76', '#a61f63'], d: ['#ff7ab8', '#ff9ac9'] },
  red: { l: ['#c62a30', '#a82025'], d: ['#ff7a74', '#ff9a95'] },
  orange: { l: ['#b45309', '#92400e'], d: ['#f59e42', '#f8b36a'] },
  green: { l: ['#17794a', '#106238'], d: ['#4cc38a', '#6fd6a3'] },
  graphite: { l: ['#4b5563', '#374151'], d: ['#b4b8bf', '#cbd0d6'] },
} as const

const SYS = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif"
const FONTS = { system: SYS, inter: `'Inter', ${SYS}`, serif: "'New York', ui-serif, Georgia, serif", mono: 'var(--mono)' }
const DENSITY = { compact: -1, default: 0, comfortable: 1 }
const RADII = { sharp: [3, 4, 6, 8], default: [6, 8, 12, 16], round: [9, 12, 16, 22] }
const WIDTHS = { narrow: 640, default: 760, wide: 960 }
const FS = [13, 14, 15, 18, 22]
const LH = [18, 20, 22, 26, 30]

/** CSS variables a Settings look overrides on <html>; keys left out fall back to the stylesheet. */
export function appearanceVars(s: Partial<Look>, dark: boolean): Record<string, string> {
  const v: Record<string, string> = {}
  const font = FONTS[s.fontFamily ?? 'system']
  if (font !== SYS) v['--font'] = font
  const d = DENSITY[s.density ?? 'default']
  if (d) FS.forEach((n, i) => { v[`--fs-${i + 1}`] = `${n + d}px`; v[`--lh-${i + 1}`] = `${LH[i] + d * 2}px` })
  const a = s.accent && s.accent !== 'default' ? ACCENTS[s.accent]?.[dark ? 'd' : 'l'] : undefined
  if (a) {
    v['--accent'] = a[0]; v['--accent-hover'] = a[1]; v['--accent-fg'] = dark ? '#0b0d18' : '#ffffff'
    v['--accent-soft'] = `color-mix(in srgb, ${a[0]} ${dark ? 14 : 11}%, transparent)`
  }
  const r = RADII[s.radius ?? 'default']
  if (s.radius && s.radius !== 'default') (['sm', 'md', 'lg', 'xl'] as const).forEach((k, i) => { v[`--radius-${k}`] = `${r[i]}px` })
  const w = WIDTHS[s.chatWidth ?? 'default']
  if (w !== WIDTHS.default) v['--col-w'] = `${w}px`
  return v
}

/** What <html> gets for a theme setting: cream is a light variant (data-theme=light + data-tone=cream). */
export function themeAttrs(theme: Settings['theme'], osDark: boolean): { theme: 'dark' | 'light'; tone?: 'cream' } {
  if (theme === 'cream') return { theme: 'light', tone: 'cream' }
  return { theme: theme === 'system' ? (osDark ? 'dark' : 'light') : theme }
}
