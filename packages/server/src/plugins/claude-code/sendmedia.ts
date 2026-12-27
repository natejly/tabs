import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODE_PAGE_BYTES, type CodeMediaKind, type CodeMediaRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { freeBytes } from '../../uploads/blobs.js'
import { cleanName } from '../../uploads/detect.js'
import { readAt, saveOpen } from '../../uploads/filestream.js'
import { HttpError } from '../../util.js'
import { embedImages, plain } from '../canvas/htmlrender.js'
import { errResult, type McpResult, type McpTool } from '../claude-plan/mcphost.js'
import { announceMedia } from './codenotify.js'
import { real } from './realpath.js'
import { liveRec } from './runner.js'
import { SECRET, secretRoots, under } from './secretpaths.js'
import { addEvent, sessions, type Rec } from './store.js'
import { secretReason } from './worktreefiles.js'

/**
 * `send_to_owner`: the coding agent deliberately shows the owner a file (a screenshot, a chart, a recording, a PDF) as a chat message in the session's tab. Served by the same loopback
 * `boathouse` host as the browser and orchestration tools (browsermcp.ts). Nothing here trusts the model: a path must resolve (symlinks followed) to a regular file inside the session's
 * folder or its own temp folder, never a secret; what the file IS comes from its bytes, never its name; the bytes are copied into the session's media folder so a later edit changes nothing
 * that was sent. The owner's tab reads them only through an authenticated route (routes.claude.ts) that serves a fixed type with `nosniff`.
 */
export const SEND_TOOL = 'send_to_owner'
export const SEND_PREFIX = 'mcp__boathouse__'
export const SEND_NAME = `${SEND_PREFIX}${SEND_TOOL}`

const MB = 1024 * 1024
/**
 * The most of each kind the chat shows; a bigger one is sent as a plain download, of any size (Settings -> Coding -> `mediaMaxMb`, when set, is the most of every kind instead, and what is over it is refused).
 * `whole`: up to this a file is read and vetted at once, a bigger one by its first bytes and then a piece at a time. `sessionBytes`: what one session may always send; more while it is under a tenth of the free disk. Test seam.
 */
export const LIMITS = { image: 20 * MB, video: 200 * MB, audio: 50 * MB, pdf: 50 * MB, text: 5 * MB, file: Infinity, whole: 64 * MB, perCall: 10, perSession: 1000, sessionBytes: 500 * MB, caption: 2000 }
const ownerMax = (ctx: Ctx): number | undefined => {
  const v = Number(ctx.settings.pluginSetting('claude-code', 'mediaMaxMb'))
  return Number.isFinite(v) && v > 0 ? Math.min(v, 2000) * MB : undefined
}
const limitFor = (ctx: Ctx, kind: CodeMediaKind): number => ownerMax(ctx) ?? LIMITS[kind]
const pageLimit = (ctx: Ctx): number => Math.min(ownerMax(ctx) ?? CODE_PAGE_BYTES, CODE_PAGE_BYTES)
const spent = 'This session has already sent as much as it may'
const mayKeep = (ctx: Ctx, had: { n: number; bytes: number }, more: number): boolean => had.n < LIMITS.perSession && had.bytes + more <= Math.max(LIMITS.sessionBytes, freeBytes(ctx.cfg.dataRoot) / 10)
/** Off in Settings -> Coding: the tool refuses and says so. */
export const sendEnabled = (ctx: Ctx): boolean => ctx.settings.pluginSetting('claude-code', 'sendMedia') !== false

export class Refused extends Error {}

// ---- where a file may live ----
/** The session's own temp folder: somewhere to write a screenshot outside the checkout. */
export const tempOf = (sid: string): string => path.join(os.tmpdir(), `boathouse-share-${sid.replace(/[^\w-]/g, '_')}`)
export const ensureTemp = (sid: string): void => { try { fs.mkdirSync(tempOf(sid), { recursive: true, mode: 0o700 }) } catch { /* the tool then says the folder is missing */ } }
/** Where `request_secret` writes (secrettool.ts): inside the temp folder, so a shell can read it, but never shareable. */
export const SECRETS_DIR = 'secrets'
/** Where a session's agent may take a file from: its folder first (relative paths start there), then its temp folder. */
const rootsOf = (rec: Pick<Rec, 'id' | 'cwd'>): string[] => [rec.cwd, tempOf(rec.id)].filter((r) => fs.existsSync(r))
export const dropTemp = (sid: string): void => void fs.rmSync(tempOf(sid), { recursive: true, force: true })

