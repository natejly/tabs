import type { BotFile, UploadKind } from '@boathouse/protocol'

// One table for what can be attached or uploaded. There are no count or size limits: files go to the server as-is.
const MB = 1_048_576
const KINDS: Record<string, UploadKind> = {
  pdf: 'pdf', docx: 'docx', xlsx: 'xlsx', xls: 'xlsx', pptx: 'pptx', csv: 'csv',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', md: 'text', txt: 'text', json: 'text',
  // Code, markup and tables open highlighted or rendered; the rest are originals the viewers browse (archives, databases, books, fonts, audio, disk images, OpenDocument).
  ...Object.fromEntries(['html', 'htm', 'tsv', 'py', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'sh', 'bash', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'rb', 'php', 'sql', 'css', 'yaml', 'yml', 'toml', 'xml', 'ini', 'log', 'cc', 'hpp'].map((e) => [e, 'text'])),
  ...Object.fromEntries(['zip', 'jar', 'tar', 'gz', 'tgz', 'dmg', 'sqlite', 'sqlite3', 'db', 'epub', 'woff', 'woff2', 'ttf', 'otf', 'mp3', 'm4a', 'wav', 'ogg', 'oga', 'flac', 'aac', 'odt', 'ods', 'odp'].map((e) => [e, 'other'])),
}
export const SUPPORTED = 'PDF, DOCX, XLSX, XLS, PPTX, CSV, PNG, JPEG, GIF, WEBP, MD, TXT, JSON, source code, archives, SQLite, EPUB, fonts, audio or OpenDocument'
export const ACCEPT = Object.keys(KINDS).map((e) => `.${e}`).join(',')

export const kindOfName = (name: string): UploadKind | undefined => KINDS[/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '']
export type Verdict = { ok: true; kind: UploadKind } | { ok: false; error: string }

export function checkUpload(f: { name: string }): Verdict {
  const kind = kindOfName(f.name)
  return kind ? { ok: true, kind } : { ok: false, error: `That file type isn't supported. Supported: ${SUPPORTED}.` }
}

export type ViewerKind = 'pdf' | 'sheet' | 'slides' | 'docx' | 'image' | 'text'
export const viewerFor = (kind: UploadKind | BotFile['kind']): ViewerKind =>
  kind === 'pdf' ? 'pdf' : kind === 'xlsx' || kind === 'csv' ? 'sheet' : kind === 'pptx' ? 'slides' : kind === 'docx' ? 'docx' : kind === 'image' ? 'image' : 'text'
/** Bot file kinds whose original lives in the blob store (read-only, own viewer). Text kinds keep the editable doc view. */
export const isBinaryFile = (kind: string): boolean => kind === 'pdf' || kind === 'docx' || kind === 'xlsx' || kind === 'pptx' || kind === 'image' || kind === 'other'
/** Meeting notes are markdown even when the row's kind was stored as text or other. A `.md` name opens in the app, not the binary viewer. */
export const markdownNotes = (kind: string | undefined, name: string): boolean => kind === 'md' || /\.md$/i.test(name)

export const isHtmlName = (name: string): boolean => /\.html?$/i.test(name)

/** File names come from disk or the model: no path, no control or bidi characters, at most 40 chars with the extension kept. */
export function displayName(name: string, max = 40): string {
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, '')
  if (base.length <= max) return base
  const ext = /\.[a-z0-9]{1,8}$/i.exec(base)?.[0] ?? ''
  return `${base.slice(0, max - ext.length - 1)}…${ext}`
}

export const fmtSize = (n: number): string => (n < 1024 ? `${n} B` : n < MB ? `${(n / 1024).toFixed(1)} KB` : `${(n / MB).toFixed(1)} MB`)
