import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Hono } from 'hono'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { denyNonOwner, makeAuthenticate, trackSession } from '../../auth.js'
import { ensureToken } from '../../config.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { safeDir } from './routes.sessions.js'
import { sessions } from './store.js'
import { shellGet, shellKill, shellList, shellLive, shellRead, shellSnapshot, shellStart, ShellRefused, type OwnerShell } from './shell.js'
import { FileRefused, listDir, projectScripts, readFile, SCRIPT_NAME } from './worktreefiles.js'

const Size = z.object({ cols: z.number().int().min(2).max(500), rows: z.number().int().min(2).max(200) })
const Start = z.object({ script: z.string().max(80).optional() }).merge(Size.partial())
const Msg = z.union([z.object({ t: z.literal('in'), d: z.string().min(1).max(65536) }), z.object({ t: z.literal('resize') }).merge(Size)])

const pubShell = (s: OwnerShell) => ({ id: s.id, kind: s.kind, title: s.title, script: s.script, startedAt: s.startedAt, live: shellLive(s), exitCode: s.exitCode ?? null })

/**
 * The Terminal and Files views of the coding tab. EVERY route here is owner-only (denyNonOwner: a paired phone gets 403), including the websocket.
 * They read and spawn in the session's worktree only; no tool, Bot or hook can reach them.
 */
export function viewRoutes(app: Hono, ctx: Ctx): void {
  const exists = (id: string) => !!sessions(ctx).get(id)
  /** The session and its worktree, which must still exist and not be a place Boathouse refuses to work in. */
  const wt = (id: string) => {
    const s = sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    const bad = safeDir(s.cwd)
    if (bad) throw new HttpError(409, `The working folder is not available: ${bad}`)
    return s
  }
  const confine = (cwd: string) => ({ root: cwd, dataRoot: ctx.cfg.dataRoot })
  const refuse = <T>(fn: () => T): T => {
    try { return fn() } catch (e) {
      if (e instanceof FileRefused || e instanceof ShellRefused) throw new HttpError(e.status, e.message)
      throw e
    }
  }
  const base = '/api/claude-code/sessions/:id'
  app.get(`${base}/scripts`, (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(projectScripts(confine(wt(c.req.param('id')).cwd))) })
  app.get(`${base}/files`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = wt(c.req.param('id'))
    try { return c.json(await listDir(confine(s.cwd), c.req.query('path') ?? '', c.req.query('ignored') === '1')) } catch (e) { return refuse(() => { throw e }) }
  })
  app.get(`${base}/file`, (c) => { const no = denyNonOwner(c); if (no) return no; const s = wt(c.req.param('id')); return c.json(refuse(() => readFile(confine(s.cwd), c.req.query('path') ?? ''))) })

  app.get(`${base}/shells`, (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(shellList(ctx, c.req.param('id'), exists).map(pubShell)) })
  app.post(`${base}/shells`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Start.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    const s = wt(c.req.param('id'))
    let script: { pm: string; name: string } | undefined
    if (p.data.script !== undefined) {
      const found = projectScripts(confine(s.cwd))
      if (!SCRIPT_NAME.test(p.data.script) || !found.scripts.some((x) => x.name === p.data.script)) throw new HttpError(400, 'That script is not in package.json')
      script = { pm: found.pm, name: p.data.script }
    }
    const sh = refuse(() => shellStart(ctx, { sessionId: s.id, cwd: s.cwd, script, cols: p.data.cols, rows: p.data.rows, exists }))
    return c.json(pubShell(sh), 201)
  })
  const one = (c: { req: { param(k: string): string } }) => {
    const sh = shellGet(ctx, c.req.param('id'), c.req.param('sid'))
    if (!sh) throw new HttpError(404, 'No such terminal')
    return sh
  }
  app.delete(`${base}/shells/:sid`, (c) => { const no = denyNonOwner(c); if (no) return no; shellKill(ctx, one(c)); return c.json({ ok: true }) })
  app.get(`${base}/shells/:sid/term`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    const q = Number(c.req.query('after'))
    return c.json(shellRead(one(c), Number.isFinite(q) && q > 0 ? Math.floor(q) : 0))
  })
}

const WS_PATH = /^\/api\/claude-code\/sessions\/([^/]+)\/shells\/([^/]+)\/ws$/
/** `GET .../shells/:sid/ws`: the owner's terminal, same frames as the coding-terminal socket (`hello`, `out`, `exit`; client `in`, `resize`). Anyone but the owner principal is refused at the upgrade. */
export function shellUpgrades(ctx: Ctx) {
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
      if (principal.kind !== 'owner') return refuse(403, 'Forbidden') // the owner's shell: a phone cannot even watch
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      const sh = shellGet(ctx, decodeURIComponent(m[1]!), decodeURIComponent(m[2]!))
      if (!sh) return refuse(404, 'Not Found')
      wss.handleUpgrade(req, socket, head, (ws) => {
        const send = (o: object) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o)) }
        let pending = ''
        let timer: ReturnType<typeof setTimeout> | undefined
        const flush = () => { timer = undefined; if (pending) send({ t: 'out', d: pending }); pending = '' }
        const snap = shellSnapshot(sh)
        send({ t: 'hello', pty: true })
        if (snap.text) send({ t: 'out', d: snap.text })
        const sub = (chunk: string) => { if (chunk) { pending += chunk; timer ??= setTimeout(flush, 16) } }
        sh.subs.add(sub)
        let alive = shellLive(sh)
        const poll = setInterval(() => { if (alive && !shellLive(sh)) { alive = false; flush(); send({ t: 'exit', code: sh.exitCode ?? null }) } }, 300)
        if (!alive) send({ t: 'exit', code: sh.exitCode ?? null })
        ws.on('message', (raw) => {
          if (!shellLive(sh)) return
          let j: unknown
          try { j = JSON.parse(String(raw)) } catch { return }
          const p = Msg.safeParse(j)
          if (!p.success) return
          if (p.data.t === 'in') sh.pty?.write(p.data.d)
          else sh.pty?.resize(p.data.cols, p.data.rows)
        })
        const untrack = trackSession(ctx, principal, () => ws.close(4401, 'revoked'))
        const close = () => { untrack(); sh.subs.delete(sub); clearInterval(poll); if (timer) clearTimeout(timer) }
        ws.on('close', close)
        ws.on('error', close)
      })
    },
  }]
}
