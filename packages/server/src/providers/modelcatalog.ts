import fs from 'node:fs'
import path from 'node:path'
import { FALLBACK_CLAUDE_MODELS, type CatalogModel, type ModelCatalogStatus } from '@boathouse/protocol'
import { apiKey } from '../config.js'
import type { Ctx } from '../ctx.js'

/**
 * The Claude model list, asked of the provider at runtime instead of written into the code.
 * Sources, first that answers with at least one model: Anthropic's Models API (an API key in the environment, else a Claude sign-in token a plugin can read),
 * then what the Claude CLI itself reports (registered by the claude-code plugin). The answer is kept in memory and in `<dataRoot>/models-cache.json`;
 * a failed fetch keeps the last list, and only with no list at all does the built-in FALLBACK_CLAUDE_MODELS apply.
 * Process-wide like providers/registry.ts (one data root per process), so splitModel and capsOf stay synchronous.
 */
type Root = Pick<Ctx, 'cfg'>
export interface CatalogAuth { apiKey?: string; token?: string }

const API = 'https://api.anthropic.com'
const API_VERSION = '2023-06-01'
const OAUTH_BETA = 'oauth-2025-04-20'
const ID = /^claude-[\w.-]{1,80}$/
const MAX_PAGES = 20
const FETCH_TIMEOUT_MS = 15_000
/** A list younger than this is not fetched again unless the owner asks (Settings > Models > Refresh models). */
export const REFRESH_MS = 4 * 3600_000
const CACHE_FILE = 'models-cache.json'
/** e2e seam, read only under BOATHOUSE_FAKE_PROVIDER=1: `{ pages: [<Models API page>, ...] }` served instead of the network. */
const FAKE_FILE = 'fake-models.json'

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const pos = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)

/** A failure whose message is safe to show the owner (a status or a plain sentence, never a header or a body). */
export class CatalogError extends Error {}

// ---- parsing, order, families ----

/** One page of `GET /v1/models`: `{ data: [{ id, display_name, created_at, max_input_tokens, max_tokens }], has_more, last_id }`. Rows that are not Claude model ids are dropped. */
export function parseModelsPage(j: unknown): { models: CatalogModel[]; hasMore: boolean; lastId?: string } {
  const o = isObj(j) ? j : {}
  const data = Array.isArray(o.data) ? o.data : []
  const models = data.flatMap((m): CatalogModel[] => {
    if (!isObj(m) || typeof m.id !== 'string' || !ID.test(m.id)) return []
    const at = typeof m.created_at === 'string' ? Date.parse(m.created_at) : NaN
    const label = typeof m.display_name === 'string' ? m.display_name.trim().slice(0, 80) : ''
    const win = pos(m.max_input_tokens), out = pos(m.max_tokens)
    return [{ id: m.id, ...(label ? { label } : {}), ...(at > 0 ? { createdAt: at } : {}), ...(win ? { contextWindow: win } : {}), ...(out ? { maxOutput: out } : {}) }]
  })
  const last = data.at(-1)
  const lastId = typeof o.last_id === 'string' ? o.last_id : isObj(last) && typeof last.id === 'string' ? last.id : undefined
  return { models, hasMore: o.has_more === true, ...(lastId ? { lastId } : {}) }
}