/**
 * The real path of a file the agent may share, or a Refused with a reason the model can act on. `roots` are the folders it may live under (checked after symlinks are resolved,
 * so a link that leaves them is refused, and a link inside them that stays is fine).
 */
export function resolveShare(raw: unknown, roots: string[], dataRoot?: string): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 1024 || raw.includes('\0')) throw new Refused('Give each file as a path string')
  const base = roots[0]
  if (!base) throw new Refused('This session has no folder to share from')
  const abs = path.resolve(base, raw)
  let rp: string
  try { rp = fs.realpathSync.native(abs) } catch { throw new Refused('No such file') }
  const rr = roots.map((r) => real(r))
  const root = rr.find((r) => under(rp, r))
  if (!root) throw new Refused("Outside the session: share a file from your working folder or your session's temp folder (send_to_owner names it)")
  const lo = (x: string): string => x.toLowerCase()
  if (SECRET.test(abs) || SECRET.test(rp) || SECRET.test(lo(abs)) || SECRET.test(lo(rp))) throw new Refused('Refused: this looks like a secret or credential file')
  const rel = (x: string): string => path.relative(root, x).split(path.sep).join('/')
  const why = secretReason(rel(rp)) ?? (under(abs, root) ? secretReason(rel(abs)) : undefined)
  if (why) throw new Refused(`Refused: ${why.replace(/^Hidden: /, '')}`)
  // A secret folder is refused wherever the file lives, unless the session itself lives in it (a checkout inside one is the owner's choice).
  const sec = secretRoots({ dataRoot })
  if (sec.some((d) => under(lo(rp), lo(d))) && !sec.some((d) => under(lo(root), lo(d)))) throw new Refused('Refused: a folder of secrets or credentials')
  const st = fs.statSync(rp)
  if (!st.isFile()) throw new Refused('Not a regular file')
  // The owner's typed secrets (request_secret) are never shared: not by path, not by a hard link to the same file from another folder.
  for (const r of rr) {
    if (!path.basename(r).startsWith('boathouse-share-')) continue
    const sd = path.join(r, SECRETS_DIR)
    if (under(lo(rp), lo(sd))) throw new Refused('Refused: a secret the owner typed')
    let names: string[] = []
    try { names = fs.readdirSync(sd) } catch { /* none */ }
    if (names.some((n) => { try { const x = fs.lstatSync(path.join(sd, n)); return x.ino === st.ino && x.dev === st.dev } catch { return false } })) throw new Refused('Refused: a secret the owner typed')
  }
  return rp
}

// ---- what a file is ----
const EXT_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', pdf: 'application/pdf', txt: 'text/plain', md: 'text/plain', csv: 'text/plain', json: 'text/plain', bin: 'application/octet-stream' }
/** The type a stored file is served as (by its server-made extension, never anything the agent named). */
export const mimeOfExt = (ext: string): string | undefined => EXT_MIME[ext]
export const NAME = /^[0-9a-f]{16}\.(png|jpg|gif|webp|svg|mp4|webm|mov|m4a|mp3|wav|ogg|flac|pdf|txt|md|csv|json|bin)$/
const kindOfExt = (ext: string): CodeMediaKind => { const m = EXT_MIME[ext]!; return ext === 'bin' ? 'file' : m.startsWith('image/') ? 'image' : m.startsWith('video/') ? 'video' : m.startsWith('audio/') ? 'audio' : ext === 'pdf' ? 'pdf' : 'text' }
export const kindOfName = (name: string): CodeMediaKind | undefined => (NAME.test(name) ? kindOfExt(name.split('.').pop()!) : undefined)

