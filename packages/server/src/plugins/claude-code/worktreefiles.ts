import { HOME_SECRET_DIRS } from './secretpaths.js'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import { readEnv, repoExecPairs } from './git.js'

/** The Files view's reads, all confined to one session worktree. A path is a relative, `..`-free string; it is resolved with realpath and must stay inside the worktree's own realpath (a symlink out, or a path through one, is refused). `.git` and secret files/folders are never served. */
export class FileRefused extends Error { constructor(readonly status: 400 | 403 | 404 | 409 | 413, message: string) { super(message) } }

export const MAX_ENTRIES = 2000
export const MAX_PREVIEW = 256 * 1024
/** Matched on the folded name (see `fold`): lower case, NFKC. A case-insensitive disk (APFS) serves `.ENV` as `.env`. */
// The home-folder list is secretpaths.ts's HOME_SECRET_DIRS, the one policy.ts uses for tools (a superset of what this file once kept; a link into any of them is refused).
const NAME_SECRET = /(^|\/)\.env($|\.(?!(example|sample|template)$)[^/]*$)|\.env$|(^|\/)\.envrc$|\.(pem|p12|pfx|key|keychain|keychain-db)$|(^|\/)(id_rsa|id_ed25519|id_ecdsa|\.npmrc|\.pgpass|credentials(\.json)?|server\.json|secrets\.json|\.dev\.vars|\.git-credentials|\.pypirc)$|(^|\/)\.netrc(\.[^/]*)?$|\.tfvars(\.json)?$|(^|\/)service-account[^/]*\.json$|(^|\/)secrets\.ya?ml$|\.pem\.[^/]*$/
const DIR_SECRET = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.password-store', '.boathouse', '.grokbot-clone'])
const GH_DIR = /(^|\/)\.config\/(gh|glab-cli|tea)(\/|$)/
/** Case- and width-folded: `.ENV`, `.Env` and a long-s `.ſſh` all become what the disk treats them as. */
const fold = (n: string): string => n.normalize('NFKC').toUpperCase().toLowerCase()
const real = (p: string): string => { try { return fs.realpathSync.native(p) } catch { return p } }
const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)

export interface Confine { root: string; dataRoot?: string }

/** Why this path (relative to the worktree, `/`-separated) is never served, or undefined. */
export function secretReason(rel: string): string | undefined {
  const f = fold(rel)
  const segs = f.split('/').filter(Boolean)
  if (segs.includes('.git')) return 'The .git folder is not shown'
  if (segs.some((x) => DIR_SECRET.has(x)) || GH_DIR.test(f)) return 'Hidden: a folder of secrets or credentials'
  if (NAME_SECRET.test(f)) return 'Hidden: this looks like a secret or credential file'
  return undefined
}

export interface Resolved { abs: string; rel: string; root: string }
/** Resolve `rel` inside the worktree. Throws FileRefused (400 bad shape, 403 escapes or secret, 404 missing). */
export function resolveIn(c: Confine, rel: string): Resolved {
  if (typeof rel !== 'string' || rel.length > 1024 || rel.includes('\0')) throw new FileRefused(400, 'Bad path')
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) throw new FileRefused(400, 'Use a path inside the worktree')
  const clean = rel.split(/[\\/]/).filter((s) => s && s !== '.')
  if (clean.includes('..')) throw new FileRefused(400, 'Use a path inside the worktree')
  const root = (() => { try { return fs.realpathSync.native(c.root) } catch { throw new FileRefused(409, 'The working folder is gone') } })()
  const why = secretReason(clean.join('/'))
  if (why) throw new FileRefused(403, why)
  let abs: string
  try { abs = fs.realpathSync.native(path.join(root, ...clean)) } catch { throw new FileRefused(404, 'No such file') }
  if (!under(abs, root)) throw new FileRefused(403, 'That path leaves the worktree')
  const back = path.relative(root, abs).split(path.sep).join('/')
  const again = secretReason(back) // a link inside the worktree that points at .git or a secret
  if (again) throw new FileRefused(403, again)
  const secrets = [...HOME_SECRET_DIRS.map((d) => path.join(os.homedir(), d)), ...(c.dataRoot ? [c.dataRoot] : [])].flatMap((d) => [d, real(d)])
  if (!under(abs, root) || (secrets.some((d) => under(abs, d)) && !secrets.some((d) => under(root, d)))) throw new FileRefused(403, 'Hidden: a folder of secrets or credentials')
  return { abs, rel: back, root }
}

