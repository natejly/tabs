import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { inputToCdp, type BrowserClientMsg, type BrowserServerMsg } from '@boathouse/protocol'
import { makeAuthenticate, trackSession } from '../../auth.js'
import { actAs, bindActor } from '../../actor.js'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import { CtxWeakMap } from '../../rawctx.js'
import { getSites, hostAllowed, siteOf } from './policy.js'
import { asksOf } from './asks.js'
import { claimedTabs, handBack, handoffPending, heldTabs, holds, take } from './control.js'
import { checkUrl } from './net.js'
import { backendOf } from './prefs.js'
import { mayDrive, watchPrincipal } from './phonegate.js'
import { StreamExtras } from './stream.js'
import { join } from 'node:path'
import * as B from './session.js'
import { stepsFor } from './steps.js'

const WS_PATH = /^\/api\/boathouse-browser\/([A-Za-z0-9_-]{1,64})\/ws$/
const MAX_VIEWERS = 3 // two desktop tabs and a phone
const TICK_MS = 500
const BACKLOG = 2_000_000

/** Everything the tab shows besides the picture. Page strings (url, title) are page data: the client renders them as text only. */
export function viewState(ctx: Ctx, id: string, page?: { tabId?: string; url?: string; title?: string; canBack?: boolean; canForward?: boolean }): Extract<BrowserServerMsg, { t: 'state' }> {
  const cur = page?.tabId ?? B.browsersOf(ctx).sessions.get(id)?.current // the tab this state is about
  const url = page?.url ?? ''
  const site = siteOf(url) ?? ''
  return {
    t: 'state', running: B.browsersOf(ctx).sessions.has(id), held: holds(ctx, id, cur), handoff: handoffPending(ctx, id, cur) || handoffPending(ctx, id), asks: asksOf(ctx, id), heldTabs: heldTabs(ctx, id), claimedTabs: claimedTabs(ctx, id), visible: B.limits(ctx).visible || backendOf(ctx, id) === 'cloud' || !!B.browsersOf(ctx).sessions.get(id)?.l.desktop, desktop: !!B.browsersOf(ctx).sessions.get(id)?.l.desktop,
    ...(page?.tabId && B.browsersOf(ctx).sessions.get(id)?.l.desktop ? { tabId: page.tabId } : {}), url: url.slice(0, 2048), title: (page?.title ?? '').slice(0, 200), site, allowed: !!site && hostAllowed(site, getSites(ctx)),
    canBack: !!page?.canBack, canForward: !!page?.canForward, steps: stepsFor(ctx).snapshot()[id]?.steps ?? [],
  }
}

/** One Bot's live feed to every open Browser tab: screencast frames, state, and (only while the owner holds the browser) input going back. */
class Feed {
  viewers = new Set<WebSocket>()
  private mayWatch = new Map<WebSocket, () => boolean>() // each socket's own right to watch, asked again every tick so a switch turned off ends its sockets
  private target?: { targetId: string; sid: string }
  private timer?: NodeJS.Timeout
  private off?: () => void
  private offFor?: B.Session
  private lastState = ''
  private last?: BrowserServerMsg
  private inflight?: Promise<void>
  private lastFrameAt = 0
  private extras?: StreamExtras
  constructor(private ctx: Ctx, private id: string) {}

