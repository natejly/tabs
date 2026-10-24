import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { sweep } from './attach.js'
import { diskFiles } from './disk.js'
import type { OwnerRef } from './paths.js'
import { searchFiles } from './search.js'
import { fileMeta, files, deleteFile, transferFile } from './tools.js'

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
    return c.json({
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
  app.post('/api/files/folder', async (c) => {
    const b = owner.extend({ path: z.string() }).parse(await c.req.json())
    const r = ref(b)
    const made = guard(() => store.makeFolder(r, b.path))
    return c.json({ path: made })
  })
  app.post('/api/files/folder/move', async (c) => {
    const b = owner.extend({ from: z.string(), to: z.string() }).parse(await c.req.json())
    const moved = guard(() => store.moveFolder(ref(b), b.from, b.to))
    ctx.hub.publish('canvas', { type: 'updated', id: '', version: 0 })
    return c.json({ moved })
  })
  /** Deleting a folder trashes every file in it. */
  app.delete('/api/files/folder', (c) => {
    const r = ref(q(c))
    const p = (c.req.query('path') ?? '').replace(/\/+$/, '')
    if (!p) throw new HttpError(400, 'Give a folder path')
    const inside = store.meta(r.id).filter((f) => !!f.ownerKind === r.shared && (f.path ?? f.name).toLowerCase().startsWith(`${p.toLowerCase()}/`))
    for (const f of inside) deleteFile(ctx, f.id)
    return c.json({ removed: inside.length })
  })
  app.get('/api/files/trash', (c) => c.json(store.trash(ref(q(c)))))
  app.post('/api/files/trash/restore', async (c) => {
    const b = owner.extend({ tid: z.string() }).parse(await c.req.json())
    return c.json(fileMeta(guard(() => store.restore(ref(b), b.tid))))
  })
  /** Delete one trashed item for good, or (no `tid`) empty the Trash. */
  app.delete('/api/files/trash', (c) => {
    const r = ref(q(c))
    const tid = c.req.query('tid')
    const n = tid ? (store.purgeTrash(r, tid) ? 1 : 0) : store.trash(r).filter((i) => store.purgeTrash(r, i.tid)).length
    sweep(ctx) // a blob nothing references any more goes with its last trash copy
    return c.json({ removed: n })
  })
  app.get('/api/files/search', async (c) => {
    const r = ref(q(c))
    const hits = await searchFiles(ctx, [r], c.req.query('q') ?? '', c.req.query('folder') || undefined).catch((e) => { throw new HttpError(400, (e as Error).message) })
    return c.json(hits.map(({ source: _s, ...h }) => h))
  })
  /** Where a file is on this machine (the desktop app shows it in Finder). */
  app.get('/api/files/:id/location', (c) => {
    const loc = store.locate(c.req.param('id'))
    if (!loc) throw new HttpError(404, 'No such file')
    return c.json(loc)
  })
}
