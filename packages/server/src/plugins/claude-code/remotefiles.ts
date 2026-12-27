import { CODE_ATTACH_LIMITS as L } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { isSecretPath, rankFiles } from './attach.js'
import { argvOf, noExec, type GitRun } from './git.js'
import { isServerMachine, remoteExec, shq } from './machines.js'
import type { Rec } from './store.js'
import { FileRefused, MAX_ENTRIES, MAX_PREVIEW, MAX_RANGE, secretReason, utf8End, type FileEntry, type Preview } from './worktreefiles.js'

/** The session's folder is on a paired computer, not the server's disk (a daemon on the server's own machine counts as the server). */
export const onOtherComputer = (ctx: Ctx, s: { remote?: boolean; machineId?: string }): boolean => !!s.remote && !!s.machineId && !isServerMachine(ctx, s.machineId)

/** Git in `cwd` on that computer through its daemon (its own permission check applies). A nonzero exit throws with `code` and `stdout`, as execFile does (git diff --no-index exits 1 when files differ). The argv goes through `argvOf` (a diff gets --no-ext-diff: the pinned empty `diff.external` would otherwise make git try to run a program named "" and return no patch; a repo's own external diff or textconv never runs there either). ponytail: no GIT_ATTR_SOURCE hardening and a 15 s cap per call; the daemon's policy is the gate. */
export const remoteGit = (ctx: Ctx, machineId: string, cwd: string): GitRun => async (args) => {
  const r = await remoteExec(ctx, machineId, ['git', ...noExec(true), ...argvOf(args)].map(shq).join(' '), cwd)
  if (r.exitCode) throw Object.assign(new Error(`git ${args[0]} exited ${r.exitCode}`), { code: r.exitCode, stdout: r.stdout })
  return r.stdout
}
export const gitOf = (ctx: Ctx, s: Rec): GitRun => remoteGit(ctx, s.machineId!, s.cwd)

const OUTSIDE = 'That path leads outside the worktree'
const relOk = (rel: string): string => {
  if (typeof rel !== 'string' || rel.length > 1024 || rel.includes('\0')) throw new FileRefused(400, 'Bad path')
  if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.split(/[\\/]/).includes('..')) throw new FileRefused(400, 'Use a path inside the worktree')
  return rel.replace(/^\.?\/+|\/+$/g, '')
}

