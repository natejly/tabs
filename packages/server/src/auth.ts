import { log } from './log.js';
import crypto from 'node:crypto'
import { isIP } from 'node:net'
import os from 'node:os'
import type { MiddlewareHandler } from 'hono'
import { CLI_VIA, isTailnetIpv4, SSE_HEARTBEAT_MS, type Principal } from '@tabs/protocol'
import type { Ctx } from './ctx.js'
import { CtxWeakMap } from './rawctx.js'

export type { Principal }

/** The real owner (the app's own token, or an owner-grant device), not the `tabs` command's token. What decides approvals and trust settings. */
export const appOwner = (p: Principal | undefined): boolean => p?.kind === 'owner' && !isCli(p)

/** The `tabs` command's principal (its own token, cli.json): the owner for everything except what can raise a Bot's powers or let someone else in. */
export const isCli = (p: Principal | undefined): boolean => p?.kind === 'owner' && p.via === CLI_VIA

const digest = (s: string) => crypto.createHash('sha256').update(s).digest()

const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1']

/** The TCP peer, whatever any header says. */
export const socketAddr = (c: { env?: unknown }): string | undefined =>
  (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress

/** The port this request arrived on (the server's own listening port). Bound into the `tabs` identity proof so a relay on another port cannot pass it on. */
export const localPort = (c: { env?: unknown }): number | undefined =>
  (c.env as { incoming?: { socket?: { localPort?: number } } } | undefined)?.incoming?.socket?.localPort

/** The TCP peer is this machine (any header ignored). A browser page on the owner's Mac reaches the server this way too, so this alone proves nothing about who is asking. */
export const loopbackSocket = (c: { env?: unknown }): boolean => LOOPBACK.includes(socketAddr(c) ?? '')

/** Browser guard for loopback peers: a Host that is not this machine's own (DNS rebinding) or a foreign Origin on a state-changing request that carries no bearer (blind cross-site POST) is refused. Undefined = go on. */
const SAFE_HOST = /^(127\.0\.0\.1|localhost|\[::1\]|[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net)(:\d+)?$/i // *.ts.net: `tailscale serve` proxies from loopback with the tailnet name as Host
export function browserGuard(c: { req: { method: string; path: string; header(n: string): string | undefined }; env?: unknown }, allowedOrigins: ReadonlySet<string>): { error: string } | undefined {
  if (!loopbackSocket(c)) return undefined
  const host = c.req.header('host')
  if (host !== undefined && !c.req.path.startsWith('/hooks/') && !SAFE_HOST.test(host)) return { error: 'Unexpected Host' } // /hooks/ can sit behind a tunnel; it is secret-gated and never answers with data
  const origin = c.req.header('origin')
  if (origin !== undefined && !allowedOrigins.has(origin) && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && !c.req.header('authorization')) return { error: 'Unexpected Origin' }
  return undefined
}

/** Only the owner's own Mac, directly: not through a proxy (Tailscale serve and friends add forwarding headers). */
export function isLoopback(c: { req: { header(n: string): string | undefined }; env?: unknown }): boolean {
  const addr = socketAddr(c)
  if (!addr || !LOOPBACK.includes(addr)) return false
  return !c.req.header('x-forwarded-for') && !c.req.header('forwarded') && !c.req.header('tailscale-user-login')
}

/** The real owner token, used directly on the server's own machine: not an owner-grant device (`via`) and not through a proxy. The one rule for things only the Mac itself may do (home credential, Touch ID enrolment). */
export function ownerDirect(c: { get(k: string): unknown; req: { header(n: string): string | undefined }; env?: unknown }): boolean {
  const p = c.get('principal') as Principal | undefined
  return p?.kind === 'owner' && !p.via && isLoopback(c)
}

/** The Tailscale identity header, read only from a loopback socket: there only tailscaled on this box can have set it. A tailnet peer connecting directly can send any value, so it is ignored from any other address. */
export function tailscaleLogin(c: { req: { header(n: string): string | undefined }; env?: unknown }): string | undefined {
  const addr = socketAddr(c)
  return addr && LOOPBACK.includes(addr) ? c.req.header('tailscale-user-login') || undefined : undefined
}

const RELAY_SECRET = crypto.randomBytes(24).toString('hex') // per process, never leaves it: only the in-process SSH relay can add it
export const RELAY_SECRET_HEADER = 'x-tabs-relay'
export const relaySecret = (): string => RELAY_SECRET
/** The request came through this server's own SSH relay (sshenv/tunnel.ts), which adds the secret to everything it carries. Someone on the SSH host or the network cannot know it. */
export function fromSshRelay(c: { req: { header(n: string): string | undefined } }): boolean {
  const h = c.req.header(RELAY_SECRET_HEADER)
  return h !== undefined && digest(h).equals(digest(RELAY_SECRET))
}

/** The TCP peer is in 100.64.0.0/10. Headers are ignored. This does not skip the pairing code. */
export function isTailnet(c: { env?: unknown }): boolean {
  const addr = socketAddr(c)
  return !!addr && isTailnetIpv4(addr)
}

/** Proxies whose X-Forwarded-For is believed: the local tailscaled by default, or TABS_TRUSTED_PROXIES (comma-separated addresses; empty = none). */
const trustedProxies = (): string[] => { const e = process.env.TABS_TRUSTED_PROXIES; return e === undefined ? LOOPBACK : e.split(',').map((x) => x.trim()).filter(Boolean) }
const bareIp = (s: string): string => s.trim().replace(/^\[(.*)\]$/, '$1').replace(/^::ffff:/i, '')

/** The caller is a program on this computer: over loopback, or from one of its own addresses. Headers are ignored, so what comes through a proxy here counts too. For narrowing what such a caller may do: an unknown address counts as this computer. */
export function isThisComputer(c: { env?: unknown }): boolean {
  const addr = bareIp(socketAddr(c) ?? '')
  return !addr || addr === '::1' || addr.startsWith('127.') || Object.values(os.networkInterfaces()).some((l) => l?.some((i) => i.address === addr))
}

/** Rate-limit key per client. X-Forwarded-For is read only when the TCP peer is a configured proxy, and then from the right: the entries the proxy itself added, never the client-sent front of the list, and only if they are real addresses. */
export function clientKey(c: { req: { header(n: string): string | undefined }; env?: unknown }): string {
  const addr = socketAddr(c)
  const trusted = trustedProxies().map(bareIp)
  if (!addr || !trusted.includes(bareIp(addr))) return addr ?? 'unknown'
  const hops = (c.req.header('x-forwarded-for') ?? '').split(',').map(bareIp).filter(Boolean)
  for (let i = hops.length - 1; i >= 0; i--) {
    if (!isIP(hops[i]!)) break // junk from a client or a broken proxy: do not key on it
    if (!trusted.includes(hops[i]!)) return hops[i]!
  }
  return (LOOPBACK.includes(addr) && c.req.header('tailscale-user-login')) || (LOOPBACK.includes(addr) ? 'loopback' : addr)
}

/** The first plugin that recognises `token` as a paired device's (expired, revoked or rotated-out tokens are not). `from`: the caller's address (clientKey). */
export function devicePrincipal(ctx: Ctx, token: string, from?: string): Principal | undefined {
  for (const p of ctx.plugins.list()) {
    if (!p.principal) continue
    try {
      const hit = p.principal(ctx, token, { from })
      if (hit) return hit
    } catch (e) { log.error('auth', `[auth] ${p.id}.principal`, { extra: e }) }
  }
  return undefined
}

/** Set by a home server's relay on a request a paired phone made (peers.ts `relay`). Never forwarded from a client: the relay builds its own headers. */
export const RELAYED_PHONE_HEADER = 'x-tabs-relayed-phone'
/**
 * A linked server's link token is the owner's, so a phone's relayed request would arrive as the owner (standing "Always" grants, no phone guards, `sessions` attach). Where the relay says the caller was a phone, the principal is this link's own
 * device principal instead (a phone, scoped like the link), never the owner. Honoured only on an owner-grant token that carries a link's `via`: from anyone else the header means nothing; any value of it counts (fail closed).
 * The `tabs` command token (`via` CLI_VIA) is never mapped: the header must not turn it into a device and skip its command allowlist.
 */
export function relayedAsPhone(p: Principal | null, c: { req: { header(n: string): string | undefined } }): Principal | null {
  if (!p || p.kind !== 'owner' || !p.via || p.via === CLI_VIA || c.req.header(RELAYED_PHONE_HEADER) === undefined) return p
  return { kind: 'device', deviceId: p.via, platform: 'ios', ...(p.scope ? { scope: p.scope } : {}) }
}

/** What every scoped token may always reach: its own token's upkeep and the server's name. */
const SCOPE_BASE = ['/api/devices/me', '/api/instance']
/** A scoped token (pairing `scope`) reaches only the prefixes plugins declare for that scope, plus its own upkeep; one with a closed scope only the exact routes its plugin lists. Unscoped principals are not limited here. */
export function scopeAllows(ctx: Ctx, p: Principal, path: string, method?: string): boolean {
  if (!p.scope) return true
  const closed = ctx.plugins.list().find((pl) => pl.closedScopes?.[p.scope!])?.closedScopes![p.scope]
  if (closed) return closed.includes(`${method} ${path}`)
  const ok = (pre: string) => (pre.endsWith('/') ? path.startsWith(pre) : path === pre || path.startsWith(`${pre}/`))
  return SCOPE_BASE.some(ok) || ctx.plugins.list().some((pl) => pl.principalScopes?.[p.scope!]?.some(ok))
}

export type Recheck = 'ok' | 'gone' | 'unknown'
/**
 * Is `token` still a live paired device's? For streams that outlive the request they opened with: asks without touching (no sliding expiry, no last-seen), so an open socket never keeps a lost device's token alive.
 * `gone` only on a definite no (revoked, expired, rotated out); a plugin that throws is `unknown`: try again next tick rather than cutting the stream.
 */
export function recheckToken(ctx: Ctx, token: string): Recheck {
  let failed = false
  for (const p of ctx.plugins.list()) {
    if (!p.principal) continue
    try { if (p.principal(ctx, token, { touch: false })) return 'ok' } catch (e) { failed = true; log.error('auth', `[auth] ${p.id}.principal`, { extra: e }) }
  }
  return failed ? 'unknown' : 'gone'
}

/** Owner token (constant time), else a paired device's. */
export function makeAuthenticate(ctx: Ctx, ownerToken: string, opts: { scoped?: boolean; cliToken?: string } = {}): (token?: string, from?: string) => Principal | null {
  const want = digest(ownerToken), wantCli = opts.cliToken ? digest(opts.cliToken) : undefined
  return (token, from) => {
    if (!token) return null
    const d0 = digest(token)
    if (crypto.timingSafeEqual(d0, want)) return { kind: 'owner' }
    if (wantCli && crypto.timingSafeEqual(d0, wantCli)) return { kind: 'owner', via: CLI_VIA }
    const d = devicePrincipal(ctx, token, from)
    if (d?.scope && !opts.scoped) return null // a scoped token is for the HTTP routes that check its paths (http.ts); sockets and anything else that authenticates itself refuse it
    return d ?? null
  }
}

export const bearerOf = (c: { req: { header(n: string): string | undefined } }): string | undefined => c.req.header('authorization')?.replace(/^Bearer /, '')

/** Policy: paired devices act as the owner for chat-level controls (settings, Skip mode, terminal input); host-level config (code runner config, skill installs, vault writes) is Mac-only. Destructive actions the app itself offers (delete or merge a Bot, purge a crew's files) use `denyNonApp`: full app clients (ios, darwin, win32, linux) pass, embedded or bridge tokens (web, telegram) do not.
 * The same check for a single handler (a route-level `ownerOnly` would count as a second declaration of the route): `const no = denyNonOwner(c); if (no) return no`. */
export const denyNonOwner = (c: { get(k: string): unknown; json(b: unknown, s: 403): Response }, msg = 'Only the home device can do that'): Response | undefined =>
  (c.get('principal') as Principal | undefined)?.kind === 'owner' ? undefined : c.json({ error: msg }, 403)

/** The `tabs` command's token may not raise a Bot's or session's powers (Skip, autonomy, grants, a new trusted folder): a Bot's shell can run the command. Same call shape as `denyNonOwner`. */
export const denyCli = (c: { get(k: string): unknown; json(b: unknown, s: 403): Response }, msg = 'The tabs command cannot do that. Do it in the app.'): Response | undefined =>
  isCli(c.get('principal') as Principal | undefined) ? c.json({ error: msg }, 403) : undefined

/** Default deny for the `tabs` command's token (a Bot's shell can run the command): besides reads, only what the command itself calls. Anything else owner-only (resume, bind off-switch, installs, MCP approvals, secrets, apps, mesh...) is refused at one root, so a route nobody named is still closed. Per-route `denyCli` stays for the allowed routes that carry trust fields. */
const CLI_ALLOWED = [
  'POST /api/devices/pair/start', 'POST /api/approvals/:id/resolve', // Approvals.resolve itself refuses any approve from this token; a deny is harmless
  'POST /api/claude-code/sessions', 'PATCH /api/claude-code/sessions/:id(/mode)?',
  'POST /api/claude-code/sessions/:id/(send|interrupt|question|model|settle|clear)',
  'POST /api/claude-code/repos', 'PUT /api/claude-code/config', // refused again per route unless the folder is already approved
  'POST /api/workflows/(store|signal|signal-all)', 'POST /api/workflows/runs/:id/(cancel|signal)', // answering a run's question or resuming it is a person's call: not here
  'DELETE /api/workflows/store',
  'POST /api/boathouse-browser/(setup|:id/open)', 'POST /api/tabscli/(db/reclaim|feedback)',
  '(PUT|DELETE) /api/themes/environment', 'POST /api/themes/environment/publish',
  // Reads are on the list too (fail closed): a GET can carry a secret (a webhook URL with its key, delivery bodies, the phone's ntfy topic), so only what `tabs` itself reads is open. HEAD is judged as GET.
  'GET /api/tabscli/(info|db|trace|feedback|usage)', 'GET /api/health/summary', 'GET /api/bind', 'GET /api/agents', 'GET /api/themes/environment', 'GET /api/boathouse-browser/setup',
  'GET /api/usage/(limits|range)', 'GET /api/claude-code/(summary|default-engine|config|sessions)', 'GET /api/claude-code/sessions/:id(/question|/messages)?',
  'GET /api/workflows(/store|/runs)?', 'GET /api/workflows/runs/:id',
].map((r) => { const [m, pth] = r.split(' ') as [string, string]; return new RegExp(`^${m} ${pth!.replace(/:\w+/g, '[^/]+')}$`) })
export const cliMayCall = (method: string, path: string): boolean => CLI_ALLOWED.some((re) => re.test(`${method === 'HEAD' ? 'GET' : method} ${path}`))

const APP_PLATFORMS = ['ios', 'darwin', 'win32', 'linux']
/** Owner or a full app client's device token; a device without a known app platform (web side panel, telegram) is refused. Same call shape as `denyNonOwner`. */
export const denyNonApp = (c: { get(k: string): unknown; json(b: unknown, s: 403): Response }, msg = 'Only the Tabs app can do that'): Response | undefined => {
  const p = c.get('principal') as Principal | undefined
  return p?.kind === 'owner' || (p?.kind === 'device' && !!p.platform && APP_PLATFORMS.includes(p.platform)) ? undefined : c.json({ error: msg }, 403)
}

/** Device management and other home-only routes: a paired device's token is not enough. */
export const ownerOnly: MiddlewareHandler = async (c, next) => {
  if ((c.get('principal') as Principal | undefined)?.kind !== 'owner') return c.json({ error: 'Only the home device can do that' }, 403)
  await next()
}

// Live streams of paired devices, so a revoke ends them now rather than at the next heartbeat. The owner token is never revoked, so never tracked.
const sessions = new CtxWeakMap<Map<string, Set<() => void>>>()

/**
 * Register `close` for a device principal's open stream; returns the unregister fn (call it when the stream ends).
 * Pass the `token` the stream was opened with and it is re-checked every heartbeat like /events does, so a token that expired (or was rotated out) ends the stream too, not only a revoke.
 */
export function trackSession(ctx: Ctx, p: Principal | undefined, close: () => void, token?: string): () => void {
  const id = p?.kind === 'device' ? p.deviceId : p?.via // an owner-grant device's streams end on revoke too
  if (!id) return () => {}
  const m = sessions.get(ctx) ?? sessions.set(ctx, new Map()).get(ctx)!
  const set = m.get(id) ?? m.set(id, new Set()).get(id)!
  set.add(close)
  const timer = token ? setInterval(() => { if (recheckToken(ctx, token) === 'gone') close() }, Number(process.env.TABS_SSE_HEARTBEAT_MS) || SSE_HEARTBEAT_MS) : undefined // env override is for tests only
  timer?.unref()
  return () => { clearInterval(timer); set.delete(close) }
}

/** How many streams of this device are tracked right now (tests: a finished stream must leave none). */
export const sessionCount = (ctx: Ctx, deviceId: string): number => sessions.get(ctx)?.get(deviceId)?.size ?? 0

/** Close every tracked stream of this device (revoke). */
export function closeSessions(ctx: Ctx, deviceId: string): void {
  const set = sessions.get(ctx)?.get(deviceId)
  if (!set) return
  for (const close of [...set]) { try { close() } catch { /* already gone */ } }
  set.clear()
}
