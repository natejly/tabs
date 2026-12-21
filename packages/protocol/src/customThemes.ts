import { contrast } from './botid.js'
import { THEMES, THEME_TOKENS, isCustomThemeId, registerCustomThemes, themeById, type ThemeDef, type ThemeToken } from './themes.js'
// Owner-made themes (settings key `customThemes`): editor, import, export and per-theme CSS. The design follows T3 Code's theme editor and theme files (MIT, see THIRD_PARTY_NOTICES.md); the code is written for Tabs.

export interface CustomTheme {
  /** `custom-<slug>`. */
  id: string
  label: string
  base: 'light' | 'dark'
  /** Only the tokens that differ from the starting theme; the rest come from `from`, or the stock theme of `base`. */
  t: Partial<Record<ThemeToken, string>>
  from?: string
  /** CSS applied after the app's own, only while this theme paints. See themeCssBlocked. */
  css?: string
  /** Where an installed theme came from: an Open VSX extension (one entry per variant) or a theme published from this computer's themes folder. Edits keep it; Duplicate drops it. */
  source?: ThemeSource
}

export type ThemeSource =
  | { kind: 'openvsx'; ext: string; version: string; url: string; variant: string }
  | { kind: 'env'; id: string; at: number; image?: boolean }

export const CUSTOM_THEME_LIMIT = 40
export const THEME_CSS_MAX = 100_000
const HEX6 = /^#[0-9a-f]{6}$/i

/** A custom theme as a full ThemeDef: its overrides on top of its starting theme (or the stock theme of its base). */
export function themeFromCustom(c: CustomTheme): ThemeDef {
  const start = c.from && THEMES.some((t) => t.id === c.from && t.base === c.base) ? themeById(c.from) : themeById(c.base)
  const t = { ...start.t }
  for (const k of THEME_TOKENS) { const v = c.t[k]; if (v && HEX6.test(v)) t[k] = v.toLowerCase() }
  return { id: c.id, label: c.label, base: c.base, t }
}

/** Make these the themes every lookup (themeById, resolveTheme) can see. Call whenever settings load or change. */
export const setCustomThemes = (list: readonly CustomTheme[] | undefined): void => registerCustomThemes((list ?? []).map(themeFromCustom))

/** The first problem with a custom theme list, or null: ids, labels, hex colours, css. Used by the server before it stores anything. */
export function customThemeProblem(list: readonly CustomTheme[]): string | null {
  const seen = new Set<string>()
  for (const c of list) {
    if (!isCustomThemeId(c.id)) return `Bad theme id "${c.id}"`
    if (seen.has(c.id)) return `Duplicate theme id "${c.id}"`
    seen.add(c.id)
    if (!c.label.trim() || c.label.length > 48) return 'A theme name is 1 to 48 characters'
    for (const [k, v] of Object.entries(c.t)) if (!(THEME_TOKENS as readonly string[]).includes(k) || !HEX6.test(v ?? '')) return `"${k}" must be a #rrggbb colour`
    if (c.css !== undefined) { const why = themeCssBlocked(c.css); if (why) return why }
    if (c.source && !validSource(c.source)) return 'A theme source is not valid'
  }
  return null
}

const validSource = (s: ThemeSource): boolean => {
  if (s.kind === 'env') return /^[a-z0-9][a-z0-9_-]{0,47}$/.test(s.id) && Number.isFinite(s.at)
  if (s.kind !== 'openvsx') return false
  try { return /^[\w.-]{1,80}\.[\w.-]{1,80}$/.test(s.ext) && s.version.length <= 40 && s.variant.length <= 80 && /^https:$/.test(new URL(s.url).protocol) } catch { return false }
}

// ---- Colours -------------------------------------------------------------------------------------------------------

const clamp = (n: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, n))
const h2 = (n: number): string => Math.round(clamp(n) * 255).toString(16).padStart(2, '0')
const enc = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
const rgb = (r: number, g: number, b: number): string => '#' + h2(r) + h2(g) + h2(b)
const parseHex = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]

function oklabToHex(L: number, a: number, b: number): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return rgb(enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s))
}