/** `claude-opus-5-6` -> `opus`; the older `claude-3-5-sonnet-20241022` -> `sonnet`. Any word counts, so a family released later needs no change here. */
export const claudeFamily = (id: string): string | undefined => /^claude-(?:\d+(?:-\d+)*-)?([a-z]+)(?=-|$)/.exec(id)?.[1]
/** The version numbers of an id, dates left out: `claude-opus-4-1-20250805` -> [4, 1]. */
export function claudeVersion(id: string): number[] {
  const fam = claudeFamily(id)
  if (!fam) return []
  const rest = id.slice('claude-'.length)
  const at = rest.indexOf(fam)
  const nums = (s: string): number[] => (s.match(/\d+/g) ?? []).filter((n) => n.length < 8).map(Number)
  const after = nums(rest.slice(at + fam.length))
  return after.length ? after : nums(rest.slice(0, at))
}
const byVersion = (a: string, b: string): number => {
  const x = claudeVersion(a), y = claudeVersion(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] ?? 0) - (x[i] ?? 0); if (d) return d }
  return 0
}
/** Newest first: by `created_at` when both rows have one, else by version number, else by id (stable). */
const newer = (a: CatalogModel, b: CatalogModel): number =>
  (a.createdAt !== undefined && b.createdAt !== undefined && a.createdAt !== b.createdAt ? b.createdAt - a.createdAt : byVersion(a.id, b.id)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
export const sortNewest = (list: readonly CatalogModel[]): CatalogModel[] => [...list].sort(newer)
/**
 * A list with no dates (the CLI's, the built-in one) reads best by family: families in the order they first appear, newest version first inside each.
 */
export function byFamily(list: readonly CatalogModel[]): CatalogModel[] {
  const fams = [...new Set(list.map((m) => claudeFamily(m.id) ?? ''))]
  return fams.flatMap((f) => sortNewest(list.filter((m) => (claudeFamily(m.id) ?? '') === f)))
}
/** The newest model of a family in a list, or undefined when the list has none. */
export const newestOf = (family: string, list: readonly CatalogModel[] = claudeCatalog()): CatalogModel | undefined => sortNewest(list.filter((m) => claudeFamily(m.id) === family))[0]
/** The families a list holds, in the list's order (newest model first). */
export const familiesOf = (list: readonly CatalogModel[] = claudeCatalog()): string[] => [...new Set(list.flatMap((m) => claudeFamily(m.id) ?? []))]

/** The family "latest", "best" and "default" mean: the app's main model family. */
export const DEFAULT_FAMILY = 'opus'
const GENERIC = new Set(['latest', 'best', 'default'])
/**
 * A model word to a full id from the live list: a family name ("opus", "sonnet", "haiku", or any family the list holds) is its newest model,
 * and "latest" / "best" / "default" are the newest of the main family. A `[1m]` suffix is kept. Undefined when the word is not an alias (a full id is not one).
 */
export function resolveClaudeAlias(word: string, list: readonly CatalogModel[] = claudeCatalog()): string | undefined {
  const m = /^([a-z]+)(\[1m\])?$/i.exec(word.trim())
  if (!m) return undefined
  const w = m[1]!.toLowerCase()
  const fam = GENERIC.has(w) ? DEFAULT_FAMILY : w
  const hit = newestOf(fam, list) ?? newestOf(fam, FALLBACK_CLAUDE_MODELS) ?? (GENERIC.has(w) ? sortNewest(list)[0] : undefined)
  return hit ? `${hit.id}${m[2] ?? ''}` : undefined
}
/** The id a chat runs on when nothing names a Claude model: the newest of the main family. */
export const defaultClaudeId = (): string => resolveClaudeAlias(DEFAULT_FAMILY) ?? FALLBACK_CLAUDE_MODELS[0]!.id

// ---- the Models API ----

/** Every page of `GET /v1/models`, newest first. Auth is an API key (`x-api-key`) or a Claude sign-in token (`Authorization: Bearer`). */
export async function fetchAnthropicModels(f: typeof fetch, auth: CatalogAuth, base: string = API): Promise<CatalogModel[]> {
  if (!auth.apiKey && !auth.token) throw new CatalogError('No Anthropic credential to list models with.')
  const headers: Record<string, string> = { 'anthropic-version': API_VERSION, ...(auth.apiKey ? { 'x-api-key': auth.apiKey } : { authorization: `Bearer ${auth.token}`, 'anthropic-beta': OAUTH_BETA }) }
  const out = new Map<string, CatalogModel>()
  let after: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const u = new URL('/v1/models', base)
    u.searchParams.set('limit', '1000')
    if (after) u.searchParams.set('after_id', after)
    let r: Response
    try { r = await f(u, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }) } catch { throw new CatalogError('The Models API could not be reached.') } // the cause is dropped: it can quote the request
    if (!r.ok) throw new CatalogError(`The Models API answered HTTP ${r.status}.`)
    let body: unknown
    try { body = await r.json() } catch { throw new CatalogError('The Models API did not answer with JSON.') }
    const p = parseModelsPage(body)
    for (const m of p.models) if (!out.has(m.id)) out.set(m.id, m)
    if (!p.hasMore || !p.lastId || p.lastId === after) break
    after = p.lastId
  }
  return sortNewest([...out.values()])
}

