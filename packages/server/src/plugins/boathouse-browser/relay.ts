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

/** The one desktop main connection (owner-only). Calls carry the Bot id; main asserts every session belongs to that Bot's partition. */
export class Relay {
  private ws?: WebSocket
  private next = 1
  private pending = new Map<number, { agentId: string; res(v: unknown): void; rej(e: Error): void; timer: NodeJS.Timeout }>()
  /** A tab handed to a Bot is no longer its to drive (taken back, closed, left the site). Set by the plugin. */
  onRevoked?: (agentId: string, targetId: string, reason: string) => void
  /** Desktop main saw real owner input in a tab of this Bot (the owner-only socket is the only way in). */
  onOwnerInput?: (agentId: string, targetId: string) => void
  private exits = new Map<string, Set<() => void>>()
  private waiters: (() => void)[] = []
  private grace?: NodeJS.Timeout
  /** Bots that had a tab session when the socket dropped: their session ends if the desktop does not come back in time. */
  private live = new Set<string>()
  constructor(private ctx: Ctx) {}

  connected(): boolean { return !!this.ws && this.ws.readyState === 1 }

  attach(ws: WebSocket): void {
    if (this.ws && this.ws !== ws) { this.failPending(); this.ws.close(4000, 'replaced') } // its close handler returns early, so pending calls on it would hang to their timeout
    this.ws = ws
    clearTimeout(this.grace)
    this.ctx.audit.log('browser_relay', undefined, { event: 'connect' })
    for (const w of this.waiters.splice(0)) w()
    ws.on('message', bindActor((raw) => this.onMessage(String(raw))))
    ws.on('error', () => {})
    ws.once('close', bindActor(() => {
      if (this.ws !== ws) return
      this.ws = undefined
      this.ctx.audit.log('browser_relay', undefined, { event: 'disconnect' })
      this.failPending()
      this.grace = setTimeout(() => { for (const id of [...this.live]) this.ended(id) }, relayOpts.graceMs)
      this.grace.unref()
    }))
  }

  private failPending(): void {
    const err = new RelayLost()
    for (const [id, p] of this.pending) { clearTimeout(p.timer); this.pending.delete(id); p.rej(err) }
  }

  private ended(agentId: string): void {
    this.live.delete(agentId)
    for (const cb of [...(this.exits.get(agentId) ?? [])]) try { cb() } catch { /* listener */ }
  }

  private onMessage(raw: string): void {
    let m: RelayReply
    try { m = JSON.parse(raw) as RelayReply } catch { return }
    if ('ev' in m) {
      if (m.ev === 'gone' && typeof m.agentId === 'string') this.ended(m.agentId)
      else if (m.ev === 'owner-input' && typeof m.agentId === 'string' && BOT_SAFE_ID.test(m.agentId) && typeof m.targetId === 'string' && /^t\d{1,9}$/.test(m.targetId)) { try { this.onOwnerInput?.(m.agentId, m.targetId) } catch { /* listener */ } }
      else if (m.ev === 'revoked' && typeof m.agentId === 'string' && typeof m.targetId === 'string') { this.ctx.audit.log('browser_takeover', m.agentId, { agentId: m.agentId, event: 'revoked', reason: String(m.reason).slice(0, 40) }); try { this.onRevoked?.(m.agentId, m.targetId, String(m.reason)) } catch { /* listener */ } }
      return
    }
    const p = this.pending.get(m.id)
    if (!p) return
    this.pending.delete(m.id); clearTimeout(p.timer)
    if (m.ok) p.res(m.result ?? {}); else p.rej(new Error(String(m.error).slice(0, 300)))
  }

  /** Waits (bounded) for the desktop to reconnect after a drop. */
  private async reconnected(): Promise<boolean> {
    if (this.connected()) return true
    return await new Promise<boolean>((ok) => {
      const t = setTimeout(() => { this.waiters = this.waiters.filter((w) => w !== done); ok(false) }, relayOpts.graceMs)
      const done = () => { clearTimeout(t); ok(true) }
      this.waiters.push(done)
    })
  }

  async call(agentId: string, method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown> {
    if (!BOT_SAFE_ID.test(agentId)) throw new Error('Bad Bot id')
    if (!RELAY_METHODS.has(method)) throw new Error(`${method} is not available in the Bot's tab`)
    if (NAVIGATING_METHODS.has(method) && typeof params?.url === 'string' && params.url !== 'about:blank') await checkUrl(params.url) // the relay's own SSRF check, ahead of main's
    if (this.ctx.settings.get().halted && method !== 'Boathouse.releaseAll') throw new Error('Tabs is halted') // a revoke is never an act: Stop all must still end handed tabs
    if (!this.connected() && !(await this.reconnected())) throw new RelayLost()
    const ws = this.ws!
    const id = this.next++
    const req: RelayRequest = { id, op: 'cdp', agentId, method, ...(params ? { params } : {}), ...(sessionId ? { sessionId } : {}) }
    this.live.add(agentId)
    const r = await new Promise<unknown>((res, rej) => {
      const timer = setTimeout(() => { this.pending.delete(id); rej(new Error('The tab did not answer in time.')) }, relayOpts.callMs)
      this.pending.set(id, { agentId, res, rej, timer })
      ws.send(JSON.stringify(req), (e) => { if (e) { this.pending.delete(id); clearTimeout(timer); rej(new RelayLost()) } })
    })
    if (method === 'Target.createTarget') this.ctx.audit.log('browser_relay_tab', agentId, { agentId, event: 'create', site: typeof params?.url === 'string' ? siteOf(params.url) ?? '' : '' })
    else if (method === 'Target.closeTarget') this.ctx.audit.log('browser_relay_tab', agentId, { agentId, event: 'close' })
    return r
  }

  onExit(agentId: string, cb: () => void): void { (this.exits.get(agentId) ?? this.exits.set(agentId, new Set()).get(agentId)!).add(cb) }
  forget(agentId: string): void { this.live.delete(agentId); this.exits.delete(agentId) }
  close(): void { this.ws?.close(1001, 'shutdown') }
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
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)
      if (!principal || principal.kind !== 'owner') { ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: 'boathouse-browser/relay' }); return refuse(401, 'Unauthorized') }
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      if (ctx.settings.get().halted) return refuse(403, 'Forbidden')
      actAs(principal, () => wss.handleUpgrade(req, socket, head, (ws) => {
        const unsub = trackSession(ctx, principal, () => ws.close(4401, 'revoked'), given)
        relayOf(ctx).attach(ws)
        let alive = true
        ws.on('pong', () => { alive = true })
        const t = setInterval(() => { if (!alive) return ws.terminate(); alive = false; try { ws.ping() } catch { /* closing */ } }, relayOpts.pingMs)
        t.unref()
        ws.once('close', bindActor(() => { clearInterval(t); unsub?.() }))
      }))
    },
  }]
}
