import type { UploadKind } from '@grokbot/protocol'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { Ctx } from '../../ctx.js'
import { readBlob } from '../../uploads/blobs.js'
import { byExt, cleanName } from '../../uploads/detect.js'
import { grid } from '../../uploads/extract.js'
import { MAX_REQUEST_BYTES } from '../../uploads/limits.js'
import { HttpError } from '../../util.js'
import { addAttachment, attachments, prepare, serial, sweep } from './attach.js'
import { createFile, fileMeta, files, uploadFile } from './tools.js'

/** `prepare` already stored the blob; when the row is then refused (file cap, image attachment) the blob must not linger. */
const guard = <T>(ctx: Ctx, fn: () => T): T => { try { return fn() } catch (e) { sweep(ctx); throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message) } }
const limit = bodyLimit({ maxSize: MAX_REQUEST_BYTES, onError: (c) => c.json({ error: 'Upload is too large; max 40 MB' }, 413) })

/** Uploads, the blob route, grids and the composer's attachments. Mounted by the files plugin. */
export function uploadRoutes(app: Hono, ctx: Ctx): void {
  const form = async (c: Context, crewOk = false) => {
    const b = await c.req.parseBody()
    const agentId = typeof b.agentId === 'string' ? b.agentId : ''
    const ownerKind = crewOk && (b.ownerKind === 'crew' || b.ownerKind === 'section') ? ('crew' as const) : undefined
    if (ownerKind ? !ctx.store('crews').get(agentId) : !ctx.agents.get(agentId)) throw new HttpError(404, ownerKind ? 'No such crew' : 'No such Bot')
    if (!(b.file instanceof File)) throw new HttpError(400, 'No file in the upload')
    return { agentId, ownerKind, folder: typeof b.folder === 'string' && b.folder.trim() ? b.folder : undefined, name: b.file.name, bytes: Buffer.from(await b.file.arrayBuffer()) }
  }
  const file = (id: string) => files(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such file') })()
  const att = (id: string) => attachments(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such attachment') })()
  const sheet = async (kind: UploadKind, r: { blobId?: string; text: string }, name?: string) => {
    if (kind !== 'xlsx' && kind !== 'csv') throw new HttpError(400, 'Not a spreadsheet')
    const bytes = r.blobId ? readBlob(ctx.cfg.dataRoot, r.blobId) : Buffer.from(r.text)
    if (!bytes) throw new HttpError(404, 'The original is gone')
    try { return await grid(kind, bytes, name) } catch (e) { throw new HttpError(400, (e as Error).message) }
  }
  const blobUrl = (blobId: string | undefined, name: string) => (blobId ? `/api/blobs/${blobId}?name=${encodeURIComponent(name)}` : undefined)

  app.use('/api/files/upload', limit)
  app.use('/api/attachments', limit)
  app.post('/api/files/upload', async (c) => {
    const { agentId, ownerKind, folder, name, bytes } = await form(c, true)
    return c.json(fileMeta(await serial(async () => { const p = await prepare(ctx, agentId, name, bytes); return guard(ctx, () => uploadFile(ctx, agentId, p, ownerKind, folder ? { folder } : {})) })))
  })
  app.get('/api/files/:id/blob', (c) => {
    const f = file(c.req.param('id'))
    const to = blobUrl(f.blobId, f.name)
    if (!to) throw new HttpError(404, 'No original for this file')
    return c.redirect(to)
  })
  app.get('/api/files/:id/grid', async (c) => {
    const f = file(c.req.param('id'))
    return c.json(await sheet(f.kind === 'xlsx' ? 'xlsx' : f.kind === 'csv' ? 'csv' : 'text', f, c.req.query('sheet')))
  })

  app.post('/api/attachments', async (c) => {
    const { agentId, name, bytes } = await form(c)
    return c.json(await serial(async () => { const p = await prepare(ctx, agentId, name, bytes); return guard(ctx, () => addAttachment(ctx, agentId, p)) }))
  })
  app.get('/api/attachments/:id', (c) => c.json(att(c.req.param('id'))))
  app.delete('/api/attachments/:id', (c) => {
    const a = att(c.req.param('id'))
    if (a.sentAt) throw new HttpError(400, 'Already sent; it stays with the conversation')
    attachments(ctx).del(a.id)
    sweep(ctx)
    return c.json({ ok: true })
  })
  app.get('/api/attachments/:id/blob', (c) => {
    const a = att(c.req.param('id'))
    const to = blobUrl(a.blobId, a.name)
    if (!to) throw new HttpError(404, 'No original for this attachment')
    return c.redirect(to)
  })
  app.get('/api/attachments/:id/grid', async (c) => {
    const a = att(c.req.param('id'))
    return c.json(await sheet(a.kind, a, c.req.query('sheet')))
  })
  /** "Add to Files": the file row points at the same blob, nothing is re-uploaded. */
  app.post('/api/attachments/:id/save', (c) => {
    const a = att(c.req.param('id'))
    const d = byExt(a.name)
    if (!d) throw new HttpError(400, 'Unsupported file type')
    return c.json(fileMeta(guard(ctx, () =>
      a.blobId ? uploadFile(ctx, a.agentId, { name: a.name, d, size: a.size, blobId: a.blobId, text: a.text, pages: a.pages, sheets: a.sheets })
      : createFile(ctx, a.agentId, a.name, a.text, 'owner'))))
  })

  /** Direct opens can't run anything: nosniff + sandbox. Content type comes from whichever row owns the blob. */
  app.get('/api/blobs/:id', (c) => {
    const id = c.req.param('id')
    const bytes = readBlob(ctx.cfg.dataRoot, id)
    if (!bytes) throw new HttpError(404, 'No such file')
    const row = files(ctx).meta().find((f) => f.blobId === id) ?? attachments(ctx).list().find((a) => a.blobId === id)
    const name = cleanName(c.req.query('name') ?? row?.name ?? 'file')
    // Only PDFs and the four image types may render in the frame; html, svg and everything else is a download with no active type.
    const mediaType = row?.mediaType && /^(application\/pdf|image\/(png|jpeg|gif|webp))$/.test(row.mediaType) ? row.mediaType : undefined
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': mediaType ?? 'application/octet-stream',
        'content-disposition': `${mediaType ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
        'x-content-type-options': 'nosniff',
        'content-security-policy': 'sandbox',
        'cache-control': 'private, max-age=3600',
      },
    })
  })
}