// ---- state: memory, disk, fallback ----

interface Live { models: CatalogModel[]; source: 'api' | 'cli'; at: number }
let live: Live | undefined
let cached = false
let lastError: string | undefined
let lastTry = 0
let loadedRoot: string | undefined
let inflight: Promise<ModelCatalogStatus> | undefined

/** The current list: the last fetched or cached one, else the built-in fallback. Newest first. */
export const claudeCatalog = (): readonly CatalogModel[] => live?.models ?? FALLBACK_CLAUDE_MODELS
export const catalogModel = (id: string): CatalogModel | undefined => claudeCatalog().find((m) => m.id === id.replace(/\[1m\]$/i, ''))
export const catalogStatus = (): ModelCatalogStatus =>
  live ? { source: live.source, at: live.at, cached, count: live.models.length, ...(lastError ? { error: lastError } : {}) }
    : { source: 'fallback', cached: false, count: FALLBACK_CLAUDE_MODELS.length, ...(lastError ? { error: lastError } : {}) }

const changed = new Set<() => void>()
/** Run `fn` whenever the list changes. Returns the unsubscribe. */
export const onCatalogChanged = (fn: () => void): (() => void) => { changed.add(fn); return () => { changed.delete(fn) } }
const emit = (): void => { for (const f of changed) { try { f() } catch { /* a listener must never break a refresh */ } } }

const clean = (v: unknown): CatalogModel[] => (Array.isArray(v) ? v : []).flatMap((m): CatalogModel[] => {
  if (!isObj(m) || typeof m.id !== 'string' || !ID.test(m.id)) return []
  return [{ id: m.id, ...(typeof m.label === 'string' && m.label ? { label: m.label.slice(0, 80) } : {}), ...(pos(m.createdAt) ? { createdAt: pos(m.createdAt) } : {}), ...(pos(m.contextWindow) ? { contextWindow: pos(m.contextWindow) } : {}), ...(pos(m.maxOutput) ? { maxOutput: pos(m.maxOutput) } : {}) }]
})

/** Read the on-disk list once per data root. A missing or damaged file leaves the fallback in place. */
export function loadCatalog(dataRoot: string): void {
  if (loadedRoot === dataRoot) return
  loadedRoot = dataRoot
  live = undefined; cached = false; lastError = undefined; lastTry = 0
  try {
    const j: unknown = JSON.parse(fs.readFileSync(path.join(dataRoot, CACHE_FILE), 'utf8'))
    const c = isObj(j) && isObj(j.claude) ? j.claude : undefined
    const models = clean(c?.models)
    if (c && models.length && (c.source === 'api' || c.source === 'cli')) { live = { models, source: c.source, at: pos(c.at) ?? 0 }; cached = true } // saved in display order
  } catch { /* no cache yet */ }
  if (live) emit()
}
function saveCatalog(dataRoot: string, l: Live): void {
  try {
    const f = path.join(dataRoot, CACHE_FILE), tmp = `${f}.${process.pid}.tmp`
    fs.mkdirSync(dataRoot, { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, claude: l }), { mode: 0o600 })
    fs.renameSync(tmp, f)
  } catch { /* the list still serves from memory */ }
}
/** Tests only: forget everything, including which data root was loaded. */
export function resetCatalog(): void { live = undefined; cached = false; lastError = undefined; lastTry = 0; loadedRoot = undefined; inflight = undefined }

// ---- sources ----

let tokenSource: ((ctx: Ctx) => string | undefined | Promise<string | undefined>) | undefined
/** A plugin that can read the Claude sign-in's token registers it here (the same pattern as providers/keys.ts setCliProvider). */
export const setCatalogToken = (fn: typeof tokenSource): void => { tokenSource = fn }
let cliSource: ((ctx: Ctx) => Promise<CatalogModel[] | undefined>) | undefined
/** The claude-code plugin registers what the Claude CLI itself lists (the Agent SDK's supported models). */
export const setCatalogCli = (fn: typeof cliSource): void => { cliSource = fn }

