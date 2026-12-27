import { INK_APP, WHITE } from './artColors'
import { TABS_BLUE } from '../../../shared/glassAccent'
import { ACCENTS, BAD_FG, DEFAULT_SETTINGS, FRAME, STAGE, contrast, controlBorder, resolveTheme, setCustomThemes, themeById, themeCssBlocked, type CustomTheme, type Settings, type ThemeDef } from '@boathouse/protocol'

type Look = Pick<Settings, 'fontFamily' | 'density' | 'accent' | 'radius' | 'chatWidth' | 'liquidGlass' | 'glassOpacity' | 'contrast' | 'htmlPreviewWidth' | 'separateFonts' | 'promptFontSize' | 'codeFontSize' | 'promptFontFamily' | 'codeFontFamily' | 'terminalFontFamily' | 'fontSmoothing' | 'codeWordWrap' | 'panelAnimation'>

const SYS = 'system-ui, sans-serif' // the stylesheet's default --font: SF through system-ui (HIG 1.4; `-apple-system` as a family is not recognised in Chromium 156)
// 'system' is SF. 'inter' is a legacy stored value from when Inter was bundled: it validates and now means the system font too (NM-001).
const FONTS = { system: SYS, inter: SYS, serif: "'New York', ui-serif, Georgia, serif", mono: 'var(--mono)' }
const RADII = { sharp: [3, 4, 6, 8], default: [8, 12, 16, 24], round: [12, 16, 22, 30] }
// default is the stylesheet's own --col-w (960); Wide and Full are wider presets. Full lets the column fill the pane.
const WIDTHS: Record<Settings['chatWidth'], string | null> = { narrow: '640px', default: null, wide: '1200px', full: '100%' }
const PREVIEW_WIDTHS: Record<Settings['htmlPreviewWidth'], string | null> = { chat: null, wide: 'min(1240px, calc(100cqw - 32px))', full: 'calc(100cqw - 32px)' }
// Font names the owner picked, as a CSS list: quoted, then the generic family so a missing font still renders.
export const familyCss = (name: string, generic: 'monospace' | 'sans-serif'): string => `${name.split(',').map((n) => n.trim().replace(/^["']|["']$/g, '')).filter(Boolean).map((n) => `'${n}'`).join(', ')}, ${generic}`
// Text size is a zoom, never a fractional px step (design-review decisions.md): the whole-px type scale stays whole at every size.
const ZOOM = { compact: 0.93, default: 1, comfortable: 1.07 }

const KEBAB = (k: string): string => k.replace(/[A-Z0-9]/g, (c) => '-' + c.toLowerCase())
const mix = (c: string, pct: number): string => `color-mix(in srgb, ${c} ${pct}%, transparent)`
const INK = INK_APP

/** True when the system accent (not the theme's own colour) paints controls: 'system' in any theme, and the default in the Tabs themes (Dark and Light). 'ink' is the old near-black/near-white look. */
export const systemAccentOn = (accent: Settings['accent'] | undefined, def: ThemeDef): boolean => accent === 'system' || ((accent === undefined || accent === 'default') && (def.id === 'dark' || def.id === 'light'))

