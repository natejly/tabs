import type { BotFile, UploadKind } from '@grokbot/protocol'

// One table for what can be attached or uploaded. The server enforces the same limits (packages/server/src/uploads/limits.ts); this only avoids a doomed round trip.
const MB = 1_048_576
export const MAX_ATTACHMENTS = 10, MAX_TOTAL = 40 * MB
const KINDS: Record<string, UploadKind> = {
  pdf: 'pdf', docx: 'docx', xlsx: 'xlsx', xls: 'xlsx', csv: 'csv',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', md: 'text', txt: 'text', json: 'text',
}
const LIMIT: Record<UploadKind, number> = { pdf: 32 * MB, docx: 10 * MB, xlsx: 10 * MB, csv: MB, image: 5 * MB, text: MB }
const LABEL: Record<UploadKind, string> = { pdf: 'PDF', docx: 'DOCX', xlsx: 'Spreadsheet', csv: 'CSV', image: 'Image', text: 'Text file' }
export const SUPPORTED = 'PDF, DOCX, XLSX, XLS, CSV, PNG, JPEG, GIF, WEBP, MD, TXT or JSON'
export const ACCEPT = Object.keys(KINDS).map((e) => `.${e}`).join(',')

export const kindOfName = (name: string): UploadKind | undefined => KINDS[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '']
export type Verdict = { ok: true; kind: UploadKind } | { ok: false; error: string }

/** `count`/`total`: attachments (and bytes) already in this message. Photos are downscaled before upload, so `resizesImages` skips their size cap. */
export function checkUpload(f: { name: string; size: number }, o: { count: number; total: number; resizesImages?: boolean }): Verdict {
  const kind = kindOfName(f.name)
  if (!kind) return { ok: false, error: `That file type isn't supported. Supported: ${SUPPORTED}.` }
  if (o.count >= MAX_ATTACHMENTS) return { ok: false, error: `At most ${MAX_ATTACHMENTS} attachments per message` }
  if (!(kind === 'image' && o.resizesImages) && f.size > LIMIT[kind]) return { ok: false, error: `${LABEL[kind]} is too large; max ${LIMIT[kind] / MB} MB` }
  if (o.total + f.size > MAX_TOTAL && !(kind === 'image' && o.resizesImages)) return { ok: false, error: `Attachments total at most ${MAX_TOTAL / MB} MB` }
  return { ok: true, kind }
}

export type ViewerKind = 'pdf' | 'sheet' | 'image' | 'text'
export const viewerFor = (kind: UploadKind | BotFile['kind']): ViewerKind =>
  kind === 'pdf' ? 'pdf' : kind === 'xlsx' || kind === 'csv' ? 'sheet' : kind === 'image' ? 'image' : 'text'
/** Bot file kinds whose original lives in the blob store (read-only, own viewer). Text kinds keep the editable doc view. */
export const isBinaryFile = (kind: string): boolean => kind === 'pdf' || kind === 'docx' || kind === 'xlsx' || kind === 'image' || kind === 'other'

/** File names come from disk or the model: no path, no control or bidi characters, at most 40 chars with the extension kept. */
export function displayName(name: string, max = 40): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, '')
  if (base.length <= max) return base
  const ext = /\.[a-z0-9]{1,8}$/i.exec(base)?.[0] ?? ''
  return `${base.slice(0, max - ext.length - 1)}…${ext}`
}

export const fmtSize = (n: number): string => (n < 1024 ? `${n} B` : n < MB ? `${(n / 1024).toFixed(1)} KB` : `${(n / MB).toFixed(1)} MB`)
