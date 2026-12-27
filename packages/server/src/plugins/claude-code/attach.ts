import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CODE_ATTACH_LIMITS as L, type CodeAttachKind, type CodeAttachmentRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { imageSize } from '../../image.js'
import { HttpError } from '../../util.js'
import { cleanName } from '../../uploads/detect.js'
import { assertRoom, blobSize, readBlob } from '../../uploads/blobs.js'
import { attachments as chatAttachments } from '../files/attach.js'
import { indexedFiles } from './searchindex.js'
import { secretReason } from './worktreefiles.js'
import { fitImage } from './imagefit.js'
import { dropHandOuts, handOut } from './handout.js'

/**
 * Files a coding session's composer attaches, and the worktree files an @mention reads. Everything here is a trust boundary: a file is what its BYTES say (never its name or
 * the client's content type), it lives under the data root (never in the worktree, where the worker can write), and a path an @mention names never leaves the worktree.
 */
export interface Meta extends CodeAttachmentRef { sessionId: string; createdAt: number; sentAt?: number; by: 'owner' | 'phone' | 'bot-chat' }
export interface Loaded { meta: Meta; bytes: Buffer; /** Where the agent reads a `file` (handout.ts). */ at?: string }

// ---- what a file is ----
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex')
const known = (b: Buffer): string | undefined => // any binary format we know by its first bytes: a file that starts like one must be a whole, valid one
  b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'png' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpeg' : b.toString('latin1', 0, 4) === 'GIF8' ? 'gif'
  : b.toString('latin1', 0, 4) === 'RIFF' ? 'riff' : b.toString('latin1', 0, 5) === '%PDF-' ? 'pdf' : b.toString('latin1', 0, 2) === 'PK' ? 'zip' : b.toString('latin1', 0, 4) === '\x7fELF' ? 'elf' : b.toString('latin1', 0, 2) === 'MZ' ? 'exe'
  : [0xcafebabe, 0xfeedface, 0xfeedfacf, 0xcffaedfe, 0xcefaedfe].includes(b.length >= 4 ? b.readUInt32BE(0) : 0) ? 'macho' : undefined
const trimEnd = (b: Buffer, ws: readonly number[]): number => { let n = b.length; while (n > 0 && ws.includes(b[n - 1]!)) n--; return n }
const BAD = 'That file looks damaged or mixes two formats, so it was not attached.'

/** The kind and media type from the bytes. Pictures and PDFs are checked end to end: trailing bytes after one (a polyglot) are refused. Anything else is text, or a `file` that goes by path. Throws an owner-readable HttpError. */
const FILE = { kind: 'file', mime: 'application/octet-stream', ext: 'bin' } as const
export function sniff(b: Buffer): { kind: CodeAttachKind; mime: string; ext: string } {
  if (!b.length) throw new HttpError(400, 'That file is empty.')
  const k = known(b)
  if (k === 'png') { if (b.length >= 20 && b.subarray(b.length - 12).equals(PNG_END)) return { kind: 'image', mime: 'image/png', ext: 'png' }; throw new HttpError(400, BAD) }
  if (k === 'jpeg') { const n = trimEnd(b, [0]); if (n > 4 && b[n - 2] === 0xff && b[n - 1] === 0xd9 && b.length - n <= 16) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' }; throw new HttpError(400, BAD) }
  if (k === 'gif') { const h = b.toString('latin1', 0, 6); if ((h === 'GIF87a' || h === 'GIF89a') && b[b.length - 1] === 0x3b) return { kind: 'image', mime: 'image/gif', ext: 'gif' }; throw new HttpError(400, BAD) }
  if (k === 'riff' && b.toString('latin1', 8, 12) === 'WEBP') { if (b.readUInt32LE(4) + 8 === b.length) return { kind: 'image', mime: 'image/webp', ext: 'webp' }; throw new HttpError(400, BAD) }
  if (k === 'pdf') { const n = trimEnd(b, [0x0a, 0x0d, 0x20, 0x00]); if (n >= 5 && b.toString('latin1', n - 5, n) === '%%EOF' && b.length - n <= 16) return { kind: b.length > L.pdfBytes ? 'file' : 'pdf', mime: 'application/pdf', ext: 'pdf' }; throw new HttpError(400, BAD) }
  if (k || b.length > L.textBytes) return FILE
  let t: string
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { return FILE }
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(t)) return FILE
  return { kind: 'text', mime: 'text/plain', ext: 'txt' }
}