/** Mix `a` toward `b` by `pct` percent (0 = a, 100 = b), both #rrggbb. */
export function mixHex(a: string, b: string, pct: number): string {
  const [x, y] = [parseHex(a), parseHex(b)]
  return rgb(...(x.map((v, i) => v + (y[i] - v) * (pct / 100)) as [number, number, number]))
}

const num = (s: string): number => (s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s))

/**
 * A literal CSS colour -> #rrggbb. Handles hex (3/4/6/8 digits), rgb(), hsl(), oklab() and oklch() with an optional alpha, which is composited over `over`.
 * Anything else (named colours, var(), color-mix()) is null: a theme file holds literals only.
 */
export function toHex(input: unknown, over = '#ffffff'): string | null {
  if (typeof input !== 'string') return null
  const s = input.trim().toLowerCase()
  let c: [number, number, number] | null = null
  let alpha = 1
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)
  if (hex) {
    let h = hex[1]
    if (h.length <= 4) h = [...h].map((x) => x + x).join('')
    c = parseHex('#' + h.slice(0, 6))
    if (h.length === 8) alpha = parseInt(h.slice(6), 16) / 255
  } else {
    const f = /^(rgba?|hsla?|oklab|oklch)\(\s*([^)]*)\)$/.exec(s)
    if (!f) return null
    const [body, a] = f[2].split('/').map((x) => x.trim())
    const p = body.split(/[\s,]+/).filter(Boolean)
    let al = a
    if (!al && p.length === 4) al = p.pop() as string
    if (al !== undefined) alpha = clamp(num(al))
    if (p.length !== 3 || p.some((x) => !Number.isFinite(parseFloat(x)))) return null
    const [x, y, z] = p
    if (f[1].startsWith('rgb')) c = [x, y, z].map((v) => clamp(v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v) / 255)) as [number, number, number]
    else if (f[1].startsWith('hsl')) {
      const hh = (((parseFloat(x) % 360) + 360) % 360) / 360, ss = clamp(num(y)), ll = clamp(num(z))
      const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss, pp = 2 * ll - q
      const k = (t: number): number => { const u = (t + 1) % 1; return u < 1 / 6 ? pp + (q - pp) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? pp + (q - pp) * (2 / 3 - u) * 6 : pp }
      c = [k(hh + 1 / 3), k(hh), k(hh - 1 / 3)]
    } else {
      const L = x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x)
      let A: number, B: number
      if (f[1] === 'oklab') { A = parseFloat(y); B = parseFloat(z) } else { const C = parseFloat(y), H = (parseFloat(z) * Math.PI) / 180; A = C * Math.cos(H); B = C * Math.sin(H) }
      c = parseHex(oklabToHex(L, A, B))
    }
  }
  const out = rgb(...c)
  return alpha >= 1 ? out : mixHex(over, out, alpha * 100)
}

// ---- Quick mode ----------------------------------------------------------------------------------------------------

/** Quick mode: two colours (background and accent) and the rest derived, in T3's editor. Status colours stay the stock ones for the base. */
export function quickTokens(base: 'light' | 'dark', bg: string, accent: string): Partial<Record<ThemeToken, string>> {
  const ink = '#0b0d18', white = '#ffffff'
  const text = contrast(white, bg) >= contrast(ink, bg) ? white : ink
  const surface = mixHex(bg, text, 5)
  const pick = (c: string): string => (contrast(white, c) >= contrast(ink, c) ? white : ink)
  return {
    bg, surface, surface2: mixHex(bg, text, 8), surfaceHover: mixHex(bg, text, 11), border: mixHex(bg, text, 14), borderStrong: mixHex(bg, text, 30),
    text, text2: mixHex(text, bg, base === 'dark' ? 20 : 22), text3: mixHex(text, bg, base === 'dark' ? 32 : 36),
    accent, accentHover: mixHex(accent, text, 14), accentFg: pick(accent), codeBg: surface,
  }
}

// ---- Custom CSS ----------------------------------------------------------------------------------------------------

