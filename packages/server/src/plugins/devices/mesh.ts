// Linked servers: pair a client with one server, reach every server the owner linked. Design: docs/specs/pair-once-mesh.md.
// Tokens (link tokens, issued client tokens) travel only in Authorization headers and response bodies: never in URLs, logs or audit entries.
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { isTailnetBindHost, isTailnetIpv4, PLATFORMS } from '@tabs/protocol'
import type { MeshAddress, MeshComputer, MeshJoinResponse, MeshJoinResult, MeshServer, MeshView, PairCompleteResponse, Platform, Principal } from '@tabs/protocol'
import { bindView } from '../../bind.js'
import { denyNonApp } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { instanceName } from '../../instance.js'
import { CtxWeakMap } from '../../rawctx.js'
import { age, askProof } from '../../linkproof.js'
import { open, seal } from '../../secrets.js'
import { HttpError, uid } from '../../util.js'
import { keptOut, needAsked } from './alone.js'
import { machineIdIn } from './rules.js'
// Cycle with index.ts on purpose: both sides use each other only inside functions, never at load.
import { deviceIdOf, ended, endRest, grantOf, revokeTree, rows, serveOrigin, sha, TOKEN_TTL_MS, type DeviceRow } from './index.js'

interface PeerRec { id: string; name: string; platform?: Platform; /** Try order: the owner-given address first, then what the peer advertised. */ urls: string[]
  /** Our token for the peer, sealed. */ tokenSealed: string
  /** The LOCAL device row the peer's token for us maps to: a call carrying it is that peer. */ linkRowId: string; /** It has proved itself once (linkproof.ts): an address that cannot is not it. */ proven?: true; main?: boolean; lastSeen?: number; info?: MeshServer }
interface OutboxRec { id: string; peer: string; server: string; deviceId: string; tries: number
  /** The link itself is over here: its record as it was. Its server is to forget our token, and with it all that it let in for us. */ release?: PeerRec }
interface SelfRow { id: string; serverId?: string; main?: boolean }

const peers = (ctx: Ctx) => ctx.store<PeerRec>('mesh_peers')
const outbox = (ctx: Ctx) => ctx.store<OutboxRec>('mesh_outbox')
const selfStore = (ctx: Ctx) => ctx.store<SelfRow>('device_settings')
const APP_PLATFORMS: Platform[] = ['ios', 'darwin', 'win32', 'linux']
const principalOf = (c: Context) => c.get('principal' as never) as Principal | undefined
const dedupe = (a: string[]) => [...new Set(a)]
const readJson = async <T>(r: Response) => (await r.json().catch(() => null)) as T | null
const said = (j: { error?: unknown } | null) => (typeof j?.error === 'string' ? j.error.slice(0, 200) : undefined)

/** Stable per-server id and the owner's `main` flag, in the same settings row. */
function selfRow(ctx: Ctx): SelfRow & { serverId: string } {
  const cur = selfStore(ctx).get('meshSelf')
  if (cur?.serverId) return cur as SelfRow & { serverId: string }
  return selfStore(ctx).put({ ...cur, id: 'meshSelf', serverId: uid() }) as SelfRow & { serverId: string }
}

/** Test seam: what this server reports about its own network (the real values come from the bind and `tailscale status`). */
export interface MeshEnv { dns?: string | null; tailnetIp?: string | null; port?: number }
const env = new CtxWeakMap<MeshEnv>()
export const setMeshEnv = (ctx: Ctx, e: MeshEnv): void => void env.set(ctx, e)

/** The name in `tailscale status --json`; none when the tailnet has names turned off (they would not resolve). */
export function magicDnsOf(status: unknown): string | undefined {
  const s = status as { Self?: { DNSName?: unknown }; CurrentTailnet?: { MagicDNSEnabled?: unknown } } | null
  const n = s?.Self?.DNSName
  return typeof n === 'string' && n && s?.CurrentTailnet?.MagicDNSEnabled !== false ? n.replace(/\.$/, '') : undefined
}
const dnsCache = new CtxWeakMap<{ at: number; dns?: string }>()
/** This box's MagicDNS name from `tailscale status --json`, cached 5 minutes; any failure is "none". */
async function magicDns(ctx: Ctx): Promise<string | undefined> {
  const o = env.get(ctx)
  if (o && 'dns' in o) return o.dns ?? undefined
  const hit = dnsCache.get(ctx)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.dns
  const dns = await new Promise<string | undefined>((resolve) => {
    execFile('tailscale', ['status', '--json'], { timeout: 2000, maxBuffer: 8_000_000 }, (err, out) => {
      if (err) return resolve(undefined)
      try { resolve(magicDnsOf(JSON.parse(String(out)))) } catch { resolve(undefined) }
    })
  })
  dnsCache.set(ctx, { at: Date.now(), dns })
  return dns
}

