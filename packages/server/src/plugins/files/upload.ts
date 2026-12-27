import fs from 'node:fs'
import { libraryUploadError, type UploadKind } from '@boathouse/protocol'
import type { Context, Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { assertRoom, discardStaged, readBlob, type Staged } from '../../uploads/blobs.js'
import { allowStreamedUpload, readUpload } from '../../uploads/multipart.js'
import { byExt, cleanName } from '../../uploads/detect.js'
import { docxView, grid, slides } from '../../uploads/extract.js'
import { HttpError } from '../../util.js'
import { addAttachment, attachments, prepareStaged, serial, sweep, unmaterialize, webOf } from './attach.js'
import { beginTranscript, isAudio, requestTranscript, stopTranscripts, transcriptStatus } from './audio.js'
import { diskFiles, unread } from './disk.js'
import { isBotReadable, storeLibraryUpload } from './libupload.js'
import { openFileSafe } from './paths.js'
import { createFile, fileMeta, files, refOf, uploadFile } from './tools.js'

/** `prepare` already stored the blob; when the row is then refused (file cap, image attachment) the blob must not linger. */
const guard = <T>(ctx: Ctx, fn: () => T): T => { try { return fn() } catch (e) { sweep(ctx); throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message) } }

/** Direct opens can't run anything: nosniff + sandbox. Only PDFs and the four image types may render in the frame; html, svg and everything else is a download with no active type. */
const safe = (body: Buffer | ReadableStream<Uint8Array>, name: string, mediaType?: string, cache = 'private, max-age=3600', size?: number) => new Response(Buffer.isBuffer(body) ? new Uint8Array(body) : body, {
  headers: {
    ...(size === undefined ? {} : { 'content-length': String(size) }),
    'content-type': mediaType ?? 'application/octet-stream',
    'content-disposition': `${mediaType ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    'x-content-type-options': 'nosniff',
    'content-security-policy': 'sandbox',
    'cache-control': cache,
  },
})
/** A file in a Bot's or crew's folder, a chunk at a time (it can be any size). Opened when the first chunk is asked for, so an answer nobody reads holds nothing open. Undefined when it is not a plain file. */
function folderFile(abs: string, root: string): { size: number; body: ReadableStream<Uint8Array> } | undefined {
  const now = openFileSafe(abs, root)
  if (!now) return undefined
  fs.closeSync(now.fd)
  let f: ReturnType<typeof openFileSafe>, left = now.size
  const close = () => { if (f) fs.closeSync(f.fd); f = undefined }
  return { size: now.size, body: new ReadableStream<Uint8Array>({
    pull(ctl) {
      try {
        f ??= openFileSafe(abs, root)
        const b = Buffer.allocUnsafe(Math.min(left, 1_048_576)), n = f && left ? fs.readSync(f.fd, b, 0, b.length, null) : 0
        if (!f || (left && !n)) throw new Error('The file changed while it was being read')
        left -= n
        if (n) ctl.enqueue(b.subarray(0, n))
        if (!left) { close(); ctl.close() }
      } catch (e) { close(); ctl.error(e) }
    },
    cancel: close,
  }, { highWaterMark: 0 }) }
}
/** Uploads, the blob route, grids and the composer's attachments. Mounted by the files plugin. */
export function uploadRoutes(app: Hono, ctx: Ctx): void {
  /** The multipart body is streamed to a temp file (no body limit, bounded memory); the caller must `discardStaged` it. */
  const form = async (c: Context, crewOk = false) => {
    assertRoom(ctx.cfg.dataRoot, Number(c.req.header('content-length')) || 0)
    const u = await readUpload(c.req.raw.body as AsyncIterable<Uint8Array> | null, c.req.header('content-type'), ctx.cfg.dataRoot)
    const staged: Staged | undefined = u.file?.staged
    try {
      const b = u.fields
      const agentId = b.agentId ?? ''
      const ownerKind = crewOk && (b.ownerKind === 'crew' || b.ownerKind === 'section') ? ('crew' as const) : undefined
      if (ownerKind ? !ctx.store('crews').get(agentId) : !ctx.agents.get(agentId)) throw new HttpError(404, ownerKind ? 'No such crew' : 'No such Bot')
      if (!u.file) throw new HttpError(400, 'No file in the upload')
      // `source` only ever marks content as untrusted (it makes a turn stricter, never looser), so the one label a client may set is the web tools' own.
      return { agentId, ownerKind, folder: b.folder?.trim() ? b.folder : undefined, name: u.file.name, staged: u.file.staged, source: b.source === 'web' ? 'web' : undefined, web: b.source === 'web' ? webOf(b) : undefined }
    } catch (e) { if (staged) discardStaged(staged); throw e }
  }
  const file = (id: string) => files(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such file') })()
  const att = (id: string) => attachments(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such attachment') })()
  const sheet = async (kind: UploadKind, r: { blobId?: string; text: string }, name?: string) => {
    if (kind !== 'xlsx' && kind !== 'csv') throw new HttpError(400, 'Not a spreadsheet')
    const bytes = r.blobId ? readBlob(ctx.cfg.dataRoot, r.blobId) : Buffer.from(r.text)
    if (!bytes) throw new HttpError(404, 'The original is gone')
    try { return await grid(kind, bytes, name) } catch (e) { throw new HttpError(400, (e as Error).message) }
  }
  /** Office previews: parsed in the extract worker like grids; a bad file is a readable 400, never a 500. */
  const office = async <T>(kind: string, want: string, r: { blobId?: string }, run: (b: Buffer) => Promise<T>) => {
    if (kind !== want) throw new HttpError(400, `Not a ${want} file`)
    const bytes = r.blobId ? readBlob(ctx.cfg.dataRoot, r.blobId) : undefined
    if (!bytes) throw new HttpError(404, 'The original is gone')
    try { return await run(bytes) } catch (e) { throw new HttpError(400, (e as Error).message) }
  }
  const blobUrl = (blobId: string | undefined, name: string) => (blobId ? `/api/blobs/${blobId}?name=${encodeURIComponent(name)}` : undefined)

  allowStreamedUpload('/api/files/upload')
  allowStreamedUpload('/api/attachments')
  app.post('/api/files/upload', async (c) => {
    const { agentId, ownerKind, folder, name, staged } = await form(c, true)
    try {
      const big = libraryUploadError('x.txt', staged.size) // the size cap applies to every type
      if (big) throw new HttpError(400, big)
      if (!isBotReadable(name)) return c.json(fileMeta(await serial(() => storeLibraryUpload(ctx, agentId, name, staged, ownerKind, folder).catch((e) => { sweep(ctx); throw e }))))
      return c.json(fileMeta(await serial(async () => { const p = await prepareStaged(ctx, agentId, name, staged); return guard(ctx, () => uploadFile(ctx, agentId, p, ownerKind, folder ? { folder } : {})) })))
    } finally { discardStaged(staged) }
  })
  app.get('/api/files/:id/blob', (c) => {
    const f = file(c.req.param('id'))
    const to = blobUrl(f.blobId, f.name)
    if (!to) { // no stored original. A row with text is read from there; without any, the file in the folder is the original
      const store = diskFiles(ctx), at = f.kind === 'other' || unread(f) ? store.locate(f.id)?.file : undefined, disk = at ? folderFile(at, store.dirOf(refOf(f))) : undefined
      if (!disk) throw new HttpError(404, 'No original for this file')
      return safe(disk.body, cleanName(f.name), undefined, 'no-store', disk.size)
    }
    const fresh = diskFiles(ctx).freshBytes(f.id) // rewritten on disk since it was indexed: the blob is stale
    return fresh?.length ? safe(fresh, cleanName(f.name), undefined, 'no-store') : c.redirect(to)
  })
  app.get('/api/files/:id/grid', async (c) => {
    const f = file(c.req.param('id'))
    return c.json(await sheet(f.kind === 'xlsx' ? 'xlsx' : f.kind === 'csv' ? 'csv' : 'text', f, c.req.query('sheet')))
  })

  app.get('/api/files/:id/slides', async (c) => { const f = file(c.req.param('id')); return c.json(await office(f.kind, 'pptx', f, slides)) })
  app.get('/api/files/:id/docx', async (c) => { const f = file(c.req.param('id')); return c.json(await office(f.kind, 'docx', f, docxView)) })

  app.post('/api/attachments', async (c) => {
    const { agentId, name, staged, source, web } = await form(c)
    try {
      const ref = await serial(async () => { const p = await prepareStaged(ctx, agentId, name, staged); return guard(ctx, () => addAttachment(ctx, agentId, p, source ? { source, ...(web ? { web } : {}) } : {})) })
      beginTranscript(ctx, attachments(ctx).get(ref.id)) // in the background: neither the upload nor the send waits for it
      return c.json(ref)
    } finally { discardStaged(staged) }
  })
  app.get('/api/attachments/:id', (c) => c.json(att(c.req.param('id'))))
  app.delete('/api/attachments/:id', (c) => {
    const a = att(c.req.param('id'))
    if (a.sentAt) throw new HttpError(400, 'Already sent; it stays with the conversation')
    attachments(ctx).del(a.id)
    unmaterialize(ctx, a)
    stopTranscripts(ctx, new Set(attachments(ctx).list().map((x) => x.blobId)))
    sweep(ctx)
    return c.json({ ok: true })
  })
  const recording = (id: string) => { const a = att(id); if (!isAudio(a)) throw new HttpError(400, 'Not an audio file'); return a }
  app.get('/api/attachments/:id/transcript', (c) => c.json(transcriptStatus(ctx, recording(c.req.param('id')))))
  /** Transcribe, try again after a failure, or replace a finished one. */
  app.post('/api/attachments/:id/transcript', (c) => c.json(requestTranscript(ctx, recording(c.req.param('id')))))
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
  app.get('/api/attachments/:id/slides', async (c) => { const a = att(c.req.param('id')); return c.json(await office(a.kind, 'pptx', a, slides)) })
  app.get('/api/attachments/:id/docx', async (c) => { const a = att(c.req.param('id')); return c.json(await office(a.kind, 'docx', a, docxView)) })
  /** "Add to Files": the file row points at the same blob, nothing is re-uploaded. */
  app.post('/api/attachments/:id/save', (c) => {
    const a = att(c.req.param('id'))
    const d = byExt(a.name)
    if (!d) throw new HttpError(400, 'Unsupported file type')
    return c.json(fileMeta(guard(ctx, () =>
      a.blobId ? uploadFile(ctx, a.agentId, { name: a.name, d, size: a.size, blobId: a.blobId, text: a.text, pages: a.pages, sheets: a.sheets }, undefined, a.source ? { source: a.source } : {})
      : createFile(ctx, a.agentId, a.name, a.text, 'owner', a.source))))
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
    if (!bytes.length && row?.size) throw new HttpError(409, 'This file is still being written; try again')
    return safe(bytes, name, mediaType)
  })
}
