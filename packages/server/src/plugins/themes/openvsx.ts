import path from 'node:path'
import { CUSTOM_THEME_LIMIT, THEME_FILE_MAX_BYTES, freeThemeId, parseJsonc, parseThemeImport, themeById, type CustomTheme } from '@boathouse/protocol'

// Community themes from Open VSX (open-vsx.org), the open registry of VS Code extensions. Read-only: a search, then the extension's manifest and theme files.
// Only that one host is ever called, and every URL is built here from validated names, never taken from a response.

export const OPEN_VSX = 'https://open-vsx.org'
export type Fetcher = (url: string) => Promise<Response>
export const SORTS = { relevance: 'relevance', downloads: 'downloadCount', rating: 'averageRating', newest: 'timestamp' } as const
export type Sort = keyof typeof SORTS
export const PAGE = 20
const NAME = /^[\w.-]{1,80}$/
const VERSION = /^[\w.+-]{1,40}$/
const MAX_JSON = 1024 * 1024
const MAX_VARIANTS = 24

export interface ExtHit { ext: string; name: string; description: string; version: string; downloads: number; rating: number; ratings: number; updated: string; url: string; icon?: string }
export const extOf = (ns: string, name: string): string => `${ns}.${name}`
export const pageUrl = (ns: string, name: string): string => `${OPEN_VSX}/extension/${ns}/${name}`
/** `ns.name` -> its two parts, or null. A namespace and an extension name never contain a dot in Open VSX's own addresses, so the first dot splits. */
export function splitExt(ext: string): { ns: string; name: string } | null {
  const i = ext.indexOf('.')
  const ns = ext.slice(0, i), name = ext.slice(i + 1)
  return i > 0 && NAME.test(ns) && NAME.test(name) ? { ns, name } : null
}

