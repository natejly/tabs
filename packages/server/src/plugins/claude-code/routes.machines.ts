import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeBrowseRes } from '@tabs/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg, uid } from '../../util.js'
import { onOtherComputer } from './remotefiles.js'
import { ownedElsewhere } from './routes.peers.js'
import { linkSoon } from './autolink.js'
import { autoMoveTick, confirmLink } from './automove.js'
import { sessions } from './store.js'
import { loadHere } from './place.js'
import { isServerMachine, listCodeMachines, remoteExec, resolveMachine, setLastMachine } from './machines.js'

/** One folder of a computer: the server's own through its fs, any other through its daemon's `ls` (the path does not exist here). Directories only. */
export async function browse(ctx: Ctx, machineId: string | undefined, p: string | undefined): Promise<CodeBrowseRes> {
  if (isServerMachine(ctx, machineId)) {
    const home = os.homedir()
    const dir = fs.realpathSync(p?.trim() ? path.resolve(p.trim().replace(/^~(?=$|\/)/, home)) : home)
    if (!fs.statSync(dir).isDirectory()) throw new HttpError(400, 'That is not a folder.')
    const dirs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() || (d.isSymbolicLink() && fs.statSync(path.join(dir, d.name), { throwIfNoEntry: false })?.isDirectory()))
      .map((d) => ({ name: d.name, repo: fs.existsSync(path.join(dir, d.name, '.git')) }))
    return shape(dir, home, dirs, fs.existsSync(path.join(dir, '.git')))
  }
  const m = resolveMachine(ctx, machineId)
  const home = (await remoteExec(ctx, m.id, 'printf %s "$HOME"')).stdout.trim() || '/'
  const dir = p?.trim() ? p.trim().replace(/^~(?=$|\/)/, home) : home
  const r = await ctx.bridge.request({ type: 'ls', requestId: uid(), path: dir, authorizedBy: 'approval' }, { machineId: m.id, timeoutMs: 20_000 }).catch((e) => { throw new HttpError(503, errMsg(e)) })
  if (r.type === 'refused') throw new HttpError(409, r.reason)
  if (r.type === 'file_error') throw new HttpError(400, r.message)
  if (r.type !== 'file') throw new HttpError(503, 'Unexpected answer from that computer')
  const entries = r.entries ?? []
  // ponytail: a child's repo flag needs one ls per child; only the open folder's own .git is known
  return shape(r.path || dir, home, entries.filter((e) => e.type === 'directory' || e.type === 'symlink').map((e) => ({ name: e.name, repo: false })), entries.some((e) => e.name === '.git'))
}

function shape(dir: string, home: string, all: { name: string; repo: boolean }[], repo: boolean): CodeBrowseRes {
  const dirs = all.filter((d) => !d.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name)) // hidden folders stay out of the picker
  const parent = path.posix.dirname(dir.replace(/\\/g, '/')) !== dir.replace(/\\/g, '/') ? path.dirname(dir) : undefined
  return { path: dir, ...(parent ? { parent } : {}), home, dirs, repo }
}

/** Session routes that read the session's folder or git on the server's disk. */
const SERVER_DISK = /^\/api\/claude-code\/sessions\/([^/]+)\/(git|view|rewind|review|handoff|scratch|refresh|discard|branch|ports)(\/|$)/

export function machineRoutes(app: Hono, ctx: Ctx): void {
  // Registered before the other session routes: a session on another computer has no folder here, so these answer plainly instead of failing deep inside git.
  app.use('/api/claude-code/sessions/*', async (c, next) => {
    const theirs = await ownedElsewhere(ctx, c)
    if (theirs) return theirs
    const id = SERVER_DISK.exec(new URL(c.req.url).pathname)?.[1]
    const s = id ? sessions(ctx).get(id) : undefined
    if (s && onOtherComputer(ctx, s)) return c.json({ error: 'remote', message: 'Not available for sessions on another computer yet.' }, 409)
    return next()
  })
  app.get('/api/claude-code/machines', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const res = listCodeMachines(ctx)
    linkSoon(ctx, res.machines) // a computer with its own Tabs server gets linked in the background: the next poll shows it as owned there
    const mine = res.machines.find((m) => m.server)
    if (mine) mine.load = loadHere()
    return c.json(res)
  })
  // The one-time yes for a computer: this server may link to its own Tabs server and move the sessions it drives there (automove.ts).
  app.post('/api/claude-code/machines/:id/confirm-link', (c) => {
    const no = denyNonOwner(c); if (no) return no
    confirmLink(ctx, c.req.param('id'))
    void autoMoveTick(ctx).catch(() => {})
    return c.json(listCodeMachines(ctx))
  })
  app.put('/api/claude-code/machine', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ machineId: z.string().min(1).max(100) }).safeParse(await c.req.json().catch(() => null))
    if (!b.success) throw new HttpError(400, 'machineId is required')
    setLastMachine(ctx, resolveMachine(ctx, b.data.machineId).id)
    return c.json(listCodeMachines(ctx))
  })
  app.get('/api/claude-code/browse', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    try { return c.json(await browse(ctx, c.req.query('machineId'), c.req.query('path'))) } catch (e) {
      if (e instanceof HttpError) throw e
      throw new HttpError(400, `Cannot open that folder: ${errMsg(e)}`.slice(0, 300))
    }
  })
}