export interface FileEntry { name: string; path: string; kind: 'dir' | 'file' | 'link'; size?: number; ignored?: boolean; /** A link that leaves the worktree, or a secret: listed, never opened. */ blocked?: boolean }

/** Paths git ignores, among `paths` (relative to cwd). Empty when this is not a repo or git fails: nothing is then hidden. */
export function ignoredAmong(cwd: string, paths: string[]): Promise<Set<string>> {
  return new Promise((resolve) => {
    if (!paths.length) return resolve(new Set())
    // A worktree a Bot wrote into must not make git run its configured helpers: the repo's program settings are emptied (a listing that cannot be read hides nothing).
    repoExecPairs(cwd).then((pairs) => go(pairs), () => resolve(new Set()))
    const go = (pairs: [string, string][]) => {
    const p = spawn('git', ['-C', cwd, 'check-ignore', '-z', '--stdin'], { env: readEnv(pairs), stdio: ['pipe', 'pipe', 'ignore'] })
    let out = ''
    const done = (s: Set<string>) => { clearTimeout(t); resolve(s) }
    const t = setTimeout(() => { p.kill(); done(new Set()) }, 8000)
    p.stdout.on('data', (d) => { out += d })
    p.on('error', () => done(new Set()))
    p.on('close', () => done(new Set(out.split('\0').filter(Boolean))))
    p.stdin.on('error', () => {})
    p.stdin.end(paths.join('\0'))
    }
  })
}

/** One folder of the worktree: folders first, then names. `.git` and secret folders are never listed; ignored entries only with `showIgnored` (flagged). At most MAX_ENTRIES entries are read, before anything is stat-ed or sent to git, so a huge folder costs a bounded amount. */
export async function listDir(c: Confine, rel: string, showIgnored: boolean): Promise<{ path: string; entries: FileEntry[]; truncated: boolean }> {
  const at = resolveIn(c, rel)
  if (!fs.statSync(at.abs).isDirectory()) throw new FileRefused(400, 'Not a folder')
  const dirents: fs.Dirent[] = []
  let truncated = false
  const dir = fs.opendirSync(at.abs)
  try {
    for (let d = dir.readSync(); d; d = dir.readSync()) {
      if (d.name.toLowerCase() === '.git') continue
      if (!d.isFile() && secretReason(at.rel ? `${at.rel}/${d.name}` : d.name)) continue // a secret folder is not listed at all
      if (dirents.length >= MAX_ENTRIES) { truncated = true; break }
      dirents.push(d)
    }
  } finally { dir.closeSync() }
  const out: FileEntry[] = []
  for (const d of dirents) {
    const childRel = at.rel ? `${at.rel}/${d.name}` : d.name
    let kind: FileEntry['kind'] = d.isDirectory() ? 'dir' : 'file'
    let blocked = !!secretReason(childRel)
    let size: number | undefined
    if (d.isSymbolicLink()) {
      kind = 'link'
      try { resolveIn(c, childRel); const st = fs.statSync(path.join(at.abs, d.name)); kind = st.isDirectory() ? 'dir' : 'file'; size = st.isFile() ? st.size : undefined } catch { blocked = true }
    } else if (d.isFile()) { try { size = fs.statSync(path.join(at.abs, d.name)).size } catch { /* gone */ } }
    out.push({ name: d.name, path: childRel, kind, ...(size !== undefined ? { size } : {}), ...(blocked ? { blocked: true } : {}) })
  }
  const ignored = await ignoredAmong(at.root, out.map((e) => e.path))
  let list = out.map((e) => (ignored.has(e.path) ? { ...e, ignored: true } : e))
  if (!showIgnored) list = list.filter((e) => !e.ignored)
  list.sort((a, b) => (a.kind === 'dir' ? 0 : 1) - (b.kind === 'dir' ? 0 : 1) || a.name.localeCompare(b.name))
  return { path: at.rel, entries: list, truncated }
}

/** macOS (11+): the kernel refuses a symlink at ANY component of the path, atomically. The path given is already a realpath, so a link that appears in it after resolving (the swap race) fails the open itself. */
const O_NOFOLLOW_ANY = process.platform === 'darwin' ? 0x20000000 : 0

