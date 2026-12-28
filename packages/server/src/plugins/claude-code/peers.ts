import os from 'node:os'
import type { CodeEvent, CodeMachine, CodePeer, CodeSession, PairCompleteResponse, Platform, Principal } from '@tabs/protocol'
import type { Context } from 'hono'
import { outsideActor } from '../../actor.js'
import { RELAYED_PHONE_HEADER } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { age, allowedRoutes, askProof } from '../../linkproof.js'
import { open, seal } from '../../secrets.js'
import { HttpError, errMsg, uid } from '../../util.js'
import { needAsked } from '../devices/alone.js'
import { deviceIdOf } from '../devices/index.js'
import { instanceName } from '../../instance.js'
import { forgetDeleted, listRow, repoOf, sessions, noteDeleted, wasDeleted } from './store.js'
import { machineLabel } from './machines.js'

// Another computer's own Tabs server owns the sessions started on it. This server links to it (a paired token, owner grant, scope `code`) and acts as a control plane:
// it lists, starts, watches, steers, approves and stops those sessions THROUGH that server. Nothing of this server's provider credentials or logins is ever sent; the session uses the other computer's own.

export interface PeerRow { id: string; name: string; /** The address the owner linked it at. */ url: string; /** Its other addresses, as it reported them. */ urls?: string[]; /** The address that answered last: tried first. */ route?: string; /** It has proved itself once (linkproof.ts), so an address that cannot is not it. */ proven?: true; tokenSealed: string; deviceId?: string; scope?: string; /** `machine` was set by the daemon that offered the link: what the other server calls its own computer does not replace it. */ bound?: true; pairedAt: number; lastOkAt?: number; machine?: { id: string; label: string; platform: Platform } }
const rows = (ctx: Ctx) => ctx.store<PeerRow>('claude_code_peers')

export const PEER_PREFIX = 'peer:'
const SOFT_MS = 4000 // a list is reused this long: the Sessions panel polls every 4 s
const LIVE_MS = 5000

const FIRST_LIST_MS = 1500 // how long a list waits for a linked computer before showing what it knew
const RETRY_MS = [5000, 10_000, 20_000, 40_000, 60_000] // an offline computer is asked again after this long, a little jittered
const VERIFIED_MS = 60_000 // an address that proved itself is used this long before it is asked again
const LEARN_MS = 10 * 60_000

interface Seen { at: number; online: boolean; error?: string; sessions: CodeSession[]; /** Failed in a row. */ fails?: number; /** Offline: not asked again before this, except by the owner. */ nextAt?: number }
const seen = new CtxWeakMap<Map<string, Seen>>()
const cache = (ctx: Ctx) => seen.get(ctx) ?? (seen.set(ctx, new Map()), seen.get(ctx)!)
const owners = new CtxWeakMap<Map<string, string>>() // session id -> peer id, from the last lists
const ownerMap = (ctx: Ctx) => owners.get(ctx) ?? (owners.set(ctx, new Map()), owners.get(ctx)!)

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
/** TLS anywhere; plain http only over loopback or a tailnet (100.64.0.0/10), the same rule the app's own pairing uses. */
export function isPeerUrl(raw: string): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (u.protocol === 'https:') return true
  if (u.protocol !== 'http:') return false
  if (LOOPBACK.has(u.hostname)) return true
  const m = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(u.hostname)
  return !!m && +m[1]! >= 64 && +m[1]! <= 127
}
const canon = (raw: string): string => { const u = new URL(raw); return u.origin + u.pathname.replace(/\/+$/, '') }
const tokenOf = (ctx: Ctx, p: PeerRow): string => open(ctx.cfg.dataRoot, p.tokenSealed)

export const listPeerRows = (ctx: Ctx): PeerRow[] => rows(ctx).list()
export const peerById = (ctx: Ctx, id: string | undefined): PeerRow | undefined => (id ? rows(ctx).get(id) : undefined)

