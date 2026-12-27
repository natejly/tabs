import type { Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { sweep, sweepOnce } from './attach.js'
import { diskFiles, unread } from './disk.js'
import type { OwnerRef } from './paths.js'
import { baseName, cleanRel } from './paths.js'
import { createFile, fileMeta, files, deleteFile, transferFile } from './tools.js'
import { uid } from '../../util.js'

const owner = z.object({ agentId: z.string(), ownerKind: z.enum(['crew', 'section']).optional().transform((k) => (k ? ('crew' as const) : undefined)) })
const guard = <T>(fn: () => T): T => { try { return fn() } catch (e) { throw new HttpError(400, (e as Error).message) } }

/** The folder tree, moves, Trash, search and Reveal. Registered before `/api/files/:id` so these paths are never read as ids. */
export function treeRoutes(app: Hono, ctx: Ctx): void {
  const store = diskFiles(ctx)
  const ref = (o: { agentId: string; ownerKind?: 'crew' }): OwnerRef => {
    if (o.ownerKind ? !ctx.store('crews').get(o.agentId) : !ctx.agents.get(o.agentId)) throw new HttpError(404, o.ownerKind ? 'No such crew' : 'No such Bot')
    return { id: o.agentId, shared: !!o.ownerKind }
  }
  const q = (c: { req: { query(k: string): string | undefined } }) => owner.parse({ agentId: c.req.query('agentId'), ownerKind: c.req.query('ownerKind') || undefined })
  const mine = (id: string, r: OwnerRef) => {
    const f = files(ctx).get(id)
    if (!f || f.agentId !== r.id || !!f.ownerKind !== r.shared) throw new HttpError(404, 'No such file')
    return f
  }

  /** Every file of the owner and every folder on disk (empty ones too), to draw the tree. */
  app.get('/api/files/tree', (c) => {
    const r = ref(q(c))
    const leftOut = store.leftOut(r)
    return c.json({
      ...(leftOut ? { leftOut } : {}),
      folders: store.folders(r),
      files: store.meta(r.id).filter((f) => !!f.ownerKind === r.shared).map((f) => {
        const row = fileMeta(f)
        const clip = f.kind === 'image' || f.kind === 'other' ? '' : f.text.replace(/\s+/g, ' ').trim().slice(0, 160)
        return clip ? { ...row, preview: clip } : row
      }),
    })
  })
  /** The folder itself, for Reveal in Finder. */
  app.get('/api/files/root', (c) => c.json({ dir: store.ensure(ref(q(c))) }))
  /** Drag a file onto another Bot or crew. Same-owner drops are a plain move. */
  app.post('/api/files/transfer', async (c) => {
    const b = z.object({ id: z.string(), agentId: z.string(), ownerKind: z.enum(['crew', 'section']).optional(), to: z.string().optional() }).parse(await c.req.json())
    const shared = !!b.ownerKind
    if (shared ? !ctx.store('crews').get(b.agentId) : !ctx.agents.get(b.agentId)) throw new HttpError(404, shared ? 'No such crew' : 'No such Bot')
    return c.json(fileMeta(guard(() => transferFile(ctx, b.id, { id: b.agentId, shared }, b.to ?? ''))))
  })
  app.post('/api/files/move', async (c) => {
    const b = owner.extend({ id: z.string(), to: z.string() }).parse(await c.req.json())
    const r = ref(b)
    mine(b.id, r)
    const next = guard(() => store.move(b.id, b.to))
    ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version })
    return c.json(fileMeta(next))
  })
  /** Rename a folder in place (the same parent): every file inside moves with its history. Owner-only. */
  app.post('/api/files/folder/rename', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = owner.extend({ from: z.string(), name: z.string() }).parse(await c.req.json())
    const r = ref(b)
    const from = guard(() => cleanRel(b.from))
    const n = b.name.trim()
    if (!n || /[\\/]/.test(n) || n.startsWith('.')) throw new HttpError(400, 'Give a plain folder name')
    const parent = from.split('/').slice(0, -1).join('/')
    const to = guard(() => cleanRel(parent ? `${parent}/${n}` : n))
    if (to.toLowerCase() !== from.toLowerCase() && store.folders(r).some((f) => f.toLowerCase() === to.toLowerCase())) throw new HttpError(400, 'A folder with that name is already here')
    guard(() => store.makeFolder(r, to))
    const inside = store.meta(r.id).filter((f) => !!f.ownerKind === r.shared && (f.path ?? f.name).toLowerCase().startsWith(`${from.toLowerCase()}/`))
    for (const f of inside) {
      const next = guard(() => store.move(f.id, `${to}/${(f.path ?? f.name).slice(from.length + 1)}`))
      ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version })
    }
    if (to.toLowerCase() !== from.toLowerCase()) guard(() => store.pruneFolder(r, from))
    return c.json({ path: to })
  })
  /** Rename keeps the folder. A name with a slash, a leading dot or nothing is refused. */
  app.post('/api/files/:id/rename', async (c) => {
    const { name } = z.object({ name: z.string() }).parse(await c.req.json())
    const f = files(ctx).get(c.req.param('id'))
    if (!f) throw new HttpError(404, 'No such file')
    const n = name.trim()
    if (!n || /[\\/]/.test(n) || n.startsWith('.')) throw new HttpError(400, 'Give a plain file name')
    const dir = (f.path ?? f.name).split('/').slice(0, -1).join('/')
    const next = guard(() => store.move(f.id, cleanRel(dir ? `${dir}/${n}` : n)))
    ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version })
    return c.json(fileMeta(next))
  })
  /** "name copy.ext", "name copy 2.ext"...: a text file is created again, a binary gets a row on the same blob, a file only the folder holds (or holds newer) is copied there. */
  app.post('/api/files/:id/duplicate', (c) => {
    const f = files(ctx).get(c.req.param('id'))
    if (!f) throw new HttpError(404, 'No such file')
    const rel = f.path ?? f.name, ref = { id: f.agentId, shared: !!f.ownerKind }
    const stem = rel.replace(/(\.[^./]+)?$/, '')
    const ext = rel.slice(stem.length)
    let copy = `${stem} copy${ext}`
    for (let i = 2; store.taken(ref, copy); i++) copy = `${stem} copy ${i}${ext}`
    const kind = f.ownerKind ? ('crew' as const) : undefined
    const next = guard(() => {
      if (f.blobId ? store.newer(f.id) : f.kind === 'other' || unread(f)) return store.copy(f.id, copy) // only the file itself has the bytes: no text in the row, or an original older than the file
      if (!f.blobId) return createFile(ctx, f.agentId, copy, f.text, 'owner', undefined, kind, { kind: f.kind })
      const now = Date.now()
      return files(ctx).put({ ...f, id: uid(), name: baseName(copy), path: copy, version: 1, createdAt: now, updatedAt: now, author: 'owner' })
    })
    ctx.hub.publish('canvas', { type: 'updated', id: next.id, version: next.version })
    return c.json(fileMeta(next))
  })
  app.post('/api/files/folder', async (c) => {
    const b = owner.extend({ path: z.string() }).parse(await c.req.json())
    const r = ref(b)
    const made = guard(() => store.makeFolder(r, b.path))
    return c.json({ path: made })
  })
  /** Deleting a folder trashes every file in it (nested ones too) and removes the emptied folders. `ids` are the Trash ids, to restore them. Owner-only: Bots use file_delete. */
  app.delete('/api/files/folder', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const r = ref(q(c))
    const p = guard(() => cleanRel(c.req.query('path') ?? ''))
    const inside = store.meta(r.id).filter((f) => !!f.ownerKind === r.shared && (f.path ?? f.name).toLowerCase().startsWith(`${p.toLowerCase()}/`))
    const ids = sweepOnce(ctx, () => inside.filter((f) => deleteFile(ctx, f.id)).map((f) => f.id))
    guard(() => store.pruneFolder(r, p))
    return c.json({ removed: ids.length, ids })
  })
  /** Other plugins' Trash (the manifest `trash` hook): one Trash per owner, whatever the item is. */
  const others = () => ctx.plugins.list().filter((m) => m.trash && !ctx.plugins.isOff(m.id)).map((m) => m.trash!)
  const isFile = (r: OwnerRef, tid: string) => store.trash(r).some((i) => i.tid === tid)
  app.get('/api/files/trash', (c) => {
    const r = ref(q(c))
    return c.json([...store.trash(r), ...others().flatMap((t) => t.list(ctx, r))].sort((a, b) => b.deletedAt - a.deletedAt))
  })
  app.post('/api/files/trash/restore', async (c) => {
    const b = owner.extend({ tid: z.string() }).parse(await c.req.json())
    const r = ref(b)
    if (!isFile(r, b.tid)) for (const t of others()) if (guard(() => t.restore(ctx, r, b.tid))) return c.json({ ok: true, id: b.tid })
    return c.json(fileMeta(guard(() => store.restore(r, b.tid))))
  })
  /** Delete one trashed item for good, or (no `tid`) empty the Trash. */
  app.delete('/api/files/trash', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const r = ref(q(c))
    const tid = c.req.query('tid')
    const purgeOther = (id: string) => others().some((t) => t.purge(ctx, r, id))
    const n = tid
      ? (store.purgeTrash(r, tid) || purgeOther(tid) ? 1 : 0)
      : store.trash(r).filter((i) => store.purgeTrash(r, i.tid)).length + others().flatMap((t) => t.list(ctx, r).filter((i) => t.purge(ctx, r, i.tid))).length
    sweep(ctx) // a blob nothing references any more goes with its last trash copy
    return c.json({ removed: n })
  })
  /** Where a file is on this machine (the desktop app shows it in Finder). */
  app.get('/api/files/:id/location', (c) => {
    const loc = store.locate(c.req.param('id'))
    if (!loc) throw new HttpError(404, 'No such file')
    return c.json(loc)
  })
}
