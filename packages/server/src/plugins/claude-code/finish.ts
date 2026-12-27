import fs from 'node:fs'
import { backgroundPaused } from '../health/background.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { prInRepo, viewPr } from './forge/index.js'
import { gather } from './facts.js'
import { BRANCH_NAME, git, removeWorktree } from './git.js'
import { runAutomatic, settling, stopActions } from './projectactions.js'
import { ownWorktree } from './ship.js'
import { prune } from './checkpoint.js'
import { removeTaskRepos } from './taskfolder.js'
import { liveRec, note, save, sealingRec, settled, stop } from './runner.js'
import { config, env as clock, repoOf, sessions, type Rec } from './store.js'

const POLL_MS = 120_000
const poll = new CtxWeakMap<{ at: Map<string, number>; busy: boolean }>()
const state = (ctx: Ctx) => poll.get(ctx) ?? (poll.set(ctx, { at: new Map(), busy: false }), poll.get(ctx)!)
const cur = (ctx: Ctx, id: string): Rec | undefined => liveRec(ctx, id) ?? sessions(ctx).get(id)

/** Another live (not discarded) session in the same folder. `ignoreAgent`: that Bot's sessions are going away too. */
export const sharedWorktree = (ctx: Ctx, s: Rec, ignoreAgent?: string): boolean =>
  sessions(ctx).list().some((o) => o.id !== s.id && o.cwd === s.cwd && !o.discardedAt && !o.continuedOn && o.agentId !== ignoreAgent) // a session that was continued on another engine has handed the folder on: it no longer holds it

/** Remove a finished task's worktree and branch only when nothing can be lost: clean tree, every commit already on the pushed branch or the base. Plain `worktree remove` and `branch -d` (never forced), so git itself refuses the rest. Idempotent; records why it kept anything. */
export async function cleanupWorktree(ctx: Ctx, id: string): Promise<void> {
  const s = cur(ctx, id)
  if (!s) return
  const r = s.result ?? (s.result = { at: clock.now() })
  const keep = (why: string): void => { r.worktreeKept = why; save(ctx, s, true) }
  if (!fs.existsSync(s.cwd)) { r.worktreeGone = true; delete r.worktreeKept; return save(ctx, s, true) }
  const repo = repoOf(ctx, s.repoId)
  if (!repo || !s.branch || !BRANCH_NAME.test(s.branch) || s.cwd === repo.path || !ownWorktree(s, repo.path)) return keep('it is not a task worktree Tabs made')
  if (sharedWorktree(ctx, s)) return keep('another session is using it')
  if (s.taskRepos?.length) { const k = await removeTaskRepos(s); if (k.length) return keep(`${k.length} repository worktree${k.length === 1 ? '' : 's'} could not be removed (changes or unpushed work)`) } // the other repositories of a task folder go first: they sit inside this folder
  const f = await gather({ cwd: s.cwd, branch: s.branch, ship: s.ship, prev: s.result, now: clock.now(), fallbackBase: repo.base, noPr: true })
  if (f.dirty === undefined || f.commitsAhead === undefined) return keep('git could not be read to check it')
  if (f.dirty) return keep('uncommitted changes')
  if (f.commitsAhead > 0 && !f.pushed) return keep(`${f.commitsAhead} commit${f.commitsAhead === 1 ? '' : 's'} not pushed`)
  stopActions(s.id) // a dev server an action started dies with the worktree it runs in
  // a session settled by hand or by the sweep has run them already; any other runs them just before git removes the folder
  if (s.settledAt) await settling(s.id); else await runAutomatic(ctx, s, 'settle').catch(() => {})
  try { await removeWorktree(repo.path, s.cwd, s.id) } catch (e) { return keep(`git would not remove it (${String((e as { stderr?: unknown }).stderr ?? e).split('\n')[0]!.slice(0, 120)})`) }
  r.worktreeGone = true
  delete r.worktreeKept
  await prune(repo.path, s.id) // its checkpoints are of no use once the folder is gone
  try { await git(repo.path, ['branch', '-d', s.branch]) } catch { note(ctx, s, `Kept branch ${s.branch}: git says it is not fully merged here`) }
  save(ctx, s, true)
}

