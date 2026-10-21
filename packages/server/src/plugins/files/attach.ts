import type { AttachmentRef, UploadKind } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { diskFiles } from './disk.js'
import { HttpError, uid } from '../../util.js'
import { putBlob, readBlob, sha256, sweepBlobs } from '../../uploads/blobs.js'
import { checkSize, cleanName, detectKind, type Detected } from '../../uploads/detect.js'
import { extract, ExtractError } from '../../uploads/extract.js'
import { BOT_BLOB_BUDGET, MAX_ATTACHMENTS, NATIVE_PDF_BYTES, NATIVE_PDF_PAGES, NATIVE_TEXT_CHARS } from '../../uploads/limits.js'
import type { ContentBlock } from '../types.js'

/** A composer upload waiting for (or already sent with) a prompt. Binary kinds keep the original in the blob store. */
export interface Attachment extends AttachmentRef {
  agentId: string
  blobId?: string
  mediaType: string
  sheets?: string[]
  text: string
  createdAt: number
  sentAt?: number
  sessionId?: string
}
const UNSENT_TTL_MS = 24 * 3_600_000

export const attachments = (ctx: Ctx) => ctx.store<Attachment>('attachments')
export const refOf = (a: Attachment): AttachmentRef => ({ id: a.id, name: a.name, kind: a.kind, size: a.size, ...(a.pages ? { pages: a.pages } : {}) })

/** Every blob a files or attachments row still points at. */
const referenced = (ctx: Ctx): Set<string> =>
  new Set([...diskFiles(ctx).meta().map((f) => f.blobId), ...diskFiles(ctx).trashedBlobs(), ...attachments(ctx).list().map((a) => a.blobId)].filter((b): b is string => !!b))
export const sweep = (ctx: Ctx): number => sweepBlobs(ctx.cfg.dataRoot, referenced(ctx))

/** Hourly: unsent attachments older than 24 h go, then unreferenced blobs. */
export function expire(ctx: Ctx, now = Date.now()): void {
  for (const a of attachments(ctx).list()) if (!a.sentAt && now - a.createdAt > UNSENT_TTL_MS) attachments(ctx).del(a.id)
  sweep(ctx)
}

/** Bytes this Bot's files and attachments (sent or not) hold in the blob store, each blob once. */
export function usedBytes(ctx: Ctx, agentId: string): number {
  const seen = new Map<string, number>()
  for (const r of [...diskFiles(ctx).meta(agentId), ...attachments(ctx).list(agentId)]) if (r.blobId) seen.set(r.blobId, r.size ?? 0)
  return [...seen.values()].reduce((a, b) => a + b, 0)
}

export interface Prepared { name: string; d: Detected; size: number; blobId?: string; text: string; pages?: number; sheets?: string[] }
let tail: Promise<unknown> = Promise.resolve()
/** One upload at a time per server: bounds memory (each is held whole). */
export const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = tail.then(fn, fn)
  tail = run.catch(() => {})
  return run
}

/** Validate, extract and store the original. Throws HttpError with an owner-readable message. */
export async function prepare(ctx: Ctx, agentId: string, rawName: string, bytes: Buffer): Promise<Prepared> {
  const name = cleanName(rawName)
  let d: Detected
  try {
    d = detectKind(name, bytes)
    checkSize(d.kind, bytes.length)
  } catch (e) {
    throw new HttpError(400, (e as Error).message)
  }
  const blob = d.kind === 'text' || d.kind === 'csv' ? undefined : sha256(bytes)
  if (blob && !referenced(ctx).has(blob) && usedBytes(ctx, agentId) + bytes.length > BOT_BLOB_BUDGET) throw new HttpError(413, "This Bot's file space is full")
  let x
  try {
    x = await extract(d.kind, bytes)
  } catch (e) {
    throw new HttpError(400, e instanceof ExtractError ? e.message : "Couldn't read that file")
  }
  const blobId = blob && putBlob(ctx.cfg.dataRoot, bytes)
  ctx.audit.log('upload', agentId, { name, kind: d.kind, size: bytes.length, sha256: sha256(bytes) })
  return { name, d, size: bytes.length, ...(blobId ? { blobId } : {}), text: x.text, ...(x.pages ? { pages: x.pages } : {}), ...(x.sheets ? { sheets: x.sheets } : {}) }
}