const ascii = (b: Buffer, from: number, to: number): string => b.toString('latin1', from, to)
// `[^<>]`: a raw `<` is not legal inside a tag, and scanning past one takes minutes on a file of unclosed tags.
const RISKY_SVG = /<\s*script|<\s*foreignObject|<\s*iframe|<\s*embed|<\s*object|\bon[a-z]+\s*=|javascript:|data:text\/html|<!ENTITY|<\s*(use|image|a|link|style)\b[^<>]*(xlink:)?href\s*=\s*["']\s*(?!#)(?:[a-z][a-z0-9+.-]*:|\/\/)/i
/** What the bytes are. Throws Refused for what is never sent (programs, SVG with active content, key material). `hint` is the file's extension: it only breaks ties between formats that share bytes. */
export function classify(b: Buffer, hint: string): { ext: string; kind: CodeMediaKind; mime: string } {
  if (!b.length) throw new Refused('The file is empty')
  const as = (ext: string) => ({ ext, kind: kindOfExt(ext), mime: EXT_MIME[ext]! })
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return as('png')
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return as('jpg')
  if (/^GIF8[79]a/.test(ascii(b, 0, 6))) return as('gif')
  if (ascii(b, 0, 4) === 'RIFF' && b.length > 12) { const t = ascii(b, 8, 12); if (t === 'WEBP') return as('webp'); if (t === 'WAVE') return as('wav'); return as('bin') }
  if (ascii(b, 0, 5) === '%PDF-') return as('pdf')
  if (ascii(b, 4, 8) === 'ftyp') { const brand = ascii(b, 8, 12); return as(brand === 'qt  ' ? 'mov' : brand === 'M4A ' || hint === 'm4a' ? 'm4a' : 'mp4') }
  if (b.readUInt32BE(0) === 0x1a45dfa3) return as(ascii(b, 0, 64).includes('webm') ? 'webm' : 'bin')
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0)) return as('mp3')
  if (ascii(b, 0, 4) === 'OggS') return as('ogg')
  if (ascii(b, 0, 4) === 'fLaC') return as('flac')
  if (ascii(b, 0, 4) === '\x7fELF' || ascii(b, 0, 2) === 'MZ' || [0xcafebabe, 0xfeedface, 0xfeedfacf, 0xcffaedfe, 0xcefaedfe].includes(b.length >= 4 ? b.readUInt32BE(0) : 0)) throw new Refused('Programs are not sent')
  if (ascii(b, 0, 2) === 'PK' || ascii(b, 0, 2) === '\x1f\x8b' || ascii(b, 0, 6) === '7z\xbc\xaf\x27\x1c') return as('bin') // an archive: a download, never opened
  let t: string | undefined
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { /* binary */ }
  if (t === undefined || /[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(t.slice(0, 65536))) return as('bin')
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(t)) throw new Refused('Refused: this holds private key material')
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(t.slice(0, 2048)) || (hint === 'svg' && /<svg[\s>]/i.test(t))) {
    if (RISKY_SVG.test(t)) throw new Refused('Refused: the SVG has scripts, event handlers or links to outside content. Export it as PNG instead.')
    return as('svg')
  }
  return as(hint === 'md' ? 'md' : hint === 'csv' ? 'csv' : hint === 'json' ? 'json' : 'txt')
}

// ---- the store ----
const dir = (ctx: Ctx, sid: string): string => path.join(ctx.cfg.dataRoot, 'claude-code', 'media', sid.replace(/[^\w-]/g, '_'))
export const dropMedia = (ctx: Ctx, sid: string): void => void fs.rmSync(dir(ctx, sid), { recursive: true, force: true })
/** A stored file's bytes and fixed type, or undefined. Never follows a link. */
export function readMedia(ctx: Ctx, sid: string, name: string): { path: string; mime: string; size: number; kind: CodeMediaKind } | undefined {
  if (!NAME.test(name)) return undefined
  const f = path.join(dir(ctx, sid), name)
  const st = fs.lstatSync(f, { throwIfNoEntry: false })
  if (!st?.isFile()) return undefined
  return { path: f, mime: EXT_MIME[name.split('.').pop()!]!, size: st.size, kind: kindOfExt(name.split('.').pop()!) }
}
const usage = (ctx: Ctx, sid: string): { n: number; bytes: number } => {
  let n = 0, bytes = 0
  try { for (const f of fs.readdirSync(dir(ctx, sid))) { n++; bytes += fs.statSync(path.join(dir(ctx, sid), f)).size } } catch { /* none yet */ }
  return { n, bytes }
}

