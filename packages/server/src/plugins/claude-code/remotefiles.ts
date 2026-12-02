import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { isSecretPath, rankFiles } from './attach.js'
import { NO_EXEC, type GitRun } from './git.js'
import { isServerMachine, remoteExec, shq } from './machines.js'
import type { Rec } from './store.js'
import { FileRefused, MAX_ENTRIES, MAX_PREVIEW, secretReason, type FileEntry, type Preview } from './worktreefiles.js'

/** The session's folder is on a paired computer, not the server's disk (a daemon on the server's own machine counts as the server). */
export const onOtherComputer = (ctx: Ctx, s: { remote?: boolean; machineId?: string }): boolean => !!s.remote && !!s.machineId && !isServerMachine(ctx, s.machineId)

/** Git in `cwd` on that computer through its daemon (its own permission check applies). A nonzero exit throws with `code` and `stdout`, as execFile does (git diff --no-index exits 1 when files differ). ponytail: no GIT_ATTR_SOURCE hardening and a 15 s cap per call; the daemon's policy is the gate. */
export const remoteGit = (ctx: Ctx, machineId: string, cwd: string): GitRun => async (args) => {
  const r = await remoteExec(ctx, machineId, ['git', ...NO_EXEC, ...args].map(shq).join(' '), cwd)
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

/** One folder of a remote session's worktree, the Files view's shape. ponytail: no ignored-file marks and no sizes (`ls` only); a link is listed as a file. */
export async function remoteListDir(ctx: Ctx, s: Rec, rel: string): Promise<{ path: string; entries: FileEntry[]; truncated: boolean }> {
  const at = relOk(rel)
  const r = await remoteExec(ctx, s.machineId!, `root=$(pwd -P); cd -- ${shq(at || '.')} || exit 6; p=$(pwd -P); case "$p/" in "$root"/*) ;; *) exit 5;; esac; ls -1Ap`, s.cwd)
  if (r.exitCode === 5) throw new FileRefused(403, OUTSIDE)
  if (r.exitCode) throw new FileRefused(404, 'Not a folder')
  const names = r.stdout.split('\n').filter((n) => n && n !== './' && n !== '../' && n !== '.git/')
  const entries: FileEntry[] = []
  for (const n of names) {
    const dir = n.endsWith('/')
    const name = dir ? n.slice(0, -1) : n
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

/** The start page's @ list for a repo on another computer: tracked and new files, never ignored, no secrets. */
export async function remoteRepoFiles(ctx: Ctx, machineId: string, repoPath: string, q: string): Promise<string[]> {
  const r = await remoteExec(ctx, machineId, 'git ls-files --cached --others --exclude-standard -z | head -c 3000000', repoPath)
  return rankFiles(r.stdout.split('\0').filter((f) => f && !isSecretPath(f)), q)
}

/** Refuse plainly where an edit would write to a disk this server cannot check. */
export const noRemoteEdit = (): never => { throw new HttpError(409, 'Files on another computer are read-only here. Edit them in its terminal.') }
