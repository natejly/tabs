import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { BOT_SAFE_ID, NAVIGATING_METHODS, RELAY_METHODS, type RelayReply, type RelayRequest } from '@boathouse/protocol'
import { makeAuthenticate, trackSession } from '../../auth.js'
import { actAs, bindActor } from '../../actor.js'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import { CtxWeakMap } from '../../rawctx.js'
import type { CdpClient } from '../../slots.js'
import { siteOf } from './policy.js'
import { checkUrl } from './net.js'
import type { Launched } from './session.js'

const WS_PATH = /^\/api\/boathouse-browser\/relay$/
export const relayOpts = { graceMs: 5000, callMs: 30_000, pingMs: 10_000 }

/** The desktop went away (or never answered) mid-call. tool.ts retries once, then falls back to headless and says so. */
export class RelayLost extends Error {
  readonly relayLost = true
  constructor(msg = 'Your desktop disconnected, so the tab in Tabs is gone.') { super(msg) }
}
export const isRelayLost = (e: unknown): e is RelayLost => !!e && typeof e === 'object' && (e as { relayLost?: unknown }).relayLost === true

/** A connected desktop app. `device` is its stable id (`anon` for a build that sends none); `activeAt` is when the owner last used it (its activity pings). */
interface Conn { ws: WebSocket; device: string; name: string; activeAt: number; connectedAt: number }
export interface RelayDevice { id: string; name: string; activeAt: number; connectedAt: number }
const DEVICE_RE = /^[A-Za-z0-9_-]{8,64}$/

/**
 * The desktop main connections (owner-only), one per computer. Calls carry the Bot id; main asserts every session belongs to that Bot's partition.
 * A Bot's session is pinned to one computer when it starts (`pin`), so its tabs never split across two apps; a new session goes to the computer
 * the owner chose, else the one they used most recently. A second connection from the same computer replaces the first.
 */
export class Relay {
  private conns = new Map<WebSocket, Conn>()
  private next = 1
  private pending = new Map<number, { agentId: string; ws: WebSocket; res(v: unknown): void; rej(e: Error): void; timer: NodeJS.Timeout }>()
  /** A tab handed to a Bot is no longer its to drive (taken back, closed, left the site). Set by the plugin. */
  onRevoked?: (agentId: string, targetId: string, reason: string) => void
  /** Desktop main saw real owner input in a tab of this Bot (the owner-only socket is the only way in). */
  onOwnerInput?: (agentId: string, targetId: string) => void
  private exits = new Map<string, Set<() => void>>()
  private waiters: (() => void)[] = []
  private graces = new Map<string, NodeJS.Timeout>()
  /** Bot id -> the computer its session runs on. When that computer drops and does not come back in time, the session ends. */
  private pins = new Map<string, string>()
  /** The owner's choice of computer (prefs), read at each pick. */
  preferred: () => string | undefined = () => undefined
  constructor(private ctx: Ctx) {}

  connected(): boolean { return [...this.conns.values()].some((c) => c.ws.readyState === 1) }
  devices(): RelayDevice[] { return [...this.conns.values()].filter((c) => c.ws.readyState === 1).map((c) => ({ id: c.device, name: c.name, activeAt: c.activeAt, connectedAt: c.connectedAt })) }
  /** Where a new session goes: the chosen computer if it is connected, else the one used most recently (the latest connection on a tie). */
  pick(): Conn | undefined {
    const open = [...this.conns.values()].filter((c) => c.ws.readyState === 1)
    const want = this.preferred()
    return open.find((c) => c.device === want) ?? open.sort((a, b) => b.activeAt - a.activeAt || b.connectedAt - a.connectedAt)[0]
  }
  /** Pin this Bot's session to a computer (once; a later pick never moves it). Returns the computer's id, undefined when none is connected. */
  pin(agentId: string): string | undefined {
    const have = this.pins.get(agentId)
    if (have) return have
    const c = this.pick()
    if (c) this.pins.set(agentId, c.device)
    return c?.device
  }
  pinnedTo(agentId: string): RelayDevice | undefined { const d = this.pins.get(agentId); return d ? this.devices().find((x) => x.id === d) : undefined }
  private byDevice(device: string): WebSocket | undefined { return [...this.conns.values()].find((c) => c.device === device && c.ws.readyState === 1)?.ws }
  /** The socket a call for this Bot goes to: its pinned computer (undefined while that one is away), else the pick without pinning. */
  private route(agentId: string): WebSocket | undefined {
    const d = this.pins.get(agentId)
    return d ? this.byDevice(d) : this.pick()?.ws
  }