const tooLarge = (size: number, most: number, why = 'the most allowed'): Refused => new Refused(`Too large (${(size / MB).toFixed(1)} MB; ${why} is ${Math.round(most / MB)} MB)`)
/** The (already resolved) file, opened: never a link put there since. Close `fd`. */
function openShare(rp: string): { fd: number; size: number } {
  const fd = fs.openSync(rp, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  try {
    const st = fs.fstatSync(fd), at = fs.lstatSync(rp)
    if (!st.isFile() || at.isSymbolicLink() || at.ino !== st.ino || at.dev !== st.dev) throw new Refused('The file changed while it was read')
    return { fd, size: st.size }
  } catch (e) { fs.closeSync(fd); throw e }
}
/** Read it once, whole; never more than `most` is read. */
function readCapped(rp: string, most: number): Buffer {
  const { fd, size } = openShare(rp)
  try {
    if (size > most) throw tooLarge(size, most)
    const b = Buffer.alloc(size)
    let n = 0
    while (n < b.length) { const r = fs.readSync(fd, b, n, b.length - n, n); if (!r) break; n += r }
    return b.subarray(0, n)
  } finally { fs.closeSync(fd) }
}

const KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/
/** Copy the file into the session's media folder `d` under a server-made name, and say what it is. What the chat does not show (too big for its kind, or too big to vet whole) is a plain download, which nothing ever renders. */
async function copyIn(ctx: Ctx, rp: string, d: string, had: { n: number; bytes: number }): Promise<Pick<CodeMediaRef, 'id' | 'kind' | 'mime' | 'size'>> {
  const f = openShare(rp)
  try {
    const most = ownerMax(ctx), whole = f.size <= LIMITS.whole
    if (most !== undefined && f.size > most) throw tooLarge(f.size, most, "the owner's limit in Settings")
    let c = classify(await readAt(f.fd, 0, whole ? f.size : 65_536), path.extname(rp).slice(1).toLowerCase())
    const text = !whole && (c.kind === 'text' || c.kind === 'file' || c.ext === 'svg') // may be text: only its start was looked at
    if (text || f.size > limitFor(ctx, c.kind)) c = { ext: 'bin', kind: 'file', mime: EXT_MIME.bin! }
    if (!mayKeep(ctx, had, f.size)) throw new Refused(spent)
    fs.mkdirSync(d, { recursive: true, mode: 0o700 })
    const id = `${crypto.randomBytes(8).toString('hex')}.${c.ext}`
    let tail = ''
    const see = (b: Buffer): void => { const s = tail + b.toString('latin1'); if (KEY.test(s)) throw new Refused('Refused: this holds private key material'); tail = s.slice(-64) }
    const size = await saveOpen(f, path.join(d, id), { mode: 0o600, replace: false, ...(text ? { see } : {}) })
    return { id, kind: c.kind, mime: c.mime, size }
  } finally { fs.closeSync(f.fd) }
}

export interface Share { ok: CodeMediaRef[]; failed: { path: string; reason: string }[] }
/** Check, classify and copy each file. One bad path never stops the others. */
export async function shareFiles(ctx: Ctx, rec: Pick<Rec, 'id' | 'cwd'>, files: unknown): Promise<Share> {
  const out: Share = { ok: [], failed: [] }
  const list = Array.isArray(files) ? files : typeof files === 'string' ? [files] : []
  if (!list.length) throw new Refused('"files" must be a list of file paths')
  if (list.length > LIMITS.perCall) throw new Refused(`At most ${LIMITS.perCall} files per call`)
  const roots = rootsOf(rec)
  const d = dir(ctx, rec.id)
  for (const raw of list) {
    const label = typeof raw === 'string' ? raw.slice(0, 200) : '?'
    try {
      const rp = resolveShare(raw, roots, ctx.cfg.dataRoot)
      out.ok.push({ ...(await copyIn(ctx, rp, d, usage(ctx, rec.id))), name: cleanName(path.basename(rp)).slice(0, 120) })
    } catch (e) { out.failed.push({ path: label, reason: e instanceof Refused || e instanceof HttpError ? e.message : e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'No such file' : 'Could not be read' }) }
  }
  return out
}

/** The words a page shows, for find in thread: no tags, scripts or styles, capped. A match aid, not a sanitizer: it is only ever compared and never drawn. */
export function pageText(html: string, cap = 8000): string {
  return html.slice(0, 500_000).replace(/<(script|style|template|noscript)\b[^<>]*>[\s\S]*?(<\/\1\s*>|$)/gi, ' ').replace(/<!--[\s\S]*?(-->|$)/g, ' ').replace(/<[^<>]*>/g, ' ')
    .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" })[e]!).replace(/\s+/g, ' ').trim().slice(0, cap)
}

/** A page may name this many different files, found or not: each one is a look on disk. */
const PAGE_FILES = 100
/**
 * The pictures a page names (src, srcset, url(...): embedImages) put inside it as data:, since its frame can fetch nothing. The rules are send_to_owner's: a real picture in the session's folder or its
 * temp folder, never a secret, never past a link that leaves them. A name that is not embedded stays as written and is in `note`, for the agent; one that only a script puts together is not seen.
 */
export function embedPictures(ctx: Ctx, rec: Pick<Rec, 'id' | 'cwd' | 'remote'>, html: string): { html: string; note: string } {
  type Picture = { mime: string; bytes: Buffer }
  const roots = rootsOf(rec), seen = new Map<string, Picture>(), why = new Map<string, string>()
  let room = pageLimit(ctx) - Buffer.byteLength(html)
  const full = `No room: a page and its pictures may be ${Math.round(pageLimit(ctx) / MB)} MB together`
  const read = (raw: string): Picture => {
    if (rec.remote) throw new Refused('This session runs on another computer')
    if (seen.size + why.size >= PAGE_FILES) throw new Refused(`At most ${PAGE_FILES} files in a page`)
    const rp = resolveShare(raw, roots, ctx.cfg.dataRoot)
    if (fs.statSync(rp).size > room) throw new Refused(full) // before it is read
    const bytes = readCapped(rp, room), c = classify(bytes, path.extname(rp).slice(1).toLowerCase())
    if (c.kind !== 'image') throw new Refused('Not a picture')
    return { mime: c.mime, bytes }
  }
  const r = embedImages(html, (raw) => {
    if (why.has(raw)) return undefined
    try {
      const pic = seen.get(raw) ?? read(raw)
      const cost = Math.ceil(pic.bytes.length / 3) * 4 + 40 // as data:, once per place that shows it
      if (cost > room) throw new Refused(full)
      room -= cost; seen.set(raw, pic)
      return pic
    } catch (e) { why.set(raw, e instanceof Refused ? e.message : 'Could not be read'); return undefined }
  })
  const left = r.missing.map((m) => `${m.slice(0, 120)}: ${why.get(m) ?? 'Too large'}`)
  return { html: r.html, note: [...(r.embedded ? [`${r.embedded} picture${r.embedded === 1 ? '' : 's'} embedded.`] : []), ...(left.length ? [`Not embedded, so not shown:`, ...left.slice(0, 10), ...(left.length > 10 ? [`and ${left.length - 10} more`] : [])] : [])].join('\n') }
}

/** Keep an HTML page the agent wrote (html_render). Stored as `.txt`: the server never serves it as HTML, only the desktop's sandbox runs it. */
export function storePage(ctx: Ctx, rec: Pick<Rec, 'id'>, title: unknown, html: string): CodeMediaRef {
  const b = Buffer.from(html, 'utf8')
  if (KEY.test(html)) throw new Refused('Refused: this holds private key material')
  if (b.length > pageLimit(ctx)) throw new Refused('The page is too large')
  if (!mayKeep(ctx, usage(ctx, rec.id), b.length)) throw new Refused(spent)
  const d = dir(ctx, rec.id)
  fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  const id = `${crypto.randomBytes(8).toString('hex')}.txt`
  fs.writeFileSync(path.join(d, id), b, { mode: 0o600, flag: 'wx' })
  const words = pageText(plain(html)) // a picture's data would use up what is read
  const base = (typeof title === 'string' ? title : '').replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').replace(/^[\s.-]+/, '').trim().slice(0, 80)
  return { id, name: `${base || 'page'}.html`, kind: 'text', mime: 'text/plain', size: b.length, page: true, ...(words ? { text: words } : {}) }
}

/** A picture an engine made itself (Codex image generation): from its bytes, or from the file it saved inside `roots`. Images only, under the same caps as a sent file. */
export function keepImage(ctx: Ctx, rec: Pick<Rec, 'id'>, src: { bytes?: Buffer; file?: string; roots: string[] }): CodeMediaRef | undefined {
  if (!sendEnabled(ctx)) return undefined
  try {
    const rp = src.bytes ? undefined : resolveShare(src.file, src.roots.filter((r) => fs.existsSync(r)), ctx.cfg.dataRoot)
    const b = src.bytes ?? readCapped(rp!, limitFor(ctx, 'image'))
    const c = classify(b, '')
    if (c.kind !== 'image' || b.length > limitFor(ctx, 'image') || !mayKeep(ctx, usage(ctx, rec.id), b.length)) return undefined
    const d = dir(ctx, rec.id)
    fs.mkdirSync(d, { recursive: true, mode: 0o700 })
    const id = `${crypto.randomBytes(8).toString('hex')}.${c.ext}`
    fs.writeFileSync(path.join(d, id), b, { mode: 0o600, flag: 'wx' })
    return { id, name: rp ? cleanName(path.basename(rp)).slice(0, 120) : `image.${c.ext}`, kind: c.kind, mime: c.mime, size: b.length }
  } catch { return undefined }
}

/** "2 images", "a video", "3 files": the owner's one-line notice. */
export function summarize(items: Pick<CodeMediaRef, 'kind' | 'page'>[]): string {
  if (items.length && items.every((i) => i.page)) return items.length === 1 ? 'a page' : `${items.length} pages`
  const WORD: Record<CodeMediaKind, [string, string]> = { image: ['an image', 'images'], video: ['a video', 'videos'], audio: ['an audio clip', 'audio clips'], pdf: ['a PDF', 'PDFs'], text: ['a text file', 'text files'], file: ['a file', 'files'] }
  const by = new Map<CodeMediaKind, number>()
  for (const i of items) by.set(i.kind, (by.get(i.kind) ?? 0) + 1)
  const parts = [...by].map(([k, n]) => (n === 1 ? WORD[k][0] : `${n} ${WORD[k][1]}`))
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? 'a file')
}

