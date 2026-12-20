import { effective } from './projectdefaults.js'
import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { BRANCH_NAME, git, gitHasAttrSource } from './git.js'
import { sharedWorktree } from './finish.js'
import { liveRec } from './runner.js'
import { config, sessions, type Rec } from './store.js'

const why = (e: unknown): string => String((e as { stderr?: unknown }).stderr || errMsg(e)).split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 300)

/** Fetch origin/<branch> and fast-forward the session's checkout to it. Never a merge commit, never a rebase: git refuses (and nothing moves) when the branch has diverged. */
export async function pullFf(ctx: Ctx, s: Rec): Promise<string> {
  if (s.live && s.state !== 'idle') throw new HttpError(409, 'The session is working. Pull when it finishes.')
  if (!fs.existsSync(s.cwd)) throw new HttpError(409, 'The working folder is gone.')
  if (sharedWorktree(ctx, s)) throw new HttpError(409, 'Another session uses this folder. Pull there, or when it finishes.')
  if (!(await gitHasAttrSource())) throw new HttpError(409, 'Pulling needs git 2.40 or newer.')
  const b = (await git(s.cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
  if (!BRANCH_NAME.test(b)) throw new HttpError(409, 'Not on a branch.')
  try { await git(s.cwd, ['fetch', 'origin', b], { timeout: 30_000 }) } catch (e) { throw new HttpError(409, `Could not fetch origin/${b}: ${why(e)}`) }
  try { return String(await git(s.cwd, ['merge', '--ff-only', `origin/${b}`])).includes('Already up to date') ? `${b} is up to date.` : `Pulled origin/${b}.` } catch (e) { throw new HttpError(409, `Could not fast-forward ${b}: ${why(e)}`) }
}

const FETCH_EVERY = 5 * 60_000
const last = new Map<string, number>() // ponytail: per-folder memory, a restart just fetches once more
/**
 * On the plugin's tick: keep each open session's "behind" count fresh (a fetch every 5 minutes per folder, at most 6 folders a sweep), and with `autoPull` on, fast-forward a clean,
 * idle, unshared checkout that has no commits of its own. Best effort: offline or a refusal just keeps the last state.
 */
export async function syncRemotes(ctx: Ctx, now = Date.now()): Promise<void> {
  const seen = new Set<string>()
  let n = 0
  for (const s of sessions(ctx).list()) {
    if (n >= 6) break
    const r = liveRec(ctx, s.id) ?? s
    if (r.discardedAt || r.machineId || !r.branch || seen.has(r.cwd) || !fs.existsSync(r.cwd) || (r.live && r.state !== 'idle')) continue
    seen.add(r.cwd)
    if (now - (last.get(r.cwd) ?? 0) < FETCH_EVERY) continue
    last.set(r.cwd, now); n++
    try {
      if (!BRANCH_NAME.test(r.branch)) continue
      await git(r.cwd, ['fetch', 'origin', r.branch], { timeout: 20_000 })
      if (effective(ctx, r.repoId, 'autoPull') !== true || sharedWorktree(ctx, r) || (await git(r.cwd, ['status', '--porcelain'])).trim()) continue
      if (Number((await git(r.cwd, ['rev-list', '--count', `origin/${r.branch}..HEAD`, '--'])).trim()) !== 0) continue
      await pullFf(ctx, r)
    } catch { /* offline, no origin, diverged: keep what we have */ }
  }
}
