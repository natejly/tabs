import fs from 'node:fs'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { resolveBase, worktrees } from './git.js'
import { resolveShip } from './ship.js'
import { repoOf, type Rec } from './store.js'

const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }
const under = (p: string, dir: string): boolean => p === dir || p.startsWith(dir + path.sep)

/**
 * A session now starts in the repo checkout; Claude's built-in EnterWorktree / ExitWorktree move it. The SDK reports them in the tool's structured result
 * (`worktreePath`, `worktreeBranch`; Exit also has `action` and `originalCwd`). Follow them so diff, Files, facts, checkpoints, ship and cleanup see the real folder.
 * The path must be a worktree of the session's repo (a result is model-influenced data). It counts as the session's OWN (`madeWt`) only under `<repo>/.claude/worktrees`,
 * where EnterWorktree creates them; any other worktree is followed but stays the owner's (no auto push, no cleanup).
 * Returns true when the record changed.
 */
export async function followWorktree(ctx: Ctx, s: Rec, out: unknown): Promise<boolean> {
  const o = out as { worktreePath?: unknown; action?: unknown } | null | undefined
  const repo = repoOf(ctx, s.repoId)
  if (!repo || s.scratch || typeof o?.worktreePath !== 'string' || !o.worktreePath) return false
  const list = await worktrees(repo.path)
  const hit = list.find((w) => real(w.path) === real(o.worktreePath as string))
  if (!hit) return false
  if (o.action !== undefined) { // ExitWorktree: back to the checkout, only when the session is in that worktree
    if (real(s.cwd) !== real(hit.path) || real(hit.path) === real(repo.path)) return false
    const main = list.find((w) => real(w.path) === real(repo.path))
    s.cwd = repo.path
    if (main?.branch) s.branch = main.branch
    else delete s.branch
    s.madeWt = ''
    s.ship = await resolveShip({ freshBranch: false, hasOrigin: false })
    delete s.editsAuto
    return true
  }
  if (real(hit.path) === real(repo.path) || !hit.branch) return false
  const own = under(real(hit.path), real(path.join(repo.path, '.claude', 'worktrees')))
  const rb = await resolveBase(repo.path, repo.base)
  s.cwd = hit.path
  s.branch = hit.branch
  s.madeWt = own ? hit.path : ''
  s.ship = await resolveShip({ freshBranch: own, hasOrigin: rb.hasOrigin, base: rb.base, ...(rb.sha ? { baseSha: rb.sha } : {}), ...(rb.stale ? { baseStale: true } : {}), cwd: hit.path, forge: repo.forge })
  if (own && repo.permissionMode === 'edits') s.editsAuto = true
  else delete s.editsAuto
  return true
}
