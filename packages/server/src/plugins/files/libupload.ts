import fs from 'node:fs'
import { libraryUploadError } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { commitBlob, readRange, type Staged } from '../../uploads/blobs.js'
import { byExt, checkZip, cleanName, CODE_EXT, extOf } from '../../uploads/detect.js'
import { HttpError, uid } from '../../util.js'
import { sweep, type Prepared } from './attach.js'
import { caps, MAX_TEXT } from './disk.js'
import { files, uploadFile } from './tools.js'
import { baseName, cleanRel } from './paths.js'

const MEDIA: Record<string, string> = {
  heic: 'image/heic', svg: 'image/svg+xml', doc: 'application/msword', rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet', pages: 'application/vnd.apple.pages', numbers: 'application/vnd.apple.numbers', key: 'application/vnd.apple.keynote',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
}
const ftyp = (b: Buffer) => b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp'
const text = (b: Buffer) => !b.subarray(0, 8192).includes(0)
/** Magic-byte check per extension for the types the Library takes beyond the Bot-readable ones; true when the bytes fit the name. */
const FITS: Record<string, (b: Buffer) => boolean> = {
  heic: (b) => ftyp(b) && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(b.toString('latin1', 8, 12)),
  svg: (b) => text(b) && /<svg[\s>]/i.test(b.subarray(0, 8192).toString('utf8')),
  doc: (b) => b.length >= 4 && b.readUInt32BE(0) === 0xd0cf11e0,
  rtf: (b) => b.toString('latin1', 0, 5) === '{\\rtf',
  mp3: (b) => b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0),
  m4a: ftyp, mp4: ftyp, mov: ftyp,
  wav: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE',
  webm: (b) => b.length >= 4 && b.readUInt32BE(0) === 0x1a45dfa3,
}
const ZIPPED = new Set(['odt', 'ods', 'pages', 'numbers', 'key'])

/** True when the extension is one the existing readers (PDF, Office, images, md/txt/csv/json) already handle: those keep the normal upload path. */
export const isBotReadable = (name: string): boolean => !!byExt(name)

/**
 * Library-only types: code and plain text become text files; the rest are stored as 'other' originals (no extracted text, never
 * run or rendered by the server; SVG is only ever an <img> source). Throws HttpError(400) with the reason. Nothing is executed.
 */
export async function storeLibraryUpload(ctx: Ctx, agentId: string, rawName: string, st: Staged, ownerKind?: 'crew', folder?: string) {
  const name = cleanName(rawName), ext = extOf(name)
  const why = libraryUploadError(name, st.size)
  if (why) throw new HttpError(400, why)
  const head = readRange(st.path, 0, 64 * 1024)
  const fake = new HttpError(400, `That file isn't a real .${ext}`)
  if (CODE_EXT.has(ext)) {
    if (!text(head)) throw new HttpError(400, `.${ext} files must be plain text`)
    if (st.size <= MAX_TEXT) {
      const p: Prepared = { name, d: { kind: 'text', fileKind: 'txt', mediaType: 'text/plain', ext }, size: st.size, text: fs.readFileSync(st.path, 'utf8') }
      return uploadFile(ctx, agentId, p, ownerKind, folder ? { folder } : {})
    }
    // too big for a text row: kept as a read-only original below
  } else if (ZIPPED.has(ext)) {
    if (head.length < 4 || head.readUInt32BE(0) !== 0x504b0304) throw fake
    if (st.size <= 100 * 1024 * 1024) { try { checkZip(fs.readFileSync(st.path)) } catch (e) { throw new HttpError(400, (e as Error).message) } }
  } else if (!FITS[ext]?.(head)) throw fake
  const rel = cleanRel(folder ? `${folder}/${name}` : name)
  const ref = { id: agentId, shared: !!ownerKind }
  const old = files(ctx).byPath(ref, rel)
  if (!old && files(ctx).count(ref) >= caps.files) throw new HttpError(400, `At most ${caps.files} files per ${ownerKind ? 'crew' : 'Bot'}`)
  const blobId = await commitBlob(ctx.cfg.dataRoot, st)
  {
    const now = Date.now()
    const row = files(ctx).put({
      id: old?.id ?? uid(), agentId, name: baseName(rel), path: old?.path ?? rel, kind: 'other', ...(ownerKind ? { ownerKind } : {}), version: (old?.version ?? 0) + 1, text: '',
      mediaType: MEDIA[ext] ?? 'application/octet-stream', blobId, size: st.size, createdAt: old?.createdAt ?? now, updatedAt: now, author: old?.author ?? 'owner',
    })
    ctx.hub.publish('canvas', { type: 'updated', id: row.id, version: row.version })
    if (old) sweep(ctx)
    return row
  }
}
