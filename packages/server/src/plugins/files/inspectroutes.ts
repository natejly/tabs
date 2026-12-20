import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { readBlob } from '../../uploads/blobs.js'
import { HttpError } from '../../util.js'
import { attachments } from './attach.js'
import { diskFiles } from './disk.js'
import { ENTRY_MAX, epubChapter, INSPECT_MAX, inspectKind, listArchive, readEntry, sqlitePage } from './inspect.js'
import { files } from './tools.js'

/** `GET /api/files/:id/inspect` and `/api/attachments/:id/inspect`: `?entry=` opens one archive entry, `?table=&page=` pages a database, `?chapter=` reads an EPUB chapter. */
export function inspectRoutes(app: Hono, ctx: Ctx): void {
  const run = async (name: string, bytes: Buffer | undefined, q: (k: string) => string | undefined) => {
    const kind = inspectKind(name)
    if (!kind || kind === 'font' || kind === 'audio') throw new HttpError(400, 'Nothing to inspect in this file')
    if (!bytes) throw new HttpError(404, 'The original is gone')
    if (bytes.length > INSPECT_MAX) throw new HttpError(400, `Larger than ${INSPECT_MAX / 1024 / 1024} MB; download it instead`)
    try {
      if (kind === 'sqlite') return { kind, ...sqlitePage(bytes, q('table'), Number(q('page'))) }
      if (kind === 'epub') return { kind, ...(await epubChapter(bytes, Number(q('chapter')))) }
      const entry = q('entry')
      return entry ? { kind, entry: await readEntry(bytes, name, entry), limit: ENTRY_MAX } : { kind, ...(await listArchive(bytes, name)) }
    } catch (e) { throw new HttpError(400, e instanceof HttpError ? e.message : `Could not read this file: ${(e as Error).message}`) }
  }
  app.get('/api/files/:id/inspect', async (c) => {
    const f = files(ctx).get(c.req.param('id'))
    if (!f) throw new HttpError(404, 'No such file')
    const bytes = diskFiles(ctx).freshBytes(f.id) ?? (f.blobId ? readBlob(ctx.cfg.dataRoot, f.blobId) : undefined)
    return c.json(await run(f.name, bytes ?? undefined, (k) => c.req.query(k)))
  })
  app.get('/api/attachments/:id/inspect', async (c) => {
    const a = attachments(ctx).get(c.req.param('id'))
    if (!a) throw new HttpError(404, 'No such attachment')
    return c.json(await run(a.name, a.blobId ? readBlob(ctx.cfg.dataRoot, a.blobId) ?? undefined : undefined, (k) => c.req.query(k)))
  })
}
