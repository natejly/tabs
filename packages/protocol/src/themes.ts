import { contrast } from './botid.js'
// One source of truth for app themes + accent swatches: desktop (CSS vars), server (validation), iOS (generated Swift).
export const THEME_TOKENS = ['bg', 'surface', 'surface2', 'surfaceHover', 'border', 'borderStrong', 'text', 'text2', 'text3', 'accent', 'accentHover', 'accentFg', 'ok', 'warn', 'bad', 'info', 'codeBg', 'synKeyword', 'synString', 'synComment', 'synNumber'] as const
export type ThemeToken = (typeof THEME_TOKENS)[number]
export interface ThemeDef { id: string; label: string; base: 'light' | 'dark'; t: Record<ThemeToken, string> }

/** Accent swatches: [accent, hover] per base. A chosen swatch overrides the theme's own accent. */
export const ACCENTS = {
  blue: { l: ['#0a5ac3', '#074fae'], d: ['#99c7ff', '#a3cfff'] },
  purple: { l: ['#763cc8', '#6430b3'], d: ['#d0b7ff', '#d9c3ff'] },
  pink: { l: ['#ad2569', '#a61f63'], d: ['#ffaad1', '#ffb5d8'] },
  red: { l: ['#b4262c', '#a82025'], d: ['#ffaeab', '#ffb8b4'] },
  orange: { l: ['#984608', '#92400e'], d: ['#f7b670', '#f8bb78'] },
  green: { l: ['#146c42', '#106238'], d: ['#7ed4ab', '#86d8b0'] },
  graphite: { l: ['#4b5563', '#374151'], d: ['#c0c3c9', '#cbd0d6'] },
} as const
export type AccentId = keyof typeof ACCENTS

const T = (id: string, label: string, base: 'light' | 'dark', v: string): ThemeDef => {
  const a = v.split(/\s+/)
  return { id, label, base, t: Object.fromEntries(THEME_TOKENS.map((k, i) => [k, a[i]])) as Record<ThemeToken, string> }
}
// Token order = THEME_TOKENS: bg surface surface2 hover border borderStrong text text2 text3 accent accentHover accentFg ok warn bad info codeBg synKw synStr synCmt synNum
export const THEMES: readonly ThemeDef[] = [
  T('dark', 'Dark', 'dark', '#171717 #1e1e1e #252525 #282828 #2a2a2a #3d3d3d #ececec #c6c6c6 #a8a8a8 #ececec #ffffff #171717 #4cc38a #e5a93d #f57a75 #8d97ff #1e1e1e #c4a1ff #8fd9a8 #a8a8a8 #f0b27a'),
  T('light', 'Light', 'light', '#ffffff #f0eee9 #f3f1ec #f3f1ec #e4e2dc #cfccc4 #1a1a22 #44444f #5c5c6e #1a1a22 #33333f #ffffff #13693f #7d5200 #b0242a #4750c4 #f0eee9 #7b3fd0 #146b41 #5c5c6e #9c4a1a'),
  // Midnight: T3 Code's near-black look (sampled from its screenshot): ink-black frame, panel a step up, cards another, hairline borders, a saturated blue primary. accentFg is dark ink because white on this blue is only 3.8:1.
  T('midnight', 'Midnight', 'dark', '#0a0a0a #141414 #1a1a1a #1e1e1e #1f1f1f #333333 #ededed #b8b8b8 #939393 #4d90f9 #6ba5fb #0a0a0a #4cc38a #e5a93d #f57a75 #7aa7ff #141414 #c4a1ff #8fd9a8 #939393 #f0b27a'),
]
/** The frame behind the inset panel (--glass-rail-bg): darkest surface in dark, a step off the panel in light. */
export const FRAME: Readonly<Record<string, string>> = { dark: '#101010', light: '#f6f5f2', midnight: '#000000' }
/** The Stage (⌘I panel) is one step lighter than the chat panel in a dark theme: [--stage-bg, --stage-surface, --stage-surface-2, --stage-surface-hover]. Light uses the panel's own tokens. */
export const STAGE: Readonly<Record<string, readonly [string, string, string, string]>> = { dark: ['#202020', '#282828', '#2e2e2e', '#323232'], midnight: ['#0f0f0f', '#181818', '#1e1e1e', '#242424'] }
/** Label color on a filled --bad button (danger confirm). Kept outside THEME_TOKENS so the generated iOS/extension tables stay unchanged; themes.test + theme-contrast.test check >= 4.5:1 on bad. */
export const BAD_FG: Readonly<Record<string, string>> = { dark: '#0b0d18', light: '#ffffff', midnight: '#0b0d18' }
export const THEME_IDS = THEMES.map((t) => t.id) as ['dark', 'light', 'midnight']
export type ThemeId = 'dark' | 'light' | 'midnight'
/** The stored theme setting: a theme, or 'system' (follow the OS light/dark; resolved on the desktop, never stored as Light or Dark). */
export const THEME_SETTINGS = [...THEME_IDS, 'system'] as ['dark', 'light', 'midnight', 'system']
export type ThemeSetting = ThemeId | 'system'
export const themeById = (id: string): ThemeDef => THEMES.find((t) => t.id === id) ?? THEMES[0]
/** Themes that existed before Light/Dark were the only two: the ones with a light base. Every other legacy id was dark-based. */
/** Every id that was once a valid theme setting but is gone (plus 'system'): an older client may still send one. */
export const REMOVED_THEMES = ['system', 'cream', 'solarized-light', 'solarized-dark', 'nord', 'rose-pine', 'catppuccin-mocha', 'catppuccin-latte', 'high-contrast']
const LEGACY_LIGHT = ['light', 'cream', 'solarized-light', 'catppuccin-latte']
/** A stored theme setting (any era) -> a ThemeId: dark-based ids -> dark, light-based -> light, 'system' -> the OS appearance (`osDark`), unknown -> dark. */
export function migrateTheme(stored: unknown, osDark: boolean): ThemeId {
  if (stored === 'midnight') return 'midnight'
  if (stored === 'system') return osDark ? 'dark' : 'light'
  return typeof stored === 'string' && LEGACY_LIGHT.includes(stored) ? 'light' : 'dark'
}
/** Border for form controls (--control-border, CSS-only, not a theme token): the text color mixed into surface until >= 3:1 on bg/surface/surface2/hover. Plain --border stays a hairline for dividers. */
export function controlBorder(t: Record<ThemeToken, string>): string {
  const ch = (h: string, i: number): number => parseInt(h.slice(i, i + 2), 16)
  const bgs = [t.bg, t.surface, t.surface2, t.surfaceHover]
  for (let a = 0.3; a <= 1; a += 0.01) {
    const c = '#' + [1, 3, 5].map((i) => Math.round(ch(t.text, i) * a + ch(t.surface, i) * (1 - a)).toString(16).padStart(2, '0')).join('')
    if (bgs.every((b) => contrast(c, b) >= 3.05)) return c
  }
  return t.text
}