/** Theme color tokens as CSS vars, plus the soft variants; the stylesheet's :root/light blocks are only the pre-JS fallback. */
export function themeVars(def: ThemeDef, accent?: Settings['accent']): Record<string, string> {
  const v: Record<string, string> = {}
  for (const [k, c] of Object.entries(def.t)) v[`--${KEBAB(k)}`] = c
  v['--bad-fg'] = BAD_FG[def.id] ?? (def.base === 'dark' ? INK : WHITE)
  const sys = systemAccentOn(accent, def)
  const a = !sys && accent && accent !== 'default' && accent !== 'system' && accent !== 'ink' ? ACCENTS[accent]?.[def.base === 'dark' ? 'd' : 'l'] : undefined
  if (sys) {
    // NM-004: the user's macOS accent drives controls, selection and links. `--accent-sys` and `--accent-sys-fg` come from main (main.tsx); until then the stylesheet's #007aff.
    v['--accent'] = 'var(--accent-sys, #007aff)'
    v['--accent-hover'] = 'color-mix(in srgb, var(--accent-sys, #007aff) 88%, #000)'
    v['--accent-fg'] = 'var(--accent-sys-fg, #ffffff)'
  }
  if (a) {
    v['--accent'] = a[0]; v['--accent-hover'] = a[1]
    const pref = def.base === 'dark' ? INK : WHITE
    v['--accent-fg'] = contrast(pref, a[0]) >= 4.5 ? pref : pref === INK ? WHITE : INK // the swatch must stay readable under its own label
  }
  // Filled buttons take the blue of Send and the owner's bubbles, never the raw system accent (white text on #007aff is 4.0:1). A picked swatch uses its dark half in both modes, as glassVars does; a named theme keeps its own tested pair.
  const picked = a ? ACCENTS[accent as keyof typeof ACCENTS].l : undefined
  v['--accent-fill'] = picked?.[0] ?? (sys ? `var(--glass-sys-accent, ${TABS_BLUE})` : v['--accent']!)
  v['--accent-fill-hover'] = picked?.[1] ?? (sys ? 'color-mix(in srgb, var(--accent-fill) 88%, #000)' : v['--accent-hover']!)
  v['--accent-fill-fg'] = picked ? WHITE : sys ? 'var(--glass-sys-on-accent, #ffffff)' : v['--accent-fg']!
  // NM-003: controls have a bezel, not a 3:1 outline. The 3:1 colour stays as --control-border-hc and returns under prefers-contrast: more / html.hi-contrast (styles.css).
  v['--control-border-hc'] = controlBorder(def.t); v['--control-border'] = 'var(--control-bezel)'
  if (def.id === 'dark' || def.id === 'light') { v['--text'] = 'var(--label)'; v['--border'] = 'var(--sys-separator)' } // alpha labels and separators from macOS (NM-003); the hex stays the fallback in def.t and for contrast maths
  v['--glass-rail-bg'] = FRAME[def.id] ?? FRAME[def.base] // the frame behind the inset panel
  if (def.base === 'dark') v['--bg-sunk'] = v['--glass-rail-bg'] // the rail and tab strip
  if (def.id === 'midnight') { v['--frame-tint'] = '100%'; v['--rail-glass-bg'] = v['--glass-rail-bg'] } // sidebar and title area are solid black: no vibrancy show-through
  const st = STAGE[def.id]
  if (st) [v['--stage-bg'], v['--stage-surface'], v['--stage-surface-2'], v['--stage-surface-hover']] = st
  // Selected rows: a neutral 7% overlay (white on dark, black on light), or the picked accent at 9% (light enough that status/text3 keep 4.5:1 on it, themes.test.ts)
  v['--accent-soft'] = a ? mix(v['--accent'], 9) : def.base === 'dark' ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.07)'
  for (const k of ['ok', 'warn', 'bad', 'info']) v[`--${k}-soft`] = mix(def.t[k as 'ok'], 9)
  return v
}

/** CSS variables a Settings look overrides on <html>: the theme's tokens + accent, then font/density/radius/width when not default. */
export function appearanceVars(s: Partial<Look>, def: ThemeDef): Record<string, string> {
  const v = themeVars(def, s.accent)
  const font = FONTS[s.fontFamily ?? 'system']
  if (font !== SYS) v['--font'] = font
  const z = ZOOM[s.density ?? 'default']
  if (z !== 1) v.zoom = String(z)
  const r = RADII[s.radius ?? 'default']
  if (s.radius && s.radius !== 'default') (['sm', 'md', 'lg', 'xl'] as const).forEach((k, i) => { v[`--radius-${k}`] = `${r[i]}px` })
  const w = WIDTHS[s.chatWidth ?? 'default']
  if (w) v['--col-w'] = w
  const pw = PREVIEW_WIDTHS[s.htmlPreviewWidth ?? 'chat']
  if (pw) v['--preview-w'] = pw
  if (s.panelAnimation !== undefined && Number(s.panelAnimation) !== 200) v['--panel-ms'] = `${Math.min(400, Math.max(0, Math.round(Number(s.panelAnimation)) || 0))}ms` // motion.css derives --dur-panel and --dur-exit from it
  Object.assign(v, typographyVars(s))
  Object.assign(v, contrastVars(def, v, s.contrast))
  return v
}

