import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer } from 'ws'
import type { Ctx } from '../../ctx.js'
import { errMsg, uid } from '../../util.js'
import { verifyCaptureToken } from '../capture/index.js'
import { extensionPaired } from '../capture/index.js'
import { allowedOrigins } from './pair.js'
import { clearGrants, getSites } from './policy.js'
import { browsingFor } from './browsing.js'
import { CtxWeakMap } from '../../rawctx.js'
import { log } from '../../log.js'

/** What the broker needs from a socket: a `ws` WebSocket, or a fake in tests. */
export interface Sock {
  send(data: string): void
  close(code?: number, reason?: string): void
  on(event: string, cb: (...args: any[]) => void): unknown
  /** Real websockets only: protocol-level ping and a hard close, for half-open detection. */
  ping?(): void
  terminate?(): void
}
export class ChromeError extends Error {
  constructor(public code: 'not_connected' | 'stopped' | 'timeout' | 'failed', message: string) { super(message) }
}
export const NOT_CONNECTED = 'Chrome isn\'t connected. To fix it, install the Boathouse extension (Apps > Your Chrome), open its side panel and turn on "Let Boathouse use Chrome".'
/** The extension has been paired or seen on this server: it is installed, just not connected right now. */
export const NOT_CONNECTED_PAIRED = 'Chrome isn\'t connected right now. To fix it, open Chrome and its Boathouse side panel so the extension reconnects.'
export const ACTIVE_MS = 15_000
/** The extension is connected but the debugger permission is missing or inactive (Chrome can drop it): only these actions fail, so say so and what still works. All three strings stay under 160 chars: the owner's footer hides longer text (technicalError). */
export const NEEDS_PERMISSION = 'Chrome needs permission to click, type and take screenshots. To fix it, turn on "Let Boathouse use Chrome" in its side panel. Reading pages still works.'
/** The MV3 worker restarts and its alarm reconnects within ~30 s: a command right after a drop waits this long instead of failing (only if the extension was talking within recentMs). */
export const RECONNECT = { waitMs: 45_000, recentMs: 60_000 }
export const DISCONNECT_NOTICE = 'chromectl-disconnected'
/** How long a sitting socket gets to answer a ping before a newcomer replaces it as half-open. */
export const PROBE_MS = 1_500
export const STOPPED = "The owner stopped Chrome control. Stop and wait; don't retry until they resume."
export const HELLO_MS = 5_000
/** ws ping every 20 s; no pong within 10 s means a half-open socket (sleep, dead network): terminate it. */
export const BEAT = { pingMs: 20_000, pongMs: 10_000 }

interface Pending { sock: Sock; resolve(v: any): void; reject(e: Error): void; timer: NodeJS.Timeout; off?(): void }

