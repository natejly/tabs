// One source of truth for app themes + accent swatches: desktop (CSS vars), server (validation), iOS (generated Swift).
export const THEME_TOKENS = ['bg', 'surface', 'surface2', 'surfaceHover', 'border', 'borderStrong', 'text', 'text2', 'text3', 'accent', 'accentHover', 'accentFg', 'ok', 'warn', 'bad', 'info', 'codeBg', 'synKeyword', 'synString', 'synComment', 'synNumber'] as const
export type ThemeToken = (typeof THEME_TOKENS)[number]
export interface ThemeDef { id: string; label: string; base: 'light' | 'dark'; t: Record<ThemeToken, string> }

/** Accent swatches: [accent, hover] per base. A chosen swatch overrides the theme's own accent. */
export const ACCENTS = {
  blue: { l: ['#0a63d6', '#074fae'], d: ['#62a8ff', '#8cc0ff'] },
  purple: { l: ['#7b3fd0', '#6430b3'], d: ['#b48cff', '#c7a8ff'] },
  pink: { l: ['#c42a76', '#a61f63'], d: ['#ff7ab8', '#ff9ac9'] },
  red: { l: ['#c62a30', '#a82025'], d: ['#ff7a74', '#ff9a95'] },
  orange: { l: ['#b45309', '#92400e'], d: ['#f59e42', '#f8b36a'] },
  green: { l: ['#17794a', '#106238'], d: ['#4cc38a', '#6fd6a3'] },
  graphite: { l: ['#4b5563', '#374151'], d: ['#b4b8bf', '#cbd0d6'] },
} as const
export type AccentId = keyof typeof ACCENTS

const T = (id: string, label: string, base: 'light' | 'dark', v: string): ThemeDef => {
  const a = v.split(/\s+/)
  return { id, label, base, t: Object.fromEntries(THEME_TOKENS.map((k, i) => [k, a[i]])) as Record<ThemeToken, string> }
}
// Token order = THEME_TOKENS: bg surface surface2 hover border borderStrong text text2 text3 accent accentHover accentFg ok warn bad info codeBg synKw synStr synCmt synNum
export const THEMES: readonly ThemeDef[] = [
  T('dark', 'Dark', 'dark', '#0e0f11 #15171a #1c1e22 #23262b #25282d #363a41 #ececee #b4b8bf #8d929b #7c93f0 #93a6f4 #0b0d18 #4cc38a #e5a93d #f2706b #62a8ff #15171a #c4a1ff #8fd9a8 #8d929b #f0b27a'),
  T('light', 'Light', 'light', '#ffffff #f6f7f8 #eff0f2 #e6e8eb #e3e5e8 #c9cdd3 #17181a #45494f #636873 #3a55c8 #2f47ab #ffffff #17794a #8f5f00 #c62a30 #0b62c4 #f6f7f8 #7b3fd0 #17794a #636873 #a8501f'),
  T('cream', 'Cream', 'light', '#faf6ee #f3ede0 #ece4d3 #e3d9c4 #e4dccb #cbbfa6 #2b2218 #55483a #6b5d50 #a8501f #8c3f14 #fffaf0 #2f6f3e #8a5a00 #b3261e #1f5f99 #f3ede0 #8a3f9e #2f6f3e #6b5d50 #a8501f'),
  T('midnight', 'Midnight', 'dark', '#000000 #0a0a0b #131315 #1b1b1e #1f1f23 #34343a #ececee #b4b8bf #8d929b #7c93f0 #93a6f4 #0b0d18 #4cc38a #e5a93d #f2706b #62a8ff #0a0a0b #c4a1ff #8fd9a8 #8d929b #f0b27a'),
  T('solarized-light', 'Solarized Light', 'light', '#fdf6e3 #eee8d5 #e6dfc8 #ddd6bd #d9d2bd #b8b095 #073642 #36525b #4a636b #1f6fa8 #185a89 #fdf6e3 #5d6f00 #8a5a00 #c0261f #1f6fa8 #eee8d5 #a8326f #5d6f00 #4a636b #9a4608'),
  T('solarized-dark', 'Solarized Dark', 'dark', '#002b36 #073642 #0d4150 #14505f #0f4552 #2f6573 #eee8d5 #b9c4c2 #9cb0b0 #4aa3df #6fb8e8 #002b36 #9bb22d #d4a22b #f06a62 #4aa3df #073642 #ee82b6 #9bb22d #9cb0b0 #e8944a'),
  T('nord', 'Nord', 'dark', '#2e3440 #3b4252 #434c5e #4c566a #3b4252 #5b667b #eceff4 #d8dee9 #bcc5d4 #88c0d0 #8fbcbb #2e3440 #a3be8c #ebcb8b #e8808a #81a1c1 #272c36 #b48ead #a3be8c #bcc5d4 #d08770'),
  T('rose-pine', 'Rosé Pine', 'dark', '#191724 #1f1d2e #26233a #2a2740 #26233a #403d52 #e0def4 #c3bfdc #9d99b8 #c4a7e7 #d4bcf0 #191724 #9ccfd8 #f6c177 #eb6f92 #9ccfd8 #1f1d2e #c4a7e7 #f6c177 #9d99b8 #ebbcba'),
  T('catppuccin-mocha', 'Catppuccin Mocha', 'dark', '#1e1e2e #252537 #2c2c40 #313244 #313244 #45475a #cdd6f4 #bac2de #9399b2 #cba6f7 #d9bdfa #1e1e2e #a6e3a1 #f9e2af #f38ba8 #89b4fa #181825 #cba6f7 #a6e3a1 #9399b2 #fab387'),
  T('catppuccin-latte', 'Catppuccin Latte', 'light', '#eff1f5 #e6e9ef #dce0e8 #ccd0da #ccd0da #acb0be #4c4f69 #4f5266 #5c5f77 #7a3fe0 #6a30c8 #ffffff #2d7a1f #8a5a00 #c4153e #1a5ad8 #e6e9ef #7a3fe0 #276a1a #5c5f77 #9a430c'),
  T('high-contrast', 'High Contrast', 'dark', '#000000 #0a0a0a #141414 #1f1f1f #4d4d4d #8c8c8c #ffffff #ffffff #e0e0e0 #ffd60a #ffe45c #000000 #3dff8a #ffd60a #ff6b6b #5cc8ff #0a0a0a #ff9eff #3dff8a #cfcfcf #ffb454'),
]
export const THEME_IDS = THEMES.map((t) => t.id) as [string, ...string[]]
export type ThemeId = string
export const themeById = (id: string): ThemeDef => THEMES.find((t) => t.id === id) ?? THEMES[0]