// Strings and comments are removed first, as a CSS reader does; a quoted url() that is not data: or #id keeps `url(` so it is still caught.
const WS = String.raw`[ \t\n\f\r]`
const ESC = String.raw`\\(?:(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{1,5}(?![0-9a-fA-F]))(?:\r\n|[\n\r\f])?|\r\n|[^0-9a-fA-F])`
const STR = String.raw`"(?:${ESC}|[^"\\\n\r\f])*"|'(?:${ESC}|[^'\\\n\r\f])*'`
const TOKENS = new RegExp(String.raw`\/\*[\s\S]*?\*\/|url\((?!${WS}*["'])([^)]*)|url\(${WS}*(${STR})|${STR}|${ESC}`, 'gi')
const LOCAL = new RegExp(String.raw`^${WS}*["']?(?:data:|#)`, 'i')
/**
 * Why this theme CSS is refused, or null. External loading is blocked: `@import`, `image-set()`, `src()` and any `url()` that is not `data:` or `#id`.
 * CSS escapes are refused outright (they can spell `url` or `import`), and so is anything over THEME_CSS_MAX.
 */
export function themeCssBlocked(css: string): string | null {
  if (css.length > THEME_CSS_MAX) return `Theme CSS is limited to ${THEME_CSS_MAX} characters`
  const code = css.replace(TOKENS, (tok, addr?: string, str?: string) => {
    const u = addr ?? str
    if (u !== undefined) return LOCAL.test(u) ? '' : 'url('
    return tok.startsWith('/*') ? ' ' : /^["']/.test(tok) ? '' : tok
  })
  if (code.includes('\\')) return 'Theme CSS may not use escapes'
  if (/@import/i.test(code)) return 'Theme CSS cannot @import'
  if (/image-set\(|\bsrc\(/i.test(code)) return 'Theme CSS cannot use image-set()'
  if (new RegExp(String.raw`url\((?!${WS}*["']?(?:data:|#))`, 'i').test(code)) return 'Theme CSS can only use url() with data: or #id'
  return null
}

// ---- Files: export and import --------------------------------------------------------------------------------------

export const THEME_FILE_VERSION = 1
export const THEME_FILE_MAX_BYTES = 256 * 1024

/** The theme as a shareable file: T3's theme-file shape (version, name, appearance, colors, css) with Tabs' own token names as the colour roles. */
export function exportTheme(c: CustomTheme): string {
  const def = themeFromCustom(c)
  return JSON.stringify({ version: THEME_FILE_VERSION, id: c.id.replace(/^custom-/, ''), name: c.label, appearance: c.base, colors: def.t, ...(c.css ? { css: c.css } : {}) }, null, 2)
}

export const slugFromName = (name: string): string => name.trim().normalize('NFC').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'theme'
/** A free id for a name: `custom-<slug>`, numbered when taken. */
export function freeThemeId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  const base = `custom-${slugFromName(name)}`
  let id = base
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`
  return id
}

// T3 colour roles (and Tabs' own token names) -> Tabs tokens. First one present wins.
const ROLE_MAP: Record<ThemeToken, string[]> = {
  bg: ['bg', 'canvas'], surface: ['surface'], surface2: ['surface2', 'surfaceRaised'], surfaceHover: ['surfaceHover', 'sidebarRowHover', 'secondary', 'muted'],
  border: ['border'], borderStrong: ['borderStrong', 'input'], text: ['text'], text2: ['text2', 'textMuted', 'secondaryForeground'], text3: ['text3', 'mutedForeground', 'placeholder'],
  accent: ['accent', 'messageAction'], accentHover: ['accentHover', 'messageActionHover'], accentFg: ['accentFg', 'messageActionForeground', 'accentForeground'],
  ok: ['ok'], warn: ['warn', 'warning'], bad: ['bad', 'error'], info: ['info', 'update'], codeBg: ['codeBg', 'codeBackground'],
  synKeyword: ['synKeyword'], synString: ['synString'], synComment: ['synComment'], synNumber: ['synNumber'],
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function fromRoles(colors: Record<string, unknown>, bg: string | null): Partial<Record<ThemeToken, string>> | string {
  const t: Partial<Record<ThemeToken, string>> = {}
  for (const k of THEME_TOKENS) {
    for (const role of ROLE_MAP[k]) {
      if (colors[role] === undefined) continue
      const hex = toHex(colors[role], bg ?? '#ffffff')
      if (!hex) return `The colour for "${role}" must be a literal CSS colour such as #1e1e1e or oklch(0.62 0.2 280)`
      t[k] = hex
      break
    }
  }
  return t
}

