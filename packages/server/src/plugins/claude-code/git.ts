import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { CodeDiffFile } from '@boathouse/protocol'
import { errMsg } from '../../util.js'

export class GitRefused extends Error {}
/** Test seam: assert nothing was spawned for a refused form. */
export const env = { execFile: promisify(execFile) as (file: string, args: string[], o: { cwd: string; timeout: number; maxBuffer: number }) => Promise<{ stdout: string | Buffer }> }

export const WORKTREE_NAME = /^[\w.-]{1,64}$/
/** A task branch: WORKTREE_NAME segments, optionally under a prefix (`boathouse/x`). */
export const BRANCH_NAME = /^(?![.-])[\w.-]+(\/(?!\.)[\w.-]+)*$/
const branchArg = (a: string) => a.length <= 120 && BRANCH_NAME.test(a)
const REF = /^(?!-)[\w./-]+$/
type Pat = string | ((a: string) => boolean)
const ref: Pat = (a) => REF.test(a)
const pathArg: Pat = (a) => !!a && !a.startsWith('-') && !a.includes('\0')
/** The only git invocations the plugin can make; anything else throws before spawning. */
const SHAPES: Pat[][] = [
  ['status', '--porcelain'],
  ['rev-parse', '--abbrev-ref', 'HEAD'], ['rev-parse', '--git-common-dir'], ['rev-parse', '--show-toplevel'], ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], ['rev-parse', 'HEAD'],
  ['merge-base', ref, 'HEAD'],
  ['worktree', 'list', '--porcelain'],
  ['worktree', 'remove', pathArg], ['branch', '-d', branchArg], // no --force / -D: only clean, merged leftovers go
  ['worktree', 'add', '-b', branchArg, pathArg, ref],
  ['check-ref-format', (a) => /^refs\/heads\/[\w./-]{1,130}$/.test(a)],
  ['branch', '--list', '-r', (a) => /^(?!-)[\w./*-]+$/.test(a)],
  ['fetch', (a) => /^(?!-)[\w.-]+$/.test(a)], ['fetch', (a) => /^(?!-)[\w.-]+$/.test(a), (a) => /^(?!-)[\w./-]+$/.test(a)],
  // read-only facts for a finished task (phase.ts / facts.ts)
  ['remote', 'get-url', 'origin'], ['rev-parse', '-q', '--verify', ref], ['rev-list', '--count', ref], ['merge-base', '--is-ancestor', ref, ref],
  ['diff', '--numstat', '--no-renames', ref],
  ['diff', '--name-status', '--no-renames', '-z', ref],
  ['diff', ref, '--', pathArg], ['diff', '--no-index', '--', '/dev/null', pathArg],
  ['ls-files', '--others', '--exclude-standard', '-z'],
]
const allowed = (args: string[]): boolean => SHAPES.some((p) => p.length === args.length && p.every((x, i) => (typeof x === 'string' ? x === args[i] : x(args[i]!))))

/** Allowlisted git (see spec). Throws GitRefused before spawning anything not in SHAPES; returns stdout. */
export async function git(cwd: string, args: string[], { timeout = 60_000 }: { timeout?: number } = {}): Promise<string> {
  if (!allowed(args)) throw new GitRefused(`git ${args.join(' ')} is not allowed`.slice(0, 200))
  return String((await env.execFile('git', args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024 })).stdout)
}

// ---- helpers (all through the allowlisted wrapper) ----
/** `git worktree list --porcelain` -> { path, branch?, head }[]. */
export async function worktrees(repoPath: string): Promise<{ path: string; branch?: string; head: string }[]> {
  const out: { path: string; branch?: string; head: string }[] = []
  for (const block of (await git(repoPath, ['worktree', 'list', '--porcelain'])).split('\n\n')) {
    const f = (k: string) => block.split('\n').find((l) => l.startsWith(`${k} `))?.slice(k.length + 1)
    const p = f('worktree')
    if (p) out.push({ path: p, head: f('HEAD') ?? '', ...(f('branch') ? { branch: f('branch')!.replace(/^refs\/heads\//, '') } : {}) })
  }
  return out
}

export interface WorktreeWhere { root?: string; /** Absolute folder that holds the worktree directly (overrides root). */ dir?: string }
/** Where a repo's task worktrees go. Folder modes without a usable folder fall back to the repo default. */
export function worktreeParent(repo: { path: string; id: string; label: string; worktreeDir?: string }, c: { worktreeLocation?: string; worktreeFolder?: string }): string {
  const abs = (p?: string) => (p && path.isAbsolute(p) && !p.includes('\0') ? p : undefined)
  if (c.worktreeLocation === 'perRepo' && abs(repo.worktreeDir)) return abs(repo.worktreeDir)!
  const f = c.worktreeLocation === 'folder' ? abs(c.worktreeFolder) : undefined
  return f ? path.join(f, `${repo.label.replace(/[^\w.-]+/g, '-').slice(0, 40) || 'repo'}-${createHash('sha1').update(repo.id).digest('hex').slice(0, 10)}`) : path.join(repo.path, '.claude', 'worktrees')
}
/** A branch prefix git accepts, or an error message. Empty is fine. */
export async function checkPrefix(prefix: string): Promise<string | undefined> {
  if (!prefix) return undefined
  if (prefix.length > 40 || !/^[\w./-]+$/.test(prefix) || prefix.startsWith('-') || prefix.startsWith('refs/')) return 'Use letters, digits, dot, dash, underscore and slash only (40 characters at most)'
  try { await git(os.tmpdir(), ['check-ref-format', `refs/heads/${prefix}x`]); return undefined } catch { return 'Git does not accept that as the start of a branch name' }
}

/** New branch `name` (the directory is its last path segment) off `base`, in `where.dir` or `<repo>/<root>/worktrees` (`root` defaults to `.claude`). Fetches the base's remote first when base is `<remote>/<ref>`; a failed fetch (offline) uses the local ref. */
export async function addWorktree(repoPath: string, name: string, base: string, where: WorktreeWhere | string = {}, fetchFirst = true): Promise<{ path: string; branch: string }> {
  const w = typeof where === 'string' ? { root: where } : where
  const leaf = name.split('/').pop()!
  if (name.startsWith('refs/')) throw new Error('Branch name must not start with refs/')
  if (!BRANCH_NAME.test(name) || name.length > 120 || !WORKTREE_NAME.test(leaf) || leaf === '.' || leaf === '..') throw new Error('Branch name must be letters, digits, dot, dash or underscore (1-64 per part)')
  if (!w.dir && (w.root ?? '.claude') !== '.claude') throw new Error('worktree root must be .claude')
  const remote = base.includes('/') ? base.split('/')[0]! : undefined
  if (fetchFirst && remote && (await git(repoPath, ['branch', '--list', '-r', `${remote}/*`])).trim()) await git(repoPath, ['fetch', remote]).catch(() => {})
  const dir = path.join(w.dir ?? path.join(repoPath, w.root ?? '.claude', 'worktrees'), leaf)
  await git(repoPath, ['worktree', 'add', '-b', name, dir, base])
  return { path: dir, branch: name }
}

export const isClean = async (cwd: string): Promise<boolean> => !(await git(cwd, ['status', '--porcelain'])).trim()
/** Current branch name, or 'HEAD' when detached. */
export const branchOf = async (cwd: string): Promise<string> => (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
export const mergeBase = async (cwd: string, base: string): Promise<string> => (await git(cwd, ['merge-base', base, 'HEAD'])).trim()

const PATCH_MAX = 200 * 1024
/** Changed files since the merge-base with `base` (committed or not), plus untracked files, each with a capped patch. */
export async function diffFiles(cwd: string, base: string): Promise<CodeDiffFile[]> {
  const mb = await mergeBase(cwd, base)
  const files: { path: string; status: CodeDiffFile['status'] }[] = []
  const ns = (await git(cwd, ['diff', '--name-status', '--no-renames', '-z', mb])).split('\0')
  for (let i = 0; i + 1 < ns.length; i += 2) files.push({ status: ns[i] === 'A' || ns[i] === 'D' ? (ns[i] as 'A' | 'D') : 'M', path: ns[i + 1]! })
  for (const e of (await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0')) if (e) files.push({ status: '?', path: e })
  const out: CodeDiffFile[] = []
  for (const f of files) {
    let patch: string
    try {
      patch = f.status === '?' ? await git(cwd, ['diff', '--no-index', '--', '/dev/null', f.path]) : await git(cwd, ['diff', mb, '--', f.path])
    } catch (e) {
      const x = e as { code?: unknown; stdout?: unknown }
      if (f.status !== '?' || x.code !== 1) { out.push({ ...f, error: errMsg(e).slice(0, 200) }); continue } // --no-index exits 1 when the files differ
      patch = String(x.stdout ?? '')
    }
    out.push(/^Binary files .* differ$/m.test(patch) ? { ...f, binary: true } : { ...f, patch: patch.length > PATCH_MAX ? patch.slice(0, PATCH_MAX) : patch })
  }
  return out
}

/** The base a new task branch starts from. With an `origin` remote: `origin/<branch>` after `git fetch origin <branch>`; a failed fetch (offline) keeps the local ref and sets `stale`. Never the checkout's HEAD. */
export interface ResolvedBase { ref: string; /** e.g. origin/main, for display. */ base: string; sha?: string; stale?: boolean; hasOrigin: boolean }
export async function resolveBase(repoPath: string, configured: string): Promise<ResolvedBase> {
  const hasOrigin = await git(repoPath, ['remote', 'get-url', 'origin']).then(() => true, () => false)
  const slash = configured.indexOf('/')
  const remote = slash > 0 ? configured.slice(0, slash) : undefined
  const sha = (r: string) => git(repoPath, ['rev-parse', '-q', '--verify', r]).then((x) => x.trim() || undefined, () => undefined)
  if (!hasOrigin || (remote && remote !== 'origin')) {
    const got = await sha(configured)
    const local = !got && remote ? await sha(configured.slice(slash + 1)) : undefined // `origin/main` configured but the remote is gone: the local branch of that name
    return local ? { ref: configured.slice(slash + 1), base: configured.slice(slash + 1), sha: local, hasOrigin } : { ref: configured, base: configured, sha: got, hasOrigin }
  }
  const name = remote ? configured.slice(slash + 1) : configured
  const ref = `origin/${name}`
  let stale = false
  try { await git(repoPath, ['fetch', 'origin', name], { timeout: 30_000 }) } catch { stale = true }
  const got = await sha(ref)
  if (got) return { ref, base: ref, sha: got, hasOrigin, ...(stale ? { stale } : {}) }
  const local = await sha(name) // the remote branch is unknown here (offline first run): the local branch of that name
  return local ? { ref: name, base: name, sha: local, hasOrigin, stale: true } : { ref, base: ref, hasOrigin, ...(stale ? { stale } : {}) }
}
