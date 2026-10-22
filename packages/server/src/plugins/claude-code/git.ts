import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import type { CodeDiffFile } from '@grokbot/protocol'

export class GitRefused extends Error {}
/** Test seam: assert nothing was spawned for a refused form. */
export const env = { execFile: promisify(execFile) as (file: string, args: string[], o: { cwd: string; timeout: number; maxBuffer: number }) => Promise<{ stdout: string | Buffer }> }

const ALLOWED = new Set(['status', 'diff', 'log', 'rev-parse', 'merge-base', 'show', 'branch', 'worktree', 'fetch', 'merge', 'push', 'ls-files', 'check-ref-format'])
const REFUSED_FIRST = new Set(['reset', 'clean', 'rebase', 'checkout', 'rm', 'filter-branch'])
const REFUSED_ARG = /^(-f|--force|--force-with-lease|--hard|--delete|-D|--mirror|--prune)$|^\+/
const BRANCH_WRITE = /^(-d|-D|-m|-M|-c|-C|--delete|--move|--copy|--force|-f|-u|--set-upstream-to|--unset-upstream|--edit-description)$/
const BRANCH_LIST = /^(-l|--list|--contains|--merged|--no-merged|--points-at|--show-current)$/

/** Allowlisted git (see spec). Throws GitRefused before spawning anything unsafe; returns stdout. */
export async function git(cwd: string, args: string[], { timeout = 60_000 }: { timeout?: number } = {}): Promise<string> {
  const [cmd = '', sub] = args
  if (REFUSED_FIRST.has(cmd) || !ALLOWED.has(cmd)) throw new GitRefused(`git ${cmd} is not allowed`)
  const bad = args.find((a) => REFUSED_ARG.test(a))
  if (bad) throw new GitRefused(`git ${cmd} ${bad} is not allowed`)
  if (cmd === 'worktree' && sub !== 'add' && sub !== 'list') throw new GitRefused(`git worktree ${sub ?? ''} is not allowed`)
  if (cmd === 'branch') {
    if (args.some((a) => BRANCH_WRITE.test(a))) throw new GitRefused('git branch can only list')
    if (args.slice(1).some((a) => !a.startsWith('-')) && !args.some((a) => BRANCH_LIST.test(a))) throw new GitRefused('git branch can only list')
  }
  if (cmd === 'push' && args.some((a) => a.startsWith(':'))) throw new GitRefused('git push cannot delete refs')
  return String((await env.execFile('git', args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024 })).stdout)
}

// ---- helpers (all through the allowlisted wrapper) ----
export const WORKTREE_NAME = /^[\w.-]{1,64}$/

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

/** New branch `name` off `base` in `<repo>/.claude/worktrees/<name>`. Fetches the base's remote first when base is `<remote>/<ref>`; a failed fetch (offline) uses the local ref. */
export async function addWorktree(repoPath: string, name: string, base: string): Promise<{ path: string; branch: string }> {
  if (!WORKTREE_NAME.test(name) || name === '.' || name === '..') throw new Error('Branch name must be 1-64 letters, digits, dot, dash or underscore')
  const remote = base.includes('/') ? base.split('/')[0]! : undefined
  if (remote && (await git(repoPath, ['branch', '--list', '-r', `${remote}/*`])).trim()) await git(repoPath, ['fetch', remote]).catch(() => {})
  const dir = path.join(repoPath, '.claude', 'worktrees', name)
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
  for (const e of (await git(cwd, ['status', '--porcelain', '-uall', '-z'])).split('\0')) if (e.startsWith('?? ')) files.push({ status: '?', path: e.slice(3) })
  const out: CodeDiffFile[] = []
  for (const f of files) {
    let patch: string
    try {
      patch = f.status === '?' ? await git(cwd, ['diff', '--no-index', '--', '/dev/null', f.path]) : await git(cwd, ['diff', mb, '--', f.path])
    } catch (e) {
      const x = e as { code?: unknown; stdout?: unknown }
      if (f.status !== '?' || x.code !== 1) throw e // --no-index exits 1 when the files differ
      patch = String(x.stdout ?? '')
    }
    out.push(/^Binary files .* differ$/m.test(patch) ? { ...f, binary: true } : { ...f, patch: patch.length > PATCH_MAX ? patch.slice(0, PATCH_MAX) : patch })
  }
  return out
}