/** Test seam: run code between readFile's resolve and open (`beforeOpen`) or open and check (`afterOpen`), to prove a swap in that window is refused. */
export const seam: { beforeOpen?: () => void; afterOpen?: () => void } = {}

export interface Preview { path: string; size: number; binary: boolean; truncated: boolean; text: string; /** Present only when the whole file is here as text the editor can write back unchanged: the token a save must hand back (sha-256 of the bytes). */ version?: string; /** Last change on disk (ms); the viewer reloads an image when it moves. */ mtimeMs?: number; /** Set when the file is not UTF-8 and was decoded from this legacy charset; such a file is read-only. */ encoding?: string }
const sha = (b: Buffer): string => crypto.createHash('sha256').update(b).digest('hex')
const utf8Clean = (b: Buffer): boolean => !b.includes(0) && Buffer.from(b.toString('utf8'), 'utf8').equals(b)

/** Legacy charsets tried, in order of how rarely they decode other text by accident (single-byte ones decode anything, so they come last and are scored). */
const LEGACY = ['gbk', 'big5', 'euc-kr', 'shift_jis', 'koi8-r', 'windows-1251', 'windows-1252'] as const
/** Which charset a non-UTF-8 text is in: the first multi-byte one that decodes strictly (no invalid sequence), else the single-byte one with the most letters of its script. Null for clean UTF-8. */
export function detectEncoding(b: Buffer): string | null {
  if (utf8Clean(b)) return null
  for (const enc of LEGACY.slice(0, 4)) { try { new TextDecoder(enc, { fatal: true }).decode(b); return enc } catch { /* not this one */ } }
  const score = (enc: string, re: RegExp): number => { const t = new TextDecoder(enc).decode(b); return (t.match(re)?.length ?? 0) / Math.max(1, t.length) }
  const cyr = score('windows-1251', /[\u0430-\u044f\u0410-\u042f]/g), koi = score('koi8-r', /[\u0430-\u044f\u0410-\u042f]/g)
  if (cyr > 0.2 || koi > 0.2) return koi > cyr ? 'koi8-r' : 'windows-1251'
  return 'windows-1252'
}

/**
 * Opens a worktree file with O_NOFOLLOW on the resolved path, then compares the open descriptor (device and inode) with what the path resolves to again: a folder swapped for a link between
 * resolve and open opens a different inode and is refused. A file with several hard links (a second name for a file elsewhere) is refused outside node_modules, since its realpath says nothing about where the bytes are shared with.
 * The caller closes `fd`.
 */
function openChecked(c: Confine, rel: string, access: number): { fd: number; at: Resolved; size: number; mtimeMs: number } {
  const at = resolveIn(c, rel)
  const st = fs.statSync(at.abs)
  if (!st.isFile()) throw new FileRefused(400, 'Not a file')
  seam.beforeOpen?.()
  // O_NOFOLLOW_ANY alone: combined with O_NOFOLLOW the kernel stops enforcing it for the middle components (measured).
  const base = access | fs.constants.O_NONBLOCK
  const flags = base | fs.constants.O_NOFOLLOW
  let fd: number
  try { fd = fs.openSync(at.abs, O_NOFOLLOW_ANY ? base | O_NOFOLLOW_ANY : flags) } catch (e) {
    if (!O_NOFOLLOW_ANY || (e as NodeJS.ErrnoException).code !== 'EINVAL') throw (e as NodeJS.ErrnoException).code === 'ELOOP' ? new FileRefused(403, 'That path leaves the worktree') : e
    fd = fs.openSync(at.abs, flags) // a macOS without the flag: the checks below still apply
  }
  try {
    seam.afterOpen?.()
    const fst = fs.fstatSync(fd)
    const again = resolveIn(c, rel) // still inside, still not a secret
    const st2 = fs.statSync(again.abs)
    if (!fst.isFile() || fst.dev !== st.dev || fst.ino !== st.ino || fst.dev !== st2.dev || fst.ino !== st2.ino) throw new FileRefused(409, 'The file changed while it was being read')
    if (fst.nlink > 1 && !at.rel.split('/').includes('node_modules')) throw new FileRefused(403, 'Hidden: this file has more than one hard link')
    return { fd, at, size: fst.size, mtimeMs: Math.floor(fst.mtimeMs) }
  } catch (e) { fs.closeSync(fd); throw e }
}