const loopbackHost = (h: string) => h === 'localhost' || h === '::1' || h === '[::1]' || /^127\./.test(h)
/** An origin we may call: http only on this computer or the tailnet, https anywhere. Anything else is dropped. */
function validUrl(raw: string): string | undefined {
  let u: URL
  try { u = new URL(raw) } catch { return undefined }
  if (u.protocol === 'https:') return u.origin
  if (u.protocol !== 'http:') return undefined
  const h = u.hostname
  return loopbackHost(h) || isTailnetIpv4(h) || h.endsWith('.ts.net') ? u.origin : undefined
}
const isPublic = (url: string) => { try { return !loopbackHost(new URL(url).hostname) } catch { return false } }
const kindOf = (url: string): MeshAddress['kind'] => { const u = new URL(url); return u.protocol === 'https:' ? 'serve' : isTailnetIpv4(u.hostname) ? 'tailnet' : 'magicdns' }
/** Only addresses a client can use: valid, never loopback. */
const advertised = (s: Pick<MeshServer, 'addresses'> | undefined): string[] => dedupe((s?.addresses ?? []).map((a) => validUrl(a.url)).filter((u): u is string => !!u && isPublic(u)))

/** This server as clients and peers see it. */
async function selfServer(ctx: Ctx): Promise<MeshServer> {
  const row = selfRow(ctx), o = env.get(ctx)
  const port = o?.port ?? ctx.cfg.port
  const tailnetIp = o && 'tailnetIp' in o ? o.tailnetIp ?? undefined : bindView(ctx).hosts.find((h) => isTailnetBindHost(h)) // actually bound, not just saved
  const dns = await magicDns(ctx)
  const addresses: MeshAddress[] = []
  // The https name first: a phone tries addresses in order, and iOS App Transport Security refuses plain http to a raw tailnet IP.
  const serve = serveOrigin(ctx)
  if (serve && isPublic(serve)) addresses.push({ kind: 'serve', url: serve })
  if (tailnetIp) {
    if (dns) addresses.push({ kind: 'magicdns', url: `http://${dns}:${port}` })
    addresses.push({ kind: 'tailnet', url: `http://${tailnetIp}:${port}` })
  }
  const computers: MeshComputer[] = ctx.bridge.listMachines().filter((m) => m.platform !== 'ios').map((m) => ({ id: m.machineId, kind: 'computer', name: ctx.bridge.nameOf(m.machineId) ?? m.label, platform: m.platform, online: !!m.online, home: !!m.home }))
  return { id: row.serverId, kind: 'server', name: instanceName(ctx.settings.get().instanceName), platform: process.platform as Platform, main: !!row.main, self: true, online: true, lastSeen: Date.now(), port, ...(tailnetIp ? { tailnetIp } : {}), ...(dns ? { magicDns: dns } : {}), addresses, computers }
}

/** The address a phone is given for this server. iPhones refuse plain http to a bare number, and take it to a Tailscale name, so this server's own tailnet number becomes its name. */
export async function phoneAddress(ctx: Ctx, url: string): Promise<string> {
  const u = new URL(url)
  if (u.protocol !== 'http:' || !isTailnetIpv4(u.hostname)) return url
  const { tailnetIp, magicDns: name } = await selfServer(ctx)
  return name && u.hostname === tailnetIp ? `http://${name}${u.port ? `:${u.port}` : ''}` : url
}

/** Every address another computer can use for this server, best first. A linked server keeps them for when the one it was linked at stops working. */
export const selfAddresses = async (ctx: Ctx): Promise<string[]> => advertised(await selfServer(ctx))

