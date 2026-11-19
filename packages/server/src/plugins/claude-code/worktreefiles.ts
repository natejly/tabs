import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { childEnv } from './term.js'

/** The Files view's reads, all confined to one session worktree. A path is a relative, `..`-free string; it is resolved with realpath and must stay inside the worktree's own realpath (a symlink out, or a path through one, is refused). `.git` and secret files/folders are never served. */
export class FileRefused extends Error { constructor(readonly status: 400 | 403 | 404 | 409, message: string) { super(message) } }

export const MAX_ENTRIES = 2000
export const MAX_PREVIEW = 256 * 1024
const NAME_SECRET = /(^|\/)\.env(\.(?!example|sample|template)[\w.-]+)?$|\.(pem|p12|pfx|key|keychain|keychain-db)$|(^|\/)(id_rsa|id_ed25519|id_ecdsa|\.netrc|\.npmrc|\.pgpass|credentials(\.json)?|server\.json)$/
const DIR_SECRET = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.password-store', '.boathouse', '.grokbot-clone'])
/** Folders under the home folder that hold credentials, and the server's data folder: nothing under them is served even by a link (policy.ts keeps the same list for tools). */
const HOME_SECRET = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.config/gh', '.config/glab-cli', '.config/tea', 'Library/Keychains', '.password-store', '.boathouse', '.grokbot-clone', '.cursor', '.codex', '.claude', '.config/opencode', '.local/share/opencode', '.gemini', '.t3']
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
const under = (p: string, d: string): boolean => p === d || p.startsWith(d + path.sep)

export interface Confine { root: string; dataRoot?: string }

/** Why this path (relative to the worktree, `/`-separated) is never served, or undefined. */
export function secretReason(rel: string): string | undefined {
  const segs = rel.split('/').filter(Boolean)
  if (segs.some((s) => s.toLowerCase() === '.git')) return 'The .git folder is not shown'
  if (segs.some((s) => DIR_SECRET.has(s))) return 'Hidden: a folder of secrets or credentials'
  if (NAME_SECRET.test(rel)) return 'Hidden: this looks like a secret or credential file'
  return undefined
}

export interface Resolved { abs: string; rel: string; root: string }
/** Resolve `rel` inside the worktree. Throws FileRefused (400 bad shape, 403 escapes or secret, 404 missing). */
export function resolveIn(c: Confine, rel: string): Resolved {
  if (typeof rel !== 'string' || rel.length > 1024 || rel.includes('\0')) throw new FileRefused(400, 'Bad path')
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) throw new FileRefused(400, 'Use a path inside the worktree')
  const clean = rel.split(/[\\/]/).filter((s) => s && s !== '.')
  if (clean.includes('..')) throw new FileRefused(400, 'Use a path inside the worktree')
  const root = (() => { try { return fs.realpathSync(c.root) } catch { throw new FileRefused(409, 'The working folder is gone') } })()
  const why = secretReason(clean.join('/'))
  if (why) throw new FileRefused(403, why)
  let abs: string
  try { abs = fs.realpathSync(path.join(root, ...clean)) } catch { throw new FileRefused(404, 'No such file') }
  if (!under(abs, root)) throw new FileRefused(403, 'That path leaves the worktree')
  const back = path.relative(root, abs).split(path.sep).join('/')
  const again = secretReason(back) // a link inside the worktree that points at .git or a secret
  if (again) throw new FileRefused(403, again)
  const secrets = [...HOME_SECRET.map((d) => path.join(os.homedir(), d)), ...(c.dataRoot ? [c.dataRoot] : [])].flatMap((d) => [d, real(d)])
  if (!under(abs, root) || (secrets.some((d) => under(abs, d)) && !secrets.some((d) => under(root, d)))) throw new FileRefused(403, 'Hidden: a folder of secrets or credentials')
  return { abs, rel: back, root }
}

export interface FileEntry { name: string; path: string; kind: 'dir' | 'file' | 'link'; size?: number; ignored?: boolean; /** A link that leaves the worktree, or a secret: listed, never opened. */ blocked?: boolean }

