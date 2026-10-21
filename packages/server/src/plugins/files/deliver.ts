import fs from 'node:fs'
import type { BotFile } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { putBlob } from '../../uploads/blobs.js'
import { byExt, cleanName, textKindOf } from '../../uploads/detect.js'
import { BOT_BLOB_BUDGET } from '../../uploads/limits.js'
import { HttpError, uid } from '../../util.js'
import { prepare, serial, sweep, usedBytes } from './attach.js'
import { caps, diskFiles } from './disk.js'
import { baseName, dirName, resolveIn } from './paths.js'
import { files, MAX_TEXT, uploadFile } from './tools.js'

const MEDIA: Record<string, string> = {
  zip: 'application/zip', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', html: 'text/html', htm: 'text/html',
  svg: 'image/svg+xml', gz: 'application/gzip', tar: 'application/x-tar', mp3: 'audio/mpeg', mp4: 'video/mp4', wav: 'audio/wav',
}
const mediaOf = (name: string) => MEDIA[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'

/**
 * Where a Bot's delivered file lands. The ONLY place that knows how deliveries are stored (today: the files store and blob store;
 * when Bot files become a folder on disk, only this function changes). Text up to 1 MB becomes a versioned text file, the
 * kinds the viewers understand (PDF, DOCX, XLSX, images) keep their original in the blob store, everything else is kept as an
 * 'other' blob with no viewer. A same-name delivery replaces the earlier one (a new version for text).
 */
export async function storeDelivered(ctx: Ctx, agentId: string, rawName: string, bytes: Buffer, by: { source?: string; folder?: string } = {}): Promise<BotFile> {
  const name = cleanName(rawName)
  const delivered = Date.now()
  const opts = { author: 'agent' as const, delivered, ...(by.source ? { source: by.source } : {}), ...(by.folder ? { folder: by.folder } : {}) }
  const d = byExt(name)
  if (textKindOf(name) && bytes.length <= MAX_TEXT && !bytes.includes(0)) return uploadFile(ctx, agentId, { name, d: d!, size: bytes.length, text: bytes.toString('utf8') }, undefined, opts)
  if (d && d.kind !== 'text' && d.kind !== 'csv') {
    try {
      // A slow read (the machine is busy) is not the file's fault: one more try before it is kept without a preview.
      const store = () => serial(async () => {
        const p = await prepare(ctx, agentId, name, bytes)
        try { return uploadFile(ctx, agentId, p, undefined, opts) } catch (e) { sweep(ctx); throw e }
      })
      return await store().catch((e) => (e instanceof HttpError && /took too long/.test(e.message) ? store() : Promise.reject(e)))
    } catch (e) {
      // Too big for its viewer or not really that type: still the owner's to have, just without a preview.
      if (!(e instanceof HttpError) || e.status !== 400) throw e
    }
  }
  return serial(async () => {
    const rel = by.folder ? `${by.folder}/${name}` : name
    const old = files(ctx).byPath({ id: agentId, shared: false }, rel)
    if (!old && files(ctx).count({ id: agentId, shared: false }) >= caps.files) throw new Error(`At most ${caps.files} files per Bot`)
    if (usedBytes(ctx, agentId) - (old?.size ?? 0) + bytes.length > BOT_BLOB_BUDGET) throw new Error("This Bot's file space is full")
    const now = Date.now()
    const row = files(ctx).put({
      id: old?.id ?? uid(), agentId, name, path: old?.path ?? rel, kind: 'other', version: (old?.version ?? 0) + 1, text: '', mediaType: d?.mediaType ?? mediaOf(name),
      blobId: putBlob(ctx.cfg.dataRoot, bytes), size: bytes.length, author: 'bot', createdAt: old?.createdAt ?? now, updatedAt: now, ...(by.source ? { source: by.source } : {}), delivered,
    })
    ctx.hub.publish('canvas', { type: 'updated', id: row.id, version: row.version })
    if (old) sweep(ctx)
    return row
  })
}

/**
 * A file the Bot's shell already wrote under ~/files is in the Bot's folder: register it as delivered where it is (no copy, nothing
 * stored twice). Text and unknown kinds are adopted in place; PDF, DOCX, XLSX and images also get their text extracted by
 * storeDelivered, which keeps a row at the same path.
 */
export async function adoptDelivered(ctx: Ctx, agentId: string, rel: string, by: { source?: string } = {}): Promise<BotFile> {
  const store = diskFiles(ctx), ref = { id: agentId, shared: false }
  const dir = store.ensure(ref)
  const r = resolveIn(dir, rel) // refuses links, `..` and dot folders
  const st = fs.lstatSync(r.abs, { throwIfNoEntry: false })
  if (!st?.isFile()) throw new Error(`${rel} is not a file in your files folder`)
  const d = byExt(baseName(r.rel))
  if (d && d.kind !== 'text' && d.kind !== 'csv') return storeDelivered(ctx, agentId, baseName(r.rel), fs.readFileSync(r.abs), { ...by, folder: dirName(r.rel) })
  store.reconcile(ref, { author: 'bot', ...(by.source ? { source: by.source } : {}) })
  const f = store.byPath(ref, r.rel)
  if (!f) throw new Error(`${rel} could not be added to your files`)
  const row = store.put({ ...f, delivered: Date.now(), author: f.author ?? 'bot', ...(by.source ? { source: by.source } : {}) })
  ctx.hub.publish('canvas', { type: 'updated', id: row.id, version: row.version })
  return row
}
