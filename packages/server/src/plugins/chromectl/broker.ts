import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer } from 'ws'
import { ZodError } from 'zod'
import type { Ctx } from '../../ctx.js'
import { errMsg, uid } from '../../util.js'
import { verifyCaptureToken } from '../capture/index.js'
import { allowedOrigins } from './pair.js'
import { getSites, setSites, sitesSchema } from './policy.js'

/** What the broker needs from a socket: a `ws` WebSocket, or a fake in tests. */
export interface Sock {
  send(data: string): void
  close(code?: number, reason?: string): void
  on(event: string, cb: (...args: any[]) => void): unknown
}
export class ChromeError extends Error {
  constructor(public code: 'not_connected' | 'stopped' | 'timeout' | 'failed', message: string) { super(message) }
}
export const NOT_CONNECTED = 'Your Chrome is not connected. Ask the owner to install the Boathouse extension in Chrome (Apps > Your Chrome has the steps), open its side panel and turn on "Let Boathouse use Chrome".'
export const ACTIVE_MS = 15_000
export const STOPPED = "The owner stopped Chrome control. Stop and wait; don't retry until they resume."
export const HELLO_MS = 5_000

interface Pending { resolve(v: any): void; reject(e: Error): void; timer: NodeJS.Timeout; off?(): void }

/** The one connected extension. A newer connection replaces the older one. */
export class Broker {
  private sock?: Sock
  private pending = new Map<string, Pending>()
  stopped = false
  lastCommandAt = 0
  constructor(private ctx: Ctx, private helloMs = HELLO_MS) {}
  get connected(): boolean { return !!this.sock }
  /** A command went out recently: Boathouse is using Chrome right now. */
  get active(): boolean { return !!this.sock && !this.stopped && Date.now() - this.lastCommandAt < ACTIVE_MS }

  /** Take over a freshly opened socket: it must say hello with the capture token first. */
  attach(ws: Sock): void {
    let ready = false
    const hello = setTimeout(() => ws.close(4401, 'hello timeout'), this.helloMs)
    hello.unref()
    ws.on('message', (raw: unknown) => {
      let m: any
      try { m = JSON.parse(String(raw)) } catch { return }
      if (!m || typeof m !== 'object') return
      if (!ready) {
        clearTimeout(hello)
        if (m.type !== 'hello' || !verifyCaptureToken(this.ctx, m.token)) return ws.close(4401, 'bad token')
        ready = true
        if (this.sock && this.sock !== ws) this.sock.close(4000, 'replaced')
        this.sock = ws
        this.stopped = false
        return
      }
      this.onMessage(ws, m)
    })
    ws.on('close', () => {
      clearTimeout(hello)
      if (this.sock !== ws) return
      this.sock = undefined
      this.stopped = false
      for (const p of this.pending.values()) p.reject(new ChromeError('not_connected', 'Chrome disconnected'))
      this.pending.clear()
    })
    ws.on('error', () => {})
  }

  private onMessage(ws: Sock, m: any): void {
    if (m.type === 'state') { this.stopped = !!m.stopped; return }
    // The extension popup manages the allowlist through the socket.
    if (m.type === 'sites:get' || m.type === 'sites:set') {
      try {
        const sites = m.type === 'sites:set' ? setSites(this.ctx, sitesSchema.parse(m.sites)) : getSites(this.ctx) // parse throws before anything is applied
        ws.send(JSON.stringify({ id: m.id, ok: true, result: sites }))
      } catch (e) { ws.send(JSON.stringify({ id: m.id, ok: false, error: e instanceof ZodError ? 'Invalid site list' : errMsg(e) })) }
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
    if (!this.sock) return Promise.reject(new ChromeError('not_connected', NOT_CONNECTED))
    if (this.stopped) return Promise.reject(new ChromeError('stopped', STOPPED))
    const id = uid()
    this.lastCommandAt = Date.now()
    return new Promise<T>((resolve, reject) => {
      const done = () => { clearTimeout(timer); o.signal?.removeEventListener('abort', onAbort); this.pending.delete(id) }
      const onAbort = () => { done(); reject(new ChromeError('failed', 'Cancelled')) }
      const timer = setTimeout(() => { done(); reject(new ChromeError('timeout', `Chrome did not answer ${cmd} in time`)) }, o.timeoutMs ?? 30_000)
      if (o.signal?.aborted) return onAbort()
      o.signal?.addEventListener('abort', onAbort, { once: true })
      this.pending.set(id, { resolve: (v) => (done(), resolve(v)), reject: (e) => (done(), reject(e)), timer })
      this.sock!.send(JSON.stringify({ id, cmd, args }))
    })
  }
}

const brokers = new WeakMap<Ctx, Broker>()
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
