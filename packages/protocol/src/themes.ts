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
  // Dark and Light are the macOS look (NM-003): neutral greys, windowBackground #1e1e1e / #ffffff (REFERENCE-HIG 2.2), no beige or blue tint.
  T('dark', 'Dark', 'dark', '#1e1e1e #262626 #2b2b2b #2d2d2d #353535 #4a4a4a #ececec #c6c6c6 #acacac #ececec #ffffff #1e1e1e #4cc38a #e5a93d #f57a75 #8d97ff #262626 #c4a1ff #8fd9a8 #acacac #f0b27a'),
  T('light', 'Light', 'light', '#ffffff #f5f5f5 #fafafa #ededed #e0e0e0 #c8c8c8 #262626 #4d4d4d #606060 #262626 #404040 #ffffff #13693f #7d5200 #b0242a #4750c4 #f5f5f5 #7b3fd0 #146b41 #606060 #9c4a1a'),
  // Midnight: a near-black look: ink-black frame, panel a step up, cards another, hairline borders, a saturated blue primary. accentFg is dark ink because white on this blue is only 3.8:1.
  T('midnight', 'Midnight', 'dark', '#0a0a0a #141414 #1a1a1a #1e1e1e #1f1f1f #333333 #ededed #b8b8b8 #939393 #4d90f9 #6ba5fb #0a0a0a #4cc38a #e5a93d #f57a75 #7aa7ff #141414 #c4a1ff #8fd9a8 #939393 #f0b27a'),
  T('cream', 'Cream', 'light', '#faf6ee #f3ede0 #ece4d3 #e8dfcc #e4dccb #cbbfa6 #2b2218 #55483a #67594d #91451b #8c3f14 #fffaf0 #2c673a #7e5200 #ac241d #1f5e97 #f3ede0 #8a3f9e #2f6f3e #6b5d50 #9e4b1d'),
  T('solarized-light', 'Solarized Light', 'light', '#fdf6e3 #eee8d5 #e6dfc8 #e2dbc3 #d9d2bd #b8b095 #073642 #36525b #455c64 #1a5c8b #185a89 #fdf6e3 #4f5f00 #7a4f00 #a8211b #1a5d8c #eee8d5 #a8326f #566700 #4a636b #9a4608'),
  T('solarized-dark', 'Solarized Dark', 'dark', '#002b36 #073642 #0d4150 #114958 #0f4552 #2f6573 #eee8d5 #b9c4c2 #b2c1c1 #8dc5ea #6fb8e8 #002b36 #b4c662 #deb75a #f6a7a2 #8dc5ea #073642 #f092bf #a4b940 #a0b3b3 #ea9e5a'),
  T('nord', 'Nord', 'dark', '#2e3440 #3b4252 #434c5e #485164 #4c566a #5b667b #eceff4 #d8dee9 #ced5e0 #badbe4 #8fbcbb #2e3440 #cadabd #eed29a #f5cbce #c9d7e5 #272c36 #d4bdcf #b4caa1 #bcc5d4 #e4bbad'),
  T('rose-pine', 'Rosé Pine', 'dark', '#191724 #1f1d2e #26233a #28253d #26233a #403d52 #e0def4 #c3bfdc #9d99b8 #c4a7e7 #d4bcf0 #191724 #9ccfd8 #f6c177 #eb7294 #9ccfd8 #1f1d2e #c4a7e7 #f6c177 #9d99b8 #ebbcba'),
  T('catppuccin-mocha', 'Catppuccin Mocha', 'dark', '#1e1e2e #252537 #2c2c40 #2f2f42 #313244 #45475a #cdd6f4 #bac2de #a1a6bc #cba6f7 #d9bdfa #1e1e2e #a6e3a1 #f9e2af #f38ba8 #89b4fa #181825 #cba6f7 #a6e3a1 #9399b2 #fab387'),
  T('catppuccin-latte', 'Catppuccin Latte', 'light', '#eff1f5 #e6e9ef #dce0e8 #d4d8e1 #ccd0da #acb0be #4c4f69 #4f5266 #52556a #6834c2 #6a30c8 #ffffff #25631a #784e00 #a71235 #174fbd #e6e9ef #713bd0 #276a1a #5a5d75 #9a430c'),
  T('high-contrast', 'High Contrast', 'dark', '#000000 #0a0a0a #141414 #1a1a1a #4d4d4d #8c8c8c #ffffff #ffffff #e0e0e0 #ffd60a #ffe45c #000000 #3dff8a #ffd60a #ff6b6b #5cc8ff #0a0a0a #ff9eff #3dff8a #cfcfcf #ffb454'),
  // Onyx: a true black canvas with neutral cards in dark, zinc on white in light; zinc greys and the blues nudged until the AA tests pass. See THIRD_PARTY_NOTICES.md.
  T('onyx', 'Onyx Light', 'light', '#ffffff #f4f4f5 #fafafa #ececee #e4e4e7 #cdcdd3 #18181b #3f3f46 #5b5b63 #2350d0 #1d43b0 #ffffff #13693f #7d5200 #b0242a #4750c4 #f4f4f5 #7b3fd0 #146b41 #5b5b63 #9c4a1a'),
  T('onyx-dark', 'Onyx Dark', 'dark', '#000000 #111111 #1e1e1e #1a1a1a #242424 #3a3a3a #f5f5f5 #d4d4d4 #a3a3a3 #7391ff #8aa4ff #0a0a0a #34d399 #fbbf24 #f87171 #7ab0ff #0d0d0d #b794ff #8fd9a8 #a3a3a3 #7cc7ff'),
  // Orchid, Grove, Ocean, Ember and Iris, each a light and a dark variant, nudged until the AA tests pass. See THIRD_PARTY_NOTICES.md.
  T('orchid', 'Orchid Light', 'light', '#fdf7fd #f5eef6 #fdfafd #f9f6f9 #ede0ec #e2bcd7 #501854 #ac1668 #ac1668 #bf0361 #af0859 #ffffff #13693f #7d5200 #b0242a #4750c4 #f5ecf9 #7b3fd0 #146b41 #5c5c6e #9c4a1a'),
  T('orchid-dark', 'Orchid Dark', 'dark', '#1f1a24 #29232d #2c2631 #2f2934 #2f2c34 #4a3a43 #f9f8fb #e7d0dd #e7d0dd #fa70a3 #fb83ad #0b0d18 #4cc38a #e5a93d #f57a75 #8d97ff #1f1a24 #c4a1ff #8fd9a8 #a8a8a8 #f0b27a'),
  T('grove', 'Grove Light', 'light', '#f3f7f4 #ebefec #e7eae8 #e3e6e4 #cbd5d1 #bac7c1 #241523 #5c545b #5c545b #076b41 #07613b #ffffff #13693f #7d5200 #b0242a #4750c4 #eef1ef #7b3fd0 #146b41 #5c5c6e #9c4a1a'),
  T('grove-dark', 'Grove Dark', 'dark', '#1b2821 #212e27 #36413c #39443f #415f4f #4f725f #fffaff #c1c5c5 #c1c5c5 #69d69a #73e0a3 #0b0d18 #5dd49b #f0b44b #fda8a2 #b1bcfb #28342e #c4a1ff #8fd9a8 #afafaf #f0b27a'),
  T('ocean', 'Ocean Light', 'light', '#f5f7f8 #edeff0 #e8eaec #e4e6e8 #cdd4dc #bdc6d1 #241523 #5c545d #5c545d #06619e #075890 #ffffff #13693f #7d5200 #b0242a #4750c4 #f0f1f3 #7b3fd0 #146b41 #5c5c6e #9c4a1a'),
  T('ocean-dark', 'Ocean Dark', 'dark', '#17212b #1d2731 #333b45 #363e48 #405567 #4f677b #fffaff #bcbec6 #bcbec6 #77c0f5 #81caff #0b0d18 #56cd94 #e9ad44 #fca09a #aab5fe #252e38 #c4a1ff #8fd9a8 #a9a9a9 #f0b27a'),
  T('ember', 'Ember Light', 'light', '#f9f7f5 #f1efed #eceae9 #e8e6e5 #ddd2ce #d1c3be #241523 #5e545c #5e545c #9c4318 #923a0b #ffffff #13693f #7d5200 #b0242a #4750c4 #f3f1f0 #7b3fd0 #146b41 #5c5c6e #9c4a1a'),
  T('ember-dark', 'Ember Dark', 'dark', '#291e1a #2f2420 #433835 #463b38 #664c3f #7a5d4d #fffaff #c4bcbd #c4bcbd #faa46e #fdb183 #0b0d18 #55cc93 #eaae45 #fca09a #a9b4fd #362b27 #c4a1ff #8fd9a8 #aaaaaa #f0b27a'),
  T('iris', 'Iris Light', 'light', '#f8f7f9 #f0eff1 #ebeaed #e7e6e9 #d6d1de #cac3d4 #241523 #5e545e #5e545e #6a4bb1 #6242a7 #ffffff #13693f #7d5200 #b0242a #4750c4 #f2f1f4 #7b3fd0 #146b41 #5c5c6e #9c4a1a'),
  T('iris-dark', 'Iris Dark', 'dark', '#1d1929 #242030 #383443 #3b3746 #4d4366 #5d527b #fffaff #bbb7c2 #bbb7c2 #bca6fd #c5b2fe #0b0d18 #50c78e #e5a93d #fe948e #a3aefc #2a2736 #c4a1ff #8fd9a8 #a8a8a8 #f0b27a'),
]
/** The frame behind the inset panel (--glass-rail-bg): darkest surface in dark, a step off the panel in light. */
export const FRAME: Readonly<Record<string, string>> = { dark: '#101010', light: '#f6f6f6', midnight: '#000000', 'onyx-dark': '#000000' }
/** The Stage (⌘I panel) is one step lighter than the chat panel in a dark theme: [--stage-bg, --stage-surface, --stage-surface-2, --stage-surface-hover]. Light uses the panel's own tokens. */
export const STAGE: Readonly<Record<string, readonly [string, string, string, string]>> = { dark: ['#202020', '#282828', '#2e2e2e', '#323232'], midnight: ['#0f0f0f', '#181818', '#1e1e1e', '#242424'] }
/** Label color on a filled --bad button (danger confirm). Kept outside THEME_TOKENS so the generated iOS/extension tables stay unchanged; themes.test + theme-contrast.test check >= 4.5:1 on bad. */
export const BAD_FG: Readonly<Record<string, string>> = { dark: '#0b0d18', light: '#ffffff', midnight: '#0b0d18', ...Object.fromEntries(THEMES.filter((t) => !['dark', 'light', 'midnight'].includes(t.id)).map((t) => [t.id, contrast('#ffffff', t.t.bad) >= 4.5 ? '#ffffff' : '#0b0d18'])) }
export const THEME_IDS = THEMES.map((t) => t.id) as [string, ...string[]]
export type ThemeId = string
/** A custom theme's id (customThemes.ts): `custom-` plus a slug. Never a built-in id. */
export const isCustomThemeId = (id: unknown): id is string => typeof id === 'string' && id.length <= 48 && /^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)
/** The stored theme setting: a theme, or 'system' (follow the OS light/dark; resolved on the desktop, never stored as Light or Dark). */
export const THEME_SETTINGS = [...THEME_IDS, 'system'] as [string, ...string[]]
export type ThemeSetting = string
/** The owner's custom themes (customThemes.ts), registered by whoever loads settings so every lookup below sees them. Built-ins always win an id clash. */
let custom: readonly ThemeDef[] = []
export const registerCustomThemes = (defs: readonly ThemeDef[]): void => { custom = defs }
export const customThemeDefs = (): readonly ThemeDef[] => custom
/** Theme ids that were renamed. A saved or received old id reads as the new one, so nobody's theme changes. */
export const RENAMED_THEMES: Readonly<Record<string, string>> = { 't3-code': 'onyx', 't3-code-dark': 'onyx-dark', 't3-chat': 'orchid', 't3-chat-dark': 'orchid-dark' }
/** A theme id or `pair:<family>` of any era under today's name; anything else is itself. */
export function currentThemeId(v: string): string {
  const pre = v.startsWith('pair:') ? 'pair:' : ''
  const id = v.slice(pre.length)
  return Object.hasOwn(RENAMED_THEMES, id) ? pre + RENAMED_THEMES[id] : v
}
export const themeById = (id: string): ThemeDef => { const now = currentThemeId(id); return THEMES.find((t) => t.id === now) ?? custom.find((t) => t.id === now) ?? THEMES[0] }
/** Ids that were once valid theme settings but are gone: none now (the trimmed set of b6f7b575e is restored), so an old client's whole-object PUT never needs coercing. */
export const REMOVED_THEMES: string[] = []
/** A stored theme setting (any era) -> a theme id: a known id stays, 'system' -> the OS appearance (`osDark`), unknown -> dark. */
export function migrateTheme(stored: unknown, osDark: boolean): ThemeId {
  if (stored === 'system') return osDark ? 'dark' : 'light'
  const now = typeof stored === 'string' ? currentThemeId(stored) : ''
  return THEMES.some((t) => t.id === now) || isCustomThemeId(now) ? now : 'dark'
}
/** A theme with its light and dark halves: either half may be missing (Midnight and Nord are dark only). */
export interface ThemeFamily { id: string; label: string; light?: string; dark?: string }
export const THEME_FAMILIES: readonly ThemeFamily[] = [
  { id: 'default', label: 'Tabs', light: 'light', dark: 'dark' },
  { id: 'midnight', label: 'Midnight', dark: 'midnight' },
  { id: 'onyx', label: 'Onyx', light: 'onyx', dark: 'onyx-dark' },
  { id: 'orchid', label: 'Orchid', light: 'orchid', dark: 'orchid-dark' },
  { id: 'grove', label: 'Grove', light: 'grove', dark: 'grove-dark' },
  { id: 'ocean', label: 'Ocean', light: 'ocean', dark: 'ocean-dark' },
  { id: 'ember', label: 'Ember', light: 'ember', dark: 'ember-dark' },
  { id: 'iris', label: 'Iris', light: 'iris', dark: 'iris-dark' },
  { id: 'cream', label: 'Cream', light: 'cream' },
  { id: 'solarized', label: 'Solarized', light: 'solarized-light', dark: 'solarized-dark' },
  { id: 'nord', label: 'Nord', dark: 'nord' },
  { id: 'rose-pine', label: 'Rosé Pine', dark: 'rose-pine' },
  { id: 'catppuccin', label: 'Catppuccin', light: 'catppuccin-latte', dark: 'catppuccin-mocha' },
  { id: 'high-contrast', label: 'High Contrast', dark: 'high-contrast' },
]
/** Families with both halves, as a scoped setting (`codeTheme`) stores them: `pair:<family>` follows the app's light or dark. */
export const THEME_PAIRS: readonly { value: string; label: string }[] = THEME_FAMILIES.filter((f) => f.light && f.dark).map((f) => ({ value: `pair:${f.id}`, label: f.label }))
export const isThemePair = (v: unknown): v is string => typeof v === 'string' && THEME_PAIRS.some((p) => p.value === currentThemeId(v))
/** A scoped theme setting -> the theme id to paint: a pair gives the half for `base`, anything else is itself. */
export const scopedThemeId = (v: string, base: 'light' | 'dark'): string => { const now = currentThemeId(v); return isThemePair(now) ? THEME_FAMILIES.find((f) => `pair:${f.id}` === now)![base]! : now }
export type ThemeMode = 'system' | 'light' | 'dark'
interface PairSettings { theme: string; themeLight?: string; themeDark?: string }
/** The mode a stored theme is in: 'system' follows the OS; an exact theme is its own base. */
export const themeMode = (theme: string): ThemeMode => (theme === 'system' ? 'system' : themeById(theme).base)
/** The theme id to paint: an exact theme, or for 'system' the light or dark pick that matches the OS. */
export function resolveTheme(s: PairSettings, osDark: boolean): string {
  const lit = (id: string | undefined, base: 'light' | 'dark', fb: string): string => (id && [...THEMES, ...custom].some((t) => t.id === currentThemeId(id) && t.base === base) ? currentThemeId(id) : fb)
  return s.theme === 'system' ? (osDark ? lit(s.themeDark, 'dark', 'dark') : lit(s.themeLight, 'light', 'light')) : themeById(s.theme).id
}
/** Settings patch for choosing a mode: System follows the OS; Light and Dark switch to that half's theme. */
export function modePatch(s: PairSettings, mode: ThemeMode): { theme: string } {
  const r = (b: 'light' | 'dark'): string => resolveTheme({ ...s, theme: 'system' }, b === 'dark')
  return { theme: mode === 'system' ? 'system' : r(mode) }
}
/** Settings patch for picking a theme for its own half. The painted theme changes only when the picked half is the one showing. */
export function pickThemePatch(s: PairSettings, id: string): Partial<{ theme: string; themeLight: string; themeDark: string }> {
  const base = themeById(id).base
  const showing = s.theme === 'system' ? null : themeById(s.theme).base
  return { [base === 'dark' ? 'themeDark' : 'themeLight']: id, ...(showing === base ? { theme: id } : {}) }
}
/** Mode cycle chord: System -> Light -> Dark -> System. */
export const nextMode = (m: ThemeMode): ThemeMode => (m === 'system' ? 'light' : m === 'light' ? 'dark' : 'system')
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