interface Link { route?: { url: string; at: number }; finding?: Promise<string>; asking?: Promise<Seen>; learnedAt?: number }
const links = new CtxWeakMap<Map<string, Link>>()
const linkOf = (ctx: Ctx, id: string): Link => { const m = links.get(ctx) ?? (links.set(ctx, new Map()), links.get(ctx)!); return m.get(id) ?? (m.set(id, {}), m.get(id)!) }
/** Writes to a link that still exists: a request that was under way when the owner unlinked it must not bring it back. */
const patchRow = (ctx: Ctx, id: string, patch: Partial<PeerRow>): PeerRow | undefined => { const cur = rows(ctx).get(id); return cur && rows(ctx).put({ ...cur, ...patch }) }

/** No address may be used right now. `dropped`: the server is there but does not know this link any more. */
class NoRoute extends Error { constructor(message: string, readonly dropped = false) { super(message) } }

/** The address to use for `p`: one that proved it is that server, the last good one first. The token goes nowhere else. */
function routeOf(ctx: Ctx, p: PeerRow): Promise<string> {
  const l = linkOf(ctx, p.id)
  if (l.route && age(l.route.at) < VERIFIED_MS) return Promise.resolve(l.route.url)
  return (l.finding ??= findRoute(ctx, rows(ctx).get(p.id) ?? p).then((url) => { l.route = { url, at: Date.now() }; return url }).finally(() => { l.finding = undefined }))
}
async function findRoute(ctx: Ctx, p: PeerRow): Promise<string> {
  const token = tokenOf(ctx, p), [first, ...rest] = allowedRoutes(p.url, [p.route, p.url, ...(p.urls ?? [])], isPeerUrl)
  const ask = async (u: string) => ({ u, is: await askProof(u, token) })
  const usable = (r: { u: string; is: string }) => r.is === 'yes' || (r.is === 'old' && !p.proven && r.u === p.url) // a server from before the proof: only where the owner linked it
  const got = first ? [await ask(first)] : []
  if (!got.some(usable)) got.push(...(await Promise.all(rest.map(ask))))
  const hit = got.find((r) => r.is === 'yes') ?? got.find(usable)
  if (hit) {
    if (hit.u !== (p.route ?? p.url)) ctx.audit.log('peer_address_changed', undefined, { peerId: p.id, name: p.name, url: hit.u })
    if (hit.u !== (p.route ?? p.url) || (hit.is === 'yes' && !p.proven)) patchRow(ctx, p.id, { route: hit.u, ...(hit.is === 'yes' ? { proven: true } : {}) })
    return hit.u
  }
  // With an address silent, the one that did not know the link may be another server there: keep the list.
  if (got.some((r) => r.is === 'unknown')) throw new NoRoute(`${p.name} no longer accepts this link. Link it again.`, !got.some((r) => r.is === 'down'))
  if (got.some((r) => r.is !== 'down')) throw new NoRoute(`Something else answers at ${p.name}'s address, so nothing was sent to it.`)
  throw new NoRoute(`${p.name} is not reachable`)
}

/** One request to a linked server with its own token, at an address that proved it is that server. Throws when there is none or it does not answer, and for a device that may not reach it (HttpError). */
async function call(ctx: Ctx, p: PeerRow, path: string, init: RequestInit = {}, ms = 8000): Promise<Response> {
  needAsked(ctx)
  const url = await routeOf(ctx, p)
  const headers = new Headers(init.headers)
  headers.set('authorization', `Bearer ${tokenOf(ctx, p)}`)
  try { return await fetch(url + path, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(ms) }) } catch (e) { linkOf(ctx, p.id).route = undefined; throw e } // the next request looks for the address again
}