  attach(ws: WebSocket, device = 'anon'): void {
    for (const [old, c] of this.conns) if (c.device === device && old !== ws) { this.conns.delete(old); this.failPending(old); old.close(4000, 'replaced') } // its close handler returns early, so pending calls on it would hang to their timeout
    const now = Date.now()
    const conn: Conn = { ws, device, name: device === 'anon' ? 'This computer' : '', activeAt: now, connectedAt: now }
    this.conns.set(ws, conn)
    clearTimeout(this.graces.get(device)); this.graces.delete(device)
    this.ctx.audit.log('browser_relay', undefined, { event: 'connect', ...(device === 'anon' ? {} : { computer: device.slice(0, 12) }) })
    for (const w of [...this.waiters]) w()
    ws.on('message', bindActor((raw) => this.onMessage(String(raw), conn)))
    ws.on('error', () => {})
    ws.once('close', bindActor(() => {
      if (this.conns.get(ws) !== conn) return
      this.conns.delete(ws)
      this.ctx.audit.log('browser_relay', undefined, { event: 'disconnect', ...(device === 'anon' ? {} : { computer: device.slice(0, 12) }) })
      this.failPending(ws)
      const t = setTimeout(() => {
        this.graces.delete(device)
        if (this.byDevice(device)) return
        for (const [id, d] of [...this.pins]) if (d === device) { this.pins.delete(id); this.ended(id) }
      }, relayOpts.graceMs)
      t.unref()
      this.graces.set(device, t)
    }))
  }

  private failPending(ws: WebSocket): void {
    const err = new RelayLost()
    for (const [id, p] of this.pending) if (p.ws === ws) { clearTimeout(p.timer); this.pending.delete(id); p.rej(err) }
  }

  private ended(agentId: string): void {
    this.pins.delete(agentId)
    for (const cb of [...(this.exits.get(agentId) ?? [])]) try { cb() } catch { /* listener */ }
  }

  private onMessage(raw: string, conn: Conn): void {
    let m: RelayReply
    try { m = JSON.parse(raw) as RelayReply } catch { return }
    if ('ev' in m) {
      if (m.ev === 'hello') { if (typeof m.name === 'string') conn.name = m.name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || conn.name }
      else if (m.ev === 'active') conn.activeAt = Date.now()
      else if (m.ev === 'gone' && typeof m.agentId === 'string') { if (this.pins.get(m.agentId) === conn.device) this.ended(m.agentId) }
      else if (m.ev === 'owner-input' && typeof m.agentId === 'string' && BOT_SAFE_ID.test(m.agentId) && typeof m.targetId === 'string' && /^t\d{1,9}$/.test(m.targetId)) { conn.activeAt = Date.now(); try { this.onOwnerInput?.(m.agentId, m.targetId) } catch { /* listener */ } }
      else if (m.ev === 'revoked' && typeof m.agentId === 'string' && typeof m.targetId === 'string') { this.ctx.audit.log('browser_takeover', m.agentId, { agentId: m.agentId, event: 'revoked', reason: String(m.reason).slice(0, 40) }); try { this.onRevoked?.(m.agentId, m.targetId, String(m.reason)) } catch { /* listener */ } }
      return
    }
    const p = this.pending.get(m.id)
    if (!p || p.ws !== conn.ws) return // a reply only counts from the computer the call went to
    this.pending.delete(m.id); clearTimeout(p.timer)
    if (m.ok) p.res(m.result ?? {}); else p.rej(new Error(String(m.error).slice(0, 300)))
  }

  /** Waits (bounded) for this Bot's computer (or any, for an unpinned call) to be connected. */
  private async routed(agentId: string): Promise<WebSocket | undefined> {
    const now = this.route(agentId)
    if (now) return now
    return await new Promise<WebSocket | undefined>((ok) => {
      const t = setTimeout(() => { this.waiters = this.waiters.filter((w) => w !== check); ok(undefined) }, relayOpts.graceMs)
      const check = () => { const r = this.route(agentId); if (!r) return; clearTimeout(t); this.waiters = this.waiters.filter((w) => w !== check); ok(r) }
      this.waiters.push(check)
    })
  }

