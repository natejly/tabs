import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

export class GitRefused extends Error {}
/** Allowlisted git wrapper (see spec). Not implemented yet. */
export async function git(_cwd: string, _args: string[], _o: { timeout?: number } = {}): Promise<string> {
  throw new Error('not implemented')
}

// ---- worktrees (added by the sessions worker; plain execFile, not the allowlisted wrapper above) ----
const run = promisify(execFile)
const sh = async (cwd: string, args: string[]): Promise<string> => (await run('git', args, { cwd, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 })).stdout
export const WORKTREE_NAME = /^[\w.-]{1,64}$/

/** `git worktree list --porcelain` -> { path, branch?, head }[]. */
export async function worktrees(repoPath: string): Promise<{ path: string; branch?: string; head: string }[]> {
  const out: { path: string; branch?: string; head: string }[] = []
  for (const block of (await sh(repoPath, ['worktree', 'list', '--porcelain'])).split('\n\n')) {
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
  if (remote && (await sh(repoPath, ['remote'])).split('\n').includes(remote)) await sh(repoPath, ['fetch', remote]).catch(() => {})
  const dir = path.join(repoPath, '.claude', 'worktrees', name)
  await sh(repoPath, ['worktree', 'add', '-b', name, dir, base])
  return { path: dir, branch: name }
}