/** What we know of an unreachable peer. */
function offlineView(rec: PeerRec): MeshServer {
  const last = rec.info
  const addresses = last?.addresses ?? advertised({ addresses: rec.urls.filter(isPublic).map((url) => ({ kind: kindOf(url), url })) }).map((url) => ({ kind: kindOf(url), url }))
  return { ...(last ?? {}), id: rec.id, kind: 'server', name: rec.name, ...(rec.platform ? { platform: rec.platform } : {}), main: !!rec.main, self: false, online: false, ...(rec.lastSeen ? { lastSeen: rec.lastSeen } : {}), addresses, computers: (last?.computers ?? []).map((x) => ({ ...x, online: false })) }
}
const peerView = (info: MeshServer): MeshServer => ({ ...info, kind: 'server', self: false, online: true, addresses: info.addresses ?? [], computers: info.computers ?? [] })

const proofs = new CtxWeakMap<Map<string, number>>() // `<peer> <url>` -> when that address last proved it is that peer
const PROOF_MS = 60_000
/** Calls a peer with our token: tries its addresses in order, ~3 s each; the first that proves it is that peer and answers at all wins (any status). The token goes to no other address. A peer that no longer knows the token reads as 401, like a revoked one. */
async function peerCall(ctx: Ctx, rec: PeerRec, method: string, path: string, body?: unknown, ms = 3000): Promise<{ res: Response; url: string } | undefined> {
  const token = open(ctx.cfg.dataRoot, rec.tokenSealed), known = proofs.get(ctx) ?? proofs.set(ctx, new Map()).get(ctx)!
  let dropped: string | undefined, silent = false
  for (const u of rec.urls) {
    const key = `${rec.id} ${u}`
    if (age(known.get(key) ?? 0) > PROOF_MS) {
      const is = await askProof(u, token, ms)
      if (is === 'unknown') dropped ??= u
      if (is === 'down') silent = true
      // A server from before the proof is taken only at the first address, and only by a link that never proved itself.
      if (is !== 'yes' && !(is === 'old' && u === rec.urls[0] && !(peers(ctx).get(rec.id)?.proven ?? rec.proven))) continue
      if (is === 'yes') {
        known.set(key, Date.now())
        const cur = peers(ctx).get(rec.id)
        if (cur && !cur.proven) peers(ctx).put({ ...cur, proven: true })
      }
    }
    try { return { url: u, res: await fetch(u + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(ms) }) } } catch { known.delete(key); silent = true /* next address */ }
  }
  // With an address silent the server may only be asleep, and the one that did not know the token another server: nothing is given up on that.
  return dropped && !silent ? { url: dropped, res: Response.json({ error: 'unauthorized' }, { status: 401 }) } : undefined
}

// Background work (revoke notices, best-effort releases) is tracked so tests, and a clean shutdown, can wait for it.
const pending = new CtxWeakMap<Set<Promise<unknown>>>()
function track(ctx: Ctx, p: Promise<unknown>): void {
  const set = pending.get(ctx) ?? pending.set(ctx, new Set()).get(ctx)!
  const q = p.catch(() => {}).finally(() => set.delete(q))
  set.add(q)
}
export async function meshIdle(ctx: Ctx): Promise<void> {
  while (pending.get(ctx)?.size) await Promise.allSettled([...pending.get(ctx)!])
}

const probes = new CtxWeakMap<Map<string, { at: number; info: MeshServer }>>()
/** Asks the peer who it is now (cached 10 s) and keeps its record fresh: name, addresses, main, last seen. Undefined = unreachable or not that peer. */
async function probe(ctx: Ctx, rec: PeerRec, fresh = false): Promise<MeshServer | undefined> {
  const cache = probes.get(ctx) ?? probes.set(ctx, new Map()).get(ctx)!
  const hit = cache.get(rec.id)
  if (!fresh && hit && age(hit.at) < 10_000) return hit.info
  const r = await peerCall(ctx, rec, 'GET', '/api/mesh/self', undefined, 2000)
  if (!r) return undefined
  const info = r.res.ok ? await readJson<MeshServer>(r.res) : (await r.res.body?.cancel(), null)
  if (!info || info.id !== rec.id) return undefined
  cache.set(rec.id, { at: Date.now(), info })
  remember(ctx, rec.id, info)
  return info
}
function remember(ctx: Ctx, id: string, info: MeshServer): void {
  const cur = peers(ctx).get(id)
  if (!cur) return // unlinked meanwhile
  const urls = dedupe([cur.urls[0]!, ...advertised(info)].filter(Boolean))
  peers(ctx).put({ ...cur, name: info.name || cur.name, ...(info.platform ? { platform: info.platform } : {}), main: !!info.main, lastSeen: Date.now(), urls, info: { ...info, self: false } })
}