export function addAttachment(ctx: Ctx, agentId: string, p: Prepared): AttachmentRef {
  if (p.d.kind === 'image') throw new HttpError(400, 'Attach images directly; this is for documents')
  const a: Attachment = {
    id: uid(), agentId, name: p.name, kind: p.d.kind, size: p.size, mediaType: p.d.mediaType, text: p.text, createdAt: Date.now(),
    ...(p.blobId ? { blobId: p.blobId } : {}), ...(p.pages ? { pages: p.pages } : {}), ...(p.sheets ? { sheets: p.sheets } : {}),
  }
  return refOf(attachments(ctx).put(a))
}

/** The send path: all ids must be this Bot's, unsent and real, else nothing is marked. */
export function claim(ctx: Ctx, agentId: string, ids: string[], sessionId: string): AttachmentRef[] {
  const uniq = [...new Set(ids)]
  if (uniq.length > MAX_ATTACHMENTS) throw new HttpError(400, `At most ${MAX_ATTACHMENTS} attachments per message`)
  const rows = uniq.map((id) => {
    const a = attachments(ctx).get(id)
    if (!a || a.agentId !== agentId) throw new HttpError(400, 'Unknown attachment')
    if (a.sentAt) throw new HttpError(400, `"${a.name}" was already sent`)
    return a
  })
  const now = Date.now()
  return rows.map((a) => refOf(attachments(ctx).put({ ...a, sentAt: now, sessionId })))
}

const where = (a: { kind: UploadKind; pages?: number; sheets?: string[] }) =>
  a.pages ? `${a.kind}, ${a.pages} page${a.pages === 1 ? '' : 's'}` : a.sheets?.length ? `${a.kind}, sheets: ${a.sheets.join(', ')}` : a.kind
const textBlock = (a: Attachment, note = ''): ContentBlock => {
  const body = a.text.trim()
    ? a.text.length > NATIVE_TEXT_CHARS
      ? `${a.text.slice(0, NATIVE_TEXT_CHARS)}\n[${a.text.length - NATIVE_TEXT_CHARS} more characters; save it to Files to read the rest with file_read]`
      : a.text
    : a.kind === 'pdf' ? '(no extractable text: this PDF looks scanned or is made of images, so its content cannot be read as text with this model)' : '(no extractable text)'
  return { type: 'text', text: `Attached file "${a.name}" (${where(a)}):${note}\n${body}` }
}

/** The `attachments` hook: a PDF goes to models that read PDFs as a native `document` for this turn only; history keeps its text. */
export async function content(ctx: Ctx, refs: AttachmentRef[], caps: { documents: boolean }): Promise<{ native: ContentBlock[]; history: ContentBlock[] }> {
  const native: ContentBlock[] = [], history: ContentBlock[] = []
  let nativeBytes = 0
  for (const r of refs) {
    const a = attachments(ctx).get(r.id)
    if (!a) {
      const t: ContentBlock = { type: 'text', text: `Attached file "${r.name}" is no longer available.` }
      native.push(t); history.push(t)
      continue
    }
    const bytes = a.kind === 'pdf' && caps.documents && (a.pages ?? 0) <= NATIVE_PDF_PAGES && a.blobId && nativeBytes + a.size <= NATIVE_PDF_BYTES ? readBlob(ctx.cfg.dataRoot, a.blobId) : undefined
    if (bytes) nativeBytes += a.size
    const note = a.kind === 'pdf' && caps.documents && !bytes ? `\n(${(a.pages ?? 0) > NATIVE_PDF_PAGES ? `${a.pages} pages` : 'too large to send whole'}: only the text is available, no layout or figures)` : ''
    const t = textBlock(a, note)
    history.push(t)
    native.push(bytes ? { type: 'document', title: a.name, source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') } } : t)
  }
  return { native, history }
}
