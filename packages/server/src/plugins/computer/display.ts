import { log } from '../../log.js';
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Hono } from 'hono'
import { WebSocketServer, type WebSocket } from 'ws'
import { z } from 'zod'
import type { DisplayResponse } from '@boathouse/protocol'
import { ensureToken } from '../../config.js'
import type { Ctx } from '../../ctx.js'
import { denyNonApp, makeAuthenticate, trackSession } from '../../auth.js'
import { actAs, bindActor } from '../../actor.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import { errMsg, HttpError, uid } from '../../util.js'
import type { Principal } from '@boathouse/protocol'
import { controlFor, NOTE_MAX } from './control.js'
import { SCREEN } from './docker-display.js'
import { boxBrowserFor as browserFor } from './browser.js'
import { probes } from './tool.js'
import { RfbClientFilter } from './rfb-filter.js'
import { effectiveSandbox } from './runtime.js'
import { startComputer } from './gate.js'
import { overridden, sandboxFor, type DisplayAction, type DisplayStream } from './sandbox.js'

export const MAX_VIEWERS = 2
export const WS_IDLE_MS = 10 * 60_000
export const WS_MAX_BYTES = 8 * 1024 * 1024
export const WAKE_GAP_MS = 5_000
export const SHOT_GAP_MS = 1_000
export const BUILD_HINT = 'pnpm box:build'
export const FRAME_FAST_MS = 400
export const FRAME_SLOW_MS = 2_000
const FRAME_CAP = 30
const WS_PATH = /^\/api\/agents\/([^/]+)\/display\/ws$/
const SERVER_HELLO = 'RFB 003.008\n'

/** Timing seam for tests. */
export const limits = { idleMs: WS_IDLE_MS, touchGapMs: 30_000, pingMs: 30_000, queueBytes: 64 * 1024 }

const viewers = new Map<string, Set<WebSocket>>()
const lastWake = new Map<string, number>()
const lastShot = new Map<string, number>()

export const closeViewers = (agentId: string, why = 'closed'): void => {
  for (const w of [...(viewers.get(agentId) ?? [])]) w.close(1001, why)
}