// ---- the store ----
const ID = /^[0-9a-f]{32}$/
const SID = /^[\w-]{1,80}$/
const root = (ctx: Ctx): string => path.join(ctx.cfg.dataRoot, 'code-attachments')
export const dirOf = (ctx: Ctx, sid: string): string => { if (!SID.test(sid)) throw new HttpError(400, 'Bad session id'); return path.join(root(ctx), sid) }
const mine = (ctx: Ctx, sid: string): string => { // the folder, created private; a link planted in its place is refused
  const d = dirOf(ctx, sid)
  fs.mkdirSync(root(ctx), { recursive: true, mode: 0o700 })
  const st = fs.lstatSync(d, { throwIfNoEntry: false })
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new HttpError(409, 'The attachment folder is not safe to use.')
  if (!st) fs.mkdirSync(d, { mode: 0o700 })
  return d
}
export const listMeta = (ctx: Ctx, sid: string): Meta[] => {
  const d = dirOf(ctx, sid)
  const out: Meta[] = []
  for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) {
    if (!f.endsWith('.json')) continue
    try { const m = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')) as Meta; if (ID.test(m.id)) out.push(m) } catch { /* a half-written sidecar: ignored */ }
  }
  return out
}
const refOf = ({ id, name, kind, mime, size }: Meta): CodeAttachmentRef => ({ id, name, kind, mime, size })

/** Reads at most `max` bytes of a request body; the stream is cancelled the moment it is over, so a 2 GB upload costs nothing. */
export async function readCapped(body: ReadableStream<Uint8Array> | null, declared: number | undefined, max: number): Promise<Buffer> {
  const over = new HttpError(413, `That file is over the ${Math.round(max / 1024 / 1024)} MB limit.`)
  if (declared !== undefined && Number.isFinite(declared) && declared > max) { void body?.cancel().catch(() => {}); throw over }
  if (!body) throw new HttpError(400, 'No file in the request.')
  const rd = body.getReader(), parts: Buffer[] = []
  let n = 0
  for (;;) {
    const { done, value } = await rd.read()
    if (done) break
    n += value.byteLength
    if (n > max) { void rd.cancel().catch(() => {}); throw over }
    parts.push(Buffer.from(value))
  }
  return Buffer.concat(parts, n)
}

/** Checks the caps, then writes `<id>.bin` (exclusive create, no links followed, owner-only) and its sidecar. */
export function store(ctx: Ctx, sid: string, name: string, bytes: Buffer, by: Meta['by']): Meta {
  if (bytes.length > L.fileBytes) throw new HttpError(413, `That file is over the ${L.fileBytes / 1024 / 1024} MB limit.`)
  const t = sniff(bytes)
  if (t.kind === 'image') { // the API refuses these and a refused picture stays in the history: the upload route shrinks them first, so one that is still over is refused here
    const d = imageSize(bytes) ?? (bytes.toString('latin1', 0, 3) === 'GIF' ? { w: bytes.readUInt16LE(6), h: bytes.readUInt16LE(8) } : undefined)
    if (bytes.length > L.imageBytes || (d && Math.max(d.w, d.h) > L.imagePx)) throw new HttpError(413, 'That picture is too large to send. Shrink it first.')
  }
  if (t.kind === 'file') { // only the owner hands over a file of any kind, and never one that is named like a secret
    if (by === 'bot-chat') throw new HttpError(400, "That kind of file can't be attached. Pictures (PNG, JPEG, GIF, WebP), PDFs and text files can.")
    if (isSecretPath(cleanName(name))) throw new HttpError(403, `"${cleanName(name)}" looks like a secret file, so it is never attached.`)
  }
  assertRoom(ctx.cfg.dataRoot, bytes.length) // a nearly full disk is the one reason besides the caps
  sweep(ctx)
  if (totalBytes(ctx) + bytes.length > L.globalBytes) throw new HttpError(413, 'Attachment storage is full. Delete old sessions to free space.')
  // Synchronous from here to the write, so the per-session caps below cannot be raced by a second upload.
  const have = listMeta(ctx, sid)
  if (have.length >= L.perSession) throw new HttpError(413, `A session takes at most ${L.perSession} attachments.`)
  if (have.reduce((n, m) => n + m.size, 0) + bytes.length > L.sessionBytes) throw new HttpError(413, `A session takes at most ${L.sessionBytes / 1024 / 1024} MB of attachments.`)
  const id = crypto.randomBytes(16).toString('hex')
  const d = mine(ctx, sid)
  const fd = fs.openSync(path.join(d, `${id}.bin`), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600)
  try { fs.writeSync(fd, bytes) } finally { fs.closeSync(fd) }
  // The shown name keeps the extension the BYTES earn: `cat.png.html` that is really a PNG shows as `cat.png.html`, but is only ever served as image/png.
  const meta: Meta = { id, sessionId: sid, name: cleanName(name), kind: t.kind, mime: t.mime, size: bytes.length, createdAt: Date.now(), by }
  fs.writeFileSync(path.join(d, `${id}.json`), JSON.stringify(meta), { mode: 0o600, flag: 'wx' })
  return meta
}

