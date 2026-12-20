import type { BotFile, UploadKind } from '@boathouse/protocol'
import { MB, UNSUPPORTED, ZIP_MAX_ENTRIES, ZIP_MAX_RATIO, ZIP_RATIO_FLOOR } from './limits.js'

export interface Detected { kind: UploadKind; fileKind: BotFile['kind']; mediaType: string; ext: string }

const BY_EXT: Record<string, Detected> = {
  pdf: { kind: 'pdf', fileKind: 'pdf', mediaType: 'application/pdf', ext: 'pdf' },
  docx: { kind: 'docx', fileKind: 'docx', mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  xlsx: { kind: 'xlsx', fileKind: 'xlsx', mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
  pptx: { kind: 'pptx', fileKind: 'pptx', mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx' },
  xls: { kind: 'xlsx', fileKind: 'xlsx', mediaType: 'application/vnd.ms-excel', ext: 'xls' },
  csv: { kind: 'csv', fileKind: 'csv', mediaType: 'text/csv', ext: 'csv' },
  png: { kind: 'image', fileKind: 'image', mediaType: 'image/png', ext: 'png' },
  jpg: { kind: 'image', fileKind: 'image', mediaType: 'image/jpeg', ext: 'jpg' },
  jpeg: { kind: 'image', fileKind: 'image', mediaType: 'image/jpeg', ext: 'jpeg' },
  gif: { kind: 'image', fileKind: 'image', mediaType: 'image/gif', ext: 'gif' },
  webp: { kind: 'image', fileKind: 'image', mediaType: 'image/webp', ext: 'webp' },
  md: { kind: 'text', fileKind: 'md', mediaType: 'text/markdown', ext: 'md' },
  txt: { kind: 'text', fileKind: 'txt', mediaType: 'text/plain', ext: 'txt' },
  json: { kind: 'text', fileKind: 'json', mediaType: 'application/json', ext: 'json' },
}
/** Files a composer or the Files list keeps as originals with no extracted text of their own: the viewers open them (archives, databases, books, fonts, audio, disk images, OpenDocument). */
const OTHER_EXT: Record<string, string> = {
  zip: 'application/zip', jar: 'application/java-archive', tar: 'application/x-tar', gz: 'application/gzip', tgz: 'application/gzip', dmg: 'application/x-apple-diskimage',
  sqlite: 'application/vnd.sqlite3', sqlite3: 'application/vnd.sqlite3', db: 'application/vnd.sqlite3', epub: 'application/epub+zip',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
}
export const OTHER_EXTS = Object.keys(OTHER_EXT)
export const byExt = (name: string): Detected | undefined => BY_EXT[extOf(name)]
export const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
/** Source and config files a Bot may keep next to its notes; stored as plain text. */
export const CODE_EXT = new Set(['py', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'sh', 'bash', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'rb', 'php', 'sql', 'html', 'css', 'yaml', 'yml', 'toml', 'xml', 'tsv', 'ini', 'log', 'cc', 'hpp'])
/** md/txt/csv/json (the kinds a text body can hold), else undefined. */
export const textKindOf = (name: string): 'md' | 'txt' | 'csv' | 'json' | undefined => {
  const d = BY_EXT[extOf(name)]
  return d && (d.kind === 'text' || d.kind === 'csv') ? (d.fileKind as 'md' | 'txt' | 'csv' | 'json') : undefined
}

/** `.exe`-style path tricks out, control chars out, at most 200 chars (extension kept). */
export function cleanName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\.{2,}/g, '').trim() || 'file'
  if (base.length <= 200) return base
  const ext = /\.[a-z0-9]{1,8}$/i.exec(base)?.[0] ?? ''
  return base.slice(0, 200 - ext.length) + ext
}

/** Central directory only (never inflates): entry names, with the zip-bomb limits applied (entry count, and unpacked/packed RATIO; never the file's own size). */
export function checkZip(b: Buffer, maxRatio = ZIP_MAX_RATIO, maxEntries = ZIP_MAX_ENTRIES, ratioFloor = ZIP_RATIO_FLOOR): string[] {
  let e = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (b.readUInt32LE(i) === 0x06054b50) { e = i; break }
  if (e < 0) throw new Error("That file isn't a valid zip package")
  const n = b.readUInt16LE(e + 10)
  if (n > maxEntries) throw new Error(`That file has too many files inside (max ${maxEntries})`)
  const names: string[] = []
  let total = 0, p = b.readUInt32LE(e + 16)
  for (let i = 0; i < n; i++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new Error("That file isn't a valid zip package")
    total += b.readUInt32LE(p + 24)
    const len = b.readUInt16LE(p + 28)
    names.push(b.toString('utf8', p + 46, p + 46 + len))
    p += 46 + len + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32)
  }
  if (total > ratioFloor && total > maxRatio * b.length) throw new Error(`That file unpacks to ${Math.round(total / MB)} MB, ${Math.round(total / b.length)}x its size; it looks like a zip bomb`)
  return names
}

type Sniff = 'pdf' | 'png' | 'jpeg' | 'gif' | 'webp' | 'zip' | 'ole' | 'other'
const sniff = (b: Buffer): Sniff =>
  b.subarray(0, 1024).includes('%PDF-') ? 'pdf'
  : b.readUInt32BE(0) === 0x89504e47 ? 'png'
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpeg'
  : b.toString('latin1', 0, 4) === 'GIF8' ? 'gif'
  : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'webp'
  : b.readUInt32BE(0) === 0x504b0304 ? 'zip'
  : b.readUInt32BE(0) === 0xd0cf11e0 ? 'ole'
  : 'other'

/**
 * Kind by magic bytes, with the extension naming what the owner meant. Throws an owner-readable Error.
 * `partial`: `b` is only the start of a file too big to read whole (no zip directory to check; such files are never unpacked).
 */
export function detectKind(name: string, b: Buffer, partial = false): Detected {
  const ext = extOf(name)
  if (OTHER_EXT[ext]) return { kind: 'other', fileKind: 'other', mediaType: OTHER_EXT[ext]!, ext }
  const d = BY_EXT[ext] ?? (CODE_EXT.has(ext) ? { ...BY_EXT.txt!, ext } : undefined)
  if (!d) throw new Error(UNSUPPORTED)
  const fake = new Error(`That file isn't a real ${ext}`)
  const s = b.length >= 12 ? sniff(b) : 'other'
  if (d.kind === 'pdf' && s !== 'pdf') throw fake
  if (d.kind === 'image') {
    if (s !== 'png' && s !== 'jpeg' && s !== 'gif' && s !== 'webp') throw fake
    return { ...d, mediaType: `image/${s}` }
  }
  if (d.kind === 'docx' || d.kind === 'pptx' || (d.kind === 'xlsx' && ext === 'xlsx')) {
    if (s === 'ole' && ext !== 'xls') return d // a password-protected Office file: an OLE container around the encrypted package (the files plugin confirms it)
    if (s !== 'zip') throw fake
    if (!partial && !checkZip(b).includes(d.kind === 'docx' ? 'word/document.xml' : d.kind === 'pptx' ? 'ppt/presentation.xml' : 'xl/workbook.xml')) throw fake
  }
  if (ext === 'xls' && s !== 'ole') throw fake
  // A note that merely mentions "%PDF-" is still text; only other binary signatures and NULs are fakes.
  if ((d.kind === 'text' || d.kind === 'csv') && ((s !== 'other' && s !== 'pdf') || b.includes(0))) throw fake
  return d
}