/** The one connected extension. A second connection is refused (4002) while the first is open. */
export class Broker {
  private sock?: Sock
  private pending = new Map<string, Pending>()
  stopped = false
  lastCommandAt = 0
  private seen = false
  /** Whether Chrome granted the extension its permissions; null = never said (an older extension). Never guessed true. */
  granted: boolean | null = null
  // ponytail: these live in memory only; a server restart forgets them.
  /** How the live socket last closed (numeric code only: the reason is client-controlled). */
  lastClose: { lastCloseCode: number | null; at: number } | null = null
  /** Last real traffic from the live socket (message or pong), not bumped at close. */
  lastSeenAt: number | null = null
  private probing = false
  private waiters = new Set<() => void>()
  private settleProbe?: (alive: boolean) => void
  constructor(private ctx: Ctx, private helloMs = HELLO_MS, private beat = BEAT, private probeMs = PROBE_MS) { browsingFor(ctx).onChange = () => this.pushBrowsing() }
  private pushTimer?: NodeJS.Timeout
  /** Frames go only to an extension that asked: `hello.browsing === true`, or any `browsing:get`. An older one would read a frame without `cmd` as a stray reply. */
  private wantsBrowsing = false
  /** Tell the extension what each Bot is doing in Chrome: at most ~4 frames a second, trailing edge. */
  private pushBrowsing(): void {
    if (!this.sock || !this.wantsBrowsing || this.pushTimer) return
    this.pushTimer = setTimeout(() => { this.pushTimer = undefined; this.sendBrowsing() }, 250)
    this.pushTimer.unref()
  }
  private sendBrowsing(): void { if (!this.wantsBrowsing) return; try { this.sock?.send(JSON.stringify({ type: 'browsing', bots: browsingFor(this.ctx).snapshot() })) } catch { /* socket gone */ } }
  /** Why a command can't go out: install steps only while the extension was never paired or seen. */
  notConnected(): string { return this.seen || extensionPaired(this.ctx) ? NOT_CONNECTED_PAIRED : NOT_CONNECTED }
  private failPending(ws: Sock): void {
    for (const p of [...this.pending.values()]) if (p.sock === ws) p.reject(new ChromeError('not_connected', 'Chrome disconnected mid-action. It usually reconnects within a minute: retry once, and read_page first if the page may have changed.'))
  }
  get connected(): boolean { return !!this.sock }
  /** Momentarily disconnected but talking within RECONNECT.recentMs: wait for the extension to come back. False = still gone (never seen, long gone, or the window passed). */
  waitReconnect(signal?: AbortSignal): Promise<boolean> {
    if (this.sock) return Promise.resolve(true)
    if (this.lastSeenAt == null || Date.now() - this.lastSeenAt > RECONNECT.recentMs) return Promise.resolve(false)
    return new Promise((resolve, reject) => {
      const end = (fn: () => void) => () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); this.waiters.delete(back); fn() }
      const back = end(() => resolve(true))
      const onAbort = end(() => reject(new ChromeError('failed', 'Cancelled')))
      const timer = setTimeout(end(() => resolve(false)), RECONNECT.waitMs)
      if (signal?.aborted) return onAbort()
      signal?.addEventListener('abort', onAbort, { once: true })
      this.waiters.add(back)
    })
  }
  /** A command went out recently: Boathouse is using Chrome right now. */
  get active(): boolean { return !!this.sock && !this.stopped && Date.now() - this.lastCommandAt < ACTIVE_MS }

  /** Take over a freshly opened socket: it must say hello with the capture token first. */
  attach(ws: Sock): void {
    let ready = false, gone = false
    let held: any[] | undefined // frames from a newcomer being probed: its `state` follows hello at once and must not meet the hello check (4401 wipes its token)
    const hello = setTimeout(() => ws.close(4401, 'hello timeout'), this.helloMs)
    hello.unref()
    let beat: NodeJS.Timeout | undefined, deadline: NodeJS.Timeout | undefined
    const stopBeat = () => { clearInterval(beat); clearTimeout(deadline) }
    ws.on('pong', () => {
      clearTimeout(deadline)
      if (this.sock === ws) { this.lastSeenAt = Date.now(); this.settleProbe?.(true) }
    })
    const handle = (m: any) => {
      if (ready) { if (this.sock === ws) this.lastSeenAt = Date.now(); return this.onMessage(ws, m) }
      if (held) return void held.push(m)
      clearTimeout(hello)
      if (m.type !== 'hello' || !verifyCaptureToken(this.ctx, m.token)) return ws.close(4401, 'bad token')
      const adopt = () => {
        ready = true
        this.sock = ws
        this.wantsBrowsing = m.browsing === true
        this.seen = true
        this.stopped = false
        this.granted = typeof m.granted === 'boolean' ? m.granted : null
        this.lastSeenAt = Date.now()
        for (const w of [...this.waiters]) w()
        log.info('chromectl', 'chrome extension connected')
        this.sendBrowsing()
        try { this.ctx.inbox.retract(DISCONNECT_NOTICE) } catch { /* inbox down */ }
        if (ws.ping) {
          beat = setInterval(() => {
            ws.ping!()
            clearTimeout(deadline)
            deadline = setTimeout(() => (ws.terminate ?? ws.close).call(ws), this.beat.pongMs)
            deadline.unref()
          }, this.beat.pingMs)
          beat.unref()
        }
      }
      // One browser at a time: a newcomer is refused while the sitting socket answers; a silent one (half-open) is replaced.
      const old = this.sock
      if (!old || old === ws) return adopt()
      if (!old.ping || this.probing) return ws.close(4002, 'Another browser is connected')
      held = []
      this.probing = true
      void new Promise<boolean>((res) => {
        const t = setTimeout(() => settle(false), this.probeMs)
        const settle = (alive: boolean) => { clearTimeout(t); this.settleProbe = undefined; res(alive) }
        this.settleProbe = settle
        try { old.ping!() } catch { settle(false) }
      }).then((alive) => {
        this.probing = false
        const frames = held!
        held = undefined
        if (alive && this.sock === old) return gone ? undefined : ws.close(4002, 'Another browser is connected')
        if (this.sock === old) {
          this.lastClose = { lastCloseCode: 1006, at: Date.now() }
          this.sock = undefined
          this.granted = null
          log.info('chromectl', 'chrome extension replaced: no answer to ping', { code: 1006 })
          ;(old.terminate ?? old.close).call(old)
        }
        if (gone) return
        if (this.sock) return ws.close(4002, 'Another browser is connected')
        adopt()
        for (const f of frames) handle(f) // same tick, in order, through the normal path
      })
    }
    ws.on('message', (raw: unknown) => {
      let m: any
      try { m = JSON.parse(String(raw)) } catch { return }
      if (!m || typeof m !== 'object') return
      handle(m)
    })
    ws.on('close', (code?: number) => {
      log.info('chromectl', 'chrome extension closed', { code, active: this.sock === ws }) // numeric code only: the reason is client-controlled
      gone = true
      clearTimeout(hello)
      stopBeat()
      this.failPending(ws)
      if (this.sock !== ws) return
      this.lastClose = { lastCloseCode: typeof code === 'number' ? code : null, at: Date.now() }
      this.sock = undefined
      this.stopped = false
      this.granted = null
      this.settleProbe?.(false)
    })
    ws.on('error', () => {})
  }

  private onMessage(ws: Sock, m: any): void {
    if (m.type === 'state') { this.stopped = !!m.stopped; if (typeof m.granted === 'boolean') this.granted = m.granted; if (this.stopped) clearGrants(); return } // the extension's own Stop ends task grants too
    // The extension popup only reads the allowlist; the owner PUT route is the sole writer.
    if (m.type === 'sites:set') { ws.send(JSON.stringify({ id: m.id, ok: false, error: 'Change allowed sites in the Boathouse app (Apps > Your Chrome)' })); return }
    if (m.type === 'sites:get') {
      try { ws.send(JSON.stringify({ id: m.id, ok: true, result: getSites(this.ctx) })) } catch (e) { ws.send(JSON.stringify({ id: m.id, ok: false, error: errMsg(e) })) }
      return
    }
    if (m.type === 'browsing:get') { this.wantsBrowsing = true; ws.send(JSON.stringify({ id: m.id, ok: true, result: browsingFor(this.ctx).snapshot() })); return }
    if (m.type === 'takeover:set') {
      const bad = typeof m.agentId !== 'string' || m.agentId.length > 64 || typeof m.on !== 'boolean' ? 'Bad request' : this.ctx.agents.get(m.agentId)?.kind !== 'bot' ? 'No such Bot' : ''
      if (bad) ws.send(JSON.stringify({ id: m.id, ok: false, error: bad }))
      else { browsingFor(this.ctx).setHeld(m.agentId, m.on); ws.send(JSON.stringify({ id: m.id, ok: true, result: { held: m.on } })) }
      return
    }
    const p = typeof m.id === 'string' ? this.pending.get(m.id) : undefined
    if (!p) return
    this.pending.delete(m.id)
    clearTimeout(p.timer)
    p.off?.()
    if (m.ok) p.resolve(m.result)
    else p.reject(new ChromeError('failed', typeof m.error === 'string' ? m.error : 'The extension refused'))
  }

  /** Run a command in the extension and wait for its reply. */
  send<T = any>(cmd: string, args: Record<string, unknown> = {}, o: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
    if (!this.sock) return Promise.reject(new ChromeError('not_connected', this.notConnected()))
    if (this.stopped) return Promise.reject(new ChromeError('stopped', STOPPED))
    const id = uid()
    this.lastCommandAt = Date.now()
    return new Promise<T>((resolve, reject) => {
      const done = () => { clearTimeout(timer); o.signal?.removeEventListener('abort', onAbort); this.pending.delete(id) }
      const onAbort = () => { done(); reject(new ChromeError('failed', 'Cancelled')) }
      const timer = setTimeout(() => { done(); reject(new ChromeError('timeout', `Chrome did not answer ${cmd} in time. The page may be busy: call read_page or tabs_list to check, then retry once; if it fails again, stop and tell the owner.`)) }, o.timeoutMs ?? 30_000)
      if (o.signal?.aborted) return onAbort()
      o.signal?.addEventListener('abort', onAbort, { once: true })
      const sock = this.sock!
      this.pending.set(id, { sock, resolve: (v) => (done(), resolve(v)), reject: (e) => (done(), reject(e)), timer })
      sock.send(JSON.stringify({ id, cmd, args }))
    })
  }
}

const brokers = new CtxWeakMap<Broker>()
export const brokerFor = (ctx: Ctx): Broker => brokers.get(ctx) ?? brokers.set(ctx, new Broker(ctx)).get(ctx)!

/** `GET /ext/chrome`: the extension's websocket. The hello token (the capture token) is the credential; browser pages can't open it. */
export function chromeUpgrades(ctx: Ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: false })
  return [{
    pattern: /^\/ext\/chrome$/,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer) {
      const origin = req.headers.origin
      // No Origin = a non-browser local client (the hello token is still required). Browsers always send one: only our extension's, never a web page or another extension.
      if (origin && !allowedOrigins().has(origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        return void socket.destroy()
      }
      wss.handleUpgrade(req, socket, head, (ws) => brokerFor(ctx).attach(ws))
    },
  }]
}