/** JSON with comments and trailing commas (VS Code theme files are JSONC). Strings are kept intact. */
export function parseJsonc(text: string): unknown {
  let out = '', i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') { const m = /^"(?:\\.|[^"\\])*"/.exec(text.slice(i)); if (!m) throw new Error('Unterminated string'); out += m[0]; i += m[0].length }
    else if (ch === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++ }
    else if (ch === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 2 }
    else { out += ch; i++ }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

interface VsRule { scope?: string | string[]; settings?: { foreground?: string } }
const VS_SYN: Record<'synKeyword' | 'synString' | 'synComment' | 'synNumber', string[]> = {
  synKeyword: ['keyword', 'storage', 'keyword.control'], synString: ['string'], synComment: ['comment'], synNumber: ['constant.numeric', 'constant'],
}
/** The colour a VS Code theme gives a scope: the longest matching rule scope wins, as TextMate does. */
function vsScopeColor(rules: VsRule[], wanted: string[], bg: string): string | null {
  let best: { len: number; color: string } | null = null
  for (const r of rules) {
    const scopes = (Array.isArray(r.scope) ? r.scope : typeof r.scope === 'string' ? r.scope.split(',') : []).map((x) => x.trim())
    const fg = toHex(r.settings?.foreground, bg)
    if (!fg) continue
    for (const sc of scopes) for (const w of wanted) if ((sc === w || w.startsWith(sc + '.')) && (!best || sc.length >= best.len)) best = { len: sc.length, color: fg }
  }
  return best?.color ?? null
}

function fromVsCode(v: Record<string, unknown>, name: string): { base: 'light' | 'dark'; t: Partial<Record<ThemeToken, string>>; label: string } | string {
  const colors = isRec(v.colors) ? v.colors : {}
  const bg = toHex(colors['editor.background'] ?? colors['editorPane.background'])
  if (!bg) return 'That VS Code theme has no "editor.background" colour, so there is nothing to build a palette from.'
  const type = String(v.type ?? '').toLowerCase()
  const base: 'light' | 'dark' = type === 'light' || type === 'hc-light' ? 'light' : type === 'dark' || type === 'hc' || type === 'hc-black' ? 'dark' : contrast('#ffffff', bg) > contrast('#0b0d18', bg) ? 'dark' : 'light'
  const pick = (...keys: string[]): string | undefined => { for (const k of keys) { const h = toHex(colors[k], bg); if (h) return h } return undefined }
  const t: Partial<Record<ThemeToken, string>> = {}
  const set = (k: ThemeToken, val: string | undefined | null): void => { if (val) t[k] = val }
  set('bg', bg)
  set('surface', pick('sideBar.background', 'editorWidget.background', 'panel.background'))
  set('surface2', pick('editorGroupHeader.tabsBackground', 'input.background', 'tab.inactiveBackground'))
  set('surfaceHover', pick('list.hoverBackground', 'toolbar.hoverBackground'))
  set('border', pick('panel.border', 'editorGroup.border', 'sideBar.border', 'contrastBorder'))
  set('borderStrong', pick('input.border', 'focusBorder', 'contrastActiveBorder'))
  set('text', pick('editor.foreground', 'foreground'))
  set('text2', pick('descriptionForeground', 'sideBar.foreground'))
  set('text3', pick('disabledForeground', 'editorLineNumber.foreground'))
  set('accent', pick('button.background', 'textLink.foreground', 'focusBorder'))
  set('accentHover', pick('button.hoverBackground', 'textLink.activeForeground'))
  set('accentFg', pick('button.foreground'))
  set('ok', pick('terminal.ansiGreen', 'gitDecoration.addedResourceForeground'))
  set('warn', pick('editorWarning.foreground', 'terminal.ansiYellow'))
  set('bad', pick('editorError.foreground', 'errorForeground', 'terminal.ansiRed'))
  set('info', pick('editorInfo.foreground', 'terminal.ansiBlue'))
  set('codeBg', pick('textCodeBlock.background', 'editor.background'))
  const rules = Array.isArray(v.tokenColors) ? (v.tokenColors as VsRule[]) : []
  for (const k of Object.keys(VS_SYN) as (keyof typeof VS_SYN)[]) set(k, vsScopeColor(rules, VS_SYN[k], bg))
  const label = typeof v.name === 'string' && v.name.trim() ? v.name.trim() : name
  return { base, t, label }
}

export type ThemeImport = { themes: CustomTheme[] } | { error: string }

/**
 * Parse a pasted or dropped theme file: T3 Code's theme-file JSON (version 1; `canvas` + `accent` seeds, `colors`, `variants`, `css`) or a VS Code colour theme (colors + tokenColors, JSONC allowed).
 * A T3 file with a variant for the other appearance gives two themes. Ids are `custom-<slug>`, left for the caller to make unique.
 */
export function parseThemeImport(text: string, fallbackName = 'Imported theme'): ThemeImport {
  if (text.length > THEME_FILE_MAX_BYTES) return { error: `Theme files are only a few KB: this one is over ${THEME_FILE_MAX_BYTES / 1024} KB and was not read.` }
  let v: unknown
  try { v = parseJsonc(text) } catch { return { error: 'That is not valid JSON.' } }
  if (!isRec(v)) return { error: 'Theme files must contain a JSON object.' }
  const mk = (label: string, base: 'light' | 'dark', t: Partial<Record<ThemeToken, string>>, css?: string): CustomTheme => ({ id: `custom-${slugFromName(label)}`, label: label.slice(0, 48), base, t, ...(css ? { css } : {}) })
  if (isRec(v.colors) && ('tokenColors' in v || 'workbench' in v || Object.keys(v.colors).some((k) => k.includes('.')))) {
    const r = fromVsCode(v, fallbackName)
    if (typeof r === 'string') return { error: r }
    return { themes: [mk(r.label, r.base, r.t)] }
  }
  // T3 Code theme file
  if (v.version !== undefined && v.version !== THEME_FILE_VERSION) return { error: `This theme file uses an unsupported version. Expected ${THEME_FILE_VERSION}.` }
  const name = typeof v.name === 'string' ? v.name.trim() : ''
  if (!name || name.length > 48) return { error: 'Theme files need a name (48 characters or fewer).' }
  if (v.appearance !== 'light' && v.appearance !== 'dark') return { error: 'Theme files need an appearance of "light" or "dark".' }
  const seeded = v.canvas !== undefined && v.accent !== undefined // T3's minimal file: name, appearance, canvas and accent
  if (v.colors === undefined && seeded) v.colors = {}
  if (!isRec(v.colors)) return { error: 'Theme files need a colors object.' }
  const css = typeof v.css === 'string' && v.css ? v.css : undefined
  if (css) { const why = themeCssBlocked(css); if (why) return { error: why } }
  const base = v.appearance
  const seed = v.canvas !== undefined && v.accent !== undefined ? ((): Partial<Record<ThemeToken, string>> => { const b = toHex(v.canvas), a = toHex(v.accent); return b && a ? quickTokens(base, b, a) : {} })() : {}
  const own = fromRoles(v.colors, toHex(v.colors.canvas ?? v.colors.bg) ?? seed.bg ?? null)
  if (typeof own === 'string') return { error: own }
  if (Object.keys(own).length === 0 && Object.keys(seed).length === 0) return { error: 'Add at least one colour role to the theme file.' }
  const themes = [mk(name, base, { ...seed, ...own }, css)]
  if (isRec(v.variants)) {
    for (const [ap, vc] of Object.entries(v.variants)) {
      if ((ap !== 'light' && ap !== 'dark') || ap === base || !isRec(vc)) continue
      const t = fromRoles(vc, toHex(vc.canvas ?? vc.bg) ?? null)
      if (typeof t === 'string') return { error: t }
      themes.push({ ...mk(`${name} (${ap})`, ap, t, css) })
    }
  }
  return { themes }
}

/** Recovery (⌘⌥⇧R): leave every custom theme for the stock Light and Dark, so a sheet that hides the UI stops applying. The themes stay saved. */
export function rescuePatch(s: { theme: string; themeLight: string; themeDark: string }): { theme: string; themeLight: string; themeDark: string } {
  const stock = (id: string, base: 'light' | 'dark'): string => (isCustomThemeId(id) ? base : id)
  return { theme: isCustomThemeId(s.theme) ? themeById(s.theme).base : s.theme, themeLight: stock(s.themeLight, 'light'), themeDark: stock(s.themeDark, 'dark') }
}
