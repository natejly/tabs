import { effective } from './projectdefaults.js'
import { backgroundPaused, lookedAt, scaledMs } from '../health/background.js'
import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { BRANCH_NAME, git, gitHasAttrSource, type GitRun } from './git.js'
import { sharedWorktree } from './finish.js'
import { gitOf, onOtherComputer } from './remotefiles.js'
import { originRepo, parsePrRef } from './prref.js'
import { liveRec } from './runner.js'
import { config, repoOf, sessions, type Rec } from './store.js'

const why = (e: unknown): string => String((e as { stderr?: unknown }).stderr || errMsg(e)).split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 300)

/** Git for a session's folder: the server's disk, or the paired computer's own daemon (its permission check applies). */
export const runIn = (ctx: Ctx, s: Rec): GitRun => (onOtherComputer(ctx, s) ? gitOf(ctx, s) : (a) => git(s.cwd, a, { timeout: 30_000 }))

/** What a branch switch, a pull or a PR checkout needs first: an idle session, its folder here (or on its computer) and nobody else in it. Throws the refusal. */
export async function assertCanMove(ctx: Ctx, s: Rec, what: string): Promise<void> {
  if (s.live && s.state !== 'idle') throw new HttpError(409, `The session is working. ${what} when it finishes.`)
  if (onOtherComputer(ctx, s)) return // the folder, its other sessions and git's version are that computer's: git there refuses what it cannot do
  if (!fs.existsSync(s.cwd)) throw new HttpError(409, 'The working folder is gone.')
  if (sharedWorktree(ctx, s)) throw new HttpError(409, `Another session uses this folder: ${what.toLowerCase()} here would move its files too.`)
  if (!(await gitHasAttrSource())) throw new HttpError(409, `${what} needs git 2.40 or newer: an older git would run the repo's own checkout filters.`) // GIT_ATTR_SOURCE (git.ts) is what keeps a filter in .git/config from running
}

