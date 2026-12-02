import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { errMsg } from '../../util.js'
import { git, lockWorktree, worktrees } from './git.js'
import { ownWorktree } from './ship.js'
import { repoOf, sessions, type Rec } from './store.js'

const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }

/** Startup pass: lock the existing worktrees of sessions made before locking existed. One `worktree list` per repo; a worktree already locked (by us or anyone) is left alone. Best effort. */
export async function lockSessionWorktrees(ctx: Ctx): Promise<void> {
  const byRepo = new Map<string, { path: string; recs: Rec[] }>()
  for (const s of sessions(ctx).list()) {
    const repo = repoOf(ctx, s.repoId)
    if (!repo || !s.branch || !ownWorktree(s, repo.path) || !fs.existsSync(s.cwd)) continue
    const e = byRepo.get(repo.id) ?? { path: repo.path, recs: [] }
    e.recs.push(s)
    byRepo.set(repo.id, e)
  }
  for (const { path: repoPath, recs } of byRepo.values()) {
    const have = await worktrees(repoPath).catch(() => [])
    const done = new Set<string>()
    for (const s of recs) {
      const w = have.find((x) => real(x.path) === real(s.cwd))
      if (!w || w.locked || done.has(w.path)) continue
      done.add(w.path) // sessions continued on another engine share one folder: one lock
      await lockWorktree(repoPath, s.cwd, s.id)
    }
  }
}

/** The session's folder is gone but its branch is not (something outside the app removed the worktree): `worktree add <cwd> <branch>` brings back the committed state and locks it again. 'no-branch' = nothing to rebuild from. Throws when git refuses. Uncommitted work from before is not recoverable. */
export async function recreateWorktree(repoPath: string, cwd: string, branch: string, sessionId: string): Promise<'recreated' | 'no-branch'> {
  if (!(await git(repoPath, ['rev-parse', '-q', '--verify', `refs/heads/${branch}`]).then(() => true, () => false))) return 'no-branch'
  await git(repoPath, ['worktree', 'unlock', cwd]).catch(() => {}) // a locked entry for the missing folder is never pruned
  try { await git(repoPath, ['worktree', 'add', cwd, branch]) } catch { // a stale admin entry still names the path: prune it (git keeps entries of folders that exist) and retry once
    await git(repoPath, ['worktree', 'prune'])
    await git(repoPath, ['worktree', 'add', cwd, branch])
  }
  await lockWorktree(repoPath, cwd, sessionId)
  return 'recreated'
}

/** Resume: lock the session's own worktree, or rebuild a missing one from its branch (with a transcript note via `say`). Returns why it cannot run, or undefined. Anything that is not the session's own worktree is left to the caller's "Folder not found". */
export async function ensureFolder(ctx: Ctx, s: Rec, say: (text: string) => void): Promise<string | undefined> {
  const repo = repoOf(ctx, s.repoId)
  if (!repo || !s.branch || !ownWorktree(s, repo.path)) return undefined
  if (fs.existsSync(s.cwd)) return void (await lockWorktree(repo.path, s.cwd, s.id))
  try {
    if ((await recreateWorktree(repo.path, s.cwd, s.branch, s.id)) === 'no-branch') return `Folder not found: ${s.cwd}. Tabs made it for this session, and its branch ${s.branch} is gone too, so there is nothing to recreate it from.`
  } catch (e) { return `Folder not found: ${s.cwd}. Recreating it from branch ${s.branch} failed: ${errMsg(e).slice(0, 200)}` }
  say(`The session's folder was missing, so Tabs recreated it from branch ${s.branch}. Uncommitted work from before is gone.`)
  return undefined
}