/** One folder of a remote session's worktree, the Files view's shape. ponytail: no ignored-file marks and no sizes; a link that leads out of the worktree or to a secret folder is only refused when it is opened. */
export async function remoteListDir(ctx: Ctx, s: Rec, rel: string): Promise<{ path: string; entries: FileEntry[]; truncated: boolean }> {
  const at = relOk(rel)
  const r = await remoteExec(ctx, s.machineId!, `root=$(pwd -P); cd -- ${shq(at || '.')} || exit 6; p=$(pwd -P); case "$p/" in "$root"/*) ;; *) exit 5;; esac; printf '%s\\n' "\${p#"$root"}/"; ls -1Ap && { find -L . -maxdepth 1 -type d 2>/dev/null || :; }`, s.cwd)
  if (r.exitCode === 5) throw new FileRefused(403, OUTSIDE)
  if (r.exitCode) throw new FileRefused(404, 'Not a folder')
  // No name holds a slash, so the first character tells the lines apart: `/` where the folder really is, `./` the folders in it with links followed (`ls -p` marks no link), the rest the names.
  const lines = r.stdout.split('\n')
  const real = secretReason(lines.find((n) => n.startsWith('/')) ?? '')
  if (real) throw new FileRefused(403, real) // a link to a secret folder inside it
  const dirs = new Set(lines.filter((n) => n.startsWith('./')).map((n) => n.slice(2)))
  const names = lines.filter((n) => n && n !== '.' && !/^\.{0,2}\//.test(n) && n !== '.git/')
  const entries: FileEntry[] = []
  for (const n of names) {
    const name = n.replace(/\/$/, '')
    const dir = name !== n || dirs.has(name)
    const path = at ? `${at}/${name}` : name
    const bad = secretReason(path)
    if (bad && dir) continue // a secret folder is not listed at all, as on this disk
    entries.push({ name, path, kind: dir ? 'dir' : 'file', ...(bad ? { blocked: true } : {}) })
  }
  entries.sort((a, b) => (a.kind === 'dir' ? 0 : 1) - (b.kind === 'dir' ? 0 : 1) || a.name.localeCompare(b.name))
  return { path: at, entries: entries.slice(0, MAX_ENTRIES), truncated: entries.length > MAX_ENTRIES }
}

/** A remote file's text, capped, read-only: no `version`, so the editor cannot save it back to a disk this server cannot check. */
export async function remoteReadFile(ctx: Ctx, s: Rec, rel: string): Promise<Preview> {
  const at = relOk(rel)
  const bad = secretReason(at)
  if (!at || bad) throw new FileRefused(403, bad ?? 'Bad path')
  const r = await remoteExec(ctx, s.machineId!, `f=${shq(at)}; [ -f "$f" ] || exit 4; root=$(pwd -P); r=$(realpath -- "$f" 2>/dev/null || readlink -f -- "$f") || exit 5; case "$r" in "$root"/*) ;; *) exit 5;; esac; echo "\${r#"$root"/}"; echo @@; wc -c < "$f"; echo @@; head -c ${MAX_PREVIEW} "$f" | base64`, s.cwd)
  if (r.exitCode === 5) throw new FileRefused(403, OUTSIDE)
  if (r.exitCode) throw new FileRefused(r.exitCode === 4 ? 404 : 409, r.exitCode === 4 ? 'Not a file' : 'The file could not be read')
  const [real = '', size = '0', b64 = ''] = r.stdout.split('@@\n')
  const hidden = secretReason(real.trim()) // a link to a secret inside the worktree
  if (hidden) throw new FileRefused(403, hidden)
  const buf = Buffer.from(b64.replace(/\s+/g, ''), 'base64')
  const n = Number(size.trim()) || buf.length
  if (buf.subarray(0, 8000).includes(0)) return { path: at, size: n, binary: true, truncated: false, text: '' }
  return { path: at, size: n, binary: false, truncated: n > MAX_PREVIEW, text: buf.toString('utf8') }
}

/** One slice of a large remote file ("Load anyway": the owner asked for the transfer), same shape and confinement as `remoteReadFile`, read-only. */
export async function remoteReadRange(ctx: Ctx, s: Rec, rel: string, offset: number): Promise<{ path: string; size: number; offset: number; next: number | null; binary: boolean; text: string }> {
  const at = relOk(rel)
  const bad = secretReason(at)
  if (!at || bad) throw new FileRefused(403, bad ?? 'Bad path')
  const off = Math.max(0, Math.floor(offset) || 0)
  const r = await remoteExec(ctx, s.machineId!, `f=${shq(at)}; [ -f "$f" ] || exit 4; root=$(pwd -P); r=$(realpath -- "$f" 2>/dev/null || readlink -f -- "$f") || exit 5; case "$r" in "$root"/*) ;; *) exit 5;; esac; echo "\${r#"$root"/}"; echo @@; wc -c < "$f"; echo @@; tail -c +${off + 1} "$f" | head -c ${MAX_RANGE} | base64`, s.cwd)
  if (r.exitCode === 5) throw new FileRefused(403, OUTSIDE)
  if (r.exitCode) throw new FileRefused(r.exitCode === 4 ? 404 : 409, r.exitCode === 4 ? 'Not a file' : 'The file could not be read')
  const [real = '', size = '0', b64 = ''] = r.stdout.split('@@\n')
  if (secretReason(real.trim())) throw new FileRefused(403, 'Hidden: a secret file')
  const buf = Buffer.from(b64.replace(/\s+/g, ''), 'base64')
  const total = Number(size.trim()) || buf.length
  if (buf.subarray(0, 8000).includes(0)) return { path: at, size: total, offset: off, next: null, binary: true, text: '' }
  const end = off + buf.length < total ? utf8End(buf, buf.length) : buf.length
  return { path: at, size: total, offset: off, next: off + end < total ? off + end : null, binary: false, text: buf.subarray(0, end).toString('utf8') }
}

/** The start page's @ list for a repo on another computer: tracked and new files, never ignored, no secrets. */
export async function remoteRepoFiles(ctx: Ctx, machineId: string, repoPath: string, q: string): Promise<string[]> {
  const r = await remoteExec(ctx, machineId, 'git ls-files --cached --others --exclude-standard -z | head -c 3000000', repoPath)
  return rankFiles(r.stdout.split('\0').filter((f) => f && !isSecretPath(f)), q)
}

/** An @file for a message to a session on another computer, under readFileRef's rules: listed by git there (tracked or new, never ignored), not secret, inside the folder, text only, capped. */
export async function remoteFileRef(ctx: Ctx, s: Rec, rel: string): Promise<{ path: string; text: string; cut: boolean }> {
  if (typeof rel === 'string' && isSecretPath(rel)) throw new HttpError(403, `"${rel}" looks like a secret file, so it is never attached.`)
  const at = (() => { try { return relOk(rel) } catch { throw new HttpError(400, `"${String(rel).slice(0, 80)}" is not a path inside the working folder.`) } })()
  const listed = await remoteGit(ctx, s.machineId!, s.cwd)(['--literal-pathspecs', 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', at]).catch(() => '')
  if (!listed.split('\0').includes(at)) throw new HttpError(403, `"${rel}" is not a file git lists in the working folder (ignored, or not there), so it is not attached.`)
  let p: Preview
  try { p = await remoteReadFile(ctx, s, at) } catch (e) { if (e instanceof FileRefused) throw new HttpError(e.status, e.message); throw e }
  if (p.binary) throw new HttpError(400, `"${rel}" is not a text file. Attach it instead.`)
  const buf = Buffer.from(p.text, 'utf8')
  return { path: p.path, text: buf.length > L.fileRefBytes ? buf.subarray(0, L.fileRefBytes).toString('utf8') : p.text, cut: p.size > L.fileRefBytes }
}

/** Refuse plainly where an edit would write to a disk this server cannot check. */
export const noRemoteEdit = (): never => { throw new HttpError(409, 'Files on another computer are read-only here. Edit them in its terminal.') }
