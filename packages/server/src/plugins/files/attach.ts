import type { AttachmentRef, UploadKind } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { diskFiles } from './disk.js'
import { HttpError, uid } from '../../util.js'
import fs from 'node:fs'
import { commitBlob, discardStaged, readBlob, readRange, stageBuffer, sweepBlobs, type Staged } from '../../uploads/blobs.js'
import { cleanName, detectKind, type Detected } from '../../uploads/detect.js'
import { extract, ExtractError } from '../../uploads/extract.js'
import { EXTRACT_READ_MAX, MAX_EXTRACT_CHARS, MB, MESSAGE_TEXT_CHARS, NATIVE_PDF_BYTES, NATIVE_PDF_PAGES, NATIVE_TEXT_CHARS, partialNote } from '../../uploads/limits.js'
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

export interface Prepared { name: string; d: Detected; size: number; blobId?: string; text: string; pages?: number; sheets?: string[] }
let tail: Promise<unknown> = Promise.resolve()
/** One prepare (detect + extract) at a time per server: bounds memory (a file up to EXTRACT_READ_MAX is held whole while it is parsed). */
export const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = tail.then(fn, fn)
  tail = run.catch(() => {})
  return run
}

/** Validate, extract and store the original from bytes already in memory (Bot deliveries, tests). */
export async function prepare(ctx: Ctx, agentId: string, rawName: string, bytes: Buffer): Promise<Prepared> {
  const st = await stageBuffer(ctx.cfg.dataRoot, bytes)
  try { return await prepareStaged(ctx, agentId, rawName, st) } finally { discardStaged(st) }
}

/**
 * Validate, extract and store an upload that is already a temp file in the blob dir (see `readUpload`). No size limit applies:
 * what protects the machine is the extraction worker (512 MB heap, timeout), the zip-bomb ratio check and the nearly-full-disk
 * check. When the worker can't finish (too big, too slow), or the file is over EXTRACT_READ_MAX, the original is still stored and
 * the Bot is told the text is missing and that the full file is attached. Throws HttpError with an owner-readable message.
 */
export async function prepareStaged(ctx: Ctx, agentId: string, rawName: string, st: Staged): Promise<Prepared> {
  const name = cleanName(rawName)
  const whole = st.size <= EXTRACT_READ_MAX
  let d: Detected, bytes: Buffer
  try {
    bytes = whole ? fs.readFileSync(st.path) : readRange(st.path, 0, 64 * 1024)
    d = detectKind(name, bytes, !whole)
  } catch (e) {
    throw new HttpError(400, (e as Error).message)
  }
  const textual = d.kind === 'text' || d.kind === 'csv'
  const big = textual && st.size > MAX_EXTRACT_CHARS
  // Plain text keeps no blob unless it is too big for the text row; everything else always keeps its original.
  const keep = !textual || big
  let x: { text: string; pages?: number; sheets?: string[] }
  if (big) {
    const head = whole ? bytes.subarray(0, MAX_EXTRACT_CHARS) : readRange(st.path, 0, MAX_EXTRACT_CHARS)
    const cut = head.subarray(0, Math.max(head.lastIndexOf(10), 1))
    const rows = d.kind === 'csv' ? cut.toString('utf8').split('\n').length : 0
    x = { text: `${cut.toString('utf8')}\n${partialNote(d.kind === 'csv' ? `the first ${rows.toLocaleString('en-US')} rows` : `the first ${cut.length.toLocaleString('en-US')} characters of ${Math.round(st.size / MB)} MB`)}` }
  } else if (!whole && !textual && d.kind !== 'image') {
    x = { text: partialNote('no text: this file is too large to read here') }
  } else {
    try {
      x = await extract(d.kind, whole ? bytes : Buffer.alloc(0))
    } catch (e) {
      if (!(e instanceof ExtractError) || (e.code !== 'timeout' && e.code !== 'limit')) throw new HttpError(400, e instanceof ExtractError ? e.message : "Couldn't read that file")
      x = { text: partialNote('no text: this file is too big or slow to read here') }
    }
  }
  const blobId = keep ? commitBlob(ctx.cfg.dataRoot, st) : undefined
  ctx.audit.log('upload', agentId, { name, kind: d.kind, size: st.size, sha256: st.sha256 })
  return { name, d, size: st.size, ...(blobId ? { blobId } : {}), text: x.text, ...(x.pages ? { pages: x.pages } : {}), ...(x.sheets ? { sheets: x.sheets } : {}) }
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
const kb = (n: number) => (n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)
/** Inline excerpt of at most `room` chars (also capped per file); the rest is pointed at, never dropped silently. */
const textBlock = (a: Attachment, room: number, note = ''): { block: ContentBlock; used: number } => {
  const cap = Math.min(NATIVE_TEXT_CHARS, room)
  const t = a.text.trim()
  const body = t
    ? t.length > cap
      ? `${t.slice(0, cap)}\n[${t.length - cap} more characters not shown; the full file is attached (${kb(a.size)}). Save it to Files to read the rest with file_read]`
      : t
    : a.kind === 'pdf' ? '(no extractable text: this PDF looks scanned or is made of images, so its content cannot be read as text with this model)' : '(no extractable text)'
  return { block: { type: 'text', text: `Attached file "${a.name}" (${where(a)}):${note}\n${body}` }, used: Math.min(t.length, cap) }
}

/**
 * The `attachments` hook. Never fails a turn over size. Per attachment the fallback chain is: native PDF (models that read PDFs;
 * this turn only, <= 100 pages, <= NATIVE_PDF_BYTES raw across the whole message so the request stays under the provider's
 * 32 MB incl. base64) -> extracted text (per file NATIVE_TEXT_CHARS, all files together MESSAGE_TEXT_CHARS) -> a line naming the
 * file in a closing note (attached, not inlined) so the Bot can open it on demand. History keeps the text blocks.
 */
export async function content(ctx: Ctx, refs: AttachmentRef[], caps: { documents: boolean }): Promise<{ native: ContentBlock[]; history: ContentBlock[] }> {
  const native: ContentBlock[] = [], history: ContentBlock[] = [], skipped: string[] = []
  let nativeBytes = 0, room = MESSAGE_TEXT_CHARS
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
    if (room < 500 && a.text.trim() && !bytes) { // the message's text budget is spent: list it instead
      skipped.push(`- "${a.name}" (${where(a)}, ${kb(a.size)}): attached, not shown here`)
      continue
    }
    const { block: t, used } = textBlock(a, room, note)
    room -= used
    history.push(t)
    native.push(bytes ? { type: 'document', title: a.name, source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') } } : t)
  }
  if (skipped.length) {
    const t: ContentBlock = { type: 'text', text: `${skipped.length} more attached file${skipped.length === 1 ? ' is' : 's are'} not inlined (too much text for one message). They are attached and can be opened on demand: ask the owner or save them to Files and use file_read.\n${skipped.join('\n')}` }
    native.push(t); history.push(t)
  }
  return { native, history }
}