/** One JPEG part of the multipart frame stream. */
export function frameChunk(jpeg: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`), jpeg, Buffer.from('\r\n')])
}

/** The screen belongs to the owner and their paired devices. */
function ownerOrDevice(c: { get(k: string): unknown }): void {
  const who = c.get('principal') as Principal | undefined
  if (!who || (who.kind !== 'owner' && who.kind !== 'device')) throw new HttpError(403, 'Only the owner can do that')
}

const botOr404 = (ctx: Ctx, id: string) => {
  const a = ctx.agents.get(id)
  if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
  return a
}

const offlineHint = (ctx: Ctx, id: string): string =>
  effectiveSandbox(ctx.slots.chosen('sandbox', ctx.agents.get(id))) === 'apple-container'
    ? 'Apple containers are not available. Install the container CLI and refresh.'
    : 'Docker is not available. Start Docker and refresh.'

async function describe(ctx: Ctx, id: string): Promise<DisplayResponse> {
  // A provider that needs setup (no Docker, or no `container` CLI) has no box to ask: answer with the hint instead of a 503 from the slot.
  const agent = ctx.agents.get(id)
  if (!overridden(ctx) && ctx.slots.status('sandbox', agent ? { agent } : {}).state !== 'ready') return { state: 'unavailable', display: 'unavailable', width: SCREEN.width, height: SCREEN.height, control: controlFor(ctx).active(id), imageHint: offlineHint(ctx, id) }
  const sb = sandboxFor(ctx, id)
  const [state, display] = await Promise.all([sb.state(id), sb.display ? sb.display.status(id) : Promise.resolve('unavailable' as const)])
  return {
    state, display, width: SCREEN.width, height: SCREEN.height, control: controlFor(ctx).active(id),
    ...(display === 'unavailable' ? { imageHint: state === 'unavailable' ? offlineHint(ctx, id) : `The display image is not built yet (${BUILD_HINT}). Then open Settings > Computer > Update for this Bot; Update keeps its files.` } : {}),
  }
}

export function displayRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/agents/:id/display', async (c) => {
    const id = botOr404(ctx, c.req.param('id')).id
    return c.json(await describe(ctx, id))
  })
  // The "Start computer" button on the screen card: an owner action, so it goes through the gate.
  app.post('/api/agents/:id/display/wake', async (c) => {
    const no = denyNonApp(c); if (no) return no
    const id = botOr404(ctx, c.req.param('id')).id
    const now = Date.now()
    if (now - (lastWake.get(id) ?? 0) < WAKE_GAP_MS) throw new HttpError(429, 'Wait a few seconds before waking it again')
    lastWake.set(id, now)
    const d = sandboxFor(ctx, id).display
    if (!d) throw new HttpError(409, 'This computer has no screen')
    try { await startComputer(ctx, id, 'button'); await d.ensure(id) } catch (e) { lastWake.delete(id); throw e instanceof HttpError ? e : new HttpError(503, errMsg(e)) }
    void browserFor(ctx, id).ensure(id).catch(() => {}) // a woken screen is an empty desktop until Chromium runs
    return c.json(await describe(ctx, id))
  })
  const body = z.object({ on: z.boolean(), note: z.string().max(NOTE_MAX).optional() })
  app.post('/api/agents/:id/display/control', async (c) => {
    ownerOrDevice(c)
    const id = botOr404(ctx, c.req.param('id')).id
    const { on, note } = body.parse(await c.req.json())
    const ctl = controlFor(ctx)
    const text = !on && note?.trim() ? note.trim() : undefined
    let handed = false
    if (on) {
      if ((await describe(ctx, id)).display !== 'ready') throw new HttpError(409, 'The screen is not on')
      ctl.start(id)
    } else {
      const waiter = ctl.awaitingHandback(id)
      handed = ctl.stop(id, text)
      // No paused request_handoff to receive the note: the Bot's turn has ended, so the note would only sit in context until the owner
      // wrote again. Start a turn with it as the owner's next instruction (queued behind a running turn).
      if (handed && text && !waiter) await ctx.loop.sendPrompt({ agentId: id, messageId: uid(), text: `[Handed the screen back] ${text}`, initiator: 'user', queue: true })
    }
    ctx.audit.log('display_control', id, { agentId: id, on, reason: on ? 'takeover' : 'handback', ...(text && handed ? { noteChars: text.length } : {}) })
    return c.json({ control: ctl.active(id) })
  })
  const inputBody = z.object({
    type: z.enum(['click', 'type', 'key', 'scroll']),
    x: z.number().int().optional(),
    y: z.number().int().optional(),
    text: z.string().max(2000).optional(),
    keys: z.string().max(40).optional(),
    dir: z.enum(['up', 'down', 'left', 'right']).optional(),
    amount: z.number().int().min(1).max(50).optional(),
  })
  app.post('/api/agents/:id/display/input', async (c) => {
    ownerOrDevice(c)
    const id = botOr404(ctx, c.req.param('id')).id
    const b = inputBody.parse(await c.req.json())
    const ctl = controlFor(ctx)
    if (!ctl.active(id)) throw new HttpError(409, 'Take control before typing or tapping')
    ctl.touch(id)
    const d = sandboxFor(ctx, id).display
    if (!d || (await d.status(id)) !== 'ready') throw new HttpError(409, 'The screen is not on')
    // The phone must not inject keystrokes into a password field. The check is here, not only on the Bot's tool.
    if ((b.type === 'type' || b.type === 'key') && await probes.password(ctx, id)) {
      throw new HttpError(409, 'A password field is focused. Type it on your Mac.')
    }
    let action: DisplayAction
    if (b.type === 'click' || b.type === 'scroll') {
      if (b.x === undefined || b.y === undefined) throw new HttpError(400, b.type === 'scroll' ? 'A scroll needs x and y' : 'A tap needs x and y')
      if (b.x < 0 || b.y < 0 || b.x >= d.size.width || b.y >= d.size.height) throw new HttpError(400, 'That tap is off the screen')
      if (b.type === 'scroll') {
        if (!b.dir) throw new HttpError(400, 'A scroll needs a direction')
        action = { type: 'scroll', x: b.x, y: b.y, dir: b.dir, amount: b.amount ?? 3 }
      } else action = { type: 'click', x: b.x, y: b.y }
    } else if (b.type === 'type') {
      if (!b.text) throw new HttpError(400, 'Nothing to type')
      action = { type: 'type', text: b.text }
    } else {
      if (!b.keys) throw new HttpError(400, 'Name a key')
      action = { type: 'key', keys: b.keys }
    }
    await d.input(id, action)
    // What the owner typed is never stored: the audit row keeps a length, not the characters.
    ctx.audit.log('display_input', id, { agentId: id, type: b.type, ...(b.text ? { textLen: b.text.length } : {}), ...(b.keys ? { textLen: b.keys.length } : {}) })
    return c.json({ ok: true })
  })
  app.get('/api/agents/:id/display/frames', async (c) => {
    ownerOrDevice(c)
    const id = botOr404(ctx, c.req.param('id')).id
    const d = sandboxFor(ctx, id).display
    if (!d || (await d.status(id)) !== 'ready') throw new HttpError(409, 'The screen is not on')
    const n = Math.min(FRAME_CAP, Math.max(1, Number(c.req.query('n')) || 1))
    const gap = c.req.query('pace') === 'slow' ? FRAME_SLOW_MS : FRAME_FAST_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for (let i = 0; i < n; i++) {
            const s = await d.screenshot(id, { maxWidth: gap === FRAME_SLOW_MS ? 480 : 800 })
            controlFor(ctx).touch(id)
            controller.enqueue(new Uint8Array(frameChunk(Buffer.from(s.jpegBase64, 'base64'))))
            if (i + 1 < n) await new Promise<void>((r) => { timer = setTimeout(r, gap) })
          }
        } catch { /* the viewer went away, or the screen did */ }
        finally { clearTimeout(timer); try { controller.close() } catch { /* already closed */ } }
      },
      cancel() { clearTimeout(timer) },
    })
    return new Response(stream, { headers: { 'content-type': 'multipart/x-mixed-replace; boundary=frame', 'cache-control': 'no-store' } })
  })
  app.get('/api/agents/:id/display/screenshot', async (c) => {
    const id = botOr404(ctx, c.req.param('id')).id
    // `?peek=1` is a preview's look: smaller, not counted as use of the box, and on its own clock so it never costs an approval card its screenshot.
    const peek = c.req.query('peek') === '1'
    const key = peek ? `peek:${id}` : id
    const now = Date.now()
    if (now - (lastShot.get(key) ?? 0) < SHOT_GAP_MS) throw new HttpError(429, 'One screenshot per second')
    lastShot.set(key, now)
    // A preview asks often, and for a screen that may well be off: that is an empty answer (204), not an error.
    if (peek && (await describe(ctx, id)).display !== 'ready') return new Response(null, { status: 204 })
    const d = sandboxFor(ctx, id).display
    if (!d || (!peek && (await d.status(id)) !== 'ready')) throw new HttpError(409, 'The screen is not on')
    // A failed peek (the box stopped under it) is not an app error: the next one comes in seconds, and would fill the error log.
    const s = peek ? await d.screenshot(id, { maxWidth: 480, peek }).catch(() => { throw new HttpError(409, 'No picture of the screen right now') }) : await d.screenshot(id, { maxWidth: 640 })
    return new Response(Buffer.from(s.jpegBase64, 'base64'), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } })
  })
}

/** `GET /api/agents/:id/display/ws`: the owner's window onto the screen. The only way to the box's VNC port. */
export function displayUpgrades(ctx: Ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_BYTES, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  return [{
    pattern: WS_PATH,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer, m: RegExpMatchArray) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      const path = (req.url ?? '').split('?')[0]
      // Tokens in a URL land in logs: refuse them on this path outright, even next to a valid header.
      if ((req.url ?? '').includes('?') && new URL(req.url!, 'http://x').searchParams.has('token')) return refuse(400, 'Bad Request')
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim()).find((s) => s.startsWith('bearer.'))?.slice(7)
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)
      if (!principal) {
        ctx.audit.log('auth_failure', undefined, { scope: 'owner', path })
        return refuse(401, 'Unauthorized')
      }
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      let id: string
      try { id = botOr404(ctx, decodeURIComponent(m[1]!)).id } catch { return refuse(404, 'Not Found') }
      if (ctx.settings.get().halted) return refuse(403, 'Forbidden')
      const set = viewers.get(id) ?? viewers.set(id, new Set()).get(id)!
      if (set.size >= MAX_VIEWERS) return refuse(429, 'Too Many Requests')
      actAs(principal, () => wss.handleUpgrade(req, socket, head, (ws) => {
        ws.once('close', bindActor(trackSession(ctx, principal, () => ws.close(4401, 'revoked'), given)))
        void proxy(ctx, id, ws, principal.kind === 'owner')
      }))
    },
  }]
}

/** `canType`: raw keys and pointer events go through only for the owner. The HTTP input route checks for a focused password field; this stream cannot, so a device only watches. */
async function proxy(ctx: Ctx, id: string, ws: WebSocket, canType: boolean): Promise<void> {
  const set = viewers.get(id) ?? viewers.set(id, new Set()).get(id)!
  set.add(ws)
  ctx.audit.log('display_view', id, { agentId: id, open: true })
  const control = controlFor(ctx)
  const unpin = control.pin(id)
  const filter = new RfbClientFilter(() => canType && control.active(id))
  const sb = sandboxFor(ctx, id)
  let stream: DisplayStream | undefined
  let idle: NodeJS.Timeout
  let lastTouch = 0
  const queue: Buffer[] = []
  let queued = 0
  let alive = true
  // A viewer that vanished without a close frame is dropped within two ping periods.
  const ping = setInterval(() => (alive ? ((alive = false), ws.ping()) : ws.terminate()), limits.pingMs)
  ping.unref()
  ws.on('pong', () => { alive = true })
  const bump = () => { clearTimeout(idle); idle = setTimeout(() => ws.close(1000, 'idle'), limits.idleMs); idle.unref() }
  bump()
  ws.once('close', bindActor(() => {
    clearTimeout(idle)
    clearInterval(ping)
    unpin()
    stream?.close()
    set.delete(ws)
    ctx.audit.log('display_view', id, { agentId: id, open: false })
    // The last window going away hands the screen back.
    if (!set.size && control.stop(id)) ctx.audit.log('display_control', id, { agentId: id, on: false, reason: 'viewer closed' })
  }))
  ws.on('error', () => {})
  const fromClient = (data: Buffer) => {
    bump()
    const r = filter.push(data)
    if (r.close) return (log.warn('display', `[display] ${id}: closing viewer: ${r.close}`), ws.close(1008, 'protocol'))
    for (const b of r.forward) stream!.send(b)
    // Only the owner's input in control mode counts as activity (the Bot is paused while the owner drives).
    if (control.active(id) && Date.now() - lastTouch > limits.touchGapMs) { lastTouch = Date.now(); void sb.exec(id, ':').catch(() => {}) }
  }
  ws.on('message', bindActor((data: Buffer | Buffer[] | ArrayBuffer, isBinary: boolean) => {
    if (!isBinary) return (log.warn('display', `[display] ${id}: text frame refused`), ws.close(1003, 'binary only'))
    const b = Buffer.isBuffer(data) ? data : Buffer.concat(data as Buffer[])
    if (stream) return fromClient(b)
    // Before the screen is up only the handshake can arrive: a client that keeps talking is not waiting politely.
    if ((queued += b.length) > limits.queueBytes) return ws.close(1009, 'too much before the screen is up')
    queue.push(b)
  }))
  try {
    if (!sb.display) throw new Error('This computer has no screen')
    if ((await sb.state(id)) !== 'running') return void ws.close(1011, 'asleep') // a viewer never wakes a box
    if ((await sb.display.ensure(id)) === 'unavailable') return void ws.close(1011, 'no display image')
    if (ws.readyState !== ws.OPEN) return
    const view = await sb.display.view(id)
    if (view.kind !== 'rfb') return void ws.close(1011, 'unsupported view')
    stream = await view.open()
    if (ws.readyState !== ws.OPEN) return void stream.close()
    let hello = Buffer.alloc(0)
    let greeted = false
    stream.onData((b) => {
      bump()
      if (!greeted) {
        hello = Buffer.concat([hello, b])
        if (hello.length < 12) return
        if (hello.subarray(0, 12).toString('latin1') !== SERVER_HELLO) return (log.warn('display', `[display] ${id}: unexpected server greeting`), ws.close(1011, 'unexpected server'))
        greeted = true
        b = hello
      }
      ws.send(b, { binary: true })
    })
    stream.onClose(() => ws.close(1001, 'screen closed'))
    for (const b of queue.splice(0)) fromClient(b)
  } catch (e) {
    log.error('display', `[display] ${id}: ${errMsg(e)}`)
    ws.close(1011, 'screen error')
  }
}