/** One stored file, re-checked on every read: a plain file, one link only (a hardlink to something else is refused), inside the session's folder, still the type it was stored as. */
export function load(ctx: Ctx, sid: string, id: string): Loaded {
  if (!ID.test(id)) throw new HttpError(404, 'No such attachment')
  const d = dirOf(ctx, sid)
  const bin = path.join(d, `${id}.bin`)
  const st = fs.lstatSync(bin, { throwIfNoEntry: false })
  if (!st) throw new HttpError(404, 'No such attachment')
  if (!st.isFile() || st.nlink !== 1 || fs.realpathSync(bin) !== path.join(fs.realpathSync(d), `${id}.bin`)) throw new HttpError(409, 'That attachment is not a plain file any more, so it was not used.')
  if (st.size > L.fileBytes) throw new HttpError(409, 'That attachment is larger than it was stored.')
  const meta = listMeta(ctx, sid).find((m) => m.id === id)
  if (!meta) throw new HttpError(404, 'No such attachment')
  const bytes = fs.readFileSync(bin)
  if (sniff(bytes).mime !== meta.mime) throw new HttpError(409, 'That attachment changed on disk, so it was not used.')
  return { meta, bytes }
}
/** Bytes of every stored attachment of every session (the global cap). */
const totalBytes = (ctx: Ctx): number => {
  let n = 0
  for (const d of fs.existsSync(root(ctx)) ? fs.readdirSync(root(ctx)) : []) for (const f of fs.existsSync(path.join(root(ctx), d)) && fs.statSync(path.join(root(ctx), d)).isDirectory() ? fs.readdirSync(path.join(root(ctx), d)) : []) if (f.endsWith('.bin')) { try { n += fs.lstatSync(path.join(root(ctx), d, f)).size } catch { /* gone */ } }
  return n
}
let swept = 0
/** An attachment nobody sent within a day goes (a pasted picture that was never used). At most once a minute. */
export function sweep(ctx: Ctx, now = Date.now()): void {
  if (now - swept < 60_000) return
  swept = now
  for (const d of fs.existsSync(root(ctx)) ? fs.readdirSync(root(ctx)) : []) {
    if (!SID.test(d)) continue
    for (const m of listMeta(ctx, d)) if (!m.sentAt && now - m.createdAt > L.unsentMs) for (const e of ['bin', 'json']) fs.rmSync(path.join(root(ctx), d, `${m.id}.${e}`), { force: true })
  }
}
/** Test seam: forget the once-a-minute throttle. */
export const resetSweep = (): void => void (swept = 0)
export const markSent = (ctx: Ctx, items: Loaded[]): void => {
  for (const { meta } of items) { try { fs.writeFileSync(path.join(dirOf(ctx, meta.sessionId), `${meta.id}.json`), JSON.stringify({ ...meta, sentAt: Date.now() }), { mode: 0o600 }) } catch { /* the message is already on its way */ } }
}
/** Removes an attachment that was never sent. */
export function remove(ctx: Ctx, sid: string, id: string): void {
  const l = load(ctx, sid, id)
  if (l.meta.sentAt) throw new HttpError(409, 'That file was already sent; it stays so the transcript can show it.')
  for (const e of ['bin', 'json']) fs.rmSync(path.join(dirOf(ctx, sid), `${id}.${e}`), { force: true })
}
/** A start page's files are uploaded under a client-made stage id before the session exists. */
export const STAGE = /^st-[0-9a-f]{16,32}$/
/** Move staged files into the session that was just created, keeping their ids (the first message already names them) and marking them sent. */
export function adopt(ctx: Ctx, stage: string, sid: string, items: readonly Loaded[]): void {
  const from = dirOf(ctx, stage), to = mine(ctx, sid)
  for (const { meta } of items) {
    fs.renameSync(path.join(from, `${meta.id}.bin`), path.join(to, `${meta.id}.bin`))
    fs.writeFileSync(path.join(to, `${meta.id}.json`), JSON.stringify({ ...meta, sessionId: sid, sentAt: Date.now() }), { mode: 0o600, flag: 'wx' })
    fs.rmSync(path.join(from, `${meta.id}.json`), { force: true })
  }
}
export const dropAll = (ctx: Ctx, sid: string): void => { fs.rmSync(dirOf(ctx, sid), { recursive: true, force: true }); dropHandOuts(sid) }

