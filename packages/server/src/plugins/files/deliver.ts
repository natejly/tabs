import { log } from '../../log.js';
import fs from 'node:fs'
import type { BotFile } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { putBlob } from '../../uploads/blobs.js'
import { byExt, cleanName, textKindOf } from '../../uploads/detect.js'
import { HttpError, uid } from '../../util.js'
import type { ToolCtx } from '../../tools/types.js'
import { DELIVERED, parseDelivered, type DeliveredData } from './widgets.js'
import { prepare, serial, sweep } from './attach.js'
import { caps, diskFiles, READ_MAX, sameState, type Seen } from './disk.js'
import { baseName, dirName, readFileSafe, resolveIn, type OwnerRef } from './paths.js'
import { files, MAX_TEXT, uploadFile } from './tools.js'

const FALLBACK = 'Files for you: '

const MEDIA: Record<string, string> = {
  zip: 'application/zip', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', html: 'text/html', htm: 'text/html',
  svg: 'image/svg+xml', gz: 'application/gzip', tar: 'application/x-tar', mp3: 'audio/mpeg', mp4: 'video/mp4', wav: 'audio/wav',
}
const mediaOf = (name: string) => MEDIA[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream'

/**
 * Where a Bot's delivered file lands. The ONLY place that knows how deliveries are stored (today: the files store and blob store;
 * when Bot files become a folder on disk, only this function changes). Text up to 1 MB becomes a versioned text file, the
 * kinds the viewers understand (PDF, DOCX, XLSX, images) keep their original in the blob store, everything else is kept as an
 * 'other' blob with no viewer. A same-name delivery replaces the earlier one (a new version for text). `seen`: the bytes were read
 * from the file itself, already in its place in the Bot's folder.
 */
export async function storeDelivered(ctx: Ctx, agentId: string, rawName: string, bytes: Buffer, by: { source?: string; folder?: string; seen?: Seen } = {}): Promise<BotFile> {
  const name = cleanName(rawName)
  const delivered = Date.now()
  const opts = { author: 'agent' as const, delivered, ...(by.source ? { source: by.source } : {}), ...(by.folder ? { folder: by.folder } : {}), ...(by.seen ? { seen: by.seen } : {}) }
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
    const now = Date.now()
    const row = files(ctx).put({
      id: old?.id ?? uid(), agentId, name, path: old?.path ?? rel, kind: 'other', version: (old?.version ?? 0) + 1, text: '', mediaType: d?.mediaType ?? mediaOf(name),
      blobId: putBlob(ctx.cfg.dataRoot, bytes), size: bytes.length, author: 'bot', createdAt: old?.createdAt ?? now, updatedAt: now, ...(by.source ? { source: by.source } : {}), delivered,
    }, by.seen)
    ctx.hub.publish('canvas', { type: 'updated', id: row.id, version: row.version })
    if (old) sweep(ctx)
    return row
  })
}

/** A type the viewers open from a stored original (PDF, DOCX, XLSX, PPTX, images). */
const viewed = (rel: string): boolean => { const d = byExt(baseName(rel)); return !!d && d.kind !== 'text' && d.kind !== 'csv' }
/** What the Bot should know about a delivered PDF, Office file or image that was too big to read: it is there and whole, but nothing opens it here. */
export const unreadNote = (f: BotFile): string | undefined => f.kind === 'other' && !f.blobId && (f.size ?? 0) > READ_MAX && viewed(f.name)
  ? `${f.name} is over ${READ_MAX / 1_048_576} MB, too big to read here: it was delivered as it is, in place and unchanged, with no preview and no extracted text. The owner can download it or show it in its folder; if they need to read it here, deliver a smaller version too.`
  : undefined

/**
 * A file the Bot's shell already wrote under ~/files is in the Bot's folder: register it as delivered where it is (no copy, nothing
 * stored twice). Text and unknown kinds are adopted in place; PDF, DOCX, XLSX and images also get their text extracted by
 * storeDelivered, which keeps a row at the same path. One of those over READ_MAX is adopted in place like the rest (see `unreadNote`).
 * The file itself is only ever read.
 */
export async function adoptDelivered(ctx: Ctx, agentId: string, rel: string, by: { source?: string } = {}): Promise<BotFile> {
  const store = diskFiles(ctx), ref = { id: agentId, shared: false }
  const dir = store.ensure(ref)
  const r = resolveIn(dir, rel) // refuses links, `..` and dot folders
  const st = fs.lstatSync(r.abs, { throwIfNoEntry: false })
  if (!st?.isFile()) throw new Error(`${rel} is not a file in your files folder`)
  if (viewed(r.rel) && st.size <= READ_MAX) {
    const bytes = readFileSafe(r.abs, READ_MAX)
    if (!bytes) throw new Error(`${rel} could not be read`) // swapped, still growing, or no permission: never delivered as an empty file
    return storeDelivered(ctx, agentId, baseName(r.rel), bytes, { ...by, folder: dirName(r.rel), seen: st })
  }
  store.reconcile(ref, { author: 'bot', ...(by.source ? { source: by.source } : {}), done: r.rel })
  const f = store.byPath(ref, r.rel)
  if (!f) throw new Error(`${rel} could not be added to your files`)
  const row = store.put({ ...f, delivered: Date.now(), author: f.author ?? 'bot', ...(by.source ? { source: by.source } : {}) })
  ctx.hub.publish('canvas', { type: 'updated', id: row.id, version: row.version })
  return row
}

