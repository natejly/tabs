import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { HOME_SECRET_DIRS } from './secretpaths.js'
import { FileRefused, listDir, readFile, readRange, streamRaw, type Confine } from './worktreefiles.js'

/**
 * Host folders outside the workspace (T3: files there open read-only). The owner picks a folder with the native dialog; its realpath joins an allowlist in this plugin's store. The tree routes below take
 * an allowlisted root's id, never a path of their own, and read through the same confinement as a session worktree (realpath, `..`, symlinks, O_NOFOLLOW, secret names). Reads only: no route here writes.
 * Owner only: a Bot, a paired phone and every other device get 403, and nothing a Bot can call adds a root. Removing a root ends access on the next request.
 */
export interface HostRoot { id: string; path: string; label: string; addedAt: number }
export const MAX_ROOTS = 20
const roots = (ctx: Ctx) => ctx.store<HostRoot>('claude_code_host_folders')
export const hostRoots = (ctx: Ctx): HostRoot[] => roots(ctx).list().sort((a, b) => a.addedAt - b.addedAt)
const real = (p: string): string | undefined => { try { return fs.realpathSync.native(p) } catch { return undefined } }
const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)

/** Add a folder the owner picked. Refused: not absolute, missing, not a folder, the disk's top, or inside Tabs's own data or a secrets folder (~/.ssh, ~/.aws, ...). The same folder twice is one entry. */
export function addHostRoot(ctx: Ctx, picked: unknown): HostRoot {
  if (typeof picked !== 'string' || !path.isAbsolute(picked) || picked.length > 1024 || picked.includes('\0')) throw new HttpError(400, 'Pick a folder')
  const r = real(picked)
  if (!r) throw new HttpError(400, 'That folder does not exist')
  if (!fs.statSync(r).isDirectory()) throw new HttpError(400, 'That is not a folder')
  if (r === path.parse(r).root) throw new HttpError(400, 'Pick a folder, not the top of the disk')
  const secrets = [...HOME_SECRET_DIRS.map((d) => path.join(os.homedir(), d)), ctx.cfg.dataRoot].flatMap((d) => [d, real(d) ?? d])
  if (secrets.some((d) => under(r, d))) throw new HttpError(400, 'That folder holds secrets or Tabs\'s own data and cannot be opened here')
  const same = hostRoots(ctx).find((x) => x.path === r)
  if (same) return same
  if (roots(ctx).list().length >= MAX_ROOTS) throw new HttpError(409, `At most ${MAX_ROOTS} folders. Remove one first.`)
  const row: HostRoot = { id: `hf${createHash('sha1').update(r).digest('hex').slice(0, 10)}`, path: r, label: path.basename(r) || r, addedAt: Date.now() }
  roots(ctx).put(row)
  ctx.audit.log('code_host_folder_added', undefined, { path: r, by: 'owner' })
  return row
}
export function removeHostRoot(ctx: Ctx, id: string): boolean {
  const row = roots(ctx).get(id)
  if (!row) return false
  roots(ctx).del(id)
  ctx.audit.log('code_host_folder_removed', undefined, { path: row.path, by: 'owner' })
  return true
}

/** The confinement for an allowlisted root, checked on every request: the root must still be listed and still resolve to the very folder that was approved (a folder swapped for a link elsewhere is refused). */
export function hostConfine(ctx: Ctx, id: string): Confine {
  const row = typeof id === 'string' ? roots(ctx).get(id) : undefined
  if (!row) throw new FileRefused(404, 'That folder is not on your list')
  if (real(row.path) !== row.path) throw new FileRefused(409, 'That folder moved or was replaced. Remove it and add it again.')
  return { root: row.path, dataRoot: ctx.cfg.dataRoot }
}

export function hostFolderRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/host-folders'
  const refuse = <T>(fn: () => T): T => { try { return fn() } catch (e) { if (e instanceof FileRefused) throw new HttpError(e.status, e.message); throw e } }
  const q = (c: { req: { query(k: string): string | undefined } }) => c.req.query('path') ?? ''
  app.get(B, (c) => { const no = denyNonOwner(c); if (no) return no; return c.json({ folders: hostRoots(ctx).map(({ id, path: p, label }) => ({ id, path: p, label })) }) })
  app.post(B, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ path: z.string().max(1024) }).safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    const { id, path: rp, label } = addHostRoot(ctx, p.data.path)
    return c.json({ id, path: rp, label }, 201)
  })
  app.delete(`${B}/:rid`, (c) => { const no = denyNonOwner(c); if (no) return no; return removeHostRoot(ctx, c.req.param('rid')) ? c.json({ ok: true }) : c.json({ error: 'That folder is not on your list' }, 404) })
  app.get(`${B}/:rid/files`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const conf = refuse(() => hostConfine(ctx, c.req.param('rid')))
    try { return c.json(await listDir(conf, q(c), c.req.query('ignored') === '1')) } catch (e) { return refuse(() => { throw e }) }
  })
  app.get(`${B}/:rid/file`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    const { version: _v, ...p } = refuse(() => readFile(hostConfine(ctx, c.req.param('rid')), q(c))) // no version: the viewer offers no Edit, and no route here saves
    return c.json(p)
  })
  app.get(`${B}/:rid/file/range`, (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(refuse(() => readRange(hostConfine(ctx, c.req.param('rid')), q(c), Number(c.req.query('offset') ?? 0)))) })
  app.get(`${B}/:rid/file/download`, (c) => { // a copy of a file there, as an attachment and never rendered (the viewer's Save)
    const no = denyNonOwner(c); if (no) return no
    const r = refuse(() => streamRaw(hostConfine(ctx, c.req.param('rid')), q(c), true))
    return c.body(r.body, 200, { 'content-type': 'application/octet-stream', 'content-length': String(r.size), 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" })
  })
  app.get(`${B}/:rid/file/raw`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    const r = refuse(() => streamRaw(hostConfine(ctx, c.req.param('rid')), q(c)))
    return c.body(r.body, 200, { 'content-type': r.mime, 'content-length': String(r.size), 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" })
  })
}