const tooMuch = (): HttpError => new HttpError(413, `One message takes at most ${L.messageFileBytes / 1024 / 1024} MB of files.`)
/**
 * Attachment ids a message names, resolved. An id is either a file attached to THIS session (by the owner or a phone) or one of the calling Bot's own chat uploads, which is copied in
 * (and checked again as it is). Never a path. A chat upload that came from the web (`source`) is untrusted page content and is not passed on.
 */
export async function resolve(ctx: Ctx, sid: string, ids: readonly string[], botId?: string): Promise<Loaded[]> {
  if (new Set(ids).size > L.perMessage) throw new HttpError(400, `A message takes at most ${L.perMessage} attachments.`)
  const out: Loaded[] = []
  let total = 0, inline = 0 // `inline` rides in the message itself; a `file` goes by path
  const count = (n: number, kind: CodeAttachKind | undefined): void => { total += n; if (kind !== 'file') inline += n }
  const pre = new Map<string, Buffer | undefined>() // chat uploads are read once, and the message's size is checked before anything is copied into the session
  for (const id of new Set(ids)) {
    if (ID.test(id) && fs.existsSync(path.join(dirOf(ctx, sid), `${id}.json`))) { const m = listMeta(ctx, sid).find((x) => x.id === id); count(m?.size ?? 0, m?.kind); continue }
    const a = botId ? chatAttachments(ctx).get(id) : undefined
    if (!a || a.agentId !== botId || a.source) throw new HttpError(404, `No attachment ${id.slice(0, 40)} to send: use an id the owner attached to this session, or one of your own chat uploads.`)
    if ((a.blobId ? blobSize(ctx.cfg.dataRoot, a.blobId) ?? 0 : 0) > L.messageFileBytes) throw tooMuch() // a chat upload may be any size: before it is read
    let b = a.blobId ? readBlob(ctx.cfg.dataRoot, a.blobId) : Buffer.from(a.text ?? '', 'utf8')
    if (!b) throw new HttpError(404, 'That upload is gone.')
    const kind = (() => { try { return sniff(b).kind } catch { return undefined } })()
    if (kind === 'image') b = await fitImage(b) // chat pictures only had to fit the chat's 5 MB: shrink to what a message takes, as an upload would
    pre.set(id, b); count(b.length, kind)
  }
  if (total > L.messageFileBytes) throw tooMuch()
  if (inline > L.messageBytes) throw new HttpError(413, `One message takes at most ${L.messageBytes / 1024 / 1024} MB of attachments.`)
  for (const id of new Set(ids)) {
    if (ID.test(id) && fs.existsSync(path.join(dirOf(ctx, sid), `${id}.json`))) { out.push(load(ctx, sid, id)); continue }
    const bytes = pre.get(id)!
    const meta = store(ctx, sid, chatAttachments(ctx).get(id)!.name, bytes, 'bot-chat')
    out.push({ meta, bytes })
  }
  for (const i of out) if (i.meta.kind === 'file') i.at = handOut(sid, i.meta.id, i.meta.name, i.bytes)
  return out
}

// ---- @file ----
/** Secret-looking paths, never listed and never read, matched case-insensitively (`.ENV` is `.env`). Any `.git` or credential folder anywhere in the path counts. */
const SECRET = [
  /(^|\/)\.env([./_-].*)?$/i, /(^|\/)\.envrc$/i, /\.(pem|key|p12|pfx|p8|keystore|jks|kdbx|ppk|asc|gpg|secret|secrets|tfvars|tfstate)(\.[\w-]+)?$/i, /(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|\.netrc|_netrc|\.npmrc|\.yarnrc\.yml|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|\.dockercfg|\.vault_pass|\.vault-token|kubeconfig|master\.key)([./_-].*)?$/i,
  /(^|\/)(credentials?|secrets?|service[-_]?account[^/]*|client_secret[^/]*|firebase-adminsdk[^/]*|tokens?|auth[-_]?tokens?)(\.[a-z0-9]+)?$/i, /(^|\/)\.(git|ssh|aws|gnupg|kube|docker|boathouse|grokbot-clone|terraform|git-crypt)(\/|$)/i, /(^|\/)secrets?\//i,
]
/** One secret-name test for the picker and the reader. Folded to NFKC first, so a fullwidth `．env` is `.env`. Also everything the Files view hides (worktreefiles.ts), so the two filters can only disagree toward hiding more. */
export const isSecretPath = (rel: string): boolean => { const p = rel.normalize('NFKC').replace(/\\/g, '/'); return SECRET.some((r) => r.test(p)) || secretReason(p) !== undefined }

