import { log } from '../../log.js';
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { CodeMergeJob } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { notifyFailure } from '../../errors.js'
import { HttpError, errMsg, tailOf, uid } from '../../util.js'
import { ntfyNotifier } from '../notify/push.js'
import { branchOf, diffFiles, git, isClean } from './git.js'
import { buildEnv, liveRec, save } from './runner.js'
import { env as clock, merges, repoOf, sessions, type Rec } from './store.js'
import { CtxWeakMap } from '../../rawctx.js'

const QA_TIMEOUT_MS = 20 * 60_000
const TAIL = 20 * 1024
const NO_TESTS = 'Warning: no tests ran (the repo has no test script, only typecheck ran).'

/** Test seam: the QA command runner (stdout and stderr interleaved; `out` is the last 20 KB). */
export const env = {
  sh: (cmd: string, cwd: string, timeoutMs: number, e?: Record<string, string | undefined>): Promise<{ exit: number; out: string }> =>
    new Promise((resolve) => {
      const p = spawn('sh', ['-c', cmd], { cwd, detached: true, ...(e ? { env: e } : {}) })
      let out = ''
      let settled = false
      const fin = (exit: number, o = tailOf(out, TAIL)): void => { if (!settled) (settled = true, clearTimeout(timer), resolve({ exit, out: o })) }
      const add = (b: Buffer) => { out = tailOf(out + b.toString(), TAIL * 2) }
      p.stdout.on('data', add)
      p.stderr.on('data', add)
      const timer = setTimeout(() => { out += `\n[timed out after ${timeoutMs / 60_000} min]`; try { process.kill(-p.pid!, 'SIGKILL') } catch { p.kill('SIGKILL') } }, timeoutMs)
      p.on('error', (err) => fin(127, errMsg(err)))
      p.on('exit', (code) => void setTimeout(() => fin(code ?? 1), 2000).unref()) // grandchildren holding the pipes open must not hang 'close'
      p.on('close', (code) => fin(code ?? 1))
    }),
}

// ---- worker: one promise chain per ctx, so jobs run strictly one at a time in creation order ----
const chains = new CtxWeakMap<Promise<void>>()
const kick = (ctx: Ctx): void => void chains.set(ctx, (chains.get(ctx) ?? Promise.resolve()).then(() => runNext(ctx)).catch((e) => {
  // runNext itself threw (store/IO), outside runJob's try: never leave a job stuck "running".
  const msg = scrub(ctx, errMsg(e))
  for (const j of merges(ctx).list().filter((x) => x.state === 'running')) {
    try { update(ctx, j, { state: 'failed', error: `Merge worker error: ${msg}`.slice(0, 300) }) } catch { /* store down */ }
    const s = recOf(ctx, j.sessionId)
    notifyFailure(ctx, { id: `merge-worker:${j.id}`, agentId: s?.agentId, title: 'Merge job failed', summary: `The merge queue hit an error and stopped "${s?.title ?? 'a session'}". Queue it again.`, source: 'claude-code', scope: 'merge', err: e })
  }
}))
/** Resolves when every job queued so far has finished. */
export const idle = async (ctx: Ctx): Promise<void> => {
  for (let c = chains.get(ctx); c; ) {
    await c
    const n = chains.get(ctx)
    c = n === c ? undefined : n
  }
}

/** The live record when the session is running (so `merge` lands on the shared object), else the stored one. */
const recOf = (ctx: Ctx, id: string): Rec | undefined => liveRec(ctx, id) ?? sessions(ctx).get(id)
const scrub = (ctx: Ctx, s: string): string => ctx.vault?.scrubAll?.(s) ?? s
const TERMINAL = new Set<CodeMergeJob['state']>(['passed', 'failed', 'conflict', 'merged', 'pushed'])