/** Fetch origin/<branch> and fast-forward the session's checkout to it. Never a merge commit, never a rebase: git refuses (and nothing moves) when the branch has diverged. */
export async function pullFf(ctx: Ctx, s: Rec): Promise<string> {
  await assertCanMove(ctx, s, 'Pull')
  const g = runIn(ctx, s)
  const b = (await g(['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
  if (!BRANCH_NAME.test(b)) throw new HttpError(409, 'Not on a branch.')
  try { await g(['fetch', 'origin', b]) } catch (e) { throw new HttpError(409, `Could not fetch origin/${b}: ${why(e)}`) }
  try { return String(await g(['merge', '--ff-only', `origin/${b}`])).includes('Already up to date') ? `${b} is up to date.` : `Pulled origin/${b}.` } catch (e) { throw new HttpError(409, `Could not fast-forward ${b}: ${why(e)}`) }
}

/** Check out a pull request (number or address) into a local branch `pr-N` (`mr-N` on GitLab): fetch the forge's head ref, create the branch or fast-forward the existing one, switch to it. Git refuses a switch that would lose work. */
export async function checkoutPr(ctx: Ctx, s: Rec, input: string): Promise<{ branch: string; line: string }> {
  const ref = parsePrRef(input)
  if (!ref) throw new HttpError(400, 'Give a pull request number or its web address.')
  await assertCanMove(ctx, s, 'Checking out')
  const g = runIn(ctx, s)
  if (ref.repo) {
    const here = originRepo(await g(['remote', 'get-url', 'origin']).catch(() => ''))
    if (here !== ref.repo) throw new HttpError(409, `That address is for ${ref.repo}, not this repo's origin (${here || 'none'}).`)
  }
  const forge = repoOf(ctx, s.repoId)?.forge
  const kind = ref.kind ?? (forge === 'gitlab' ? 'mr' : 'pull')
  if (forge === 'bitbucket' || forge === 'azure') throw new HttpError(409, 'Checking out a pull request works on GitHub, GitLab and Forgejo repos.')
  const name = `${kind === 'mr' ? 'mr' : 'pr'}-${ref.n}`
  try { await g(['fetch', 'origin', `${kind === 'mr' ? 'merge-requests' : 'pull'}/${ref.n}/head`]) } catch (e) { throw new HttpError(409, `Could not fetch #${ref.n} from origin: ${why(e)}`) }
  const exists = await g(['rev-parse', '-q', '--verify', `refs/heads/${name}`]).then(() => true, () => false)
  try {
    if (!exists) await g(['switch', '-c', name, 'FETCH_HEAD'])
    else { await g(['switch', name]); await g(['merge', '--ff-only', 'FETCH_HEAD']).catch(() => {}) } // a local branch with commits of its own stays as it is
  } catch (e) { throw new HttpError(409, `The checkout did not go through: ${why(e)}`) }
  return { branch: name, line: `Checked out #${ref.n} as ${name}.` }
}

/** Seconds between background fetches per folder (T3's Git fetch interval): the setting, default 30; 0 = never. An older build's `fetchMinutes` still counts until the owner picks again. */
export const fetchSecondsOf = (c: { fetchSeconds?: number; fetchMinutes?: number }): number => c.fetchSeconds ?? (c.fetchMinutes !== undefined ? c.fetchMinutes * 60 : 30)
export const fetchEveryMs = (ctx: Ctx): number => { const sec = fetchSecondsOf(config(ctx)); return sec === 0 ? Infinity : sec * 1000 }
const last = new Map<string, number>() // ponytail: per-folder memory, a restart just fetches once more
/**
 * On the plugin's tick: keep each open session's "behind" count fresh (a fetch per folder every `fetchSeconds`, at most 6 folders a sweep), and with `autoPull` on, fast-forward a clean,
 * idle, unshared checkout that has no commits of its own. Best effort: offline or a refusal just keeps the last state.
 */
export async function syncRemotes(ctx: Ctx, now = Date.now()): Promise<void> {
  if (backgroundPaused(ctx)) return // locked, Low Power Mode or Battery saver on battery: the fetch waits
  const every = scaledMs(ctx, fetchEveryMs(ctx))
  const seen = new Set<string>()
  let n = 0
  for (const s of sessions(ctx).list()) {
    if (n >= 6) break
    const r = liveRec(ctx, s.id) ?? s
    if (r.discardedAt || r.machineId || !r.branch || seen.has(r.cwd) || !fs.existsSync(r.cwd) || (r.live && r.state !== 'idle')) continue
    seen.add(r.cwd)
    if (!lookedAt(ctx, r.id, now)) continue // Battery saver: only a session someone has open
    if (now - (last.get(r.cwd) ?? 0) < every) continue
    last.set(r.cwd, now); n++
    try {
      if (!BRANCH_NAME.test(r.branch)) continue
      await git(r.cwd, ['remote', 'get-url', 'origin'], { timeout: 5_000 }) // no remote: nothing to fetch (throws, caught below)
      await git(r.cwd, ['fetch', 'origin', r.branch], { timeout: 20_000 })
      if (effective(ctx, r.repoId, 'autoPull') !== true || sharedWorktree(ctx, r) || (await git(r.cwd, ['status', '--porcelain'])).trim()) continue
      if (Number((await git(r.cwd, ['rev-list', '--count', `origin/${r.branch}..HEAD`, '--'])).trim()) !== 0) continue
      await pullFf(ctx, r)
    } catch { /* offline, no origin, diverged: keep what we have */ }
  }
}

const sigs = new Map<string, string>()
let cursor = 0
/**
 * Pushes a `codegit` event when a session's branch state (ahead/behind origin, number of changed files) changes, so the Details panel follows git instead of polling it. A sweep reads up to `per`
 * local sessions, round robin; the first reading of a session only remembers it. Best effort: a missing folder or upstream just reads as 0.
 */
export async function watchGit(ctx: Ctx, per = 8): Promise<void> {
  const all = sessions(ctx).list().filter((s) => !s.discardedAt && s.branch && !s.machineId && !s.remote)
  if (!all.length) return
  for (let i = 0; i < Math.min(per, all.length); i++) {
    const s = all[(cursor + i) % all.length]!
    const r = liveRec(ctx, s.id) ?? s
    if (!r.branch || !fs.existsSync(r.cwd) || !BRANCH_NAME.test(r.branch)) continue
    try {
      const [behind = 0, ahead = 0] = (await git(r.cwd, ['rev-list', '--left-right', '--count', `origin/${r.branch}...HEAD`, '--'], { timeout: 10_000 }).catch(() => '0\t0')).trim().split(/\s+/).map(Number)
      const dirty = (await git(r.cwd, ['status', '--porcelain'], { timeout: 10_000 })).split('\n').filter(Boolean).length
      const sig = `${r.branch}|${ahead}|${behind}|${dirty}`
      const before = sigs.get(r.id)
      sigs.set(r.id, sig)
      if (before !== undefined && before !== sig) ctx.hub.publish('codegit', { sessionId: r.id, branch: r.branch, ahead, behind, dirty })
    } catch { /* not a git folder any more */ }
  }
  cursor = (cursor + per) % all.length
}