async function getText(f: Fetcher, url: string, max: number): Promise<string> {
  const res = await f(url)
  if (!res.ok) throw new Error(`Open VSX answered ${res.status}`)
  const len = Number(res.headers.get('content-length') ?? 0)
  if (len > max) throw new Error('Open VSX sent more than expected')
  const text = await res.text()
  if (text.length > max) throw new Error('Open VSX sent more than expected')
  return text
}
const getJson = async (f: Fetcher, url: string, max = MAX_JSON): Promise<Record<string, unknown>> => {
  const v: unknown = JSON.parse(await getText(f, url, max))
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Open VSX sent something unexpected')
  return v as Record<string, unknown>
}
const str = (v: unknown, max = 400): string => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Theme extensions, by relevance, downloads, rating or newest; an empty query is the Popular list. */
export async function searchThemes(f: Fetcher, o: { q?: string; sort?: Sort; offset?: number }): Promise<{ total: number; offset: number; items: ExtHit[] }> {
  const sort = SORTS[o.sort ?? 'downloads'] ? (o.sort ?? 'downloads') : 'downloads'
  const offset = Math.max(0, Math.min(10_000, Math.floor(o.offset ?? 0)))
  const qs = new URLSearchParams({ category: 'Themes', sortBy: SORTS[sort], sortOrder: 'desc', size: String(PAGE), offset: String(offset) })
  if (o.q?.trim()) qs.set('query', o.q.trim().slice(0, 120))
  const j = await getJson(f, `${OPEN_VSX}/api/-/search?${qs}`)
  const items: ExtHit[] = []
  for (const x of Array.isArray(j.extensions) ? (j.extensions as Record<string, unknown>[]) : []) {
    const ns = str(x.namespace, 80), name = str(x.name, 80)
    if (!NAME.test(ns) || !NAME.test(name)) continue
    if (/\bicons?\b/i.test(`${str(x.displayName, 120)} ${name}`)) continue // an icon pack has no colours to install
    const files = (x.files ?? {}) as Record<string, unknown>
    const icon = str(files.icon, 500)
    items.push({ ext: extOf(ns, name), name: str(x.displayName, 120) || name, description: str(x.description, 300), version: str(x.version, 40), downloads: num(x.downloadCount), rating: num(x.averageRating), ratings: num(x.reviewCount), updated: str(x.timestamp, 40), url: pageUrl(ns, name), ...(/^https:\/\/open-vsx\.org\//.test(icon) ? { icon } : {}) })
  }
  return { total: num(j.totalSize), offset, items }
}

const UI: Record<string, 'light' | 'dark'> = { vs: 'light', 'vs-dark': 'dark', 'hc-black': 'dark', hc: 'dark', 'hc-light': 'light' }

/** A theme file with its `include` chain folded in (VS Code themes extend a base file); colours and rules of the including file win. */
async function loadTheme(f: Fetcher, base: string, rel: string, depth = 0): Promise<Record<string, unknown>> {
  const clean = path.posix.normalize(rel.replace(/^\.\//, ''))
  if (!clean || clean.startsWith('..') || path.posix.isAbsolute(clean) || clean.includes('\0')) throw new Error(`Unsafe theme path "${rel}"`)
  const v = parseJsonc(await getText(f, `${base}/${clean.split('/').map(encodeURIComponent).join('/')}`, THEME_FILE_MAX_BYTES)) as Record<string, unknown>
  if (typeof v.include !== 'string' || depth >= 3) return v
  const parent = await loadTheme(f, base, path.posix.join(path.posix.dirname(clean), v.include), depth + 1)
  return {
    ...parent, ...v, include: undefined,
    colors: { ...((parent.colors as object) ?? {}), ...((v.colors as object) ?? {}) },
    tokenColors: [...(Array.isArray(parent.tokenColors) ? parent.tokenColors : []), ...(Array.isArray(v.tokenColors) ? v.tokenColors : [])],
  }
}

export interface Fetched { ext: string; version: string; url: string; displayName: string; themes: { variant: string; theme: CustomTheme }[]; skipped: string[] }

/** The theme variants one extension contributes, as custom themes. A variant that cannot be read is listed in `skipped` with the reason. */
export async function fetchExtension(f: Fetcher, ext: string): Promise<Fetched> {
  const p = splitExt(ext)
  if (!p) throw new Error('That is not an extension id (publisher.name)')
  const meta = await getJson(f, `${OPEN_VSX}/api/${p.ns}/${p.name}`)
  const version = str(meta.version, 40)
  if (!VERSION.test(version)) throw new Error('Open VSX sent no version for that extension')
  const root = `${OPEN_VSX}/api/${p.ns}/${p.name}/${version}/file`
  const manifest = await getJson(f, `${root}/package.json`)
  const contributed = ((manifest.contributes ?? {}) as { themes?: unknown }).themes
  const list = (Array.isArray(contributed) ? contributed : []).filter((t): t is { label: string; uiTheme?: string; path: string } => !!t && typeof (t as { path?: unknown }).path === 'string').slice(0, MAX_VARIANTS)
  if (!list.length) throw new Error('That extension contributes no colour themes')
  const out: Fetched = { ext, version, url: pageUrl(p.ns, p.name), displayName: str(meta.displayName, 120) || p.name, themes: [], skipped: [] }
  const taken: string[] = []
  for (const t of list) {
    const variant = (str(t.label, 80) || path.posix.basename(t.path)).trim()
    try {
      const v = await loadTheme(f, root, t.path)
      const ui = UI[str(t.uiTheme, 20)]
      const named = { ...v, name: variant, ...(v.type === undefined && ui ? { type: ui === 'light' ? 'light' : 'dark' } : {}) }
      const r = parseThemeImport(JSON.stringify(named), variant)
      if ('error' in r) { out.skipped.push(`${variant}: ${r.error}`); continue }
      const theme = r.themes[0]!
      theme.id = freeThemeId(variant, taken)
      taken.push(theme.id)
      out.themes.push({ variant, theme: { ...theme, source: { kind: 'openvsx', ext, version, url: out.url, variant } } })
    } catch (e) { out.skipped.push(`${variant}: ${(e as Error).message}`) }
  }
  if (!out.themes.length) throw new Error(`None of its themes could be read (${out.skipped.join('; ')})`)
  return out
}

/** The owner's custom themes with this extension's variants installed or updated in place (same variant name keeps its id); variants it dropped are removed. */
export function installCollection(list: readonly CustomTheme[], got: Fetched): { list: CustomTheme[]; added: CustomTheme[] } | { error: string } {
  const isMine = (c: CustomTheme): boolean => c.source?.kind === 'openvsx' && c.source.ext === got.ext
  const old = list.filter(isMine)
  const next = list.filter((c) => !isMine(c) || got.themes.some((t) => c.source?.kind === 'openvsx' && c.source.variant === t.variant))
  const added: CustomTheme[] = []
  for (const { variant, theme } of got.themes) {
    const had = old.find((c) => c.source?.kind === 'openvsx' && c.source.variant === variant)
    const id = had?.id ?? freeThemeId(variant, next.map((c) => c.id))
    let label = had?.label ?? theme.label
    if (next.some((c) => c.id !== id && c.label.trim().toLowerCase() === label.trim().toLowerCase())) label = `${label} (${got.ext})`.slice(0, 48)
    const t: CustomTheme = { ...theme, id, label }
    const at = next.findIndex((c) => c.id === id)
    if (at >= 0) next[at] = t
    else next.push(t)
    added.push(t)
  }
  return next.length > CUSTOM_THEME_LIMIT ? { error: `You can keep ${CUSTOM_THEME_LIMIT} custom themes. Remove some first.` } : { list: next, added }
}

/** The settings patch for themes that were just removed while in use: that half goes back to the stock theme. Call before registering the new list, so the old base is still known. */
export function afterRemoval(s: { theme: string; themeLight: string; themeDark: string }, gone: ReadonlySet<string>): Partial<{ theme: string; themeLight: string; themeDark: string }> {
  const p: Partial<{ theme: string; themeLight: string; themeDark: string }> = {}
  if (gone.has(s.themeLight)) p.themeLight = 'light'
  if (gone.has(s.themeDark)) p.themeDark = 'dark'
  if (gone.has(s.theme)) p.theme = themeById(s.theme).base
  return p
}