const hexRgb = (h: string): [number, number, number] | undefined => (/^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number] : undefined)
/** `a` moved `t` (0-1) of the way to `b`; either not a #rrggbb colour leaves `a` as it is. */
export function blend(a: string, b: string, t: number): string {
  const x = hexRgb(a), y = hexRgb(b)
  return x && y ? '#' + x.map((c, i) => Math.round(c + (y[i]! - c) * t).toString(16).padStart(2, '0')).join('') : a
}
/**
 * Settings > Appearance > Contrast (50-200, default 100 = the theme as designed). Above 100 secondary text moves toward the text colour and borders toward it too (less far); below 100 they move toward the background (at most 40%).
 * Only tokens that carry text and lines change, never surfaces, so it works the same with Liquid Glass on or off. `v` is the vars so far (--control-border is derived, not a theme token).
 */
export function contrastVars(def: ThemeDef, v: Record<string, string>, pct: number | undefined): Record<string, string> {
  const p = Math.min(200, Math.max(50, Math.round(Number(pct)) || 100))
  if (p === 100) return {}
  const up = p > 100
  const k = up ? (p - 100) / 100 : ((100 - p) / 50) * 0.4
  const to = up ? def.t.text : def.t.bg
  const out: Record<string, string> = {}
  for (const [name, own, w] of [['--text-2', def.t.text2, 1], ['--text-3', def.t.text3, 1], ['--border', def.t.border, 0.6], ['--border-strong', def.t.borderStrong, 0.6], ['--control-border', [v['--control-border-hc'], v['--control-border']].find((c) => c && hexRgb(c)) ?? def.t.borderStrong, 0.6]] as const) out[name] = blend(own, to, k * w)
  return out
}

/** Typography: the code font (which the terminal shares unless Separate fonts is on), prompt and code sizes. Only what differs from the stylesheet's own values. */
export function typographyVars(s: Partial<Look>): Record<string, string> {
  const v: Record<string, string> = {}
  const sep = s.separateFonts === true
  const code = s.codeFontFamily ? familyCss(s.codeFontFamily, 'monospace') : ''
  if (code) v['--mono'] = code
  const term = sep ? (s.terminalFontFamily ? familyCss(s.terminalFontFamily, 'monospace') : '') : code
  if (term) v['--term-mono'] = term
  if (sep && s.promptFontFamily) v['--prompt-font'] = familyCss(s.promptFontFamily, 'sans-serif')
  if (s.promptFontSize && s.promptFontSize !== 15) v['--prompt-fs'] = `${s.promptFontSize}px`
  if (s.codeFontSize && s.codeFontSize !== 13) v['--code-fs'] = `${s.codeFontSize}px`
  return v
}

/**
 * A theme for one subtree (a coding session with its own theme): the attributes and token vars <html> gets for a theme, on that element instead, so rules keyed on
 * `[data-theme]` and every `var(--token)` below it follow. Nothing when `id` is empty or names a theme that is gone: the subtree then follows the app.
 * Glass materials and anything portalled to <body> (menus, dialogs) stay the app's.
 */