  add(ws: WebSocket, mayWatch?: () => boolean): void {
    this.viewers.add(ws)
    if (mayWatch) this.mayWatch.set(ws, mayWatch)
    if (this.lastState) ws.send(this.lastState)
    if (this.last) ws.send(JSON.stringify(this.last))
    for (const m of this.extras?.current() ?? []) ws.send(JSON.stringify(m))
    if (this.viewers.size === 1) { this.timer = setInterval(() => void this.tick(), TICK_MS); this.timer.unref(); stepsFor(this.ctx).onChange = () => pokeAll(this.ctx) }
    void this.tick()
  }
  /** `took`: the tabs this viewer took over (`true`: the Bot's whole browser). A closed window hands each of those back, not the Bot's other tabs. A viewer can hold several (the desktop shares one socket for all of a Bot's pages). */
  remove(ws: WebSocket, took?: string | true | ReadonlySet<string | true>): void {
    this.viewers.delete(ws); this.mayWatch.delete(ws)
    for (const k of took === undefined ? [] : typeof took === 'object' ? took : [took]) {
      const tab = typeof k === 'string' ? k : undefined
      if (holds(this.ctx, this.id, tab) && handBack(this.ctx, this.id, undefined, tab)) {
        this.ctx.audit.log('browser_control', this.id, { agentId: this.id, on: false, reason: 'tab closed' })
        pokeAll(this.ctx)
      }
    }
    if (this.viewers.size) return
    clearInterval(this.timer)
    this.stopCast()
    this.last = undefined; this.lastState = ''
  }
  dispose(): void {
    for (const ws of [...this.viewers]) {
      this.remove(ws)
      try { ws.close() } catch { /* already closed */ }
    }
  }
  private send(m: BrowserServerMsg, keep = false): void {
    const j = JSON.stringify(m)
    if (keep) this.last = m
    for (const w of this.viewers) if (w.bufferedAmount < BACKLOG) w.send(j)
  }
  private stopCast(): void {
    const s = B.browsersOf(this.ctx).sessions.get(this.id), t = this.target
    this.off?.(); this.off = undefined; this.offFor = undefined; this.target = undefined
    void this.extras?.stop(); this.extras = undefined
    if (s && t) void s.cdp.send('Page.stopScreencast', {}, t.sid).catch(() => undefined)
  }
  private async cast(s: B.Session, targetId: string): Promise<void> {
    this.stopCast()
    const sid = await B.sidOf(s, targetId)
    this.target = { targetId, sid }
    this.lastFrameAt = 0
    if (this.offFor !== s) { this.off?.(); this.offFor = s; this.off = s.l.onEvent?.((e) => this.frame(s, e)) }
    await s.cdp.send('Page.enable', {}, sid).catch(() => undefined)
    this.extras = new StreamExtras(s, sid, (m) => this.send(m), join(this.ctx.cfg.dataRoot, 'boathouse-browser', 'uploads', this.id))
    await this.extras.start()
    await s.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: 1600, maxHeight: 1200, everyNthFrame: 1 }, sid)
  }
  private frame(s: B.Session, e: { method: string; params?: Record<string, unknown>; sessionId?: string }): void {
    if (e.method !== 'Page.screencastFrame') return void this.extras?.event(e)
    if (!this.target || e.sessionId !== this.target.sid) return
    const p = e.params as { data?: string; sessionId?: number; metadata?: { deviceWidth?: number; deviceHeight?: number } } | undefined
    if (!p?.data) return
    this.lastFrameAt = Date.now()
    void s.cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }, this.target.sid).catch(() => undefined)
    this.send({ t: 'frame', data: p.data, w: p.metadata?.deviceWidth ?? 0, h: p.metadata?.deviceHeight ?? 0 }, true)
  }
  /** A still page never repaints, so the screencast sends nothing: a screenshot fills the gap (and the first frame after a tab switch). */
  private async still(s: B.Session): Promise<void> {
    const sid = this.target!.sid
    const [shot, m] = await Promise.all([
      s.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }, sid) as Promise<{ data: string }>,
      s.cdp.send('Page.getLayoutMetrics', {}, sid) as Promise<{ cssVisualViewport?: { clientWidth: number; clientHeight: number } }>,
    ])
    if (!shot.data) return
    this.lastFrameAt = Date.now()
    this.send({ t: 'frame', data: shot.data, w: m.cssVisualViewport?.clientWidth ?? 0, h: m.cssVisualViewport?.clientHeight ?? 0 }, true)
  }
  /** The tab the Bot (or owner) is on, its address and history. Never mutates the Bot's session. */
  tick(): Promise<void> {
    for (const [ws, ok] of this.mayWatch) if (!ok()) { try { ws.close(4403, 'not allowed') } catch { /* already closed */ } this.mayWatch.delete(ws) } // its close handler runs remove()
    if (!this.viewers.size) return Promise.resolve()
    return (this.inflight ??= this.poll().finally(() => { this.inflight = undefined }))
  }
  private async poll(): Promise<void> {
    {
      const s = B.browsersOf(this.ctx).sessions.get(this.id)
      let page: Parameters<typeof viewState>[2]
      if (!s) { if (this.target) { this.target = undefined; this.off = undefined; this.offFor = undefined } this.last = undefined }
      else {
        try {
          const all = await B.pages(s)
          const t = all.find((x) => x.targetId === s.current) ?? all[0]
          if (t && s.l.desktop) { // the page is a real tab in the owner's window: no screencast, just where it is
            const h = await s.cdp.send('Page.getNavigationHistory', {}, await B.sidOf(s, t.targetId)) as { currentIndex: number; entries: unknown[] }
            page = { tabId: t.targetId, url: t.url, title: t.title, canBack: h.currentIndex > 0, canForward: h.currentIndex < h.entries.length - 1 }
          } else if (t) {
            if (t.targetId !== this.target?.targetId || this.offFor !== s) await this.cast(s, t.targetId)
            const h = await s.cdp.send('Page.getNavigationHistory', {}, this.target!.sid) as { currentIndex: number; entries: unknown[] }
            if (Date.now() - this.lastFrameAt > 2000) await this.still(s).catch(() => undefined)
            page = { url: t.url, title: t.title, canBack: h.currentIndex > 0, canForward: h.currentIndex < h.entries.length - 1 }
          }
        } catch { /* mid-navigation or closing: next tick */ }
      }
      const st = JSON.stringify(viewState(this.ctx, this.id, page))
      if (st !== this.lastState) { this.lastState = st; for (const w of this.viewers) w.send(st) }
    }
  }

  /** Owner input. Dropped unless the owner holds the browser; the Bot is held for as long (controlFor). */
  async input(m: BrowserClientMsg): Promise<void> {
    if (!holds(this.ctx, this.id, this.target?.targetId)) return
    const s = B.browsersOf(this.ctx).sessions.get(this.id)
    if (!s || !this.target || s.l.desktop) return // a desktop tab takes the owner's own keys and clicks
    const sid = this.target.sid
    if (m.t === 'dialog' || m.t === 'pick' || m.t === 'chooser-cancel') return this.extras?.answer(m)
    if (m.t === 'nav') {
      if (m.op === 'go') {
        const u = await checkUrl(String(m.url ?? '')).catch(() => undefined)
        if (u) void B.go(s, this.target.targetId, u.href).catch(() => undefined)
      } else if (m.op === 'reload') await s.cdp.send('Page.reload', {}, sid).catch(() => undefined)
      else {
        const h = await s.cdp.send('Page.getNavigationHistory', {}, sid) as { currentIndex: number; entries: { id: number }[] }
        const e = h.entries[h.currentIndex + (m.op === 'back' ? -1 : 1)]
        if (e) await s.cdp.send('Page.navigateToHistoryEntry', { entryId: e.id }, sid).catch(() => undefined)
      }
      s.snap = undefined
      return
    }
    for (const c of inputToCdp(m) ?? []) await s.cdp.send(c.method, c.params, sid).catch(() => undefined)
    if (m.t === 'mouse' && m.type === 'up' && m.button !== 'right') await this.extras?.clicked(m.x, m.y) // a click on a native select: send its options (headless draws no popup)
  }
  /** One file for the open file chooser (HTTP, not the socket: files are big). Only while the owner holds the browser. */
  async stage(name: string, staged: string, last: boolean): Promise<number> { return this.expectsFile().stage(name, staged, last) }
  /** Throws when the open page is not asking for a (further) file. */
  expectsFile(): StreamExtras {
    if (!holds(this.ctx, this.id, this.target?.targetId) || !this.extras) throw new Error('Take control of the browser first')
    this.extras.expectsFile()
    return this.extras
  }
}