/** The fake provider's Models API: pages from a file in the data root, walked by `after_id` like the real one. Undefined when the file is absent. */
function fakeFetch(dataRoot: string): typeof fetch | undefined {
  let pages: unknown[]
  try { const j: unknown = JSON.parse(fs.readFileSync(path.join(dataRoot, FAKE_FILE), 'utf8')); pages = isObj(j) && Array.isArray(j.pages) ? j.pages : [] } catch { return undefined }
  return (async (input: Parameters<typeof fetch>[0]) => {
    const after = new URL(String(input)).searchParams.get('after_id')
    const at = after ? pages.findIndex((p) => isObj(p) && p.last_id === after) + 1 : 0
    return new Response(JSON.stringify(pages[at] ?? { data: [], has_more: false }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

export interface RefreshOpts {
  /** Fetch even when the list is fresh (the owner's Refresh models). */
  force?: boolean
  now?: () => number
  /** Tests: the transport, the credential and the CLI's answer. */
  fetch?: typeof fetch
  auth?: CatalogAuth
  cli?: () => Promise<CatalogModel[] | undefined>
}

async function fetchLive(ctx: Root, o: RefreshOpts): Promise<{ models: CatalogModel[]; source: 'api' | 'cli' } | { error: string }> {
  const fake = process.env.BOATHOUSE_FAKE_PROVIDER === '1'
  const testing = process.env.NODE_TEST_CONTEXT !== undefined
  const errors: string[] = []
  // Never the real network from a unit test or the fake provider.
  const transport = o.fetch ?? (fake ? fakeFetch(ctx.cfg.dataRoot) : testing ? undefined : fetch)
  if (transport) {
    try {
      const key = apiKey()
      const auth: CatalogAuth | undefined = o.auth ?? (fake ? { apiKey: 'fake' } : key ? { apiKey: key } : await Promise.resolve(tokenSource?.(ctx as Ctx)).then((token) => (token ? { token } : undefined), () => undefined))
      if (auth) {
        const models = await fetchAnthropicModels(transport, auth)
        if (models.length) return { models, source: 'api' }
        errors.push('The Models API listed no models.')
      }
    } catch (e) { errors.push(e instanceof CatalogError ? e.message : 'The Models API could not be read.') }
  }
  const cli = o.cli ?? (fake || !cliSource ? undefined : () => cliSource!(ctx as Ctx))
  if (cli) {
    try {
      const listed = clean(await cli())
      // The CLI's list is its menu, not what the account may run: it can trail a release (2.1.352 listed Opus 5.5 as newest while claude-opus-5-6 ran on the same sign-in).
      // So the built-in list is added to it; a model the account cannot use fails at the CLI with its own message, never a quiet swap.
      if (listed.length) return { models: byFamily([...FALLBACK_CLAUDE_MODELS, ...listed].filter((m, i, a) => a.findIndex((x) => x.id === m.id) === i)), source: 'cli' }
    } catch { errors.push('The Claude CLI could not be asked for its models.') }
  }
  return { error: errors[0] ?? 'Sign in to Claude (or set an Anthropic API key) to list models.' }
}

/**
 * Fetch the list when it is older than REFRESH_MS (or `force`). Success replaces memory and disk; failure keeps the last list and records why.
 * Concurrent calls share one fetch. Never throws.
 */
export function refreshCatalog(ctx: Root, o: RefreshOpts = {}): Promise<ModelCatalogStatus> {
  loadCatalog(ctx.cfg.dataRoot)
  const now = (o.now ?? Date.now)()
  if (inflight) return inflight
  if (!o.force && lastTry && now - lastTry < REFRESH_MS) return Promise.resolve(catalogStatus())
  lastTry = now
  inflight = (async () => {
    try {
      const got = await fetchLive(ctx, o).catch((): { error: string } => ({ error: 'The model list could not be read.' }))
      if ('error' in got) { lastError = got.error; cached = !!live }
      else {
        live = { ...got, at: now }
        cached = false; lastError = undefined
        saveCatalog(ctx.cfg.dataRoot, live)
        emit()
      }
    } finally { inflight = undefined }
    return catalogStatus()
  })()
  return inflight
}
