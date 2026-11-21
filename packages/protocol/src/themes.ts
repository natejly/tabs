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
  T('dark', 'Dark', 'dark', '#0e0f11 #15171a #1c1e22 #202227 #25282d #363a41 #ececee #b4b8bf #8e939c #7c93f0 #93a6f4 #0b0d18 #4cc38a #e5a93d #f2706b #62a8ff #15171a #c4a1ff #8fd9a8 #8d929b #f0b27a'),
  T('light', 'Light', 'light', '#ffffff #f6f7f8 #eff0f2 #ebecef #e3e5e8 #c9cdd3 #17181a #45494f #5d626c #3a55c8 #2f47ab #ffffff #167145 #865900 #ba282e #0b60c0 #f6f7f8 #7b3fd0 #17794a #636873 #a8501f'),
  T('cream', 'Cream', 'light', '#faf6ee #f3ede0 #ece4d3 #e8dfcc #e4dccb #cbbfa6 #2b2218 #55483a #67594d #91451b #8c3f14 #fffaf0 #2c673a #7e5200 #ac241d #1f5e97 #f3ede0 #8a3f9e #2f6f3e #6b5d50 #9e4b1d'),
  T('midnight', 'Midnight', 'dark', '#000000 #0a0a0b #131315 #17171a #1f1f23 #34343a #ececee #b4b8bf #8d929b #7c93f0 #93a6f4 #0b0d18 #4cc38a #e5a93d #f2706b #62a8ff #0a0a0b #c4a1ff #8fd9a8 #8d929b #f0b27a'),
  T('solarized-light', 'Solarized Light', 'light', '#fdf6e3 #eee8d5 #e6dfc8 #e2dbc3 #d9d2bd #b8b095 #073642 #36525b #455c64 #1a5c8b #185a89 #fdf6e3 #4f5f00 #7a4f00 #a8211b #1a5d8c #eee8d5 #a8326f #566700 #4a636b #9a4608'),
  T('solarized-dark', 'Solarized Dark', 'dark', '#002b36 #073642 #0d4150 #114958 #0f4552 #2f6573 #eee8d5 #b9c4c2 #b2c1c1 #8dc5ea #6fb8e8 #002b36 #b4c662 #deb75a #f6a7a2 #8dc5ea #073642 #f092bf #a4b940 #a0b3b3 #ea9e5a'),
  T('nord', 'Nord', 'dark', '#2e3440 #3b4252 #434c5e #485164 #3b4252 #5b667b #eceff4 #d8dee9 #ced5e0 #badbe4 #8fbcbb #2e3440 #cadabd #eed29a #f5cbce #c9d7e5 #272c36 #d4bdcf #b4caa1 #bcc5d4 #e4bbad'),
  T('rose-pine', 'Rosé Pine', 'dark', '#191724 #1f1d2e #26233a #28253d #26233a #403d52 #e0def4 #c3bfdc #9d99b8 #c4a7e7 #d4bcf0 #191724 #9ccfd8 #f6c177 #eb7294 #9ccfd8 #1f1d2e #c4a7e7 #f6c177 #9d99b8 #ebbcba'),
  T('catppuccin-mocha', 'Catppuccin Mocha', 'dark', '#1e1e2e #252537 #2c2c40 #2f2f42 #313244 #45475a #cdd6f4 #bac2de #a1a6bc #cba6f7 #d9bdfa #1e1e2e #a6e3a1 #f9e2af #f38ba8 #89b4fa #181825 #cba6f7 #a6e3a1 #9399b2 #fab387'),
  T('catppuccin-latte', 'Catppuccin Latte', 'light', '#eff1f5 #e6e9ef #dce0e8 #d4d8e1 #ccd0da #acb0be #4c4f69 #4f5266 #52556a #6834c2 #6a30c8 #ffffff #25631a #784e00 #a71235 #174fbd #e6e9ef #713bd0 #276a1a #5a5d75 #9a430c'),
  T('high-contrast', 'High Contrast', 'dark', '#000000 #0a0a0a #141414 #1a1a1a #4d4d4d #8c8c8c #ffffff #ffffff #e0e0e0 #ffd60a #ffe45c #000000 #3dff8a #ffd60a #ff6b6b #5cc8ff #0a0a0a #ff9eff #3dff8a #cfcfcf #ffb454'),
]
/** Label color on a filled --bad button (danger confirm). Kept outside THEME_TOKENS so the generated iOS/extension tables stay unchanged; themes.test + theme-contrast.test check >= 4.5:1 on bad. */
export const BAD_FG: Readonly<Record<string, string>> = {
  dark: '#0b0d18', light: '#ffffff', cream: '#fffaf0', midnight: '#0b0d18', 'solarized-light': '#fdf6e3', 'solarized-dark': '#002b36',
  nord: '#2e3440', 'rose-pine': '#191724', 'catppuccin-mocha': '#1e1e2e', 'catppuccin-latte': '#ffffff', 'high-contrast': '#000000',
}
export const THEME_IDS = THEMES.map((t) => t.id) as [string, ...string[]]
export type ThemeId = string
export const themeById = (id: string): ThemeDef => THEMES.find((t) => t.id === id) ?? THEMES[0]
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