/** Look the PR up with gh and mirror it onto the record. A failure is recorded and nothing else changes. Merged or closed -> done (phaseOf); merged also gets the safe cleanup. */
export async function refreshPr(ctx: Ctx, id: string): Promise<void> {
  const s = cur(ctx, id)
  const r = s?.result
  const ref = r?.pr?.url ?? r?.claimedPrUrl ?? (r?.pushed ? s?.branch : undefined)
  if (!s || !r || !ref) return
  const got = await viewPr(ref, fs.existsSync(s.cwd) ? s.cwd : repoOf(ctx, s.repoId)?.path, s.ship?.forge) // a removed worktree still has the repo's origin
  const fresh = cur(ctx, id)! // the record may have moved during the await
  fresh.result = { ...(fresh.result ?? r) }
  if (!got.ok) {
    fresh.result.lastPollError = got.missing ? 'No pull request was found for it' : got.why
    return save(ctx, fresh)
  }
  delete fresh.result.lastPollError
  if (fresh.branch && got.pr.head && got.pr.head !== fresh.branch) return save(ctx, fresh)
  if (!(await prInRepo(got.pr.url, fs.existsSync(s.cwd) ? s.cwd : repoOf(ctx, s.repoId)?.path))) return save(ctx, fresh) // a PR in another repository is not this task's
  const was = fresh.result.pr?.state
  fresh.result.pr = { url: got.pr.url, number: got.pr.number, state: got.pr.state, draft: got.pr.draft, checks: got.pr.checks, verifiedAt: clock.now() }
  fresh.result.reviewOn = 'pr'
  delete fresh.result.prNote
  save(ctx, fresh, true)
  if (got.pr.state !== 'open' && was !== got.pr.state) note(ctx, fresh, `Pull request ${got.pr.state}`)
  if (got.pr.state === 'merged' && config(ctx).autoCleanup !== false) await cleanupWorktree(ctx, id) // only a merged PR means the work landed: a closed one may be resumed, so its folder stays. Settings: autoCleanup off leaves it; discard still cleans
}

/** From the 15 s tick: about every 2 minutes per session, never overlapping. Only parked sessions whose PR is open (or expected). */
export async function pollPrs(ctx: Ctx): Promise<void> {
  if (backgroundPaused(ctx)) return
  const st = state(ctx)
  if (st.busy) return
  st.busy = true
  try {
    for (const s of sessions(ctx).list()) {
      const r = s.result
      if (s.live || s.discardedAt || s.phase === 'done' || !r) continue
      if (!(r.pr?.state === 'open' || (s.phase === 'ready' && (r.claimedPrUrl || (s.ship?.mode === 'pr' && r.pushed))))) continue
      const now = clock.now()
      if (now - (st.at.get(s.id) ?? -Infinity) < POLL_MS) continue
      st.at.set(s.id, now)
      await refreshPr(ctx, s.id).catch(() => {})
    }
  } finally { st.busy = false }
}

/** On demand: re-read git facts and the PR now. Returns the stored record. */
export async function refresh(ctx: Ctx, id: string): Promise<Rec> {
  const s = cur(ctx, id)
  if (!s) throw new Error('No such session')
  if (!s.live && fs.existsSync(s.cwd)) {
    const f = await gather({ cwd: s.cwd, branch: s.branch, ship: s.ship, prev: s.result, now: clock.now(), fallbackBase: repoOf(ctx, s.repoId)?.base, noPr: true })
    const c = cur(ctx, id)!
    c.result = f
    save(ctx, c, true)
  }
  await refreshPr(ctx, id)
  state(ctx).at.set(id, clock.now())
  return cur(ctx, id)!
}

/** The owner's Discard: stop it if live, mark it done, then the same safe cleanup. Never deletes unpushed commits or a dirty tree. */
export async function discard(ctx: Ctx, id: string): Promise<Rec> {
  const sealing = sealingRec(ctx, id) // its turn's checkpoint is being saved: the idle that follows is saved from this record, so mark this one and stop it, or the session comes back
  const s = liveRec(ctx, id) ?? sealing ?? sessions(ctx).get(id) // the live one first, as `stop` picks: a message can wake the session while its old turn is still being saved
  if (!s) throw new Error('No such session')
  s.discardedAt ??= clock.now() // before the stop, so the stop's own save and measure keep it
  save(ctx, s, true)
  if (s.live || sealing) await stop(ctx, id)
  await settled(id)
  const c = cur(ctx, id)!
  if (!c.live && fs.existsSync(c.cwd)) {
    c.result = await gather({ cwd: c.cwd, branch: c.branch, ship: c.ship, prev: c.result, now: clock.now(), fallbackBase: repoOf(ctx, c.repoId)?.base, noPr: true })
    save(ctx, c, true)
  }
  await cleanupWorktree(ctx, id)
  return cur(ctx, id)!
}