export function scopedTheme(id: string | undefined, s: Partial<Look>): { 'data-theme'?: 'dark' | 'light'; 'data-theme-id'?: string; style?: Record<string, string> } {
  const def = id ? themeById(id) : undefined
  if (!def || def.id !== id) return {}
  const v = themeVars(def, s.accent)
  return { 'data-theme': def.base, 'data-theme-id': def.id, style: { ...v, ...contrastVars(def, v, s.contrast), color: 'var(--text)' } }
}

/** What <html> gets for a theme setting: data-theme is the light/dark base (so every dark rule covers Midnight), id (data-theme-id) the exact theme. */
export function themeAttrs(theme: Settings['theme'], osDark: boolean = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches, pair: Partial<Pick<Settings, 'themeLight' | 'themeDark'>> = {}): { theme: 'dark' | 'light'; id: string } {
  const def = themeById(resolveTheme({ theme, ...pair }, osDark)) // System follows the OS (main points prefers-color-scheme at nativeTheme) and picks the light or dark half
  return { theme: def.base, id: def.id }
}

/** Liquid Glass on <html>: the `glass` class and --glass-p (40..100). Kept out of appearanceVars so the default look emits only theme tokens. A picked Tabs accent swatch also wins over the system colour. */
export function glassVars(s: Partial<Pick<Settings, 'liquidGlass' | 'glassOpacity' | 'accent'>>): { on: boolean; vars: Record<string, string> } {
  if (s.liquidGlass === false) return { on: false, vars: {} }
  const p = Math.min(100, Math.max(40, Math.round(Number(s.glassOpacity) || 80)))
  const vars: Record<string, string> = { '--glass-p': String(p) }
  if (s.accent && s.accent !== 'default' && s.accent !== 'system' && s.accent !== 'ink' && ACCENTS[s.accent]) { vars['--glass-accent'] = ACCENTS[s.accent].l[0]; vars['--glass-on-accent'] = WHITE }
  return { on: true, vars }
}

const CACHE = 'boathouse.look'
type Flags = { wrap: boolean; rough: boolean }
/** html[data-code-wrap]: code views start wrapped (lib/codeWrap.ts). html[data-no-smoothing]: system text rendering instead of antialiased. */
function setFlags(f: Flags): void {
  const root = document.documentElement
  root.toggleAttribute('data-code-wrap', f.wrap)
  root.toggleAttribute('data-no-smoothing', f.rough)
}
let applied: string[] = []
function paint(attrs: { theme: string; id: string }, vars: Record<string, string>, glass?: { on: boolean; vars: Record<string, string> }): void {
  const root = document.documentElement
  if (glass) { vars = { ...vars, ...glass.vars }; root.classList.toggle('glass', glass.on) }
  root.dataset.theme = attrs.theme
  root.dataset.themeId = attrs.id
  for (const k of applied) if (!(k in vars)) root.style.removeProperty(k)
  for (const [k, val] of Object.entries(vars)) root.style.setProperty(k, val)
  root.toggleAttribute('data-motion-off', vars['--panel-ms'] === '0ms')
  applied = Object.keys(vars)
}

/** Per-theme custom CSS: one <style> after the app's own. A blocked sheet (remote loads) is never applied, whatever the setting holds. */
function paintCss(css: string | undefined): void {
  let el = document.getElementById('tabs-theme-css') as HTMLStyleElement | null
  const ok = css && !themeCssBlocked(css) ? css : ''
  if (!ok) { el?.remove(); return }
  if (!el) { el = document.createElement('style'); el.id = 'tabs-theme-css' }
  if (el.textContent !== ok) el.textContent = ok
  document.head.appendChild(el) // last in <head>, so it wins ties with the app's styles
}