/** A file's text, capped. Binary files return no text. */
export function readFile(c: Confine, rel: string): Preview {
  const { fd, at, size, mtimeMs } = openChecked(c, rel, fs.constants.O_RDONLY)
  try {
    const buf = Buffer.alloc(Math.min(size, MAX_PREVIEW))
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    const head = buf.subarray(0, Math.min(n, 8000))
    if (head.includes(0)) return { path: at.rel, size, binary: true, truncated: false, text: '', mtimeMs }
    const whole = buf.subarray(0, n)
    const enc = size <= MAX_PREVIEW ? detectEncoding(whole) : null // a cut file may end inside a character: only a whole file is judged
    if (enc) return { path: at.rel, size, binary: false, truncated: false, text: new TextDecoder(enc).decode(whole), mtimeMs, encoding: enc }
    return { path: at.rel, size, binary: false, truncated: size > MAX_PREVIEW, text: whole.toString('utf8'), mtimeMs, ...(size <= MAX_PREVIEW ? { version: sha(whole) } : {}) }
  } finally { fs.closeSync(fd) }
}

export const MAX_RANGE = 1024 * 1024
/** Previewable media by extension; anything else is not served raw. */
export const MEDIA_MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', gif: 'image/gif', apng: 'image/apng', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml',
  heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', m4a: 'audio/mp4', opus: 'audio/ogg', aiff: 'audio/aiff', weba: 'audio/webm',
}

/** Where to cut the first `n` bytes of a slice that is not the file's last, so no UTF-8 character is split. */
export function utf8End(buf: Buffer, n: number): number {
  let i = n - 1, k = 0
  while (i > 0 && k < 3 && (buf[i]! & 0xc0) === 0x80) { i--; k++ }
  const b = buf[i]!
  return (b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1) > n - i ? i : n
}

/** One slice of a text file from byte `offset`, at most `len` bytes (cap MAX_RANGE), never cut inside a UTF-8 character. `next` is the offset to ask for after it, or null at the end. For files over MAX_PREVIEW the viewer reads in slices. */
export function readRange(c: Confine, rel: string, offset: number, len = MAX_RANGE): { path: string; size: number; offset: number; next: number | null; binary: boolean; text: string } {
  const { fd, at, size } = openChecked(c, rel, fs.constants.O_RDONLY)
  try {
    const off = Math.max(0, Math.min(Math.floor(offset) || 0, size))
    const buf = Buffer.alloc(Math.min(Math.max(1, len), MAX_RANGE, size - off))
    const n = buf.length ? fs.readSync(fd, buf, 0, buf.length, off) : 0
    if (buf.subarray(0, Math.min(n, 8000)).includes(0)) return { path: at.rel, size, offset: off, next: null, binary: true, text: '' }
    const end = off + n < size ? utf8End(buf, n) : n
    return { path: at.rel, size, offset: off, next: off + end < size ? off + end : null, binary: false, text: buf.subarray(0, end).toString('utf8') }
  } finally { fs.closeSync(fd) }
}