/** For the port tunnel (ports.ts): an address that proved it is that linked server, what it answered to `path` there, and our token. The token goes to no other address. */
export async function peerReach(ctx: Ctx, id: string, path: string): Promise<{ url: string; res: Response; token: string } | undefined> {
  const rec = peers(ctx).get(id)
  const r = rec && (await peerCall(ctx, rec, 'GET', path))
  return rec && r ? { ...r, token: open(ctx.cfg.dataRoot, rec.tokenSealed) } : undefined
}

/** For the port tunnel: a linked server's name, and whether a link row belongs to a linked server. */
export const peerLink = (ctx: Ctx, id: string): { name: string } | undefined => { const r = peers(ctx).get(id); return r ? { name: r.name } : undefined }
export const isLinkRow = (ctx: Ctx, via: string): boolean => peers(ctx).list().some((x) => x.linkRowId === via)
export const peerNames = (ctx: Ctx): { id: string; name: string }[] => peers(ctx).list().map((r) => ({ id: r.id, name: r.name }))

// ---- revocation fan-out ----------------------------------------------------

/** Drops the peer records whose link row is among `ids`; returns them (with their sealed token) so the caller may release the far side. */
export function dropLinkedPeers(ctx: Ctx, ids: string[]): PeerRec[] {
  const gone = peers(ctx).list().filter((p) => ids.includes(p.linkRowId))
  for (const p of gone) { peers(ctx).del(p.id); probes.get(ctx)?.delete(p.id) }
  return gone
}

async function deliver(ctx: Ctx, e: OutboxRec): Promise<void> {
  const rec = e.release ?? peers(ctx).get(e.peer)
  if (!rec || (e.release && e.tries * 60_000 > TOKEN_TTL_MS)) return void outbox(ctx).del(e.id) // unlinked meanwhile, so nothing to tell; or our token has run out there by now
  const r = await (e.release ? peerCall(ctx, rec, 'DELETE', '/api/devices/me') : peerCall(ctx, rec, 'POST', '/api/mesh/revoke', { server: e.server, deviceId: e.deviceId }))
  if (r) await r.res.body?.cancel()
  // 401/403: the link is dead, 404: it does not know the row. Neither will change by retrying.
  if (r && (r.res.ok || [401, 403, 404].includes(r.res.status))) return void outbox(ctx).del(e.id)
  if (outbox(ctx).get(e.id)) outbox(ctx).put({ ...e, tries: e.tries + 1 })
}
function enqueue(ctx: Ctx, peer: string, server: string, deviceId: string): void {
  if (!peers(ctx).get(peer)) return
  let e = outbox(ctx).list().find((x) => !x.release && x.peer === peer && x.server === server && x.deviceId === deviceId)
  if (!e) e = outbox(ctx).put({ id: uid(), peer, server, deviceId, tries: 0 }) // durable first: a crash or an offline peer cannot lose it
  track(ctx, deliver(ctx, e))
}

/** Undoing a link is no word about the computer: a new link code from here still works. */
function unlink(ctx: Ctx, linkRowId: string): DeviceRow[] {
  const { revoked } = revokeTree(ctx, linkRowId, 'owner'), row = rows(ctx).get(linkRowId)
  if (row) rows(ctx).put({ ...row, left: true })
  return revoked
}

/** After rows were revoked here: tell the origin of a mesh-issued row, tell every peer an origin row joined, and release links that were dropped. `told`: the peer that told us, and the row it named. That one it knows of; what ended with it, it does not. */
export function notifyRevoked(ctx: Ctx, revoked: DeviceRow[], told?: { peer: string; row: string }): void {
  const sid = selfRow(ctx).serverId, knows = (peer: string, r: DeviceRow) => peer === told?.peer && r.id === told.row
  for (const { info: _i, ...release } of dropLinkedPeers(ctx, revoked.map((r) => r.id))) track(ctx, deliver(ctx, outbox(ctx).put({ id: uid(), peer: release.id, server: release.id, deviceId: '', tries: 0, release })))
  for (const r of revoked) {
    if (r.meshOrigin && !knows(r.meshOrigin.server, r)) enqueue(ctx, r.meshOrigin.server, r.meshOrigin.server, r.meshOrigin.deviceId)
    for (const p of r.meshIssued ?? []) if (!knows(p, r)) enqueue(ctx, p, sid, r.id)
    const cur = r.meshIssued && rows(ctx).get(r.id)
    if (cur) rows(ctx).put({ ...cur, meshIssued: undefined }) // it has nothing there any more, whatever signs in under this id later
  }
}