type LookIn = Partial<Look> & Partial<Pick<Settings, 'theme' | 'themeLight' | 'themeDark' | 'customThemes'>>
// A published theme's background image: fetched with the app's token into a blob URL and exposed as --theme-background-image.
let bgFor = ''
let bgUrl = ''
function paintBackground(id: string, image: boolean): void {
  const root = document.documentElement
  const want = image ? id : ''
  if (want === bgFor) return
  bgFor = want
  if (bgUrl) { URL.revokeObjectURL(bgUrl); bgUrl = '' }
  root.style.removeProperty('--theme-background-image'); root.removeAttribute('data-theme-bg')
  if (!want) return
  void import('../api').then(({ api }) => api.envThemeBackground(id.replace(/^custom-env-/, ''))).then((u) => {
    if (bgFor !== want) { URL.revokeObjectURL(u); return }
    bgUrl = u; root.style.setProperty('--theme-background-image', `url("${u}")`); root.setAttribute('data-theme-bg', '')
  }, () => { bgFor = '' })
}

let lastLook: LookIn | null = null
let preview: CustomTheme | string | null = null
/** Show an unsaved theme (the editor's draft) or a saved one by id (the picker) on the whole app, or null to go back to the saved look. Nothing is cached while a preview shows. */
export function setThemePreview(draft: CustomTheme | string | null): void {
  preview = draft
  if (lastLook) applyLook(lastLook)
  else if (!draft) paintCss(undefined)
}

/** Apply a look to <html> and remember it, so the next launch paints it before Settings loads. */
export function applyLook(look: LookIn): void {
  lastLook = look
  const draft = typeof preview === 'object' ? preview : null
  const customs = draft ? [...(look.customThemes ?? []).filter((c) => c.id !== draft.id), draft] : look.customThemes
  setCustomThemes(customs)
  const flags = { wrap: look.codeWordWrap === true, rough: look.fontSmoothing === false }
  setFlags(flags)
  const attrs = draft ? { theme: draft.base as string, id: draft.id } : themeAttrs(look.theme ?? 'dark', undefined, typeof preview === 'string' ? { ...look, theme: preview } : look)
  const vars = appearanceVars(look, themeById(attrs.id))
  const glass = glassVars(look)
  paint(attrs, vars, glass)
  const css = customs?.find((c) => c.id === attrs.id)?.css
  paintCss(css)
  const src = customs?.find((c) => c.id === attrs.id)?.source
  paintBackground(src?.kind === 'env' ? src.id : '', src?.kind === 'env' && !!src.image)
  if (preview) return
  try { localStorage.setItem(CACHE, JSON.stringify({ attrs, vars, glass, flags, css })) } catch { /* no storage */ }
}

/** NM-020: the traffic lights' real place from main (win.getWindowButtonPosition + the OS's pitch): the window row, the sidebar toggle and the first sidebar row line up with them. Pure so a test reads the vars. */
export const chromeVars = (m: { x: number; cy: number; w: number }): Record<string, string> => ({ '--traffic-x': `${m.x}px`, '--traffic-cy': `${m.cy}px`, '--traffic-w': `${m.w}px` })
export function applyChromeMetrics(m: { x: number; cy: number; w: number }): void {
  for (const [k, v] of Object.entries(chromeVars(m))) document.documentElement.style.setProperty(k, v)
}

/** Run before React renders: replays the last applied look (no flash of default theme/accent on relaunch). A first launch has none and paints the default look, not the stylesheet's plain Dark. */
export function prepaint(): void {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE) ?? 'null') as { attrs: { theme: string; id: string }; vars: Record<string, string>; glass?: { on: boolean; vars: Record<string, string> }; flags?: Flags; css?: string } | null
    if (c?.flags) setFlags(c.flags)
    if (c?.attrs?.id && c.vars) paint(c.attrs, c.vars, c.glass ?? glassVars({})) // a cache from before Liquid Glass gets the default (on)
    else if (!c) { const d = DEFAULT_SETTINGS, attrs = themeAttrs(d.theme, undefined, d); paint(attrs, appearanceVars(d, themeById(attrs.id)), glassVars(d)) }
    if (c?.css) paintCss(c.css)
  } catch { /* no storage or corrupt: stylesheet defaults */ }
}