/** Change a job: persist, audit, mirror the state onto the session (and its card). */
function update(ctx: Ctx, job: CodeMergeJob, patch: Partial<CodeMergeJob>): void {
  const stateChanged = patch.state !== undefined && patch.state !== job.state
  Object.assign(job, patch)
  if (stateChanged && TERMINAL.has(job.state) && job.state !== 'pushed') job.endedAt = clock.now()
  merges(ctx).put(job)
  const s = recOf(ctx, job.sessionId)
  if (stateChanged) ctx.audit.log('code_merge', s?.agentId, { jobId: job.id, sessionId: job.sessionId, state: job.state })
  if (s && s.merge?.jobId === job.id && s.merge.state !== job.state) {
    s.merge = { jobId: job.id, state: job.state }
    save(ctx, s, true)
  }
}

const ping = (ctx: Ctx, agentId: string, message: string): void =>
  void Promise.resolve(ntfyNotifier.push(ctx, agentId, { title: 'Claude Code', message })).catch(() => {})

/** `repo.qa` (owner-set, origin 'repo'), else `pnpm typecheck && pnpm test` from the session worktree's package.json scripts (origin 'worktree': the agent could have written them). */
export function qaCommandFor(cwd: string, configured?: string): { cmd: string; origin: 'repo' | 'worktree' } | undefined {
  if (configured) return { cmd: configured, origin: 'repo' }
  try {
    const scripts = (JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {}
    const cmds = ['typecheck', 'test'].filter((k) => scripts[k]).map((k) => `pnpm ${k}`)
    return cmds.length ? { cmd: cmds.join(' && '), origin: 'worktree' } : undefined
  } catch { return undefined }
}

const QA_INPUTS = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$|(^|\/)scripts\//
/** E20: the exact QA command when running it unasked would run something the agent could have written (worktree-derived, or the diff touches package.json, a lockfile or scripts/). */
export async function qaReview(ctx: Ctx, s: Rec): Promise<string | undefined> {
  const repo = repoOf(ctx, s.repoId)
  const q = qaCommandFor(s.cwd, repo?.qa)
  if (!repo || !q) return undefined
  const touched = q.origin === 'worktree' || (await diffFiles(s.cwd, repo.base).catch(() => [])).some((f) => QA_INPUTS.test(f.path))
  return touched ? q.cmd : undefined
}

/** Drains the queue: oldest queued job first, until none is left. */
async function runNext(ctx: Ctx): Promise<void> {
  for (;;) {
    const job = merges(ctx).list().filter((j) => j.state === 'queued').sort((a, b) => a.createdAt - b.createdAt)[0]
    if (!job) return
    update(ctx, job, { state: 'running', startedAt: clock.now() })
    try {
      await runJob(ctx, job)
    } catch (e) {
      update(ctx, job, { state: 'failed', error: scrub(ctx, errMsg(e)) })
    }
  }
}

async function runJob(ctx: Ctx, job: CodeMergeJob): Promise<void> {
  const s = recOf(ctx, job.sessionId)
  const repo = repoOf(ctx, job.repoId)
  const fail = (error: string, extra: Partial<CodeMergeJob> = {}): void => update(ctx, job, { state: 'failed', error, ...extra })
  if (!s || !repo) return fail(!s ? 'The session is gone' : 'The repo is no longer configured')
  const branch = await branchOf(job.cwd)
  if (branch === 'HEAD') return fail('The session is not on a branch')
  job.branch = branch

  // 1. clean
  if (!(await isClean(job.cwd))) return fail(`Uncommitted changes on ${branch}; steer the session to commit first`)

  // 2. QA
  const qa = qaCommandFor(job.cwd, repo.qa)?.cmd
  if (!qa) return fail('No QA command for this repo')
  update(ctx, job, { qaCommand: qa })
  const head = (await git(job.cwd, ['rev-parse', 'HEAD'])).trim()
  const r = await env.sh(qa, job.cwd, QA_TIMEOUT_MS, buildEnv(ctx, 'cli'))
  const qaTail = scrub(ctx, tailOf(r.out, TAIL))
  if (r.exit !== 0) {
    fail(`QA failed (exit ${r.exit})`, { qaExit: r.exit, qaTail })
    ping(ctx, s.agentId, `QA failed: ${s.title}`.slice(0, 100))
    return
  }
  if (!(await isClean(job.cwd)) || (await git(job.cwd, ['rev-parse', 'HEAD'])).trim() !== head) return fail('The branch changed during QA; queue it again', { qaExit: 0, qaTail })
  if (job.mode === 'qa') return update(ctx, job, { state: 'passed', qaExit: 0, qaTail })
  job.qaExit = 0
  job.qaTail = qaTail

  // 3. merge into the target checkout
  const target = repo.mergeInto
  if (!target) return fail('Set a merge target for this repo')
  if (!(await isClean(target))) return fail(`The merge target ${target} has uncommitted changes`)
  const into = await branchOf(target)
  if (into === 'HEAD') return fail(`The merge target ${target} is not on a branch`)
  try {
    await git(target, ['merge', '--no-ff', '--no-edit', branch])
  } catch (e) {
    const paths = (await git(target, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').filter(Boolean)
    await git(target, ['merge', '--abort']).catch(() => {})
    if (!paths.length) throw e
    return update(ctx, job, { state: 'conflict', error: `Conflicts: ${paths.join(', ')}` })
  }
  // 4. QA again on the merged tree: the branch passing says nothing about the combination. Failure undoes the merge commit.
  const post = await env.sh(qa, target, QA_TIMEOUT_MS, buildEnv(ctx, 'cli'))
  if (post.exit !== 0) {
    await git(target, ['reset', '--hard', 'ORIG_HEAD']) // set by the merge just above; target was clean before it
    fail(`QA failed on the merged result in ${into} (exit ${post.exit}); the merge was undone`, { qaExit: post.exit, qaTail: scrub(ctx, tailOf(post.out, TAIL)) })
    ping(ctx, s.agentId, `QA failed after merge: ${s.title}`.slice(0, 100))
    return
  }
  const noTests = !repo.qa && !/\btest\b/.test(qa) // auto-detected and no test script: only typecheck ran
  const tail = scrub(ctx, tailOf(post.out, TAIL))
  update(ctx, job, { state: 'merged', mergedInto: into, qaTail: noTests ? `${NO_TESTS}\n${tail}`.trim() : tail })
  try { // the merge is done: a failing notification must not flip the job to failed
    ctx.inbox.publish({
      id: `merge:${job.id}`, pluginId: 'claude-code', agentId: s.agentId, kind: 'result', title: `Ready to push: ${s.title}`,
      summary: `Merged ${branch} into ${into}. Push?${noTests ? ` ${NO_TESTS}` : ''}`, actionable: true, href: s.cardId ? `chat/${s.agentId}?entry=${s.cardId}` : `chat/${s.agentId}`,
      actions: [{ id: 'push', label: 'Push' }],
    })
    ping(ctx, s.agentId, 'QA passed, ready to push')
  } catch (e) { log.error('claude-code', '[claude-code] merge notify failed:', { extra: errMsg(e) }) }
}

// ---- public API ----
export function enqueue(ctx: Ctx, sessionId: string, mode: CodeMergeJob['mode']): CodeMergeJob {
  if (ctx.plugins.isOff('claude-code')) throw new HttpError(404, 'Claude Code is off. Turn it on from the Apps page')
  const s = recOf(ctx, sessionId)
  if (!s) throw new HttpError(404, 'No such session')
  if (s.state === 'running' || s.state === 'waiting') throw new HttpError(409, 'Wait for the session to finish its turn (or stop it) before merging')
  if (merges(ctx).list().some((j) => j.sessionId === sessionId && (j.state === 'queued' || j.state === 'running'))) throw new HttpError(409, 'This session already has a merge job in progress')
  const job: CodeMergeJob = { id: uid(), sessionId, repoId: s.repoId, branch: s.branch ?? '', cwd: s.cwd, mode, state: 'queued', createdAt: clock.now() }
  merges(ctx).put(job)
  ctx.audit.log('code_merge', s.agentId, { jobId: job.id, sessionId, state: 'queued' })
  s.merge = { jobId: job.id, state: 'queued' }
  save(ctx, s, true)
  kick(ctx)
  return job
}

const pushing = new Set<string>()
/** Plain `git push` in the merge target; only from 'merged'. */
export async function push(ctx: Ctx, jobId: string): Promise<void> {
  if (ctx.plugins.isOff('claude-code')) throw new HttpError(404, 'Claude Code is off. Turn it on from the Apps page')
  const job = merges(ctx).get(jobId)
  if (!job) throw new HttpError(404, 'No such merge')
  if (job.state !== 'merged') throw new HttpError(409, 'Only a merged job can be pushed')
  const target = repoOf(ctx, job.repoId)?.mergeInto
  if (!target) throw new HttpError(400, 'The repo has no merge target')
  if (pushing.has(job.id)) throw new HttpError(409, 'This push is already running')
  pushing.add(job.id)
  try {
    if ((await branchOf(target)) !== job.mergedInto) throw new HttpError(409, `The merge target is no longer on ${job.mergedInto}`)
    await git(target, ['push'], { timeout: 120_000 })
  } catch (e) {
    if (e instanceof HttpError) throw e
    const x = e as { stderr?: unknown }
    update(ctx, job, { error: scrub(ctx, tailOf(String(x.stderr || errMsg(e)), 2000)) })
    throw new HttpError(500, job.error ?? 'Push failed')
  } finally {
    pushing.delete(job.id)
  }
  delete job.error
  update(ctx, job, { state: 'pushed', pushedAt: clock.now() })
  ctx.inbox.retract(`merge:${job.id}`)
}

/** Boot: a job left 'running' failed with the server; a half-done merge in its target is aborted. Orphaned queued jobs resume. */
export async function recoverMerges(ctx: Ctx): Promise<void> {
  for (const job of merges(ctx).list()) {
    if (job.state !== 'running') continue
    const target = repoOf(ctx, job.repoId)?.mergeInto
    if (target) {
      const inMerge = await git(target, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).then(() => true, () => false)
      if (inMerge) await git(target, ['merge', '--abort']).catch(() => {})
    }
    update(ctx, job, { state: 'failed', error: 'server restarted' })
  }
  if (merges(ctx).list().some((j) => j.state === 'queued')) kick(ctx)
}

const Create = z.object({ sessionId: z.string().min(1), mode: z.enum(['qa', 'merge']).default('merge') })
export function mergeRoutes(app: Hono, ctx: Ctx): void {
  const get = (id: string): CodeMergeJob => {
    const j = merges(ctx).get(id)
    if (!j) throw new HttpError(404, 'No such merge')
    return j
  }
  app.get('/api/claude-code/merges', (c) => c.json(merges(ctx).list().sort((a, b) => b.createdAt - a.createdAt)))
  app.post('/api/claude-code/merges', async (c) => {
    const p = Create.safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    return c.json(enqueue(ctx, p.data.sessionId, p.data.mode), 201)
  })
  app.post('/api/claude-code/merges/:id/push', async (c) => (await push(ctx, get(c.req.param('id')).id), c.json(get(c.req.param('id')))))
  app.delete('/api/claude-code/merges/:id', (c) => {
    const j = get(c.req.param('id'))
    if (j.state !== 'queued') throw new HttpError(409, 'Only a queued job can be removed')
    merges(ctx).del(j.id)
    const s = recOf(ctx, j.sessionId)
    if (s?.merge?.jobId === j.id) (delete s.merge, save(ctx, s, true))
    return c.json({ ok: true })
  })
  app.get('/api/claude-code/sessions/:id/diff', async (c) => {
    const s = sessions(ctx).get(c.req.param('id'))
    if (!s) throw new HttpError(404, 'No such session')
    const repo = repoOf(ctx, s.repoId)
    if (!repo) throw new HttpError(404, 'No such repo')
    return c.json({ files: await diffFiles(s.cwd, repo.base).catch((e) => { throw new HttpError(400, errMsg(e)) }) })
  })
}