const reasonOf = (e: unknown, name: string): string => (e instanceof NoRoute || e instanceof HttpError ? e.message : e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError') ? `${name} did not answer` : `${name} is not reachable`)

/** Offline: the last list stays, and it is asked again later and later (up to a minute apart). */
function down(ctx: Ctx, p: PeerRow, e: unknown): Seen {
  const prev = cache(ctx).get(p.id), fails = (prev?.online ? 0 : prev?.fails ?? 0) + 1
  const s: Seen = { at: Date.now(), online: false, error: reasonOf(e, p.name), sessions: e instanceof NoRoute && e.dropped ? [] : prev?.sessions ?? [], fails, nextAt: Date.now() + RETRY_MS[Math.min(fails, RETRY_MS.length) - 1]! * (0.8 + Math.random() * 0.4) }
  if (peerById(ctx, p.id)) cache(ctx).set(p.id, s)
  return s
}

/** Refresh one peer's session list (and the machine it runs on). Failures keep the last list and mark it offline. One request at a time per peer, for this server itself, whoever asked first. */
const refresh = (ctx: Ctx, p: PeerRow): Promise<Seen> => { const l = linkOf(ctx, p.id); return (l.asking ??= outsideActor(() => ask(ctx, p)).finally(() => { l.asking = undefined })) }
async function ask(ctx: Ctx, p: PeerRow): Promise<Seen> {
  const from = Date.now()
  try {
    const r = await call(ctx, p, '/api/claude-code/sessions?light=1')
    if (r.status === 401 || r.status === 403) throw new NoRoute(`${p.name} no longer accepts this link. Link it again.`, true)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const list = (await r.json()) as CodeSession[]
    const s: Seen = { at: Date.now(), online: true, sessions: Array.isArray(list) ? list.filter((x) => !x.peer).map(listRow) : [] } // light here too: an older server still sends whole records
    if (!patchRow(ctx, p.id, { lastOkAt: Date.now() })) return s // unlinked meanwhile
    cache(ctx).set(p.id, s)
    for (const x of s.sessions) { ownerMap(ctx).set(x.id, p.id); forgetDeleted(ctx, x.id, from) } // only a leftover copy was deleted here
    const listed = new Set(s.sessions.map((x) => x.id)) // handed over to this server (and perhaps deleted here since): no longer that computer's
    for (const [id, pid] of ownerMap(ctx)) if (pid === p.id && !listed.has(id) && (wasDeleted(ctx, id) || sessions(ctx).get(id))) ownerMap(ctx).delete(id)
    const l = linkOf(ctx, p.id)
    if (age(l.learnedAt ?? 0) > LEARN_MS) { l.learnedAt = Date.now(); void learn(ctx, p).catch(() => { l.learnedAt = undefined }) }
    return s
  } catch (e) { return down(ctx, p, e) }
}

/** What the peer says about itself: its other addresses, for when this one stops working, and its own computer (its machine row), so a daemon row for the same computer here can be linked to it. */
async function learn(ctx: Ctx, p: PeerRow): Promise<void> {
  const info = await call(ctx, p, '/api/instance').then((x) => (x.ok ? (x.json() as Promise<{ addresses?: unknown }>) : null)).catch(() => null)
  const urls = (Array.isArray(info?.addresses) ? info.addresses : []).filter((u): u is string => typeof u === 'string' && u.length <= 500 && isPeerUrl(u) && !LOOPBACK.has(new URL(u).hostname)).slice(0, 8).map(canon)
  if (urls.length) patchRow(ctx, p.id, { urls: allowedRoutes(p.url, urls, isPeerUrl) })
  const r = await call(ctx, p, '/api/claude-code/machines')
  if (!r.ok) return
  const m = ((await r.json()) as { machines?: CodeMachine[] }).machines?.find((x) => x.server)
  if (m && !rows(ctx).get(p.id)?.bound) patchRow(ctx, p.id, { machine: { id: m.id, label: m.label, platform: m.platform } })
}

/** Every peer's list, asked again when older than `maxAge`. An offline one waits its turn (`nextAt`). With `waitMs`, one that is slow to answer gives what it last had: a sleeping computer never holds the others up. */
async function fresh(ctx: Ctx, maxAge: number, waitMs?: number): Promise<{ p: PeerRow; s: Seen }[]> {
  return Promise.all(rows(ctx).list().map(async (p) => {
    const c = cache(ctx).get(p.id), old = c ? age(c.at) : Infinity
    if (c && old !== Infinity && (old < maxAge || Date.now() < (c.nextAt ?? 0))) return { p, s: c }
    const next = refresh(ctx, p)
    if (waitMs === undefined) return { p, s: await next }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<Seen>((res) => { timer = setTimeout(() => res(cache(ctx).get(p.id) ?? { at: 0, online: false, sessions: [] }), waitMs) })
    return { p, s: await Promise.race([next, late]).finally(() => clearTimeout(timer)) }
  }))
}

/** The owner asks again now: forget the wait and the address, and look for it afresh. */
export async function retryPeer(ctx: Ctx, id: string): Promise<PeerRow> {
  const p = peerById(ctx, id)
  if (!p) throw new HttpError(404, 'No such linked server')
  wake(ctx, id)
  await refresh(ctx, p)
  return peerById(ctx, id) ?? p
}
function wake(ctx: Ctx, id: string): void {
  const c = cache(ctx).get(id)
  if (c?.nextAt) cache(ctx).set(id, { ...c, nextAt: undefined, fails: 0 })
  linkOf(ctx, id).route = undefined
}

/** Every linked server's sessions as light list rows (store.ts listRow), tagged with who owns them. `peerSession` reads one in full. `via`: the paired device that asks, when it is no owner (a phone). */
export async function peerSessions(ctx: Ctx, via?: string): Promise<CodeSession[]> {
  try { needAsked(ctx, via) } catch { return [] }
  const out: CodeSession[] = []
  for (const { p, s } of await fresh(ctx, SOFT_MS, FIRST_LIST_MS)) for (const x of s.sessions) out.push({ ...x, peer: { id: p.id, label: p.name, online: s.online }, machineLabel: x.machineLabel ?? p.machine?.label ?? p.name })
  return out
}

/** The whole record of one session a linked server owns (its prompt and last message, which list rows leave out), or undefined when it cannot be read. */
export async function peerSession(ctx: Ctx, p: PeerRow, id: string): Promise<CodeSession | undefined> {
  try {
    const r = await call(ctx, p, `/api/claude-code/sessions/${encodeURIComponent(id)}`)
    const j = r.ok ? ((await r.json()) as CodeSession) : undefined
    return j?.id === id ? j : undefined
  } catch { return undefined }
}

/** The stored events of a session a linked server owns (up to 1000), or undefined when it cannot be read. */
export async function peerEvents(ctx: Ctx, p: PeerRow, id: string): Promise<CodeEvent[] | undefined> {
  try {
    const r = await call(ctx, p, `/api/claude-code/sessions/${encodeURIComponent(id)}/events?limit=1000`, {}, 15_000)
    const j = r.ok ? ((await r.json()) as CodeEvent[]) : undefined
    return Array.isArray(j) ? j : undefined
  } catch { return undefined }
}

/** It was handed over to this server. If the sender kept its copy after all, its next list says so. */
export const ownedHere = (ctx: Ctx, id: string): void => { ownerMap(ctx).delete(id) }

/** The linked server that owns session `id`, or undefined when it is this server's own (or unknown). A session not seen yet is looked for once. */
export async function peerOwning(ctx: Ctx, id: string): Promise<PeerRow | undefined> {
  if (!rows(ctx).list().length || sessions(ctx).get(id)) return undefined
  let pid = ownerMap(ctx).get(id)
  if (!pid) { await fresh(ctx, 0); pid = ownerMap(ctx).get(id) }
  return peerById(ctx, pid)
}

/** Each linked server that did not answer, and why. After a restart nothing here says whose a session is, so one this server does not know may be on any of them. */
export const silentPeers = (ctx: Ctx): { name: string; why: string }[] => rows(ctx).list().flatMap((p) => { const c = cache(ctx).get(p.id); return c?.online ? [] : [{ name: p.name, why: c?.error ?? `${p.name} is not reachable` }] })

/** The linked server a machine id means: its own computer (the id its server reports, which may also be a daemon row here) or the `peer:` row. */
export function peerForMachine(ctx: Ctx, machineId: string | undefined | null): PeerRow | undefined {
  if (!machineId) return undefined
  return rows(ctx).list().find((p) => machineId === `${PEER_PREFIX}${p.id}` || (!!p.machine && p.machine.id === machineId && p.machine.id !== 'local'))
}

/** Peer rows for the machine picker. `online` is the last poll's answer. */
export function peerMachines(ctx: Ctx): { peer: PeerRow; id: string; online: boolean }[] {
  return rows(ctx).list().map((p) => ({ peer: p, id: p.machine && p.machine.id !== 'local' ? p.machine.id : `${PEER_PREFIX}${p.id}`, online: cache(ctx).get(p.id)?.online ?? false }))
}

export const peerView = (ctx: Ctx, p: PeerRow): CodePeer => {
  const c = cache(ctx).get(p.id)
  return { id: p.id, name: p.name, url: p.url, online: c?.online ?? false, pairedAt: p.pairedAt, ...(p.lastOkAt ? { lastOkAt: p.lastOkAt } : {}), ...(c?.error ? { error: c.error } : {}), ...(p.route && p.route !== p.url ? { route: p.route } : {}), ...(p.machine ? { machineId: p.machine.id, machineLabel: p.machine.label } : {}), ...(c ? { sessions: c.sessions.length } : {}) }
}

/** Keeps the peers' online state fresh even when no client is looking (the machine picker reads it synchronously). */
export function watchPeers(ctx: Ctx): () => void {
  let last = Date.now()
  const t = setInterval(() => {
    const slept = Date.now() - last > LIVE_MS * 4
    last = Date.now()
    if (slept) for (const p of rows(ctx).list()) wake(ctx, p.id) // this computer was asleep: every address and wait is from before
    if (rows(ctx).list().length) void fresh(ctx, LIVE_MS - 1000).catch(() => {})
  }, LIVE_MS)
  t.unref()
  void fresh(ctx, 0).catch(() => {})
  return () => clearInterval(t)
}

/** Redeem the other server's pairing code (made there with `pnpm pair --owner --code-only`). Its token is sealed at rest and used only for requests to that server. */
export async function pairPeer(ctx: Ctx, input: { url: string; code: string; name?: string }, by: string): Promise<PeerRow> {
  if (!isPeerUrl(input.url)) throw new HttpError(400, 'Use an https address, or http to a Tailscale (100.x) or this computer\'s own address.')
  const url = canon(input.url)
  const label = `${instanceName(ctx.settings.get().instanceName)} (${os.hostname().replace(/\.local$/i, '')})`.slice(0, 200)
  let r: Response
  try { r = await fetch(`${url}/pair/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: input.code.trim(), label, platform: process.platform }), signal: AbortSignal.timeout(15_000) }) } catch (e) { throw new HttpError(503, `Can't reach ${new URL(url).host}`) }
  const j = (await r.json().catch(() => null)) as (PairCompleteResponse & { error?: string }) | null
  if (!r.ok || !j?.deviceToken) throw new HttpError(r.status === 429 ? 429 : 400, j?.error ?? `Linking failed (${r.status})`)
  if (j.grant !== 'owner') throw new HttpError(400, 'That code only gives limited access. Make it with: pnpm pair --owner --code-only')
  let name = input.name?.trim().slice(0, 60) || ''
  if (!name) {
    const inst = await fetch(`${url}/api/instance`, { headers: { authorization: `Bearer ${j.deviceToken}` }, signal: AbortSignal.timeout(5000) }).then((x) => x.json() as Promise<{ name?: string }>).catch(() => null)
    name = (inst?.name ?? new URL(url).hostname).slice(0, 60)
  }
  const all = rows(ctx).list() // the same computer linked again, perhaps at another of its addresses
  const prev = all.find((p) => canon(p.url) === url) ?? all.find((p) => p.route === url || p.urls?.includes(url))
  const row: PeerRow = { id: prev?.id ?? uid(), name, url, tokenSealed: seal(ctx.cfg.dataRoot, j.deviceToken), deviceId: j.deviceId, ...(j.scope ? { scope: j.scope } : {}), pairedAt: Date.now() }
  rows(ctx).put(row)
  cache(ctx).delete(row.id)
  Object.assign(linkOf(ctx, row.id), { route: undefined, learnedAt: undefined })
  ctx.audit.log('peer_linked', undefined, { peerId: row.id, name, url, scope: j.scope ?? 'full', by }) // never the token or code
  await refresh(ctx, row)
  return rows(ctx).get(row.id) ?? row
}

/** Forget a linked server: its token on that server is revoked (best effort) and ours is dropped. */
export async function unlinkPeer(ctx: Ctx, id: string, by: string): Promise<void> {
  const p = peerById(ctx, id)
  if (!p) throw new HttpError(404, 'No such linked server')
  let revoked = false
  try { revoked = (await outsideActor(() => call(ctx, p, '/api/devices/me', { method: 'DELETE' }, 5000))).ok } catch { /* offline: the other server's owner can revoke it in Settings > Serving */ }
  rows(ctx).del(id)
  cache(ctx).delete(id)
  links.get(ctx)?.delete(id)
  for (const [sid, pid] of ownerMap(ctx)) if (pid === id) ownerMap(ctx).delete(sid)
  ctx.audit.log('peer_unlinked', undefined, { peerId: id, name: p.name, revokedThere: revoked, by })
}

const FORWARD = ['content-type', 'accept', 'last-event-id', 'content-length']
const BACK = ['content-type', 'content-disposition', 'cache-control', 'x-accel-buffering']
/** Send this request to the owning server unchanged (path and query), with its token in place of ours. The reply streams back, so a live transcript works. */
export async function relay(ctx: Ctx, p: PeerRow, c: Context, path: string, opts: { query?: URLSearchParams; body?: BodyInit | null } = {}): Promise<Response> {
  needAsked(ctx, deviceIdOf(c.get('principal' as never) as Principal | undefined))
  const src = new URL(c.req.url)
  const q = opts.query ?? src.searchParams
  const headers = new Headers()
  for (const h of FORWARD) { const v = c.req.header(h); if (v && h !== 'content-length') headers.set(h, v) }
  if ((c.get('principal') as { kind?: string } | undefined)?.kind !== 'owner') headers.set(RELAYED_PHONE_HEADER, '1') // a paired phone's request: the link token is the owner's, so the peer must treat it as the phone's
  const method = c.req.method
  const stream = (c.req.header('accept') ?? '').includes('text/event-stream')
  const body = method === 'GET' || method === 'HEAD' ? undefined : opts.body ?? (await c.req.arrayBuffer())
  const signal = stream ? c.req.raw.signal : AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(120_000)])
  try {
    const r = await call(ctx, p, `${path}${q.size ? `?${q}` : ''}`, { method, headers, ...(body !== undefined ? { body } : {}), signal })
    const out = new Headers()
    for (const h of BACK) { const v = r.headers.get(h); if (v) out.set(h, v) }
    const s = cache(ctx).get(p.id)
    if (s && !s.online) cache(ctx).set(p.id, { at: 0, online: true, sessions: s.sessions }) // it is back: the next list is read fresh
    const gone = method === 'DELETE' && r.ok ? /^\/api\/claude-code\/sessions\/([^/]+)$/.exec(path)?.[1] : undefined
    if (gone) { const id = decodeURIComponent(gone); noteDeleted(ctx, id); ownerMap(ctx).delete(id) } // deleted there from here: gone, also once that computer is off
    return new Response(r.status === 204 || r.status === 304 ? null : r.body, { status: r.status, headers: out })
  } catch (e) {
    if (c.req.raw.signal.aborted) return new Response(null, { status: 499 })
    down(ctx, p, e)
    return c.json({ error: 'peer_offline', message: `${p.name} is offline, so this session cannot be reached right now. It keeps running there.`, detail: errMsg(e).slice(0, 120) }, 502)
  }
}

/** A repo id is this server's own record: the other server has no such id. One registered for the peer's own computer (through its daemon, the old "daemon row" pick) is its folder, sent as a path; one on any other computer cannot run there. */
function pathOnPeer(ctx: Ctx, p: PeerRow, repoId: string): string {
  const repo = repoOf(ctx, repoId)
  if (!repo) throw new HttpError(400, 'That folder is not an approved repo. Add it first.')
  const m = repo.machineId // undefined: this server's own computer
  if (m && (m === `${PEER_PREFIX}${p.id}` || (p.machine && p.machine.id !== 'local' && m === p.machine.id))) return repo.path
  throw new HttpError(400, `"${repo.label}" is a folder on ${m ? machineLabel(ctx, m) : 'this computer'}, not on ${p.name}. Pick a folder on ${p.name} (browse it).`)
}

/** Start a session on the linked server (it creates and owns it, with its own Claude login). Only the fields the start box sets travel; Bots, staged files and this server's repo ids do not exist there. */
export async function startOnPeer(ctx: Ctx, p: PeerRow, b: Record<string, unknown>, by: string): Promise<{ status: number; body: unknown }> {
  if (b.stage || (Array.isArray(b.attachments) && b.attachments.length)) throw new HttpError(400, `Files cannot be sent to ${p.name} yet. Start without them.`)
  if (b.botId) throw new HttpError(400, `A Bot on this computer cannot join a session that ${p.name} owns.`)
  const { machineId: _m, botId: _b, stage: _s, attachments: _a, repoId, ...rest } = b
  if (repoId) rest.path = pathOnPeer(ctx, p, String(repoId))
  let r: Response
  try { r = await call(ctx, p, '/api/claude-code/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rest) }, 60_000) } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(503, `${reasonOf(e, p.name)}, so nothing was started.`) }
  const body = (await r.json().catch(() => ({}))) as { id?: string; error?: string; message?: string }
  if (r.ok && body.id) {
    ownerMap(ctx).set(body.id, p.id)
    forgetPeerList(ctx, p.id) // the next list shows it at once
    ctx.audit.log('peer_session_started', body.id, { peerId: p.id, name: p.name, by }) // never the prompt
  } else if (!r.ok) body.message = body.message ?? body.error
  return { status: r.status, body }
}

/** The next list from this linked server is read fresh (after a change made through it). The old one is kept in case it cannot be read. */
export function forgetPeerList(ctx: Ctx, peerId: string): void {
  const c = cache(ctx).get(peerId)
  if (c) cache(ctx).set(peerId, { ...c, at: 0, nextAt: undefined })
}

/** Say which computer a link stands for (a link made through a daemon is for that daemon's computer). */
export function setPeerMachine(ctx: Ctx, id: string, machine: { id: string; label: string; platform: Platform }): PeerRow {
  const cur = rows(ctx).get(id)
  if (!cur) throw new HttpError(404, 'No such linked server')
  const next = { ...cur, machine, bound: true as const }
  rows(ctx).put(next)
  return next
}

/** One JSON request to a linked server (its own token). `ok` false carries the other server's plain message. */
export async function relayJson(ctx: Ctx, p: PeerRow, method: string, path: string, body?: unknown, ms = 120_000): Promise<{ ok: boolean; status: number; message: string; body: unknown }> {
  try {
    const r = await call(ctx, p, path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, ms)
    const j = (await r.json().catch(() => null)) as { message?: string; error?: string } | null
    return { ok: r.ok, status: r.status, message: j?.message ?? j?.error ?? `HTTP ${r.status}`, body: j }
  } catch (e) { return { ok: false, status: e instanceof HttpError ? e.status : 502, message: reasonOf(e, p.name), body: null } }
}
