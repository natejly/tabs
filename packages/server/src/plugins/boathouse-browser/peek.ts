import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import type { BrowserServerMsg } from '@boathouse/protocol'
import { makeAuthenticate, trackSession } from '../../auth.js'
import { actAs, bindActor } from '../../actor.js'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import { CtxWeakMap } from '../../rawctx.js'
import * as B from './session.js'
import { viewState } from './view.js'

const WS_PATH = /^\/api\/boathouse-browser\/([A-Za-z0-9_-]{1,64})\/peek$/
const MAX_PEEKS = 8
export const PEEK_MS = 1000

/**
 * Read-only watchers (chat thumbnail, tab hover card). Deliberately not a Feed viewer: they never count as "an owner has the Browser tab open"
 * (tool.ts `viewing`), take no MAX_VIEWERS slot, and every client message is ignored. One screenshot per tick while someone watches; it never
 * touches the session's lastUsed, so it cannot keep an idle browser alive, and it never starts a browser.
 */
class Peek {
  socks = new Set<WebSocket>()
  private timer?: NodeJS.Timeout
  private busy = false
  private lastState = ''
  constructor(private ctx: Ctx, private id: string) {}
  add(ws: WebSocket): void {
    this.socks.add(ws)
    if (this.socks.size === 1) { this.timer = setInterval(() => void this.tick(), PEEK_MS); this.timer.unref() }
    this.lastState = ''
    void this.tick()
  }
  remove(ws: WebSocket): void {
    this.socks.delete(ws)
    if (!this.socks.size) { clearInterval(this.timer); this.timer = undefined }
  }
  dispose(): void {
    clearInterval(this.timer)
    this.timer = undefined
    for (const ws of this.socks) try { ws.close() } catch { /* already closed */ }
    this.socks.clear()
  }
  private send(m: BrowserServerMsg): void { const j = JSON.stringify(m); for (const w of this.socks) if (w.bufferedAmount < 2_000_000) w.send(j) }
  async tick(): Promise<void> {
    if (this.busy || !this.socks.size) return
    this.busy = true
    try {
      const s = B.browsersOf(this.ctx).sessions.get(this.id)
      let page: Parameters<typeof viewState>[2]
      if (s) {
        try {
          const all = await B.pages(s)
          const t = all.find((x) => x.targetId === s.current) ?? all[0]
          if (t) {
            const sid = await B.sidOf(s, t.targetId)
            const [shot, m] = await Promise.all([
              s.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 45 }, sid) as Promise<{ data: string }>,
              s.cdp.send('Page.getLayoutMetrics', {}, sid) as Promise<{ cssVisualViewport?: { clientWidth: number; clientHeight: number } }>,
            ])
            page = { url: t.url, title: t.title }
            if (shot.data && this.socks.size) this.send({ t: 'frame', data: shot.data, w: m.cssVisualViewport?.clientWidth ?? 0, h: m.cssVisualViewport?.clientHeight ?? 0 })
          }
        } catch { /* mid-navigation or closing: next tick */ }
      }
      const st = JSON.stringify(viewState(this.ctx, this.id, page))
      if (st !== this.lastState) { this.lastState = st; for (const w of this.socks) w.send(st) }
    } finally { this.busy = false }
  }
}

const peeks = new CtxWeakMap<Map<string, Peek>>()
export const peekFor = (ctx: Ctx, id: string): Peek => { const m = peeks.get(ctx) ?? peeks.set(ctx, new Map()).get(ctx)!; return m.get(id) ?? m.set(id, new Peek(ctx, id)).get(id)! }
export function disposePeek(ctx: Ctx, id: string): void {
  const m = peeks.get(ctx)
  const p = m?.get(id)
  if (!p) return
  p.dispose()
  m!.delete(id)
}

/** `GET /api/boathouse-browser/:id/peek`. Same auth as the view socket; owner only, bearer subprotocol. */
export function peekUpgrades(ctx: Ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  return [{
    pattern: WS_PATH,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer, m: RegExpMatchArray) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      if ((req.url ?? '').includes('?')) return refuse(400, 'Bad Request')
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((x) => x.trim()).find((x) => x.startsWith('bearer.'))?.slice(7)
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)
      if (!principal || principal.kind !== 'owner') { ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: 'boathouse-browser/peek' }); return refuse(401, 'Unauthorized') }
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      const id = m[1]!
      if (ctx.agents.get(id)?.kind !== 'bot') return refuse(404, 'Not Found')
      if (ctx.settings.get().halted) return refuse(403, 'Forbidden')
      const p = peekFor(ctx, id)
      if (p.socks.size >= MAX_PEEKS) return refuse(429, 'Too Many Requests')
      actAs(principal, () => wss.handleUpgrade(req, socket, head, (ws) => {
        const unsub = trackSession(ctx, principal, () => ws.close(4401, 'revoked'), given)
        p.add(ws)
        ws.on('error', () => {})
        ws.on('message', () => {}) // read-only: nothing a watcher sends is acted on
        ws.once('close', bindActor(() => { unsub?.(); p.remove(ws) }))
      }))
    },
  }]
}