const flushing = new CtxWeakMap<boolean>()
/** Retries every queued revoke notice once. The timer calls this every minute. */
export async function flushMeshOutbox(ctx: Ctx): Promise<void> {
  if (flushing.get(ctx)) return // a slow peer must not stack up passes
  flushing.set(ctx, true)
  try { for (const e of outbox(ctx).list()) await deliver(ctx, e) } finally { flushing.set(ctx, false) }
}
/** Keeps link tokens from idling out: asks every peer who it is. */
export async function pingPeers(ctx: Ctx): Promise<void> {
  await Promise.all(peers(ctx).list().map((r) => probe(ctx, r, true)))
}
/** Retry timer for the outbox (every `every` ms, 60 s by default) plus a peer ping every tenth tick. Unref'd; the returned fn stops it. */
export function startMesh(ctx: Ctx, every = Number(process.env.TABS_MESH_TICK_MS) || 60_000): () => void {
  let n = 0
  const t = setInterval(() => {
    n++
    track(ctx, flushMeshOutbox(ctx))
    if (n % 10 === 0) track(ctx, pingPeers(ctx))
  }, every)
  t.unref()
  return () => clearInterval(t)
}

// ---- routes ----------------------------------------------------------------

const noClient = (c: Context) => {
  const p = principalOf(c)
  if (!p || p.scope) return c.json({ error: 'Only the home device or a paired app can do that' }, 403) // a link or code token is never a client
  return denyNonApp(c as never)
}
const noOwner = (c: Context) => { const p = principalOf(c); return p?.kind === 'owner' && !p.scope ? undefined : c.json({ error: 'Only the home device can do that' }, 403) }
/** The caller as a linked server: its link row, and its record once linked. */
const asPeer = (ctx: Ctx, c: Context): { via: string; rec?: PeerRec } | undefined => {
  const p = principalOf(c)
  if (p?.kind !== 'owner' || p.scope !== 'mesh' || !p.via) return undefined
  return { via: p.via, rec: peers(ctx).list().find((x) => x.linkRowId === p.via) }
}
const FORBID = { error: 'Only a linked server can do that' }
const peerPublic = (r: PeerRec) => { const { tokenSealed: _t, info: _i, ...rest } = r; return rest }

const issueBody = z.object({ originDeviceId: machineIdIn, label: z.string().trim().min(1).max(200), platform: z.enum(APP_PLATFORMS as [Platform, ...Platform[]]), grant: z.literal('owner').optional() })
const helloBody = z.object({
  server: z.object({ id: machineIdIn.pipe(z.string().max(100)), name: z.string().min(1).max(200), platform: z.enum(PLATFORMS as [Platform, ...Platform[]]).optional(), main: z.boolean().optional(), addresses: z.array(z.object({ kind: z.enum(['magicdns', 'tailnet', 'serve']), url: z.string().max(500) })).max(10).default([]), computers: z.array(z.any()).max(100).default([]) }),
  urls: z.array(z.string().max(500)).max(10), token: z.string().min(16).max(256), expiresAt: z.number() })