/**
 * A PDF, Word, Excel or image file that appeared in a folder (dropped in Finder, or written by the Bot's shell) was adopted as an
 * opaque "other" file. Run it through the same extraction as an upload (one at a time, the upload pool) so it gets text, pages
 * and a viewer; the file stays where it is. A file that cannot be read stays "other". Its source and author carry over.
 */
const RETRY_MS = [1_000, 2_000, 4_000] // a refresh that fails to save is retried with backoff; the old copy keeps serving meanwhile
export async function extractAdopted(ctx: Ctx, ref: OwnerRef, id: string, attempt = 0): Promise<void> {
  if (ref.shared) return
  const store = diskFiles(ctx), refresh = store.stale(id)
  /** The row, while its content is still to be read. */
  const due = () => { const c = store.get(id); return c && c.agentId === ref.id && (c.kind === 'other' && !c.blobId || store.stale(id)) ? c : undefined }
  const f = due(), d = f && byExt(f.name)
  if (!f || !d || d.kind === 'text' || d.kind === 'csv' || cleanName(f.name) !== f.name) return // (an odd name would land on a different path)
  try {
    const abs = resolveIn(store.ensure(ref), f.path ?? f.name).abs
    const seen = fs.lstatSync(abs, { throwIfNoEntry: false }), bytes = seen && readFileSafe(abs, READ_MAX)
    if (!bytes) return
    await serial(async () => {
      if (!due()) return // changed while waiting
      const p = await prepare(ctx, ref.id, f.name, bytes)
      const cur = due(), now = fs.lstatSync(abs, { throwIfNoEntry: false }), same = !now || sameState(now, seen)
      if (cur && cur.path !== f.path) { sweep(ctx); return void extractAdopted(ctx, ref, id) } // moved meanwhile: read it where it is now
      if (!cur || !same && !readFileSafe(abs, READ_MAX)?.equals(bytes)) return void sweep(ctx) // saved again meanwhile: these bytes are old, and that save is read on its own (one that was only touched is not)
      try { uploadFile(ctx, ref.id, p, undefined, { author: cur.author === 'bot' ? 'agent' : 'owner', ...(cur.source ? { source: cur.source } : {}), ...(cur.delivered ? { delivered: cur.delivered } : {}), folder: dirName(cur.path ?? cur.name), seen: now ?? seen }) } catch (e) { sweep(ctx); throw e }
    })
  } catch (e) {
    if (refresh && store.stale(id)) { // still stale: try again later, warn only when out of tries
      if (attempt < RETRY_MS.length) { setTimeout(() => void extractAdopted(ctx, ref, id, attempt + 1), RETRY_MS[attempt]).unref(); return }
      log.warn('files', `[files] "${f.path ?? f.name}" keeps its previous stored copy: the new one could not be stored after ${attempt + 1} tries: ${(e as Error).message}`)
      return
    }
    log.warn('files', `[files] "${f.path ?? f.name}" stays a plain file (no text could be read from it): ${(e as Error).message}`)
  }
}

/** A stored file row as the Delivered card lists it. `size` for rows that do not carry one (a text file adopted in place). */
export const deliveredFile = (row: BotFile, size?: number): DeliveredData['files'][number] => ({ id: row.id, name: row.name, size: size ?? row.size ?? row.text.length, kind: row.kind, version: row.version })

/**
 * The one chat card for files a tool just wrote or delivered (every file-producing tool calls this after adoptDelivered/storeDelivered).
 * Built from the stored rows, never from text the script printed. Posts as the files plugin (always on), not the calling tool's plugin,
 * so no plugin needs to declare it. No Inbox item, push or haptic: the turn's own completion already notifies. A failure here never fails the tool.
 */
export function postDelivered(c: ToolCtx, rows: DeliveredData['files'], extra: { zipped?: boolean; note?: string } = {}): void {
  if (!rows.length || c.turn.quiet) return
  try {
    const data = parseDelivered({ files: rows, ...extra })
    c.ctx.tx.add(c.t.tAgentId, c.t.tSessionId, { kind: 'widget', pluginId: 'files', type: DELIVERED, data, fallback: (FALLBACK + data.files.map((f) => f.name).join(', ')).slice(0, 400), state: 'active', toolUseId: c.toolUseId }, c.t.author)
  } catch (e) { log.warn('files', `[files] delivered card skipped: ${(e as Error).message}`) }
}