/** HEIC and TIFF are not decoded by the browser engine: macOS's own `sips` makes a PNG of a copy of the bytes already read (never of the path, so the confinement checks above still hold). */
function toPng(bytes: Buffer, ext: string): Buffer {
  if (process.platform !== 'darwin') throw new FileRefused(400, 'This image format previews only on a Mac')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tabs-img-'))
  try {
    const src = path.join(dir, `in${ext.toLowerCase().replace(/[^.a-z]/g, '')}`), out = path.join(dir, 'out.png')
    fs.writeFileSync(src, bytes)
    try { execFileSync('/usr/bin/sips', ['-s', 'format', 'png', src, '--out', out], { timeout: 15_000, stdio: 'ignore' }) } catch { throw new FileRefused(400, 'Could not decode this image') }
    return fs.readFileSync(out)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

const rawMime = (rel: string, anyType: boolean): string => {
  const mime = MEDIA_MIME[path.extname(rel).slice(1).toLowerCase()] ?? (anyType ? 'application/octet-stream' : undefined) // anyType: a download of any file the tree may read
  if (!mime) throw new FileRefused(400, 'No preview for this kind of file')
  return mime
}
const CONVERTED = new Set(['image/heic', 'image/heif', 'image/tiff'])
/**
 * An image, video or audio file (by extension), or any file as a download, for a response body. Streamed from the checked descriptor, so there is no size limit and memory stays
 * at one chunk; only the picture formats the app cannot draw are read whole, to convert them.
 */
export function streamRaw(c: Confine, rel: string, anyType = false): { body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer>; mime: string; size: number } {
  const mime = rawMime(rel, anyType)
  if (!anyType && CONVERTED.has(mime)) { const r = readRaw(c, rel); return { body: new Uint8Array(r.bytes), mime: r.mime, size: r.bytes.length } }
  const { fd, size } = openChecked(c, rel, fs.constants.O_RDONLY)
  return { body: Readable.toWeb(fs.createReadStream('', { fd, autoClose: true })) as ReadableStream<Uint8Array>, mime, size }
}

/** The bytes of an image, video or audio file (by extension), whole in memory, with its content type. Responses use `streamRaw`. */
export function readRaw(c: Confine, rel: string, anyType = false): { bytes: Buffer; mime: string } {
  const mime = rawMime(rel, anyType)
  const { fd, size } = openChecked(c, rel, fs.constants.O_RDONLY)
  try {
    const bytes = Buffer.alloc(size)
    fs.readSync(fd, bytes, 0, size, 0)
    if (!anyType && (mime === 'image/heic' || mime === 'image/heif' || mime === 'image/tiff')) return { bytes: toPng(bytes, path.extname(rel)), mime: 'image/png' }
    return { bytes, mime }
  } finally { fs.closeSync(fd) }
}

/**
 * Saves the owner's edit of an existing text file (never creates one). `version` is the token readFile gave when the file was opened: if the bytes on disk hash differently now (the agent, a formatter or the owner's
 * editor changed it), nothing is written and the answer is 409. The same containment as readFile applies (resolved, O_NOFOLLOW, inode checked, no secrets, no .git, no multi-link file); a file over
 * MAX_PREVIEW or one that is not clean UTF-8 is refused, so a save can never cut or re-encode what it did not show. The write is in place (mode, owner and inode stay), the new bytes first and the cut after, so a crash never leaves the file empty.
 * ponytail: the check and the write are two syscalls apart; an agent write landing in between wins the race. A lock file would not stop it either, since the agent does not take one.
 */
export function writeFile(c: Confine, rel: string, text: string, version: string): { path: string; size: number; version: string } {
  const out = Buffer.from(text, 'utf8')
  if (text.includes('\0')) throw new FileRefused(400, 'Not a text file')
  if (out.length > MAX_PREVIEW) throw new FileRefused(413, `Too large to save here (over ${MAX_PREVIEW / 1024} KB). Edit it in your editor.`)
  const { fd, at, size } = openChecked(c, rel, fs.constants.O_RDWR)
  try {
    if (size > MAX_PREVIEW) throw new FileRefused(413, `Too large to edit here (over ${MAX_PREVIEW / 1024} KB). Edit it in your editor.`)
    const cur = Buffer.alloc(size)
    const n = fs.readSync(fd, cur, 0, size, 0)
    const now = cur.subarray(0, n)
    if (!utf8Clean(now)) throw new FileRefused(400, 'Not a text file')
    if (sha(now) !== version) throw new FileRefused(409, 'The file changed on disk since you opened it (the session may have edited it). Nothing was saved. Reload the file, then make your change again.')
    fs.writeSync(fd, out, 0, out.length, 0)
    fs.ftruncateSync(fd, out.length)
    fs.fsyncSync(fd)
    return { path: at.rel, size: out.length, version: sha(out) }
  } finally { fs.closeSync(fd) }
}

export interface Script { name: string; command: string; /** `pre<name>` and `post<name>` run around it by npm and yarn. */ pre?: string; post?: string }
export type Pm = 'pnpm' | 'npm' | 'yarn' | 'bun'
export const SCRIPT_NAME = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,79}$/
const SCRIPT_BODY = 2000
/** Files a package manager reads before it runs anything: a changed one is code the agent chose. */
export const PM_FILES = ['package.json', '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnpmfile.cjs', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json', 'npm-shrinkwrap.json', 'bun.lock', 'bun.lockb', 'pnpm-workspace.yaml']

/** The worktree's package.json scripts (T3's project scripts) with their pre/post hooks, and the package manager its lockfile names. */
export function projectScripts(c: Confine): { pm: Pm; scripts: Script[] } {
  const has = (f: string) => { try { return fs.statSync(resolveIn(c, f).abs).isFile() } catch { return false } }
  const pm: Pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm'
  let scripts: Script[] = []
  try {
    const f = resolveIn(c, 'package.json').abs
    if (fs.statSync(f).size <= 1024 * 1024) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { scripts?: unknown }
      if (j.scripts && typeof j.scripts === 'object') {
        const all = j.scripts as Record<string, unknown>
        const body = (k: string): string | undefined => (typeof all[k] === 'string' ? String(all[k]).slice(0, SCRIPT_BODY) : undefined)
        scripts = Object.keys(all).filter((k) => SCRIPT_NAME.test(k) && typeof all[k] === 'string').slice(0, 60).map((name) => ({ name, command: body(name)!, ...(body(`pre${name}`) ? { pre: body(`pre${name}`) } : {}), ...(body(`post${name}`) ? { post: body(`post${name}`) } : {}) }))
      }
    }
  } catch { /* no package.json, or not JSON: no scripts */ }
  return { pm, scripts }
}

/** Only absolute PATH entries: a relative one (`.`, `node_modules/.bin`, a literal `~/x`) resolves against the worktree the agent controls. */
export const absolutePath = (p: string | undefined): string[] => (p ?? '').split(path.delimiter).filter((d) => d && path.isAbsolute(d))
const SAFE_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']

/** The package manager as an absolute path outside the worktree (its real target is checked too). Throws FileRefused(409) when it is not found, or when it resolves inside the worktree. */
export function resolvePm(pm: Pm, root: string, envPath: string | undefined = process.env.PATH): string {
  const realRoot = real(root)
  for (const d of [...new Set([...absolutePath(envPath), ...SAFE_DIRS])]) {
    const f = path.join(d, pm)
    try {
      fs.accessSync(f, fs.constants.X_OK)
      if (!fs.statSync(f).isFile()) continue
      const r = fs.realpathSync.native(f)
      if (under(r, realRoot) || under(f, realRoot)) throw new FileRefused(409, `${pm} resolves to a file inside the worktree (${f}). Tabs will not run it.`)
      return f // the PATH entry itself (a version manager's shim may rely on its own name); r, its real target, was checked to lie outside the worktree
    } catch (e) { if (e instanceof FileRefused) throw e }
  }
  throw new FileRefused(409, `${pm} is not installed where Tabs can find it.`)
}

/** Run read-only git in the worktree, hardened like ignoredAmong. null on any failure. */
function gitRead(cwd: string, args: string[]): Promise<string | null> {
  return repoExecPairs(cwd).then((pairs) => new Promise((resolve) => {
    const p = spawn('git', ['-C', cwd, ...args], { env: readEnv(pairs), stdio: ['ignore', 'pipe', 'ignore'] })
    let out = ''
    const t = setTimeout(() => { p.kill(); resolve(null) }, 8000)
    p.stdout.on('data', (d) => { out += d })
    p.on('error', () => { clearTimeout(t); resolve(null) })
    p.on('close', (code) => { clearTimeout(t); resolve(code === 0 ? out.trim() : null) })
  }), () => null)
}

/** Which of PM_FILES exist in the worktree but are new or different from the session's base commit. `known` is false when the base cannot be read (then nothing is claimed). */
export async function changedPmFiles(c: Confine, base: string | undefined): Promise<{ known: boolean; changed: string[] }> {
  if (!base || !/^(?!-)[\w./-]+$/.test(base)) return { known: false, changed: [] }
  const root = (() => { try { return fs.realpathSync.native(c.root) } catch { return undefined } })()
  if (!root || (await gitRead(root, ['rev-parse', '--verify', '-q', `${base}^{commit}`])) === null) return { known: false, changed: [] }
  const changed: string[] = []
  for (const f of PM_FILES) {
    let st: fs.Stats
    try { st = fs.lstatSync(path.join(root, f)) } catch { continue }
    const was = await gitRead(root, ['rev-parse', '--verify', '-q', `${base}:${f}`])
    const now = st.isSymbolicLink() ? 'symlink' : await gitRead(root, ['hash-object', '--no-filters', '--', f])
    if (was === null || now !== was) changed.push(f)
  }
  return { known: true, changed }
}