const feeds = new CtxWeakMap<Map<string, Feed>>()
const feedsOf = (ctx: Ctx): Map<string, Feed> => feeds.get(ctx) ?? feeds.set(ctx, new Map()).get(ctx)!
export const feedFor = (ctx: Ctx, id: string): Feed => feedsOf(ctx).get(id) ?? feedsOf(ctx).set(id, new Feed(ctx, id)).get(id)!
export function disposeView(ctx: Ctx, id: string): void {
  const m = feeds.get(ctx)
  const f = m?.get(id)
  if (!f) return
  f.dispose()
  m!.delete(id)
}
/** Re-send state now (a step, a hold or a handback just changed it). */
export function pokeAll(ctx: Ctx): void { for (const f of feedsOf(ctx).values()) void f.tick() }
/** An owner has this Bot's Browser tab open: they can take over even when the browser window is hidden. */
export const viewing = (ctx: Ctx, id: string): boolean => !!feedsOf(ctx).get(id)?.viewers.size

/** `GET /api/boathouse-browser/:id/ws`. Auth as the display socket: bearer subprotocol, never a URL token. */
export function viewUpgrades(ctx: Ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  return [{
    pattern: WS_PATH,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer, m: RegExpMatchArray) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      if ((req.url ?? '').includes('?')) return refuse(400, 'Bad Request')
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((x) => x.trim()).find((x) => x.startsWith('bearer.'))?.slice(7)
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)
      const who = watchPrincipal(ctx, principal)
      if (!principal || !who) { ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: 'boathouse-browser/ws' }); return refuse(401, 'Unauthorized') }
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      const id = m[1]!
      if (ctx.agents.get(id)?.kind !== 'bot') return refuse(404, 'Not Found')
      if (ctx.settings.get().halted) return refuse(403, 'Forbidden')
      const feed = feedFor(ctx, id)
      if (feed.viewers.size >= MAX_VIEWERS) return refuse(429, 'Too Many Requests')
      actAs(principal, () => wss.handleUpgrade(req, socket, head, (ws) => {
        const unsub = trackSession(ctx, principal, () => ws.close(4401, 'revoked'), given)
        const took = new Set<string | true>() // every tab this socket holds
        feed.add(ws, () => !!watchPrincipal(ctx, principal))
        ws.on('error', () => {})
        ws.on('message', bindActor((raw) => {
          let msg: BrowserClientMsg
          try { msg = JSON.parse(String(raw)) } catch { return }
          if (!mayDrive(ctx, who)) return // a watching phone sees the page; control and input need the owner's second switch
          if (msg?.t === 'control') {
            const tab = typeof msg.tab === 'string' ? msg.tab.slice(0, 64) : undefined
            void control(ctx, id, msg.on, msg.note, tab, who === 'phone' ? 'phone' : 'tab').then((held) => { const k = tab ?? B.browsersOf(ctx).sessions.get(id)?.current ?? true; if (held) took.add(k); else took.delete(k); pokeAll(ctx) }).catch(() => {})
            return
          }
          void feed.input(msg).catch(() => {})
        }))
        ws.once('close', bindActor(() => {
          unsub?.()
          // A take-over belongs to this tab, not to every viewing tab.
          feed.remove(ws, took)
        }))
      }))
    },
  }]
}

/** Take over / hand back, same effect and audit as `POST /:id/control`. Returns whether the owner now holds the browser. */
export async function control(ctx: Ctx, id: string, on: boolean, note?: string, tab?: string, via: 'tab' | 'phone' = 'tab'): Promise<boolean> {
  const s = B.browsersOf(ctx).sessions.get(id)
  const at = tab ?? s?.current // the tab the owner means; none known is a Bot-wide hold
  if (on) { take(ctx, id, at); if (s) s.snap = undefined }
  else handBack(ctx, id, note, at)
  ctx.audit.log('browser_control', id, { agentId: id, on, via })
  return holds(ctx, id, at)
}
