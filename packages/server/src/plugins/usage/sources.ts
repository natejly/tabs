import { parseSecretRef } from '@boathouse/protocol'
import { derefSecret, onProviderRemoved } from '../secrets/providers.js'
import { z } from 'zod'
import type { UsageLimitAccount, UsageSourceKind, UsageSourceView } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { open, seal } from '../../secrets.js'
import { HttpError, uid } from '../../util.js'
import { readHttpSource, readHub, SourceError, type Fetch } from './quota.js'

/** Test seam: the network. */
export const deps: { fetch: Fetch } = { fetch: (...a) => globalThis.fetch(...a) }

interface Stored { id: string; kind: UsageSourceKind; label: string; url: string; /** sealed bearer token or management key. */ sealed?: string; profile?: string; createdAt: number }
const coll = (ctx: Ctx) => ctx.store<Stored>('usage_sources')
export const MAX_SOURCES = 10
const PROFILE = /^(claude-code|codex):[A-Za-z0-9_-]{1,40}$/

/** Address without credentials or query: a token pasted into the URL never comes back out. */
const shown = (url: string): string => { try { const u = new URL(url); u.username = ''; u.password = ''; u.search = ''; u.hash = ''; return u.toString() } catch { return '' } }
const labelOf = (s: { label: string; url: string }): string => s.label || (() => { try { return new URL(s.url).host } catch { return 'Quota source' } })()

interface Reading { at: number; checkedAt: number; accounts: UsageLimitAccount[]; unread: string[]; error?: string }
const cache = new Map<string, Reading>()
export const forgetSources = (): void => cache.clear()
const TTL = { http: 60_000, cliproxy: 5 * 60_000 } // each hub read makes management calls for every account