  async call(agentId: string, method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown> {
    if (!BOT_SAFE_ID.test(agentId)) throw new Error('Bad Bot id')
    if (!RELAY_METHODS.has(method)) throw new Error(`${method} is not available in the Bot's tab`)
    if (NAVIGATING_METHODS.has(method) && typeof params?.url === 'string' && params.url !== 'about:blank') await checkUrl(params.url) // the relay's own SSRF check, ahead of main's
    if (this.ctx.settings.get().halted && method !== 'Boathouse.releaseAll') throw new Error('Tabs is halted') // a revoke is never an act: Stop all must still end handed tabs
    const ws = await this.routed(agentId)
    if (!ws) throw new RelayLost()
    return await this.send(ws, agentId, method, params, sessionId)
  }

  /** The same call on every connected computer (a login revoke must reach each app's copy of the Bot's cookies). Failures are returned, not thrown. */
  async callAll(agentId: string, method: string, params?: Record<string, unknown>): Promise<{ ok: number; failed: number }> {
    if (!BOT_SAFE_ID.test(agentId)) throw new Error('Bad Bot id')
    if (!RELAY_METHODS.has(method)) throw new Error(`${method} is not available in the Bot's tab`)
    const rs = await Promise.all([...this.conns.values()].filter((c) => c.ws.readyState === 1).map((c) => this.send(c.ws, agentId, method, params).then(() => true, () => false)))
    return { ok: rs.filter(Boolean).length, failed: rs.filter((x) => !x).length }
  }

  /** Runs `f` once against each connected computer (each app keeps its own copy of a Bot's cookies). Returns how many computers it worked on. */
  async each(agentId: string, f: (call: (method: string, params?: Record<string, unknown>) => Promise<unknown>) => Promise<void>): Promise<number> {
    if (!BOT_SAFE_ID.test(agentId)) throw new Error('Bad Bot id')
    const rs = await Promise.all([...this.conns.values()].filter((c) => c.ws.readyState === 1).map((c) => f((method, params) => {
      if (!RELAY_METHODS.has(method)) throw new Error(`${method} is not available in the Bot's tab`)
      return this.send(c.ws, agentId, method, params)
    }).then(() => true, () => false)))
    return rs.filter(Boolean).length
  }

  private async send(ws: WebSocket, agentId: string, method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown> {
    const id = this.next++
    const req: RelayRequest = { id, op: 'cdp', agentId, method, ...(params ? { params } : {}), ...(sessionId ? { sessionId } : {}) }
    const r = await new Promise<unknown>((res, rej) => {
      const timer = setTimeout(() => { this.pending.delete(id); rej(new Error('The tab did not answer in time.')) }, relayOpts.callMs)
      this.pending.set(id, { agentId, ws, res, rej, timer })
      ws.send(JSON.stringify(req), (e) => { if (e) { this.pending.delete(id); clearTimeout(timer); rej(new RelayLost()) } })
    })
    if (method === 'Target.createTarget') this.ctx.audit.log('browser_relay_tab', agentId, { agentId, event: 'create', site: typeof params?.url === 'string' ? siteOf(params.url) ?? '' : '' })
    else if (method === 'Target.closeTarget') this.ctx.audit.log('browser_relay_tab', agentId, { agentId, event: 'close' })
    return r
  }

  onExit(agentId: string, cb: () => void): void { (this.exits.get(agentId) ?? this.exits.set(agentId, new Set()).get(agentId)!).add(cb) }
  forget(agentId: string): void { this.pins.delete(agentId); this.exits.delete(agentId) }
  close(): void { for (const c of this.conns.values()) c.ws.close(1001, 'shutdown') }
}

const per = new CtxWeakMap<Relay>()
export const relayOf = (ctx: Ctx): Relay => per.get(ctx) ?? per.set(ctx, new Relay(ctx)).get(ctx)!

/** A Bot's browser on the owner's desktop: every CDP call goes over the relay to a real Boathouse tab. */
export function launchDesktop(ctx: Ctx, agentId: string): Launched & { desktop: true } {
  const r = relayOf(ctx)
  const cdp: CdpClient = { send: (m, p, sid) => r.call(agentId, m, p as Record<string, unknown> | undefined, sid), close() {} }
  return {
    desktop: true, cdp,
    close() { void r.call(agentId, 'Target.getTargets').then((x) => Promise.all(((x as { targetInfos?: { targetId: string }[] }).targetInfos ?? []).map((t) => r.call(agentId, 'Target.closeTarget', { targetId: t.targetId })))).catch(() => {}); r.forget(agentId) },
    onExit: (cb) => r.onExit(agentId, cb),
  }
}

/** `GET /api/boathouse-browser/relay`: desktop main dials this. Auth as the display and view sockets: bearer subprotocol, never a URL token; owner only. */
export function relayUpgrades(ctx: Ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  return [{
    pattern: WS_PATH,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      if ((req.url ?? '').includes('?')) return refuse(400, 'Bad Request')
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((x) => x.trim()).find((x) => x.startsWith('bearer.'))?.slice(7)
      const device = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((x) => x.trim()).find((x) => x.startsWith('device.') && DEVICE_RE.test(x.slice(7)))?.slice(7)
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)
      if (!principal || principal.kind !== 'owner') { ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: 'boathouse-browser/relay' }); return refuse(401, 'Unauthorized') }
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      if (ctx.settings.get().halted) return refuse(403, 'Forbidden')
      actAs(principal, () => wss.handleUpgrade(req, socket, head, (ws) => {
        const unsub = trackSession(ctx, principal, () => ws.close(4401, 'revoked'), given)
        relayOf(ctx).attach(ws, device)
        let alive = true
        ws.on('pong', () => { alive = true })
        const t = setInterval(() => { if (!alive) return ws.terminate(); alive = false; try { ws.ping() } catch { /* closing */ } }, relayOpts.pingMs)
        t.unref()
        ws.once('close', bindActor(() => { clearInterval(t); unsub?.() }))
      }))
    },
  }]
}