/** Paths git ignores, among `paths` (relative to cwd). Empty when this is not a repo or git fails: nothing is then hidden. */
export function ignoredAmong(cwd: string, paths: string[]): Promise<Set<string>> {
  return new Promise((resolve) => {
    if (!paths.length) return resolve(new Set())
    // -c: a worktree a Bot wrote into must not make git run its configured helpers.
    const p = spawn('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', cwd, 'check-ignore', '-z', '--stdin'], { env: { ...childEnv(), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } as NodeJS.ProcessEnv, stdio: ['pipe', 'pipe', 'ignore'] })
    let out = ''
    const done = (s: Set<string>) => { clearTimeout(t); resolve(s) }
    const t = setTimeout(() => { p.kill(); done(new Set()) }, 8000)
    p.stdout.on('data', (d) => { out += d })
    p.on('error', () => done(new Set()))
    p.on('close', () => done(new Set(out.split('\0').filter(Boolean))))
    p.stdin.on('error', () => {})
    p.stdin.end(paths.join('\0'))
  })
}

/** One folder of the worktree: folders first, then names. `.git` is never listed; ignored entries only with `showIgnored` (flagged). Capped at MAX_ENTRIES. */
export async function listDir(c: Confine, rel: string, showIgnored: boolean): Promise<{ path: string; entries: FileEntry[]; truncated: boolean }> {
  const at = resolveIn(c, rel)
  if (!fs.statSync(at.abs).isDirectory()) throw new FileRefused(400, 'Not a folder')
  const out: FileEntry[] = []
  for (const d of fs.readdirSync(at.abs, { withFileTypes: true })) {
    if (d.name.toLowerCase() === '.git') continue
    const childRel = at.rel ? `${at.rel}/${d.name}` : d.name
    if (DIR_SECRET.has(d.name)) continue // a secret folder is not listed at all
    const blockedByName = !!secretReason(childRel)
    let kind: FileEntry['kind'] = d.isDirectory() ? 'dir' : 'file'
    let blocked = blockedByName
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
  return { path: at.rel, entries: list.slice(0, MAX_ENTRIES), truncated: list.length > MAX_ENTRIES }
}

export interface Preview { path: string; size: number; binary: boolean; truncated: boolean; text: string }
/** A file's text, capped. Binary files return no text. Opened with O_NOFOLLOW on the resolved path and re-checked after the read, so a link swapped in meanwhile cannot leak a file from outside. */
export function readFile(c: Confine, rel: string): Preview {
  const at = resolveIn(c, rel)
  const st = fs.statSync(at.abs)
  if (!st.isFile()) throw new FileRefused(400, 'Not a file')
  const fd = fs.openSync(at.abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  try {
    const buf = Buffer.alloc(Math.min(st.size, MAX_PREVIEW))
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    resolveIn(c, rel) // still inside, still not a secret
    const head = buf.subarray(0, Math.min(n, 8000))
    if (head.includes(0)) return { path: at.rel, size: st.size, binary: true, truncated: false, text: '' }
    return { path: at.rel, size: st.size, binary: false, truncated: st.size > MAX_PREVIEW, text: buf.subarray(0, n).toString('utf8') }
  } finally { fs.closeSync(fd) }
}

export interface Script { name: string; command: string }
export interface Scripts { pm: 'pnpm' | 'npm' | 'yarn' | 'bun'; scripts: Script[] }
export const SCRIPT_NAME = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,79}$/
/** The worktree's package.json scripts (T3's project scripts), and the package manager its lockfile names. */
export function projectScripts(c: Confine): Scripts {
  const has = (f: string) => { try { return fs.statSync(resolveIn(c, f).abs).isFile() } catch { return false } }
  const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lock') || has('bun.lockb') ? 'bun' : 'npm'
  let scripts: Script[] = []
  try {
    const f = resolveIn(c, 'package.json').abs
    if (fs.statSync(f).size <= 1024 * 1024) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { scripts?: unknown }
      if (j.scripts && typeof j.scripts === 'object') scripts = Object.entries(j.scripts as Record<string, unknown>).filter(([k, v]) => SCRIPT_NAME.test(k) && typeof v === 'string').slice(0, 60).map(([name, v]) => ({ name, command: String(v).slice(0, 200) }))
    }
  } catch { /* no package.json, or not JSON: no scripts */ }
  return { pm, scripts }
}
