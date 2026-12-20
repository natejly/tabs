import fs from 'node:fs'
import path from 'node:path'
import type { CodeCleanupReport, CodeCleanupRules, CodeConfig, CodeRepo } from '@boathouse/protocol'
import type { Context, Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { gather } from './facts.js'
import { git, worktreeParent, worktrees } from './git.js'
import { liveRec } from './runner.js'
import { cleanupWorktree, sharedWorktree } from './finish.js'
import { ownWorktree } from './ship.js'
import { config, env as clock, repoOf, sessions, type Rec } from './store.js'

const DAY = 86_400_000
const HOUR = 3_600_000

/** The rules that apply to a repo: its own override (`'off'` = none), else the global ones. Undefined = nothing is on. */
export function rulesFor(c: Pick<CodeConfig, 'cleanup'>, repo: Pick<CodeRepo, 'cleanup'> | undefined): CodeCleanupRules | undefined {
  const r = repo?.cleanup === 'off' ? undefined : repo?.cleanup ?? c.cleanup
  return r?.enabled ? r : undefined
}
const lastActive = (s: Rec): number => Math.max(s.endedAt ?? 0, s.startedAt ?? 0, s.createdAt ?? 0, s.result?.at ?? 0)

/** Which rule (in words) makes this session's worktree go now, or undefined. Pure: the git facts are passed in. */
export function matchRule(s: Pick<Rec, 'endedAt' | 'startedAt' | 'createdAt' | 'result' | 'settledAt'>, r: CodeCleanupRules, f: { dirty?: boolean; commitsAhead?: number }, now: number): string | undefined {
  if (r.onMerged && s.result?.pr?.state === 'merged') return 'its pull request is merged'
  if (r.settledDays && s.settledAt && now - s.settledAt > r.settledDays * DAY) return `settled more than ${r.settledDays} days ago`
  if (r.inactiveDays && now - lastActive(s as Rec) > r.inactiveDays * DAY) return `inactive for more than ${r.inactiveDays} days`
  if (r.noCommits && f.commitsAhead === 0 && f.dirty === false) return 'no commits of its own'
  return undefined
}

/** The untracked (not ignored) files of a worktree when they are all that git sees changed; undefined when a tracked file is edited or git cannot say. */
export async function untrackedOnly(cwd: string): Promise<string[] | undefined> {
  try {
    const lines = (await git(cwd, ['status', '--porcelain'])).split('\n').filter(Boolean)
    if (!lines.length || lines.some((l) => !l.startsWith('?? '))) return undefined
    return (await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean)
  } catch { return undefined }
}

/** Delete listed files under `cwd`; a path that would leave it (.. or a link) is skipped. Only called for the 'tracked' keep level, whose point is that new files do not keep a worktree. */
export function dropFiles(cwd: string, rel: string[]): void {
  const root = fs.realpathSync(cwd)
  for (const r of rel) {
    const p = path.resolve(root, r)
    if (!p.startsWith(root + path.sep)) continue
    try { if (!fs.lstatSync(p).isDirectory()) fs.rmSync(p) } catch { /* gone already */ }
  }
}

/** Bytes under a folder, capped at 100k entries (a size to report, not an audit). */
export function dirBytes(dir: string): number {
  let total = 0, seen = 0
  const stack = [dir]
  while (stack.length && seen < 100_000) {
    const d = stack.pop()!
    let list: fs.Dirent[] = []
    try { list = fs.readdirSync(d, { withFileTypes: true }) } catch { continue }
    for (const e of list) {
      seen++
      const p = path.join(d, e.name)
      if (e.isDirectory()) stack.push(p)
      else if (e.isFile()) { try { total += fs.statSync(p).size } catch { /* gone */ } }
    }
  }
  return total
}

/** Delete files older than `days` directly inside `dir` (never recursive, never a folder). `match` limits which names count. Returns how many went and their bytes. */
export function sweepOld(dir: string, days: number | undefined, now: number, match: (name: string) => boolean = () => true): { n: number; bytes: number } {
  const out = { n: 0, bytes: 0 }
  if (!days || days < 1) return out
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return out }
  for (const name of names) {
    if (!match(name)) continue
    const p = path.join(dir, name)
    try {
      const st = fs.lstatSync(p)
      if (!st.isFile() || now - st.mtimeMs <= days * DAY) continue
      fs.rmSync(p)
      out.n++; out.bytes += st.size
    } catch { /* in use or already gone */ }
  }
  return out
}

const lastOf = new CtxWeakMap<{ report?: CodeCleanupReport; at: number; busy: boolean }>()
const stateOf = (ctx: Ctx) => lastOf.get(ctx) ?? (lastOf.set(ctx, { at: 0, busy: false }), lastOf.get(ctx)!)
export const lastReport = (ctx: Ctx): CodeCleanupReport | undefined => stateOf(ctx).report

/**
 * One cleanup run. Per session the rules only NAME a candidate; the removal itself is finish.ts cleanupWorktree (plain `git worktree remove` and `branch -d`, never forced,
 * so unpushed commits, uncommitted work and a worktree another session holds stay). `dryRun` lists what would go. Live or waiting sessions are never candidates.
 */
