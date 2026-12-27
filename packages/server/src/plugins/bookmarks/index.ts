import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { canMove, cleanTitle, cleanUrl, importedIds, MAX_IMPORT, MAX_ROWS, nextPos, planImport, ROOTS, sorted, subtree, type Bookmark } from './model.js'

const rows = (ctx: Ctx) => ctx.store<Bookmark>('bookmarks')
const meta = (ctx: Ctx) => ctx.store<{ id: string; importedAt: number }>('bookmarkmeta')

const create = z.object({ kind: z.enum(['url', 'folder']).default('url'), title: z.string().max(400).optional(), url: z.string().max(4000).optional(), parent: z.string().max(80).default('bar'), pos: z.number().finite().optional() }).strict()
const patch = z.object({ title: z.string().max(400).optional(), url: z.string().max(4000).optional(), parent: z.string().max(80).optional(), pos: z.number().finite().optional() }).strict()
const imp = z.object({ rows: z.array(z.object({ title: z.string().max(400), url: z.string().max(4000), path: z.string().max(1000).optional() })).max(MAX_IMPORT) }).strict()

/** The owner's bookmarks: a bar, Other bookmarks and folders under them. Owner-only on every route (no Bot reads them; there are no tools). Chrome's are copied in once on request (routes/import). */
const bookmarks: PluginManifest = {
  id: 'bookmarks',
  name: 'Bookmarks',
  icon: 'star',
  version: '1.0.0',
  description: "The owner's bookmarks for the Browser tab: star, bar, menu and manager",
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: false,
  alwaysOn: true,
  collections: ['bookmarks', 'bookmarkmeta'],
  halt: () => 0,
  routes(app, ctx) {
    app.get('/api/bookmarks', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json({ items: sorted(rows(ctx).list()), imported: !!meta(ctx).get('import') }) })
    app.post('/api/bookmarks', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = create.safeParse(await c.req.json().catch(() => null)); if (!b.success) throw new HttpError(400, 'Send { kind, title, url, parent }')
      const all = rows(ctx).list()
      if (all.length >= MAX_ROWS) throw new HttpError(409, 'Too many bookmarks')
      if (!canMove(all, '', b.data.parent)) throw new HttpError(400, 'No such folder')
      const url = b.data.kind === 'url' ? cleanUrl(b.data.url) : undefined
      if (b.data.kind === 'url' && !url) throw new HttpError(400, 'Only web addresses can be bookmarked')
      const title = cleanTitle(b.data.title, url ?? 'New folder')
      const row: Bookmark = { id: randomUUID(), kind: b.data.kind, parent: b.data.parent, title, ...(url ? { url } : {}), pos: b.data.pos ?? nextPos(all, b.data.parent), at: Date.now() }
      return c.json(rows(ctx).put(row), 201)
    })
    app.patch('/api/bookmarks/:id', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const cur = rows(ctx).get(c.req.param('id')); if (!cur) throw new HttpError(404, 'No such bookmark')
      const b = patch.safeParse(await c.req.json().catch(() => null)); if (!b.success) throw new HttpError(400, 'Send { title, url, parent, pos }')
      const all = rows(ctx).list()
      if (b.data.parent !== undefined && b.data.parent !== cur.parent && !canMove(all, cur.id, b.data.parent)) throw new HttpError(400, 'Cannot move it there')
      let url = cur.url
      if (b.data.url !== undefined) { if (cur.kind !== 'url') throw new HttpError(400, 'A folder has no address'); url = cleanUrl(b.data.url) ?? undefined; if (!url) throw new HttpError(400, 'Only web addresses can be bookmarked') }
      const parent = b.data.parent ?? cur.parent
      return c.json(rows(ctx).put({ ...cur, parent, ...(url ? { url } : {}), title: b.data.title !== undefined ? cleanTitle(b.data.title, cur.url ?? 'Folder') : cur.title, pos: b.data.pos ?? (parent === cur.parent ? cur.pos : nextPos(all, parent)) }))
    })
    app.delete('/api/bookmarks/import', (c) => {
      const no = denyNonOwner(c); if (no) return no
      const ids = importedIds(rows(ctx).list())
      for (const x of ids) rows(ctx).del(x)
      meta(ctx).del('import')
      return c.json({ removed: ids.length })
    })
    app.delete('/api/bookmarks/:id', (c) => {
      const no = denyNonOwner(c); if (no) return no
      const id = c.req.param('id'); if (!rows(ctx).get(id)) throw new HttpError(404, 'No such bookmark')
      for (const x of subtree(rows(ctx).list(), id)) rows(ctx).del(x)
      return c.json({ ok: true })
    })
    app.post('/api/bookmarks/import', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = imp.safeParse(await c.req.json().catch(() => null)); if (!b.success) throw new HttpError(400, 'Send { rows: [{ title, url, path }] }')
      const made = planImport(rows(ctx).list(), b.data.rows, randomUUID, Date.now())
      for (const m of made) rows(ctx).put(m)
      meta(ctx).put({ id: 'import', importedAt: Date.now() })
      return c.json({ added: made.filter((m) => m.kind === 'url').length })
    })
  },
}
export default bookmarks