/** The worktree's tracked and new files (never ignored by git or `.ignore`), minus secrets, from the watched per-worktree index (searchindex.ts). `fresh` re-reads. */
export const allFiles = (cwd: string, fresh = false): Promise<{ files: string[]; set: Set<string>; back: string[] }> => indexedFiles(cwd, fresh, isSecretPath)
/** Worktree files for the picker: every word of `q` anywhere in the path, basename hits first. */
export async function listFiles(cwd: string, q: string, limit = 30): Promise<string[]> {
  return rankFiles((await allFiles(cwd)).files, q, limit)
}
/** The picker's match and order, for a list from any computer. */
export function rankFiles(files: string[], q: string, limit = 30): string[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const hit = files.filter((f) => { const l = f.toLowerCase(); return words.every((w) => l.includes(w)) })
  const base = (f: string): number => (words.length && words.every((w) => path.basename(f).toLowerCase().includes(w)) ? 0 : 1)
  return hit.sort((a, b) => base(a) - base(b) || a.length - b.length || a.localeCompare(b)).slice(0, limit)
}

/** macOS refuses a symlink anywhere in the path with this flag (as #1073's file reads do); elsewhere O_NOFOLLOW covers the last part. */
const NOFOLLOW = process.platform === 'darwin' ? 0x20000000 : fs.constants.O_NOFOLLOW

/**
 * A worktree file for the message. Only a file the picker could list (tracked or new, not ignored) is read; the path is checked (relative, no `..`, resolves inside the worktree,
 * not secret by either name), then opened refusing links and judged on the OPEN file (plain file, one link, size), so a swap between the checks and the open reads nothing.
 */
export async function readFileRef(cwd: string, rel: string): Promise<{ path: string; text: string; cut: boolean }> {
  if (typeof rel !== 'string' || !rel || rel.length > 500 || rel.includes('\0') || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) throw new HttpError(400, `"${String(rel).slice(0, 80)}" is not a path inside the working folder.`)
  if (isSecretPath(rel)) throw new HttpError(403, `"${rel}" looks like a secret file, so it is never attached.`)
  let realRoot: string, real: string
  try { realRoot = fs.realpathSync(cwd); real = fs.realpathSync(path.join(realRoot, rel)) } catch { throw new HttpError(404, `"${rel}" is not in the working folder.`) }
  const inside = path.relative(realRoot, real)
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new HttpError(400, `"${rel}" is not inside the working folder.`)
  if (isSecretPath(inside)) throw new HttpError(403, `"${rel}" looks like a secret file, so it is never attached.`)
  const norm = path.normalize(rel)
  if (!(await allFiles(cwd)).set.has(norm) && !(await allFiles(cwd, true)).set.has(norm)) throw new HttpError(403, `"${rel}" is ignored by git, so it is not offered or attached.`)
  let fd: number
  const changed = () => new HttpError(403, `"${rel}" is a link or changed while it was read, so it was not attached.`)
  try { fd = fs.openSync(real, fs.constants.O_RDONLY | NOFOLLOW) } catch { throw changed() }
  try {
    if (process.platform === 'linux' && fs.readlinkSync(`/proc/self/fd/${fd}`) !== real) throw changed() // no such flag here: the kernel's own name for the open file shows a swapped folder
    const st = fs.fstatSync(fd)
    if (!st.isFile()) throw new HttpError(400, `"${rel}" is not a file.`)
    if (st.nlink !== 1) throw new HttpError(403, `"${rel}" has more than one hard link, so it is not attached.`) // a hardlink can point at a file outside the folder
    const buf = Buffer.alloc(Math.min(st.size, L.fileRefBytes))
    fs.readSync(fd, buf, 0, buf.length, 0)
    if (buf.subarray(0, 8192).includes(0)) throw new HttpError(400, `"${rel}" is not a text file. Attach it instead.`)
    return { path: inside, text: buf.toString('utf8'), cut: st.size > L.fileRefBytes }
  } finally { fs.closeSync(fd) }
}
