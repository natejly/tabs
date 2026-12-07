import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { assertRoom, readBlob } from '../../uploads/blobs.js'
import { checkZip } from '../../uploads/detect.js'
import { HttpError } from '../../util.js'
import { prepare, serial, sweep, attachments } from './attach.js'
import { createPdfConverter, findSoffice, NoSoffice, OFFICE_NAME, TooBig } from './officepdf.js'
import { fileMeta, files, MAX_TEXT, noteOwnerEdit, versions, writeFile } from './tools.js'
import path from 'node:path'

const KINDS = new Set(['docx', 'xlsx', 'pptx'])
export const SAVE_MAX = 100 * 1_048_576

/** The whole request body, refused past the cap while it streams. */
async function readBody(c: Context): Promise<Buffer> {
  const len = Number(c.req.header('content-length')) || 0
  if (len > SAVE_MAX) throw new HttpError(413, 'That file is too big to save')
  const parts: Buffer[] = []
  let n = 0
  const body = c.req.raw.body as AsyncIterable<Uint8Array> | null
  if (!body) throw new HttpError(400, 'No file in the request')
  for await (const chunk of body) {
    n += chunk.length
    if (n > SAVE_MAX) throw new HttpError(413, 'That file is too big to save')
    parts.push(Buffer.from(chunk))
  }
  return Buffer.concat(parts)
}

const converters = new CtxWeakMap<ReturnType<typeof createPdfConverter>>()
const converter = (ctx: Ctx) => { let c = converters.get(ctx); if (!c) converters.set(ctx, c = createPdfConverter({ dir: path.join(ctx.cfg.dataRoot, 'office-pdf'), soffice: () => findSoffice() })); return c }

/** Owner saves of Office files (new Library version), the LibreOffice capability probe and the optional PDF rendering. Mounted by the files plugin. */
export function officeRoutes(app: Hono, ctx: Ctx): void {
  app.put('/api/files/:id/office', async (c) => {
    const { baseVersion } = z.object({ baseVersion: z.coerce.number().int().min(0) }).parse({ baseVersion: c.req.query('baseVersion') })
    const f0 = files(ctx).get(c.req.param('id'))
    if (!f0) throw new HttpError(404, 'No such file')
    if (!f0.blobId || !KINDS.has(f0.kind)) throw new HttpError(400, 'Only Word, Excel and PowerPoint files can be saved here')
    assertRoom(ctx.cfg.dataRoot, Number(c.req.header('content-length')) || 0)
    const bytes = await readBody(c)
    if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) throw new HttpError(400, "That isn't a valid Office file")
    try { checkZip(bytes) } catch (e) { throw new HttpError(400, (e as Error).message) }
    // serial: one extraction at a time; the version check and the write run after it, in one synchronous stretch.
    const out = await serial(async () => {
      let p
      try { p = await prepare(ctx, f0.agentId, f0.name, bytes) } catch (e) { throw new HttpError(400, (e as Error).message) }
      if (p.d.fileKind !== f0.kind || !p.blobId) { sweep(ctx); throw new HttpError(400, `That isn't a real ${f0.kind} file`) }
      files(ctx).reconcile({ id: f0.agentId, shared: !!f0.ownerKind })
      const cur = files(ctx).get(f0.id)
      if (!cur || !cur.blobId) { sweep(ctx); throw new HttpError(404, 'No such file') }
      if (cur.version !== baseVersion) { sweep(ctx); throw new HttpError(409, 'Changed since you opened it. Reload.') }
      // The state being replaced must stay restorable: files made before versions held originals have no row for it yet.
      if (!versions(ctx).get(`${cur.id}:${cur.version}`)) {
        versions(ctx).put({ id: `${cur.id}:${cur.version}`, agentId: cur.id, fileId: cur.id, version: cur.version, text: cur.text.slice(0, MAX_TEXT), name: cur.name, createdAt: cur.updatedAt, author: cur.author === 'bot' ? 'agent' : 'owner', label: 'original', blobId: cur.blobId, size: cur.size, mediaType: cur.mediaType, pages: cur.pages, sheets: cur.sheets } as never)
      }
      const next = writeFile(ctx, { ...cur, blobId: p.blobId, size: p.size, text: p.text.slice(0, MAX_TEXT), pages: p.pages, sheets: p.sheets, mediaType: p.d.mediaType, author: 'owner' }, 'owner', 'edit')
      noteOwnerEdit(ctx, next)
      sweep(ctx)
      return next
    })
    return c.json(fileMeta(out))
  })

  app.get('/api/office/info', (c) => c.json({ soffice: !!findSoffice() }))

  const err = (status: number, error: string) => Response.json({ error }, { status })
  const pdf = async (r: { blobId?: string; kind: string; name: string }) => {
    if (!KINDS.has(r.kind) && !OFFICE_NAME.test(r.name)) throw new HttpError(400, 'Not an Office file')
    if (!findSoffice()) return err(501, 'LibreOffice is not installed on this machine')
    const bytes = r.blobId ? readBlob(ctx.cfg.dataRoot, r.blobId) : undefined
    if (!bytes) throw new HttpError(404, 'The original is gone')
    try {
      const out = await converter(ctx).convert(r.blobId!, r.name, bytes)
      return new Response(new Uint8Array(out), { headers: { 'content-type': 'application/pdf', 'content-disposition': "inline; filename*=UTF-8''document.pdf", 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox', 'cache-control': 'private, max-age=3600' } })
    } catch (e) {
      if (e instanceof NoSoffice) return err(501, e.message)
      if (e instanceof TooBig) return err(413, e.message)
      return err(422, (e as Error).message)
    }
  }
  app.get('/api/files/:id/pdf', async (c) => pdf(files(ctx).get(c.req.param('id')) ?? (() => { throw new HttpError(404, 'No such file') })()))
  app.get('/api/attachments/:id/pdf', async (c) => pdf(attachments(ctx).get(c.req.param('id')) ?? (() => { throw new HttpError(404, 'No such attachment') })()))
}
