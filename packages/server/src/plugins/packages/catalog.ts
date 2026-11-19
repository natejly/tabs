import type { CatalogEntry, CatalogResponse } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { download, deps } from './net.js'
import { CtxWeakMap } from '../../rawctx.js'

export const CATALOG_MAX_BYTES = 256 * 1024
export const CATALOG_MAX_ENTRIES = 500
const TTL = 3_600_000
const bad = (m: string) => new HttpError(400, m)

export interface Repo { owner: string; repo: string; ref: string; path: string }
/** `owner/repo`, optionally `@ref` and `/path` (defaults: main, boathouse-catalog.json). Only GitHub raw files, so no other host can be named. */
export function parseRepo(raw: string): Repo {
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:@([A-Za-z0-9_.-]+))?(?:\/([A-Za-z0-9_./-]+))?$/.exec(raw.trim())
  if (!m || m[1] === '.' || m[1] === '..' || m[2] === '.' || m[2] === '..') throw bad('Use the form owner/repo, optionally owner/repo@branch/path/to/file.json.')
  if (m[3] === '.' || m[3] === '..') throw bad('The branch name is not valid.')
  const path = m[4] ?? 'boathouse-catalog.json'
  if (path.split('/').some((s) => s === '' || s === '.' || s === '..')) throw bad('The catalog path cannot contain ".." or empty parts.')
  return { owner: m[1]!, repo: m[2]!, ref: m[3] ?? 'main', path }
}
export const rawUrl = (r: Repo): string => `https://raw.githubusercontent.com/${r.owner}/${r.repo}/${r.ref}/${r.path}`

const isHash = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

/** `{format: 1, plugins: [...]}`. Anything off rejects the whole file (the owner is trusting the list as a whole). */
export function parseCatalog(text: string): CatalogEntry[] {
  let j: { format?: unknown; plugins?: unknown }
  try { j = JSON.parse(text) } catch { throw bad('The catalog is not valid JSON.') }
  if (!j || typeof j !== 'object' || j.format !== 1) throw bad('The catalog must have "format": 1.')
  if (!Array.isArray(j.plugins)) throw bad('The catalog needs a "plugins" list.')
  if (j.plugins.length > CATALOG_MAX_ENTRIES) throw bad(`The catalog lists more than ${CATALOG_MAX_ENTRIES} plugins.`)
  const seen = new Set<string>()
  return j.plugins.map((e: Record<string, unknown>, i) => {
    const at = `Catalog entry ${i + 1}${typeof e?.id === 'string' ? ` (${e.id})` : ''}`
    if (!e || typeof e !== 'object') throw bad(`${at} is not an object.`)
    if (!str(e.id, 32) || !/^[a-z][a-z0-9-]{1,31}$/.test(e.id)) throw bad(`${at} needs a valid id.`)
    if (seen.has(e.id)) throw bad(`${at}: the id appears twice.`)
    seen.add(e.id)
    if (!str(e.name, 100) || !str(e.version, 50) || !str(e.description, 200)) throw bad(`${at} needs a name, version and description.`)
    let url: URL
    try { url = new URL(String(e.url)) } catch { throw bad(`${at} has an invalid url.`) }
    if (url.protocol !== 'https:') throw bad(`${at} must use an https:// url.`)
    if (!isHash(e.sha256)) throw bad(`${at} needs a sha256 (64 hex characters).`)
    return {
      id: e.id, name: e.name, version: e.version, description: e.description, url: url.toString(), sha256: e.sha256,
      ...(typeof e.icon === 'string' ? { icon: e.icon.slice(0, 40) } : {}),
      ...(typeof e.homepage === 'string' && e.homepage.startsWith('https://') ? { homepage: e.homepage.slice(0, 300) } : {}),
    }
  })
}

const cache = new CtxWeakMap<{ repo: string; at: number; entries: CatalogEntry[] }>()
/** The configured catalog. Fetches only when the owner asks: a click, never at boot; cached for an hour unless `refresh`. */
export async function loadCatalog(ctx: Ctx, refresh = false): Promise<CatalogResponse | null> {
  const repo = ctx.settings.get().pluginCatalog.trim()
  if (!repo) return null
  const hit = cache.get(ctx)
  if (!refresh && hit && hit.repo === repo && deps.now() - hit.at < TTL) return { repo, entries: hit.entries, fetchedAt: hit.at }
  const buf = await download(rawUrl(parseRepo(repo)), { max: CATALOG_MAX_BYTES, redirects: 0 })
  const entries = parseCatalog(buf.toString('utf8'))
  const at = deps.now()
  cache.set(ctx, { repo, at, entries })
  return { repo, entries, fetchedAt: at }
}
