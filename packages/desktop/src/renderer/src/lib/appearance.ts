import { ACCENTS, BAD_FG, contrast, controlBorder, themeById, type Settings, type ThemeDef } from '@boathouse/protocol'

type Look = Pick<Settings, 'fontFamily' | 'density' | 'accent' | 'radius' | 'chatWidth'>

const SYS = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif"
const INTER = `'Inter', ${SYS}` // the stylesheet's default --font (bundled variable woff2)
// 'system' = the Boathouse default (Inter); 'inter' predates the bundled font and rendered the system stack, so it keeps meaning that
const FONTS = { system: INTER, inter: SYS, serif: "'New York', ui-serif, Georgia, serif", mono: 'var(--mono)' }
const DENSITY = { compact: -1, default: 0, comfortable: 1 }
const RADII = { sharp: [3, 4, 6, 8], default: [8, 12, 16, 24], round: [12, 16, 22, 30] }
const WIDTHS = { narrow: 640, default: 768, wide: 960 }
const FS = [13.125, 13.125, 15, 16.875, 22.5] // the 15px-base scale (styles.css)
const LH = [18, 20, 22, 24, 28]

const KEBAB = (k: string): string => k.replace(/[A-Z0-9]/g, (c) => '-' + c.toLowerCase())
const mix = (c: string, pct: number): string => `color-mix(in srgb, ${c} ${pct}%, transparent)`
const WHITE = '#ffffff', INK = '#0b0d18'
const LILAC = '#bec2ff'
const SELECTED: Record<string, number> = { dark: 12, light: 30 }

/** Theme color tokens as CSS vars, plus the soft variants; the stylesheet's :root/light blocks are only the pre-JS fallback. */
export function themeVars(def: ThemeDef, accent?: Settings['accent']): Record<string, string> {
  const v: Record<string, string> = {}
  for (const [k, c] of Object.entries(def.t)) v[`--${KEBAB(k)}`] = c
  v['--bad-fg'] = BAD_FG[def.id] ?? (def.base === 'dark' ? INK : WHITE)
  const a = accent && accent !== 'default' ? ACCENTS[accent]?.[def.base === 'dark' ? 'd' : 'l'] : undefined
  if (a) {
    v['--accent'] = a[0]; v['--accent-hover'] = a[1]
    const pref = def.base === 'dark' ? INK : WHITE
    v['--accent-fg'] = contrast(pref, a[0]) >= 4.5 ? pref : pref === INK ? WHITE : INK // the swatch must stay readable under its own label
  }
  v['--control-border'] = controlBorder(def.t)
  // The frame behind the inset panel: the mockup's ground for the stock themes, else the panel pushed darker (dark) or the hover tone (light)
  v['--glass-rail-bg'] = def.id === 'dark' ? '#0b0b10' : def.id === 'light' ? '#f6f5f2' : def.base === 'dark' ? `color-mix(in srgb, ${def.t.bg} 70%, #000)` : def.t.surfaceHover
  // 9% tint: strong enough to read, light enough that status/text3 keep 4.5:1 on it over every surface (themes.test.ts)
  // Selected rows: the stock Dark/Light themes use lilac (oklch .832 .085 281.4) at 12% / 30%; a picked accent or another theme tints its own accent.
  const sel = !a ? SELECTED[def.id] : undefined
  v['--accent-soft'] = sel ? mix(LILAC, sel) : mix(v['--accent'], 9)
  for (const k of ['ok', 'warn', 'bad', 'info']) v[`--${k}-soft`] = mix(def.t[k as 'ok'], 9)
  return v
}

/** CSS variables a Settings look overrides on <html>: the theme's tokens + accent, then font/density/radius/width when not default. */
export function appearanceVars(s: Partial<Look>, def: ThemeDef): Record<string, string> {
  const v = themeVars(def, s.accent)
  const font = FONTS[s.fontFamily ?? 'system']
  if (font !== INTER) v['--font'] = font
  const d = DENSITY[s.density ?? 'default']
  if (d) FS.forEach((n, i) => { v[`--fs-${i + 1}`] = `${n + d}px`; v[`--lh-${i + 1}`] = `${LH[i] + d * 2}px` })
  const r = RADII[s.radius ?? 'default']
  if (s.radius && s.radius !== 'default') (['sm', 'md', 'lg', 'xl'] as const).forEach((k, i) => { v[`--radius-${k}`] = `${r[i]}px` })
  const w = WIDTHS[s.chatWidth ?? 'default']
  if (w !== WIDTHS.default) v['--col-w'] = `${w}px`
  return v
}

/** What <html> gets for a theme setting: data-theme is the light/dark base (so [data-theme='light'] rules apply to every light theme), id the exact theme. */
export function themeAttrs(theme: Settings['theme'], osDark: boolean): { theme: 'dark' | 'light'; id: string } {
  const def = themeById(theme === 'system' ? (osDark ? 'dark' : 'light') : theme)
  return { theme: def.base, id: def.id }
}

const CACHE = 'boathouse.look'
let applied: string[] = []
function paint(attrs: { theme: string; id: string }, vars: Record<string, string>): void {
  const root = document.documentElement
  root.dataset.theme = attrs.theme
  root.dataset.themeId = attrs.id
  for (const k of applied) if (!(k in vars)) root.style.removeProperty(k)
  for (const [k, val] of Object.entries(vars)) root.style.setProperty(k, val)
  applied = Object.keys(vars)
}

/** Apply a look to <html> and remember it, so the next launch paints it before Settings loads. */
export function applyLook(look: Partial<Look> & { theme?: Settings['theme'] }, osDark: boolean): void {
  const attrs = themeAttrs(look.theme ?? 'system', osDark)
  const vars = appearanceVars(look, themeById(attrs.id))
  paint(attrs, vars)
  try { localStorage.setItem(CACHE, JSON.stringify({ attrs, vars })) } catch { /* no storage */ }
}

/** Run before React renders: replays the last applied look (no flash of default theme/accent on relaunch). */
export function prepaint(): void {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as { attrs: { theme: string; id: string }; vars: Record<string, string> } | null
    if (c?.attrs?.id && c.vars) paint(c.attrs, c.vars)
  } catch { /* no storage or corrupt: stylesheet defaults */ }
}