export async function runCleanup(ctx: Ctx, { dryRun = false, now = clock.now() }: { dryRun?: boolean; now?: number } = {}): Promise<CodeCleanupReport> {
  const cfg = config(ctx)
  const rep: CodeCleanupReport = { at: now, dryRun, removed: [], kept: [], orphaned: [], failed: [], files: { captures: 0, logs: 0 }, bytes: 0 }
  for (const s of sessions(ctx).list()) {
    const repo = repoOf(ctx, s.repoId)
    const rules = rulesFor(cfg, repo)
    if (!rules || !repo || s.remote || s.vcs === 'none' || !s.branch || s.cwd === repo.path || !ownWorktree(s, repo.path) || !fs.existsSync(s.cwd)) continue
    const row = { id: s.id, title: s.title, path: s.cwd }
    if (s.live || liveRec(ctx, s.id)?.live || s.state === 'running' || s.state === 'waiting' || s.state === 'queued') { rep.kept.push({ ...row, why: 'a session is working in it' }); continue }
    if (sharedWorktree(ctx, s)) { rep.kept.push({ ...row, why: 'another session is using it' }); continue }
    const f = await gather({ cwd: s.cwd, branch: s.branch, ship: s.ship, prev: s.result, now, fallbackBase: repo.base, noPr: true }).catch(() => undefined)
    if (!f || f.dirty === undefined || f.commitsAhead === undefined) { rep.kept.push({ ...row, why: 'git could not be read to check it' }); continue }
    const rule = matchRule(s, rules, f, now)
    if (!rule) continue
    const loose = f.dirty && rules.keep === 'tracked' ? await untrackedOnly(s.cwd) : undefined // 'tracked' level: new files alone do not keep it
    if (f.dirty && !loose) { rep.kept.push({ ...row, why: rules.keep === 'tracked' ? 'edited tracked files' : 'uncommitted changes' }); continue }
    if (f.commitsAhead > 0 && !f.pushed) { rep.kept.push({ ...row, why: `${f.commitsAhead} commit${f.commitsAhead === 1 ? '' : 's'} not pushed` }); continue }
    if (rules.keep === 'files' && (await git(s.cwd, ['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z']).catch(() => 'x')).trim()) { rep.kept.push({ ...row, why: 'it holds ignored local files' }); continue }
    const bytes = dirBytes(s.cwd)
    if (loose && !dryRun) dropFiles(s.cwd, loose)
    if (dryRun) { rep.removed.push({ ...row, rule, bytes }); rep.bytes += bytes; continue }
    await cleanupWorktree(ctx, s.id).catch((e) => { rep.failed.push({ id: s.id, path: s.cwd, why: String((e as Error).message).slice(0, 160) }) })
    const after = sessions(ctx).get(s.id)
    if (after?.result?.worktreeGone || !fs.existsSync(s.cwd)) { rep.removed.push({ ...row, rule, bytes }); rep.bytes += bytes }
    else if (!rep.failed.some((x) => x.id === s.id)) rep.kept.push({ ...row, why: after?.result?.worktreeKept ?? 'git kept it' })
  }
  // Worktrees under a managed folder that no session names: reported, never removed (they may be the owner's). Stale admin entries of vanished folders are pruned.
  for (const repo of cfg.repos) {
    if (repo.vcs === 'none' || !fs.existsSync(repo.path)) continue
    const parent = worktreeParent(repo, cfg)
    const owned = new Set(sessions(ctx).list().map((x) => x.cwd))
    const list = await worktrees(repo.path).catch(() => [])
    for (const w of list) if (w.path !== repo.path && w.path.startsWith(parent + path.sep) && !owned.has(w.path) && fs.existsSync(w.path)) rep.orphaned.push({ path: w.path, ...(w.branch ? { branch: w.branch } : {}) })
    if (!dryRun && list.some((w) => !fs.existsSync(w.path) && !w.locked)) await git(repo.path, ['worktree', 'prune']).catch(() => {})
  }
  const root = ctx.cfg.dataRoot
  if (!dryRun && root && root !== ':memory:') {
    for (const dir of [path.join(root, 'captures'), path.join(root, 'boathouse-browser', 'captures')]) { const r = sweepOld(dir, cfg.captureRetentionDays, now); rep.files.captures += r.n; rep.bytes += r.bytes }
    const r = sweepOld(path.join(root, 'logs'), cfg.logRetentionDays, now, (n) => /\.log\.\d+$/.test(n)) // rotated files only: the live log is never touched
    rep.files.logs += r.n; rep.bytes += r.bytes
  }
  if (!dryRun) stateOf(ctx).report = rep
  return rep
}

/** From the 15 s tick: once an hour, and once soon after start. Off until a rule set is enabled (or a retention is set). */
export async function cleanupTick(ctx: Ctx, force = false): Promise<void> {
  const st = stateOf(ctx), cfg = config(ctx), now = clock.now()
  if (st.busy || (!force && now - st.at < HOUR)) return
  if (!cfg.cleanup?.enabled && !cfg.repos.some((r) => r.cleanup && r.cleanup !== 'off') && !cfg.captureRetentionDays && !cfg.logRetentionDays) return
  st.busy = true; st.at = now
  try { await runCleanup(ctx) } catch { /* the next hour tries again */ } finally { st.busy = false }
}

export function cleanupRoutes(app: Hono, ctx: Ctx, denyNonOwner: (c: Context) => Response | undefined): void {
  app.get('/api/claude-code/cleanup/report', (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(lastReport(ctx) ?? null) })
  app.post('/api/claude-code/cleanup/run', async (c) => { const no = denyNonOwner(c); if (no) return no; return c.json(await runCleanup(ctx, { dryRun: c.req.query('dry') === '1' })) })
}
