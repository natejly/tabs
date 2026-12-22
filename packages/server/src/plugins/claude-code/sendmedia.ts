import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeMediaKind, CodeMediaRef } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { cleanName } from '../../uploads/detect.js'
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
const CAPTION_MAX = 2000
/** No limit on size or count unless the owner sets one (Settings -> Coding -> `mediaMaxMb`, per file). */
const limitOf = (ctx: Ctx): number => {
  const v = Number(ctx.settings.pluginSetting('claude-code', 'mediaMaxMb'))
  return Number.isFinite(v) && v > 0 ? v * MB : Infinity
}
/** Up to this a file is read whole and classified by all of its bytes; a bigger one is classified by its head and copied in chunks, so memory stays flat whatever the size. A seam so a test can lower it. */
export const share = { wholeBytes: 64 * MB }
/** Off in Settings -> Coding: the tool refuses and says so. */
export const sendEnabled = (ctx: Ctx): boolean => ctx.settings.pluginSetting('claude-code', 'sendMedia') !== false

export class Refused extends Error {}

// ---- where a file may live ----
/** The session's own temp folder: somewhere to write a screenshot outside the checkout. */
export const tempOf = (sid: string): string => path.join(os.tmpdir(), `boathouse-share-${sid.replace(/[^\w-]/g, '_')}`)
export const ensureTemp = (sid: string): void => { try { fs.mkdirSync(tempOf(sid), { recursive: true, mode: 0o700 }) } catch { /* the tool then says the folder is missing */ } }
/** Where `request_secret` writes (secrettool.ts): inside the temp folder, so a shell can read it, but never shareable. */
export const SECRETS_DIR = 'secrets'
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
  if (!root) throw new Refused("Outside the session: share a file from your working folder or your session's temp folder (named in this tool's description)")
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
const RISKY_SVG = /<\s*script|<\s*foreignObject|<\s*iframe|<\s*embed|<\s*object|\bon[a-z]+\s*=|javascript:|data:text\/html|<!ENTITY|<\s*(use|image|a|link|style)\b[^>]*(xlink:)?href\s*=\s*["']\s*(?!#)(?:[a-z][a-z0-9+.-]*:|\/\/)/i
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

const KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/
const readAt = (fd: number, b: Buffer, pos: number): number => { let n = 0; while (n < b.length) { const r = fs.readSync(fd, b, n, b.length - n, pos + n); if (!r) break; n += r } return n }
/**
 * Copy the (already resolved) file into the session's media folder under a server-made name, and say what it is. Read once through one descriptor, never through a link.
 * Up to `share.wholeBytes` the whole file is classified. A bigger one is classified by its first 64 KiB: media and archives keep their kind, and anything that reads as text
 * (which cannot be vetted whole without holding it) is scanned for key material chunk by chunk and offered as a download.
 */
function copyIn(ctx: Ctx, rp: string, hint: string, d: string): { id: string; kind: CodeMediaKind; mime: string; size: number } {
  const fd = fs.openSync(rp, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  try {
    const st = fs.fstatSync(fd), at = fs.lstatSync(rp)
    if (!st.isFile() || at.isSymbolicLink() || at.ino !== st.ino || at.dev !== st.dev) throw new Refused('The file changed while it was read')
    const most = limitOf(ctx)
    if (st.size > most) throw new Refused(`Too large (${(st.size / MB).toFixed(1)} MB; the owner's limit in Settings is ${Math.round(most / MB)} MB)`)
    const whole = st.size <= share.wholeBytes
    const head = Buffer.alloc(whole ? st.size : 65_536)
    const first = head.subarray(0, readAt(fd, head, 0))
    let c = classify(first, hint)
    const texty = !whole && (c.kind === 'text' || c.kind === 'file' || c.ext === 'svg') // not a known media type by its first bytes
    if (texty) c = { ext: 'bin', kind: 'file', mime: EXT_MIME.bin! }
    fs.mkdirSync(d, { recursive: true, mode: 0o700 })
    const id = `${crypto.randomBytes(8).toString('hex')}.${c.ext}`
    const to = path.join(d, id)
    const out = fs.openSync(to, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600)
    let size = 0
    try {
      if (whole) { fs.writeSync(out, first); size = first.length }
      else {
        const b = Buffer.alloc(4 * MB)
        let tail = ''
        for (;;) {
          const n = readAt(fd, b, size)
          if (!n) break
          if (texty) { const s = tail + b.toString('latin1', 0, n); if (KEY.test(s)) throw new Refused('Refused: this holds private key material'); tail = s.slice(-64) }
          fs.writeSync(out, b, 0, n)
          size += n
        }
      }
    } catch (e) { fs.closeSync(out); fs.rmSync(to, { force: true }); throw e }
    fs.closeSync(out)
    return { id, kind: c.kind, mime: c.mime, size }
  } finally { fs.closeSync(fd) }
}

export interface Share { ok: CodeMediaRef[]; failed: { path: string; reason: string }[] }
/** Check, classify and copy each file. One bad path never stops the others. */
export function shareFiles(ctx: Ctx, rec: Pick<Rec, 'id' | 'cwd'>, files: unknown): Share {
  const out: Share = { ok: [], failed: [] }
  const list = Array.isArray(files) ? files : typeof files === 'string' ? [files] : []
  if (!list.length) throw new Refused('"files" must be a list of file paths')
  const roots = [rec.cwd, tempOf(rec.id)].filter((r) => fs.existsSync(r))
  const d = dir(ctx, rec.id)
  for (const raw of list) {
    const label = typeof raw === 'string' ? raw.slice(0, 200) : '?'
    try {
      const rp = resolveShare(raw, roots, ctx.cfg.dataRoot)
      const hint = path.extname(rp).slice(1).toLowerCase()
      const c = copyIn(ctx, rp, hint, d)
      out.ok.push({ id: c.id, name: cleanName(path.basename(rp)).slice(0, 120), kind: c.kind, mime: c.mime, size: c.size })
    } catch (e) { out.failed.push({ path: label, reason: e instanceof Refused ? e.message : e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'No such file' : 'Could not be read' }) }
  }
  return out
}

/** "2 images", "a video", "3 files": the owner's one-line notice. */
export function summarize(items: Pick<CodeMediaRef, 'kind'>[]): string {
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
  inputSchema: { type: 'object', required: ['files'], additionalProperties: false, properties: { files: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Paths of the files to send' }, caption: { type: 'string', description: 'One or two sentences on what these are' } } },
})

/** The call as the host receives it. Not an approval: sending the owner a file reads nothing new (the model could print it), so the engine's permission flow lets it through (prompts.ask) and the checks above are the decision. */
export function callMedia(ctx: Ctx, sid: string, args: Record<string, unknown>): McpResult {
  const rec = liveRec(ctx, sid) ?? sessions(ctx).get(sid)
  if (!rec) return errResult('This session has ended.')
  if (rec.remote) return errResult('Sessions on another computer cannot send files yet.')
  if (!sendEnabled(ctx)) return errResult('The owner turned off sending files in Settings -> Coding.')
  try {
    const s = shareFiles(ctx, rec, args.files)
    const caption = typeof args.caption === 'string' ? args.caption.replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '').trim().slice(0, CAPTION_MAX) : ''
    if (s.ok.length) {
      addEvent(ctx, sid, { kind: 'media', items: s.ok, ...(caption ? { caption } : {}) })
      announceMedia(ctx, rec, summarize(s.ok))
    }
    const lines = [...(s.ok.length ? [`Sent ${summarize(s.ok)} to the owner.`] : []), ...s.failed.map((f) => `Not sent: ${f.path}: ${f.reason}`)]
    return s.ok.length ? { content: [{ type: 'text', text: lines.join('\n') }] } : errResult(lines.join('\n'))
  } catch (e) { return errResult(e instanceof Refused ? e.message : 'Could not send those files') }
}
