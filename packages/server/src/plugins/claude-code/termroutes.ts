import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Hono } from 'hono'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { makeAuthenticate, trackSession } from '../../auth.js'
import { actAs, bindActor } from '../../actor.js'
import { ensureToken } from '../../config.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { termEntry, termList, termRead, termReady, termSeed, termSnapshot, termSubscribe } from './term.js'

const Input = z.object({ data: z.string().min(1).max(8192) })
const Size = z.object({ cols: z.number().int().min(2).max(500), rows: z.number().int().min(2).max(200) })
/** Keystrokes and resize: owner only, like steer (E22). A phone token must not type into a coding CLI that can run anything. */
export const canDrive = (c: unknown): boolean => (c as { get(k: string): { kind?: string } | undefined }).get('principal')?.kind === 'owner'

/** Generic coding-terminal endpoints: list, scrollback, input, resize. Any CLI plugin registers entries with `termRegister`. */
export function termRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/coding/terminals', (c) => c.json(termList(ctx, c.req.query('agentId')).map((e) => ({ id: e.id, agentId: e.agentId, cli: e.cli, title: e.title, startedAt: e.startedAt, live: e.live(), interactive: !!e.write && canDrive(c) })))) // a phone that may not type is told so, instead of its keys being dropped
  app.get('/api/coding/terminals/:id/term', (c) => {
    const e = termEntry(ctx, c.req.param('id'))
    if (!e) throw new HttpError(404, 'No such terminal')
    if (!termReady(ctx, e.id) && e.seed) termSeed(ctx, e.id, e.seed())
    const q = Number(c.req.query('after'))
    return c.json(termRead(ctx, e.id, Number.isFinite(q) && q > 0 ? Math.floor(q) : 0))
  })
  const live = (c: { req: { param(k: string): string } }) => {
    const e = termEntry(ctx, c.req.param('id'))
    if (!e) throw new HttpError(404, 'No such terminal')
    if (!e.live()) throw new HttpError(409, 'The session is not running')
    return e
  }
  app.post('/api/coding/terminals/:id/input', async (c) => {
    if (!canDrive(c)) return c.json({ error: 'Only the owner can do that' }, 403)
    const p = Input.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'Nothing to send')
    if (ctx.settings.get().halted) throw new HttpError(409, 'Tabs is stopped. Resume in Settings.') // E19
    const e = live(c)
    if (!e.write) throw new HttpError(409, 'This session has no interactive terminal')
    if (e.canWrite && !e.canWrite()) throw new HttpError(409, 'This terminal is read-only right now.')
    e.write(p.data.data)
    return c.json({ ok: true })
  })
  app.post('/api/coding/terminals/:id/resize', async (c) => {
    if (!canDrive(c)) return c.json({ error: 'Only the owner can do that' }, 403)
    const p = Size.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'cols and rows are required')
    live(c).resize?.(p.data.cols, p.data.rows)
    return c.json({ ok: true })
  })
}

const WS_PATH = /^\/api\/coding\/terminals\/([^/]+)\/ws$/
const Msg = z.union([z.object({ t: z.literal('in'), d: z.string().min(1).max(65536) }), z.object({ t: z.literal('resize') }).merge(Size)])

/**
 * `GET /api/coding/terminals/:id/ws`: the live pty. Server sends `{t:'hello',pty}`, `{t:'out',d}` (replay first, then output batched ~16 ms) and `{t:'exit'}`;
 * the client sends `{t:'in',d}` and `{t:'resize',cols,rows}`. Auth is the display socket's: bearer in Sec-WebSocket-Protocol, origin allow-list.
 * Input and resize need canDrive; the polling routes above stay for iOS.
 */
export function termUpgrades(ctx: Ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  return [{
    pattern: WS_PATH,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer, m: RegExpMatchArray) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      if ((req.url ?? '').includes('?') && new URL(req.url!, 'http://x').searchParams.has('token')) return refuse(400, 'Bad Request')
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim()).find((s) => s.startsWith('bearer.'))?.slice(7)
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)
      if (!principal) {
        ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: (req.url ?? '').split('?')[0] })
        return refuse(401, 'Unauthorized')
      }
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      const e = termEntry(ctx, decodeURIComponent(m[1]!))
      if (!e) return refuse(404, 'Not Found')
      const drive = principal.kind === 'owner' // E22: a phone token watches, it does not type
      actAs(principal, () => wss.handleUpgrade(req, socket, head, (ws) => {
        if (!termReady(ctx, e.id) && e.seed) termSeed(ctx, e.id, e.seed())
        const send = (o: object) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o)) }
        let pending = ''
        let timer: ReturnType<typeof setTimeout> | undefined
        const flush = () => { timer = undefined; if (pending) send({ t: 'out', d: pending }); pending = '' }
        const snap = termSnapshot(ctx, e.id)
        send({ t: 'hello', pty: snap.pty }) // raw pty bytes need no \n -> \r\n fix-up; event text does
        if (snap.text) send({ t: 'out', d: snap.text, replay: true }) // history: the client must not answer the old queries in it (cursor reports would land in the live shell)
        const off = termSubscribe(ctx, e.id, (chunk) => { pending += chunk; timer ??= setTimeout(flush, 16) })
        let alive = e.live()
        const poll = setInterval(() => { if (alive && !e.live()) { alive = false; flush(); send({ t: 'exit' }) } }, 500)
        if (!alive) send({ t: 'exit' })
        ws.on('message', bindActor((raw) => {
          if (!drive || !e.live() || ctx.settings.get().halted) return // E19: halted drops terminal input
          let j: unknown
          try { j = JSON.parse(String(raw)) } catch { return }
          const p = Msg.safeParse(j)
          if (!p.success) return
          if (p.data.t === 'in') { if (!e.canWrite || e.canWrite()) e.write?.(p.data.d) }
          else e.resize?.(p.data.cols, p.data.rows)
        }))
        const untrack = trackSession(ctx, principal, () => ws.close(4401, 'revoked'), given)
        const close = () => { untrack(); off(); clearInterval(poll); if (timer) clearTimeout(timer) }
        ws.on('close', bindActor(close))
        ws.on('error', bindActor(close))
      }))
    },
  }]
}