export const sourceBody = z.object({
  kind: z.enum(['http', 'cliproxy']),
  label: z.string().trim().max(80).default(''),
  url: z.string().trim().max(500).url().regex(/^https?:\/\//i, 'The address must start with http:// or https://'),
  key: z.string().max(700).optional(),
  profile: z.string().regex(PROFILE).nullable().optional(),
})
export type SourceBody = z.infer<typeof sourceBody>

async function key(ctx: Ctx, s: Stored): Promise<string | undefined> { return s.sealed ? derefSecret(ctx, open(ctx.cfg.dataRoot, s.sealed)) : undefined } // a secret-provider reference is read now

async function read(f: Fetch, s: { id: string; kind: UsageSourceKind; label: string; url: string; profile?: string }, secret: string | undefined, now: number): Promise<{ accounts: UsageLimitAccount[]; unread: string[] }> {
  const label = labelOf(s)
  if (s.kind === 'http') {
    const accounts = (await readHttpSource(f, s.url, secret)).map((a): UsageLimitAccount => {
      const profile = s.profile ?? (a.instance && PROFILE.test(a.instance) ? a.instance : undefined)
      return { provider: 'http', account: a.label, windows: a.windows, checkedAt: now, unverified: true, source: { id: s.id, label, accountId: a.id }, ...(profile ? { profile } : {}) }
    })
    return { accounts, unread: [] }
  }
  if (!secret) throw new SourceError('A hub needs its management key.')
  const hub = await readHub(f, { url: s.url, key: secret }, now)
  return {
    unread: hub.unread,
    accounts: hub.accounts.map((a): UsageLimitAccount => ({
      provider: a.provider, account: a.email ?? a.id, ...(a.plan ? { plan: a.plan } : {}), windows: a.windows, checkedAt: now, unverified: true,
      source: { id: s.id, label, accountId: a.id }, ...(s.profile ? { profile: s.profile } : {}), ...(a.credits ? { resetCredits: a.credits } : {}), ...(a.error ? { stale: a.error } : {}),
    })),
  }
}

/** One source's reading, cached. A failed read keeps the last good one (marked old) so a blip does not blank the page. */
async function cached(ctx: Ctx, s: Stored, fresh: boolean): Promise<Reading> {
  const now = Date.now()
  const have = cache.get(s.id)
  if (have && !fresh && now - have.at < TTL[s.kind]) return have
  try {
    const r = await read(deps.fetch, s, await key(ctx, s), now)
    const next = { at: now, checkedAt: now, ...r }
    cache.set(s.id, next)
    return next
  } catch (e) {
    const msg = e instanceof SourceError ? e.message : 'The source could not be read.'
    const next: Reading = { at: now, checkedAt: have?.checkedAt ?? now, accounts: (have?.accounts ?? []).map((a) => ({ ...a, stale: msg })), unread: have?.unread ?? [], error: msg }
    cache.set(s.id, next)
    return next
  }
}

export const sourcesOn = (ctx: Ctx): boolean => ctx.settings.get().usageSources.enabled

/** Accounts of every outside source, for the Limits page. Nothing is fetched while the setting is off. */
export async function sourceAccounts(ctx: Ctx, fresh = false): Promise<{ accounts: UsageLimitAccount[]; notices: string[] }> {
  if (!sourcesOn(ctx)) return { accounts: [], notices: [] }
  const rs = await Promise.all(coll(ctx).list().map(async (s) => ({ s, r: await cached(ctx, s, fresh) })))
  return { accounts: rs.flatMap(({ r }) => r.accounts), notices: rs.flatMap(({ s, r }) => [...(r.error && !r.accounts.length ? [`${labelOf(s)}: ${r.error}`] : []), ...r.accounts.filter((a) => a.stale && !a.windows.length).map((a) => `${labelOf(s)}: ${a.account} could not be read (${a.stale})`)]) }
}

export function listSources(ctx: Ctx): UsageSourceView[] {
  return coll(ctx).list().map((s) => {
    const r = cache.get(s.id)
    return { id: s.id, kind: s.kind, label: labelOf(s), url: shown(s.url), hasKey: !!s.sealed, ...(s.profile ? { profile: s.profile } : {}), ...(r ? { checkedAt: r.checkedAt, accounts: r.accounts.length, ...(r.error ? { error: r.error } : {}), ...(r.unread.length ? { unreadProviders: r.unread } : {}) } : {}) }
  })
}

export function addSource(ctx: Ctx, b: SourceBody): UsageSourceView[] {
  if (coll(ctx).list().length >= MAX_SOURCES) throw new HttpError(400, `At most ${MAX_SOURCES} sources`)
  if (b.kind === 'cliproxy' && !b.key) throw new HttpError(400, 'A hub needs its management key')
  coll(ctx).put({ id: uid(), kind: b.kind, label: b.label, url: b.url, ...(b.key ? { sealed: seal(ctx.cfg.dataRoot, b.key) } : {}), ...(b.profile ? { profile: b.profile } : {}), createdAt: Date.now() })
  return listSources(ctx)
}

/** A key of `null` removes it, undefined keeps it. */
export function editSource(ctx: Ctx, id: string, b: { label?: string; profile?: string | null; key?: string | null }): UsageSourceView[] {
  const s = coll(ctx).get(id)
  if (!s) throw new HttpError(404, 'No such source')
  const next: Stored = { ...s, ...(b.label !== undefined ? { label: b.label } : {}) }
  if (b.profile === null) delete next.profile; else if (b.profile) next.profile = b.profile
  if (b.key === null) { if (s.kind === 'cliproxy') throw new HttpError(400, 'A hub needs its management key'); delete next.sealed } else if (b.key) next.sealed = seal(ctx.cfg.dataRoot, b.key)
  coll(ctx).put(next)
  cache.delete(id)
  return listSources(ctx)
}

export function removeSource(ctx: Ctx, id: string): UsageSourceView[] {
  if (!coll(ctx).del(id)) throw new HttpError(404, 'No such source')
  cache.delete(id)
  return listSources(ctx)
}

/** Reads a source that is not saved yet (the dialog's Test button): how many accounts it reports, or why not. Nothing is kept. */
export async function testSource(ctx: Ctx, b: SourceBody): Promise<{ ok: boolean; accounts?: number; unreadProviders?: string[]; error?: string }> {
  try { const r = await read(deps.fetch, { id: 'test', kind: b.kind, url: b.url, label: b.label }, b.key ? await derefSecret(ctx, b.key) : b.key, Date.now()); return { ok: true, accounts: r.accounts.length, ...(r.unread.length ? { unreadProviders: r.unread } : {}) } }
  catch (e) { return { ok: false, error: e instanceof SourceError ? e.message : 'The source could not be read.' } }
}

/** The hub behind a source, for redeeming one of its credits. */
export async function hubOf(ctx: Ctx, id: string): Promise<{ url: string; key: string }> {
  const s = coll(ctx).get(id)
  if (!s || s.kind !== 'cliproxy') throw new HttpError(404, 'No such hub')
  const k = await key(ctx, s)
  if (!k) throw new HttpError(409, 'The hub has no management key')
  return { url: s.url, key: k }
}

/** Removing a secret provider drops the keys that read from it (a hub then shows as failed until it gets a new key). */
onProviderRemoved((ctx, provider) => {
  for (const s of coll(ctx).list()) {
    if (!s.sealed) continue
    let v = ''
    try { v = open(ctx.cfg.dataRoot, s.sealed) } catch { continue }
    if (parseSecretRef(v)?.provider !== provider) continue
    const { sealed: _s, ...rest } = s
    coll(ctx).put(rest)
    cache.delete(s.id)
  }
})
