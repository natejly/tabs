import type { Settings } from '@boathouse/protocol'

type Look = Pick<Settings, 'fontFamily' | 'monoFont' | 'textSize' | 'density' | 'accent' | 'radius' | 'chatWidth'>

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
const MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace"
type Face = { id: string; label: string; css: string; load?: () => Promise<unknown> }
/** Bundled faces are OFL (@fontsource), imported only when picked or previewed so Vite emits their woff2 lazily. */
export const UI_FONTS: Face[] = [
  { id: 'system', label: 'SF Pro (system)', css: SYS },
  { id: 'rounded', label: 'SF Rounded', css: `ui-rounded, 'SF Pro Rounded', ${SYS}` },
  { id: 'serif', label: 'New York (serif)', css: "'New York', ui-serif, Georgia, serif" },
  { id: 'inter', label: 'Inter', css: `'Inter Variable', 'Inter', ${SYS}`, load: () => import('@fontsource-variable/inter') },
  { id: 'plex', label: 'IBM Plex Sans', css: `'IBM Plex Sans', ${SYS}`, load: () => Promise.all([import('@fontsource/ibm-plex-sans/400.css'), import('@fontsource/ibm-plex-sans/500.css'), import('@fontsource/ibm-plex-sans/600.css')]) },
  { id: 'atkinson', label: 'Atkinson Hyperlegible', css: `'Atkinson Hyperlegible', ${SYS}`, load: () => Promise.all([import('@fontsource/atkinson-hyperlegible/400.css'), import('@fontsource/atkinson-hyperlegible/700.css')]) },
  { id: 'quattro', label: 'iA Writer Quattro', css: `'iA Writer Quattro S', 'iA Writer Quattro V', 'iA Writer Quattro', 'IBM Plex Sans', ${SYS}`, load: () => Promise.all([import('@fontsource/ia-writer-quattro/400.css'), import('@fontsource/ia-writer-quattro/700.css')]) },
  { id: 'mono', label: 'Monospace', css: MONO },
]
export const MONO_FONTS: Face[] = [
  { id: 'system', label: 'SF Mono (system)', css: MONO },
  { id: 'jetbrains', label: 'JetBrains Mono', css: `'JetBrains Mono Variable', ${MONO}`, load: () => import('@fontsource-variable/jetbrains-mono') },
  { id: 'fira', label: 'Fira Code', css: `'Fira Code Variable', ${MONO}`, load: () => import('@fontsource-variable/fira-code') },
  { id: 'plex-mono', label: 'IBM Plex Mono', css: `'IBM Plex Mono', ${MONO}`, load: () => Promise.all([import('@fontsource/ibm-plex-mono/400.css'), import('@fontsource/ibm-plex-mono/500.css'), import('@fontsource/ibm-plex-mono/600.css')]) },
  { id: 'berkeley', label: 'Berkeley Mono (if installed)', css: `'Berkeley Mono', Menlo, ${MONO}` },
]
const faceOf = (id: string, kind: 'ui' | 'mono') => (kind === 'ui' ? UI_FONTS : MONO_FONTS).find((f) => f.id === id)

/** CSS font-family for a setting value; `local:Foo` becomes 'Foo' ahead of the system stack. Unknown ids fall back to the default. */
export function fontStack(id: string | undefined, kind: 'ui' | 'mono'): string {
  const fb = kind === 'ui' ? SYS : MONO
  if (id?.startsWith('local:')) return `'${id.slice(6).replace(/[^\w .-]/g, '')}', ${fb}`
  return faceOf(id ?? 'system', kind)?.css ?? fb
}
/** Starts loading a bundled face's files (no-op for system and local fonts). */
export const loadFont = (id: string | undefined, kind: 'ui' | 'mono') => { void faceOf(id ?? 'system', kind)?.load?.() }
/** Loads whichever faces a look names. */
export const loadLook = (s: Partial<Look>) => { loadFont(s.fontFamily, 'ui'); loadFont(s.monoFont, 'mono') }
const DENSITY = { compact: -1, default: 0, comfortable: 1 }
const RADII = { sharp: [3, 4, 6, 8], default: [6, 8, 12, 16], round: [9, 12, 16, 22] }
const WIDTHS = { narrow: 640, default: 760, wide: 960 }
const FS = [13, 14, 15, 18, 22]
const LH = [18, 20, 22, 26, 30]

/** CSS variables a Settings look overrides on <html>; keys left out fall back to the stylesheet. */
export function appearanceVars(s: Partial<Look>, dark: boolean): Record<string, string> {
  const v: Record<string, string> = {}
  const font = fontStack(s.fontFamily, 'ui')
  if (font !== SYS) v['--font'] = font
  const mono = fontStack(s.monoFont, 'mono')
  if (mono !== MONO) v['--mono'] = mono
  const d = s.textSize ?? DENSITY[s.density ?? 'default']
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