export function meshRoutes(app: Hono, ctx: Ctx): void {
  // ---- clients: the owner or a paired app (never a scoped token)
  app.get('/api/mesh', async (c) => {
    const no = noClient(c)
    if (no) return no
    const self = await selfServer(ctx)
    const others = await Promise.all(peers(ctx).list().map(async (rec): Promise<MeshServer> => { const info = await probe(ctx, rec); return info ? { ...peerView(info), lastSeen: Date.now() } : offlineView(rec) }))
    return c.json({ serverId: self.id, servers: [self, ...others] } satisfies MeshView)
  })
  // The paired client asks its origin to vouch for it on every linked server: one fresh token per peer, returned in this body only.
  app.post('/api/mesh/join', async (c) => {
    const no = noClient(c)
    if (no) return no
    const id = deviceIdOf(principalOf(c))
    const row = id ? rows(ctx).get(id) : undefined
    if (!row || row.revokedAt) throw new HttpError(400, 'Pair this client first')
    if (row.meshOrigin) throw new HttpError(409, 'This token came from another server. Join through the server this client paired with.')
    if (!APP_PLATFORMS.includes(row.platform)) return c.json({ error: 'Only the Tabs app can do that' }, 403)
    needAsked(ctx, row.id)
    const self = await selfServer(ctx)
    const servers = await Promise.all(peers(ctx).list().map(async (rec): Promise<MeshJoinResult> => {
      const r = await peerCall(ctx, rec, 'POST', '/api/mesh/issue', { originDeviceId: row.id, label: row.label, platform: row.platform, ...(grantOf(row) === 'owner' ? { grant: 'owner' } : {}) }, 5000)
      if (!r) return { ...offlineView(rec), error: 'Could not reach that server' }
      const b = await readJson<{ deviceId?: string; deviceToken?: string; expiresAt?: number; server?: MeshServer; error?: string }>(r.res)
      if (!r.res.ok || !b?.deviceToken || !b.deviceId || !b.expiresAt || b.server?.id !== rec.id) return { ...offlineView(rec), online: r.res.ok === false && r.res.status !== 401 && r.res.status !== 403, error: said(b) ?? `That server said no (${r.res.status})` }
      remember(ctx, rec.id, b.server)
      return { ...peerView(b.server), lastSeen: Date.now(), deviceId: b.deviceId, deviceToken: b.deviceToken, expiresAt: b.expiresAt }
    }))
    const ok = servers.filter((s) => s.deviceToken).map((s) => s.id)
    const cur = rows(ctx).get(row.id)
    if (cur && !cur.revokedAt && ok.length) rows(ctx).put({ ...cur, meshIssued: dedupe([...(cur.meshIssued ?? []), ...ok]) })
    if (cur?.revokedAt) for (const p of ok) enqueue(ctx, p, self.id, row.id) // it left while the others were asked
    ctx.audit.log('mesh_joined', undefined, { deviceId: row.id, issuedBy: ok, failed: servers.length - ok.length }) // ids only
    return c.json({ serverId: self.id, servers: [self, ...servers] } satisfies MeshJoinResponse)
  })

  // ---- linked servers (a link token: owner grant, scope mesh, via the local link row)
  app.get('/api/mesh/self', async (c) => {
    const a = asPeer(ctx, c) // no record needed: the linker asks who we are before it says hello
    if (!a) return c.json(FORBID, 403)
    return c.json(await selfServer(ctx))
  })
  // Vouch for the origin server's client: an ordinary device row here, a child of the link row so unlinking cascades.
  app.post('/api/mesh/issue', async (c) => {
    const a = asPeer(ctx, c)
    if (!a?.rec) return c.json(FORBID, 403)
    const b = issueBody.parse(await c.req.json())
    if (ended(ctx, a.via)) return c.json(FORBID, 403)
    const out = keptOut(ctx, [b.originDeviceId]), shut = rows(ctx).list().some((r) => r.shut && r.meshOrigin!.server === a.rec!.id && r.meshOrigin!.deviceId === b.originDeviceId) // the notice of that may not have reached the caller yet
    if (shut || out === 'removed' || out === 'refused') return c.json({ error: 'The owner of this server said no to that computer. To use this server from it, pair it here with a code.' }, 409)
    const now = Date.now(), token = crypto.randomBytes(32).toString('hex')
    const live = rows(ctx).list().find((r) => !r.revokedAt && r.meshOrigin?.server === a.rec!.id && r.meshOrigin.deviceId === b.originDeviceId)
    const deviceId = live?.id ?? uid() // a re-join rotates the token on the existing row; the old one dies with it
    rows(ctx).put({ id: deviceId, label: b.label, platform: b.platform, tokenHash: sha(token), createdAt: live?.createdAt ?? now, lastSeenAt: now, expiresAt: now + TOKEN_TTL_MS, ...(b.grant ? { grant: 'owner' as const } : {}), parentDeviceId: a.via, meshOrigin: { server: a.rec.id, deviceId: b.originDeviceId } })
    ctx.audit.log('mesh_device_issued', undefined, { deviceId, peer: a.rec.id, originDeviceId: b.originDeviceId, rotated: !!live })
    return c.json({ deviceId, deviceToken: token, expiresAt: now + TOKEN_TTL_MS, grant: b.grant ?? 'device', server: await selfServer(ctx) })
  })
  // `server` names whose device id `deviceId` is: ours (an origin row this peer holds a token for) or the caller's. Already revoked is a no-op, which is what stops loops.
  app.post('/api/mesh/revoke', async (c) => {
    const a = asPeer(ctx, c)
    if (!a?.rec) return c.json(FORBID, 403)
    const { server, deviceId } = z.object({ server: z.string().min(1).max(100), deviceId: z.string().min(1).max(200) }).parse(await c.req.json())
    const rec = a.rec, by = `mesh:${rec.id}`
    if (server === selfRow(ctx).serverId) {
      const row = rows(ctx).get(deviceId)
      if (!row?.meshIssued?.includes(rec.id)) return c.json({ error: 'No such device' }, 404) // a peer revokes only what it holds a token for
      if (row.revokedAt) return c.json({ ok: true })
      endRest(ctx, revokeTree(ctx, deviceId, by).revoked, by, { peer: rec.id, row: deviceId })
    } else if (server === rec.id) {
      for (const r of rows(ctx).list().filter((x) => !x.revokedAt && x.meshOrigin?.server === rec.id && x.meshOrigin.deviceId === deviceId)) notifyRevoked(ctx, revokeTree(ctx, r.id, by, false, { notHere: true }).revoked, { peer: rec.id, row: r.id })
    } else return c.json({ error: 'No such server' }, 404)
    return c.json({ ok: true })
  })
  // The link's other half: the peer hands us its token for it and where it can be reached.
  app.post('/api/mesh/hello', async (c) => {
    const a = asPeer(ctx, c)
    if (!a) return c.json(FORBID, 403)
    const b = helloBody.parse(await c.req.json())
    if (ended(ctx, a.via)) return c.json(FORBID, 403)
    if (b.server.id === selfRow(ctx).serverId) throw new HttpError(400, 'That is this server')
    const urls = dedupe([...b.urls.map(validUrl), ...advertised(b.server)].filter((u): u is string => !!u))
    if (!urls.length) throw new HttpError(400, 'No usable address')
    // A link row speaks for one server: it cannot take over another peer's record, nor re-label its own.
    const now = Date.now()
    for (const old of peers(ctx).list()) {
      if (old.id === b.server.id && old.linkRowId !== a.via) {
        const lr = rows(ctx).get(old.linkRowId)
        if (lr && !lr.revokedAt && now <= (lr.expiresAt ?? lr.lastSeenAt + TOKEN_TTL_MS)) throw new HttpError(409, 'That server is already linked')
      }
      if (old.linkRowId === a.via && old.id !== b.server.id) throw new HttpError(409, 'This link already belongs to another server')
    }
    peers(ctx).put({ id: b.server.id, name: b.server.name, ...(b.server.platform ? { platform: b.server.platform } : {}), urls, tokenSealed: seal(ctx.cfg.dataRoot, b.token), linkRowId: a.via, main: !!b.server.main })
    ctx.audit.log('mesh_hello', undefined, { peer: b.server.id, name: b.server.name }) // never the token
    return c.json({ ok: true })
  })

  // ---- the owner
  app.get('/api/mesh/peers', (c) => {
    const no = noOwner(c)
    if (no) return no
    return c.json(peers(ctx).list().map(peerPublic))
  })
  app.post('/api/mesh/peers', async (c) => {
    const no = noOwner(c)
    if (no) return no
    const b = z.object({ url: z.string().max(500), code: z.string().min(1).max(64), reverseUrl: z.string().max(500).optional() }).parse(await c.req.json())
    const url = validUrl(b.url)
    if (!url) throw new HttpError(400, 'Use the other server\'s Tailscale or local address (http), or an https address')
    const reverse = b.reverseUrl ? validUrl(b.reverseUrl) : undefined
    if (b.reverseUrl && !reverse) throw new HttpError(400, 'The reverse address is not usable')
    const self = await selfServer(ctx)
    const call = async (method: string, path: string, token?: string, body?: unknown): Promise<Response> => {
      try { return await fetch(url + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(10_000) }) } catch { throw new HttpError(503, `Can't reach ${url}`) }
    }
    const release = (token: string) => call('DELETE', '/api/devices/me', token).then((r) => r.body?.cancel(), () => {}) // a token we will not keep must not outlive this call
    const fail = async (token: string, status: 400 | 503, msg: string): Promise<never> => { await release(token); throw new HttpError(status, msg) }
    // 1. redeem the code through the normal pairing route
    const pr = await call('POST', '/pair/complete', undefined, { code: b.code, label: self.name, platform: PLATFORMS.includes(process.platform as Platform) ? process.platform : 'linux' })
    const pj = await readJson<PairCompleteResponse & { error?: string }>(pr)
    if (!pr.ok || !pj?.deviceToken) throw new HttpError(400, said(pj) ?? `That server refused the code (${pr.status})`)
    const theirToken = pj.deviceToken
    if (pj.grant !== 'owner' || pj.scope !== 'mesh') return fail(theirToken, 400, 'That code is not a server-link code. On that server run: pnpm pair --link')
    // 2. who is it
    const sr = await call('GET', '/api/mesh/self', theirToken)
    const peer = sr.ok ? await readJson<MeshServer>(sr) : (await sr.body?.cancel(), null)
    if (!peer?.id || !peer.name) return fail(theirToken, 400, 'That server does not support linking. Update it first.')
    if (peer.id === self.id) return fail(theirToken, 400, 'That address is this server')
    // 3. our side of the link: a mesh-scoped owner row whose token goes to the peer
    const now = Date.now(), ourToken = crypto.randomBytes(32).toString('hex'), via = (principalOf(c) as { via?: string }).via
    if (ended(ctx, via)) return fail(theirToken, 400, 'This computer was removed here')
    const linkRowId = uid(), platform = peer.platform && PLATFORMS.includes(peer.platform) ? peer.platform : 'linux'
    rows(ctx).put({ id: linkRowId, label: peer.name, platform, tokenHash: sha(ourToken), createdAt: now, lastSeenAt: now, expiresAt: now + TOKEN_TTL_MS, grant: 'owner', scope: 'mesh', ...(via ? { parentDeviceId: via } : {}) })
    const hr = await call('POST', '/api/mesh/hello', theirToken, { server: self, urls: dedupe([...(reverse ? [reverse] : []), ...self.addresses.map((x) => x.url)]), token: ourToken, expiresAt: now + TOKEN_TTL_MS }).catch(() => undefined)
    if (!hr?.ok) {
      const msg = hr ? said(await readJson(hr)) : undefined
      rows(ctx).put({ ...rows(ctx).get(linkRowId)!, revokedAt: Date.now() })
      return fail(theirToken, hr ? 400 : 503, msg ?? 'That server did not accept the link')
    }
    // 4. relinking replaces the old link (and what it issued)
    const old = peers(ctx).get(peer.id)
    if (old && rows(ctx).get(old.linkRowId)?.revokedAt === undefined) unlink(ctx, old.linkRowId)
    const rec: PeerRec = { id: peer.id, name: peer.name, ...(peer.platform ? { platform: peer.platform } : {}), urls: dedupe([url, ...advertised(peer)]), tokenSealed: seal(ctx.cfg.dataRoot, theirToken), linkRowId, main: !!peer.main, lastSeen: now }
    peers(ctx).put(rec)
    ctx.audit.log('mesh_linked', undefined, { peer: peer.id, name: peer.name, linkRowId })
    return c.json(peerPublic(rec))
  })
  app.delete('/api/mesh/peers/:id', async (c) => {
    const no = noOwner(c)
    if (no) return no
    const rec = peers(ctx).get(c.req.param('id'))
    if (!rec) throw new HttpError(404, 'No such linked server')
    // Revoking our link row cascades to every client token it issued; notifyRevoked drops the record and releases our token on the far side.
    notifyRevoked(ctx, unlink(ctx, rec.linkRowId))
    for (const e of outbox(ctx).list().filter((x) => x.peer === rec.id && !x.release)) outbox(ctx).del(e.id)
    ctx.audit.log('mesh_unlinked', undefined, { peer: rec.id, name: rec.name })
    await meshIdle(ctx)
    return c.json({ ok: true })
  })
  app.put('/api/mesh/self', async (c) => {
    const no = noOwner(c)
    if (no) return no
    const { main } = z.object({ main: z.boolean() }).parse(await c.req.json())
    selfStore(ctx).put({ ...selfRow(ctx), main })
    return c.json(await selfServer(ctx))
  })
}