// ---- the tool ----
export const mediaTool = (sid: string): McpTool => ({
  name: SEND_TOOL,
  description: "Show the owner files in their chat: a screenshot of a result, a chart, a generated image, a recording, a PDF or any other artifact worth seeing. Use it when seeing the file beats describing it, and not for every file you touch (no source code, logs or intermediate output; say those in words). " +
    `Each path must be a file in your working folder or in ${tempOf(sid)} (write screenshots there if you have no better place). Never secrets, .env files or anything outside; those are refused. The file is copied at the moment you send it. ` +
    'Images (png, jpg, gif, webp, svg without scripts), video (mp4, webm, mov), audio, PDF, text, markdown, csv and json are shown or offered inline; any other file is a download. Add a short caption saying what the owner is looking at.',
  inputSchema: { type: 'object', required: ['files'], additionalProperties: false, properties: { files: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: LIMITS.perCall, description: 'Paths of the files to send' }, caption: { type: 'string', description: 'One or two sentences on what these are' } } },
})

const sender = (ctx: Ctx, sid: string): Rec | McpResult => {
  const rec = liveRec(ctx, sid) ?? sessions(ctx).get(sid)
  if (!rec) return errResult('This session has ended.')
  if (rec.remote) return errResult('Sessions on another computer cannot send files yet.')
  if (!sendEnabled(ctx)) return errResult('The owner turned off sending files in Settings -> Coding.')
  return rec
}
function post(ctx: Ctx, rec: Rec, items: CodeMediaRef[], raw: unknown): void {
  const caption = typeof raw === 'string' ? raw.replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '').trim().slice(0, LIMITS.caption) : ''
  addEvent(ctx, rec.id, { kind: 'media', items, ...(caption ? { caption } : {}) })
  announceMedia(ctx, rec, summarize(items))
}

/** html_render: the page shows live in the session's transcript, with the pictures it names inside it. */
export function callPage(ctx: Ctx, sid: string, args: { html: string; title?: unknown; caption?: unknown }): McpResult & { page?: CodeMediaRef } {
  const rec = sender(ctx, sid)
  if ('content' in rec) return rec
  try {
    const { html, note } = embedPictures(ctx, rec, args.html)
    const page = storePage(ctx, rec, args.title, html)
    post(ctx, rec, [page], args.caption)
    return { content: [{ type: 'text', text: ['The page is now shown to the owner in this session.', note].filter(Boolean).join('\n') }], page }
  } catch (e) { return errResult(e instanceof Refused ? e.message : 'Could not show that page') }
}

/** The call as the host receives it. Not an approval: sending the owner a file reads nothing new (the model could print it), so the engine's permission flow lets it through (prompts.ask) and the checks above are the decision. */
export async function callMedia(ctx: Ctx, sid: string, args: Record<string, unknown>): Promise<McpResult> {
  const rec = sender(ctx, sid)
  if ('content' in rec) return rec
  try {
    const s = await shareFiles(ctx, rec, args.files)
    if (s.ok.length) post(ctx, rec, s.ok, args.caption)
    const lines = [...(s.ok.length ? [`Sent ${summarize(s.ok)} to the owner.`] : []), ...s.failed.map((f) => `Not sent: ${f.path}: ${f.reason}`)]
    return s.ok.length ? { content: [{ type: 'text', text: lines.join('\n') }] } : errResult(lines.join('\n'))
  } catch (e) { return errResult(e instanceof Refused ? e.message : 'Could not send those files') }
}
