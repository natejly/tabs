// Part B of the thin coding flow: PR mirror, done + safe cleanup, discard, Inbox items, legacy report, wake-gap guard.
// A real local bare remote stands in for GitHub and a fake `gh` on PATH answers PR lookups. Nothing here touches a real remote.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { done, Gate, init, installFake, newRec, say, setup, toolResult, toolUse } from './fakesdk.js'
import { fakeGh, fixture, type FakeGh, type Fix } from './gitfix.js'
import { mem } from './memory.js'
import { cleanupWorktree, pollPrs } from './finish.js'
import { ownWorktree } from './ship.js'
import { buildReport } from './report.js'
import { lockSessionWorktrees } from './wtsafe.js'
import plugin from './index.js'
import { create, env as runnerEnv, liveRec, recoverAll, resume, save, stop, tick, watch } from './runner.js'
import { sessionRoutes } from './routes.sessions.js'
import { config, env as clock, events, saveConfig, sessions, type Rec } from './store.js'
import { env as watchEnv } from './watch.js'

const URL7 = 'https://github.com/o/r/pull/7'
interface X { ctx: Ctx; agentId: string; fix: Fix; gh: FakeGh; get(id: string): Rec; task(name: string, o?: TaskOpts): Rec; merged(r: Rec, state?: string): void; app(kind?: string): Hono; items(): { id: string; title: string; summary: string; href: string; actionable: boolean; actions?: { url?: string }[] }[]; tick(ms: number): void }
interface TaskOpts { commit?: boolean; push?: boolean; dirty?: boolean; over?: Partial<Rec> }

function h(name: string, fn: (x: X) => Promise<void>, o: { scripts?: Parameters<typeof installFake>[0] } = {}): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plugin])
    const fix = fixture()
    const gh = fakeGh()
    const restorePath = gh.install('gh')
    const fake = installFake(o.scripts ?? [])
    const origLevel = mem.level, origNow = clock.now, origTranscript = watchEnv.transcript
    mem.level = () => 50
    let skew = 0
    clock.now = () => Date.now() + skew
    watchEnv.transcript = () => undefined
    setup(ctx, fix.repo)
    const agentId = ctx.agents.ensureMain().id
    const x: X = {
      ctx, agentId, fix, gh, get: (id) => sessions(ctx).get(id)!,
      tick: (ms) => { skew += ms },
      task(n, t = {}) {
        const wt = path.join(fix.repo, '.claude', 'worktrees', n)
        fix.g(fix.repo, 'worktree', 'add', '-q', '-b', n, wt, 'origin/main')
        if (t.commit) { fs.writeFileSync(path.join(wt, `${n}.txt`), 'x\n'); fix.g(wt, 'add', '.'); fix.g(wt, 'commit', '-q', '-m', n) }
        if (t.push) fix.g(wt, 'push', '-q', '-u', 'origin', n)
        if (t.dirty) fs.writeFileSync(path.join(wt, 'dirty.txt'), 'd\n')
        const rec = newRec(agentId, wt, { id: `s-${n}`, state: 'idle', branch: n, title: `Task ${n}`, ship: { mode: 'pr', base: 'origin/main', authorised: true }, result: { at: 1, branch: n, base: 'origin/main', reviewOn: 'pr', pushed: !!t.push, commitsAhead: t.commit ? 1 : 0, dirty: false, pr: { url: URL7, number: 7, state: 'open', draft: false, checks: 'pending', verifiedAt: 1 } }, ...t.over })
        save(ctx, rec, true)
        return rec
      },
      merged(r, state = 'MERGED') { const j = { url: URL7, headRefName: r.branch!, state }; gh.pr(r.branch!, j); gh.pr(URL7, j) },
      app(kind = 'owner') {
        const app = new Hono()
        app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() })
        app.onError((e, c) => c.json({ error: String(e) }, ((e as { status?: number }).status ?? 500) as 404))
        sessionRoutes(app, ctx)
        return app
      },
      items: () => ctx.inbox.list().filter((i) => i.id.startsWith('code:')),
    }
    try { await fn(x) } finally {
      for (const s of sessions(ctx).list()) await import('./runner.js').then((m) => m.stop(ctx, s.id)).catch(() => {})
      fake.restore(); restorePath(); mem.level = origLevel; clock.now = origNow; watchEnv.transcript = origTranscript
      await new Promise((r) => setTimeout(r, 50))
      cleanup(); fix.cleanup(); gh.cleanup()
    }
  })
}
const branches = (x: X): string => x.fix.g(x.fix.repo, 'branch', '--list').trim()
const exists = (r: Rec): boolean => fs.existsSync(r.cwd)

// ---- PR mirror and done ----
h('PR merged upstream: the poll marks done, removes a clean pushed worktree and its branch, and a second poll changes nothing', async (x) => {
  const r = x.task('t-merged', { commit: true, push: true })
  x.merged(r)
  await pollPrs(x.ctx)
  const d = x.get(r.id)
  assert.equal(d.result?.pr?.state, 'merged')
  assert.equal(d.phase, 'done')
  assert.equal(exists(r), false)
  assert.doesNotMatch(branches(x), /t-merged/)
  assert.equal(d.result?.worktreeGone, true)
  assert.equal(d.result?.worktreeKept, undefined)
  const snap = JSON.stringify(d)
  x.tick(5 * 60_000)
  await pollPrs(x.ctx)
  assert.equal(JSON.stringify(x.get(r.id)), snap, 'done records are not polled or touched again')
  for (const c of x.gh.calls()) assert.match(c, /^pr view \S+ --json /) // read-only gh, nothing else
})

h('autoCleanup off: a merged PR still marks done but the worktree and branch stay', async (x) => {
  saveConfig(x.ctx, { ...config(x.ctx), autoCleanup: false })
  const r = x.task('t-keep', { commit: true, push: true })
  x.merged(r)
  await pollPrs(x.ctx)
  assert.equal(x.get(r.id).phase, 'done')
  assert.ok(exists(r))
  assert.match(branches(x), /t-keep/)
  assert.equal(x.get(r.id).result?.worktreeGone, undefined)
})

const folderTask = (x: X, name: string, own: boolean): { rec: Rec; wt: string; out: string } => {
  const out = fs.mkdtempSync(path.join(x.fix.dir, 'out-'))
  const wt = path.join(out, 'Repo-abc', name.split('/').pop()!)
  x.fix.g(x.fix.repo, 'worktree', 'add', '-q', '-b', name, wt, 'origin/main')
  fs.writeFileSync(path.join(wt, 'pf.txt'), 'x\n'); x.fix.g(wt, 'add', '.'); x.fix.g(wt, 'commit', '-q', '-m', 'pf'); x.fix.g(wt, 'push', '-q', '-u', 'origin', name)
  const rec = newRec(x.agentId, wt, { id: `s-${name.replace(/\W/g, '')}`, state: 'idle', branch: name, title: 'pf', ...(own ? { madeWt: wt } : {}), ship: { mode: 'pr', base: 'origin/main', authorised: true }, result: { at: 1, branch: name, base: 'origin/main', pushed: true } })
  save(x.ctx, rec, true)
  return { rec, wt, out }
}

h('autoCleanup on: a prefixed branch in a custom folder is removed after merge, even after the location setting changed back', async (x) => {
  const { rec, wt, out } = folderTask(x, 'bh/pf', true)
  saveConfig(x.ctx, { ...config(x.ctx), worktreeLocation: 'folder', worktreeFolder: out })
  saveConfig(x.ctx, { ...config(x.ctx), worktreeLocation: 'repo' }) // changed since the session was made
  x.merged(rec)
  await pollPrs(x.ctx)
  assert.equal(fs.existsSync(wt), false)
  assert.doesNotMatch(branches(x), /bh\/pf/)
  assert.equal(x.get(rec.id).result?.worktreeGone, true)
})

h('a worktree Tabs did not record is not treated as its own outside the default layout', async (x) => {
  const { rec, wt } = folderTask(x, 'bh/foreign', false)
  x.merged(rec)
  await pollPrs(x.ctx)
  assert.ok(fs.existsSync(wt))
  assert.match(String(x.get(rec.id).result?.worktreeKept), /not a task worktree/)
})

h('deleting the Bot prunes its folder-mode worktree and branch', async (x) => {
  const { rec, wt } = folderTask(x, 'bh/botdel', true)
  await plugin.onAgentDelete!(x.ctx, x.agentId)
  assert.equal(fs.existsSync(wt), false)
  assert.doesNotMatch(branches(x), /bh\/botdel/)
  assert.equal(sessions(x.ctx).get(rec.id), undefined)
})

h('saving config is not blocked by a stale repo path, but a newly typed bad path or hostile folder is refused', async (x) => {
  const put = (c: unknown) => x.app().request('/api/claude-code/config', { method: 'PUT', body: JSON.stringify(c), headers: { 'content-type': 'application/json' } })
  const stale = path.join(x.fix.dir, 'gone')
  fs.mkdirSync(path.join(stale, '.git'), { recursive: true })
  saveConfig(x.ctx, { ...config(x.ctx), repos: [...config(x.ctx).repos, { id: 'old', label: 'Old', path: stale, base: 'origin/main' }] })
  fs.rmSync(stale, { recursive: true })
  const cur = config(x.ctx)
  assert.equal((await put({ ...cur, autoCleanup: false })).status, 200)
  assert.equal(config(x.ctx).autoCleanup, false)
  assert.equal(config(x.ctx).repos.some((r) => r.trusted), false) // "Trust this project" is off until the owner turns it on
  assert.equal((await put({ ...cur, repos: cur.repos.map((r, i) => (i === 0 ? { ...r, trusted: true } : r)) })).status, 200)
  assert.equal(config(x.ctx).repos[0]!.trusted, true) // and the flag survives the save and the read back
  assert.equal((await put({ ...cur, repos: [...cur.repos, { id: 'new', label: 'New', path: path.join(x.fix.dir, 'nope'), base: 'origin/main' }] })).status, 400)
  assert.equal((await put({ ...cur, worktreeLocation: 'folder', worktreeFolder: '/' })).status, 400)
  assert.equal((await put({ ...cur, worktreeLocation: 'folder', worktreeFolder: path.join(x.fix.repo, '.git') })).status, 400)
})

h('a sibling started on another session\'s worktree does not own it: cleanup and Bot-delete leave the first intact', async (x) => {
  installFake([[init(), say('a'), done()], [init('sdk-2'), say('b'), done()]])
  const s1 = await create(x.ctx, { agentId: x.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'one', title: 'One', worktree: 'new' }) as Rec
  await waitFor(() => !liveRec(x.ctx, s1.id) || x.get(s1.id).state === 'idle')
  const s2 = await create(x.ctx, { agentId: x.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'two', title: 'Two', worktree: s1.cwd }) as Rec
  assert.equal(x.get(s1.id).madeWt, s1.cwd)
  assert.equal(x.get(s2.id).madeWt, '')
  assert.equal(x.get(s2.id).cwd, s1.cwd)
  assert.equal(ownWorktree(x.get(s2.id)), false)
  await waitFor(() => !liveRec(x.ctx, s2.id) || x.get(s2.id).state === 'idle')
  await cleanupWorktree(x.ctx, s2.id)
  assert.ok(exists(s1), 'S1 worktree survives cleanup of S2')
  assert.match(String(x.get(s2.id).result?.worktreeKept), /not a task worktree/)
  const rec2 = x.get(s2.id); sessions(x.ctx).put({ ...rec2, agentId: 'other-bot' })
  await plugin.onAgentDelete!(x.ctx, 'other-bot')
  assert.ok(exists(s1), 'S1 worktree survives Bot-delete of S2')
})

h('cleanup refuses while another live session shares the folder', async (x) => {
  const { rec, wt } = folderTask(x, 'bh/shared', true)
  save(x.ctx, newRec(x.agentId, wt, { id: 's-peer', state: 'idle', branch: 'bh/shared', madeWt: '' }), true)
  x.merged(rec)
  await pollPrs(x.ctx)
  assert.ok(fs.existsSync(wt))
  assert.match(String(x.get(rec.id).result?.worktreeKept), /another session/)
})

h('PR merged but the worktree is dirty: kept with the reason, still done', async (x) => {
  const r = x.task('t-dirty', { commit: true, push: true, dirty: true })
  x.merged(r)
  await pollPrs(x.ctx)
  const d = x.get(r.id)
  assert.deepEqual([d.phase, d.result?.worktreeKept], ['done', 'uncommitted changes'])
  assert.ok(exists(r))
  assert.match(branches(x), /t-dirty/)
})

h('PR merged with a commit that was never pushed: worktree and branch kept, with the reason', async (x) => {
  const r = x.task('t-unpushed', { commit: true, push: false })
  x.merged(r)
  await pollPrs(x.ctx)
  const d = x.get(r.id)
  assert.deepEqual([d.phase, d.result?.worktreeKept], ['done', '1 commit not pushed'])
  assert.ok(exists(r))
  assert.match(branches(x), /t-unpushed/)
})

h('PR closed unmerged: done, but the folder stays (the owner may resume it); the owner\'s Discard still cleans up (a merged PR cleans on its own: the test above)', async (x) => {
  const a = x.task('t-closed-clean', { commit: true, push: true })
  x.merged(a, 'CLOSED')
  await pollPrs(x.ctx)
  assert.deepEqual([x.get(a.id).phase, x.get(a.id).result?.pr?.state, exists(a), x.get(a.id).result?.worktreeGone], ['done', 'closed', true, undefined])
  assert.ok(x.fix.g(x.fix.repo, 'branch', '--list', 't-closed-clean').includes('t-closed-clean'))
  await discard(x.ctx, a.id)
  assert.equal(exists(a), false, 'Discard cleans a clean, pushed worktree as before')
})

h('still open: result.pr is refreshed (checks, draft), the card follows, and polls are at most every 2 minutes', async (x) => {
  const r = x.task('t-open', { commit: true, push: true })
  x.gh.pr(URL7, { url: URL7, headRefName: 't-open', isDraft: true, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] })
  await pollPrs(x.ctx)
  const d = x.get(r.id)
  assert.deepEqual([d.phase, d.result?.pr?.state, d.result?.pr?.draft, d.result?.pr?.checks], ['ready', 'open', true, 'passed'])
  assert.ok(d.result!.pr!.verifiedAt > 1)
  const card = x.ctx.tx.get(d.cardId!)!.body as { data: { pr: { checks: string } } }
  assert.equal(card.data.pr.checks, 'passed')
  const n = x.gh.calls().length
  await pollPrs(x.ctx)
  assert.equal(x.gh.calls().length, n, 'no second call within two minutes')
  x.tick(121_000)
  await pollPrs(x.ctx)
  assert.equal(x.gh.calls().length, n + 1)
})

h('a poll failure is recorded and never changes phase, state or the worktree', async (x) => {
  const r = x.task('t-fail', { commit: true, push: true })
  x.gh.offline() // gh cannot reach github and no PR file exists
  await assert.doesNotReject(pollPrs(x.ctx))
  const d = x.get(r.id)
  assert.deepEqual([d.phase, d.result?.pr?.state, exists(r)], ['ready', 'open', true])
  assert.match(d.result?.lastPollError ?? '', /error connecting to api\.github\.com/)
  x.merged(r, 'OPEN'); x.tick(121_000)
  await pollPrs(x.ctx)
  assert.equal(x.get(r.id).result?.lastPollError, undefined, 'a good poll clears it')
})

// ---- refresh and discard ----
h('POST refresh re-reads facts and the PR now and returns the public record; owner only', async (x) => {
  const r = x.task('t-refresh', { commit: true, push: true })
  x.merged(r)
  assert.equal((await x.app('device').request(`/api/claude-code/sessions/${r.id}/refresh`, { method: 'POST' })).status, 403)
  assert.equal(x.get(r.id).phase, 'ready')
  const res = await x.app().request(`/api/claude-code/sessions/${r.id}/refresh`, { method: 'POST' })
  assert.equal(res.status, 200)
  const j = await res.json() as Rec
  assert.deepEqual([j.phase, j.result?.pr?.state, 'cardId' in j], ['done', 'merged', false])
  assert.equal((await x.app().request('/api/claude-code/sessions/nope/refresh', { method: 'POST' })).status, 404)
})

h('GET repo branches: origin branches for the Base select; unknown repo 404', async (x) => {
  const res = await x.app().request('/api/claude-code/repos/r1/branches')
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { branches: ['origin/main'] })
  assert.equal((await x.app().request('/api/claude-code/repos/nope/branches')).status, 404)
})

h('GET diff: per-file patches against the base the task started from, uncommitted files too; owner only; gone folder is a plain 409', async (x) => {
  const r = x.task('t-diff', { commit: true, push: true, dirty: true })
  assert.equal((await x.app('device').request(`/api/claude-code/sessions/${r.id}/diff`)).status, 403)
  const res = await x.app().request(`/api/claude-code/sessions/${r.id}/diff`)
  assert.equal(res.status, 200)
  const j = await res.json() as { base: string; files: { path: string; status: string; patch?: string }[] }
  assert.equal(j.base, 'origin/main')
  assert.deepEqual(j.files.map((f) => [f.path, f.status]).sort(), [['dirty.txt', '?'], ['t-diff.txt', 'A']])
  assert.match(j.files.find((f) => f.path === 't-diff.txt')!.patch!, /\+x/)
  fs.rmSync(r.cwd, { recursive: true, force: true })
  assert.equal((await x.app().request(`/api/claude-code/sessions/${r.id}/diff`)).status, 409)
  assert.equal((await x.app().request('/api/claude-code/sessions/nope/diff')).status, 404)
})

h('discard: clean pushed work is removed; a dirty tree or unpushed commits are kept and the reason is in the record', async (x) => {
  const a = x.task('d-clean', { commit: true, push: true })
  const b = x.task('d-dirty', { commit: true, push: true, dirty: true })
  const c = x.task('d-ahead', { commit: true, push: false })
  assert.equal((await x.app('device').request(`/api/claude-code/sessions/${a.id}/discard`, { method: 'POST' })).status, 403)
  for (const r of [a, b, c]) assert.equal((await x.app().request(`/api/claude-code/sessions/${r.id}/discard`, { method: 'POST' })).status, 200)
  assert.deepEqual([x.get(a.id).phase, !!x.get(a.id).discardedAt, exists(a)], ['done', true, false])
  assert.deepEqual([x.get(b.id).phase, exists(b), x.get(b.id).result?.worktreeKept], ['done', true, 'uncommitted changes'])
  assert.deepEqual([x.get(c.id).phase, exists(c), x.get(c.id).result?.worktreeKept], ['done', true, '1 commit not pushed'])
  assert.equal(fs.readFileSync(path.join(c.cwd, 'd-ahead.txt'), 'utf8'), 'x\n', 'the unpushed commit is still there')
  assert.equal((await x.app().request(`/api/claude-code/sessions/${a.id}/discard`, { method: 'POST' })).status, 200, 'discard twice is safe')
  assert.equal(x.items().length, 0, 'discarded tasks leave no Inbox item')
})

h('discard stops a live session first, then applies the same rule', async (x) => {
  const gate = new Gate()
  installFake([[init(), say('working'), { wait: gate.promise }]]) // replaces the harness fake; restored by its cleanup
  const s = await create(x.ctx, { agentId: x.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'go', title: 'Live', worktree: 'new' }) as Rec
  await waitFor(() => !!liveRec(x.ctx, s.id))
  const res = await x.app().request(`/api/claude-code/sessions/${s.id}/discard`, { method: 'POST' })
  assert.equal(res.status, 200)
  const d = x.get(s.id)
  assert.deepEqual([d.live, d.state, d.phase, !!d.discardedAt], [false, 'stopped', 'done', true])
  assert.equal(exists(s), false, 'a fresh clean worktree with no commits goes')
})

// ---- Inbox ----
h('Inbox: needs_you, ready, failed each publish one idempotent item with the chat link and the PR; done, stopped, running and no_changes remove it', async (x) => {
  const r = x.task('i-1', { commit: true, push: true })
  const id = `code:${r.id}`
  const one = () => { const i = x.items(); assert.equal(i.length, 1); return i[0]! }
  let cur0 = x.get(r.id)
  // ready, with a PR
  let it = one()
  assert.equal(it.id, id)
  assert.ok(it.href!.startsWith(`chat/${x.agentId}`))
  const withCard = x.get(r.id); withCard.cardId = 'card-1'; save(x.ctx, withCard, true)
  assert.equal(it.actionable, true)
  assert.match(it.title, /Task i-1/)
  assert.match(it.summary, /Repo · i-1/)
  assert.match(it.summary, /1 commit/)
  assert.ok(it.summary.includes(URL7))
  assert.equal(it.actions?.[0]?.url, URL7)
  save(x.ctx, x.get(r.id), true); save(x.ctx, x.get(r.id), true)
  assert.equal(x.items().length, 1, 'idempotent')
  // not measured yet: no card, so a run that turns out to have no changes never says Ready for review
  cur0 = x.get(r.id); const kept = cur0.result; delete cur0.result; save(x.ctx, cur0, true)
  assert.equal(x.items().length, 0)
  cur0 = x.get(r.id); cur0.result = kept; save(x.ctx, cur0, true)
  assert.equal(x.items().length, 1)
  // needs_you: a terminal prompt (no approval item exists for it)
  let cur = x.get(r.id); cur.state = 'waiting'; cur.live = true; cur.waiting = { kind: 'question', title: 'Claude Code is asking something in its terminal' }; save(x.ctx, cur, true)
  it = one()
  assert.match(it.title, /needs you/i)
  assert.match(it.summary, /terminal/)
  // needs_you with a pending approval: its card in the chat is the notice, publish no duplicate
  const isPending = x.ctx.approvals.isPending.bind(x.ctx.approvals)
  x.ctx.approvals.isPending = (id: string) => id === 'A1' || isPending(id)
  cur = x.get(r.id); cur.waiting = { kind: 'approval', approvalId: 'A1', title: 'Bash' }; save(x.ctx, cur, true)
  assert.equal(x.items().length, 0)
  x.ctx.approvals.isPending = isPending
  // failed
  cur = x.get(r.id); cur.live = false; cur.state = 'failed'; cur.error = 'Stalled: No activity for 5 min'; delete cur.waiting; save(x.ctx, cur, true)
  it = one()
  assert.match(it.title, /failed/i)
  assert.match(it.summary, /Stalled/)
  // removal on every other phase
  for (const [state, live, patch] of [['stopped', false, {}], ['waiting', true, { waiting: { kind: 'question', title: 'q' } }], ['running', true, {}], ['idle', false, { result: { at: 2, commitsAhead: 0, dirty: false } }]] as const) {
    cur = x.get(r.id); cur.state = 'failed'; cur.live = false; delete cur.waiting; save(x.ctx, cur, true) // back to a published phase
    assert.equal(x.items().length, 1)
    cur = x.get(r.id); cur.state = state; cur.live = live; Object.assign(cur, patch); if (state === 'running') delete cur.waiting; save(x.ctx, cur, true)
    const want = state === 'waiting' ? 1 : 0
    assert.equal(x.items().length, want, `${state}: ${want}`)
    if (state === 'waiting') { cur = x.get(r.id); delete cur.waiting; cur.state = 'running'; save(x.ctx, cur, true); assert.equal(x.items().length, 0) }
  }
  // merged -> done
  cur = x.get(r.id); cur.state = 'idle'; cur.live = false; cur.result = { ...r.result!, commitsAhead: 1, pr: { ...r.result!.pr!, state: 'merged' } }; save(x.ctx, cur, true)
  assert.equal(x.get(r.id).phase, 'done')
  assert.equal(x.items().length, 0)
})

h('Inbox rebuild after a restart: the plugin reconcile republishes what waits, drops what does not, and never duplicates', async (x) => {
  const ready = x.task('rb-ready', { commit: true, push: true })
  const doneR = x.task('rb-done', { commit: true, push: true, over: { discardedAt: 5 } })
  assert.equal(x.get(doneR.id).phase, 'done')
  x.ctx.inbox.retract(`code:${ready.id}`) // lost: a crash between the save and the publish
  x.ctx.inbox.publish({ id: `code:${doneR.id}`, pluginId: 'claude-code', agentId: x.agentId, kind: 'result', title: 'stale', summary: 's', actionable: true, href: `chat/${x.agentId}` })
  x.ctx.inbox.reconcile()
  x.ctx.inbox.reconcile() // a second boot
  assert.deepEqual(x.items().map((i) => i.id), [`code:${ready.id}`])
})

h('boot after a restart (auto-resume already spent in the last 10 min): a running session is shown not-running with a notice, Resume works through the route, and an Inbox item says to resume', async (x) => {
  const wt = path.join(x.fix.repo, '.claude', 'worktrees', 'cut-2')
  x.fix.g(x.fix.repo, 'worktree', 'add', '-q', '-b', 'cut-2', wt, 'origin/main')
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a\n'); x.fix.g(wt, 'add', '.'); x.fix.g(wt, 'commit', '-q', '-m', 'wip')
  const rec = newRec(x.agentId, wt, { id: 's-cut2', title: 'Cut', branch: 'cut-2', state: 'running', live: true, phase: 'running', sdkSessionId: 'sdk-old', autoResumedAt: Date.now() /* manual path */, origin: 'agent', ship: { mode: 'branch', why: 'There is no origin remote', base: 'origin/main' } })
  sessions(x.ctx).put(rec)
  const real = runnerEnv.report; runnerEnv.report = (c, s, w) => real(c, s, w) // the real delivery
  try { await recoverAll(x.ctx) } finally { runnerEnv.report = real }
  const r = x.get(rec.id)
  assert.deepEqual([r.live, r.state, r.phase], [false, 'idle', 'ready'])
  assert.equal(x.items().length, 1)
  const fakes = installFake([[init('sdk-old'), say('back')]])
  const res = await x.app().request(`/api/claude-code/sessions/${rec.id}/resume`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(res.status, 200)
  await waitFor(() => fakes.fakes.length === 1)
  assert.equal((fakes.fakes[0]!.options as { resume?: string }).resume, 'sdk-old')
  assert.equal(x.items().length, 0, 'running again: the item is gone')
  fakes.restore()
})

h('boot after a restart: a cut-off session with an engine id is resumed by itself, once, and its Inbox item is gone', async (x) => {
  const wt = path.join(x.fix.repo, '.claude', 'worktrees', 'cut-3')
  x.fix.g(x.fix.repo, 'worktree', 'add', '-q', '-b', 'cut-3', wt, 'origin/main')
  const rec = newRec(x.agentId, wt, { id: 's-cut3', title: 'Cut', branch: 'cut-3', state: 'running', live: true, phase: 'running', sdkSessionId: 'sdk-old', origin: 'agent', ship: { mode: 'branch', why: 'There is no origin remote', base: 'origin/main' } })
  sessions(x.ctx).put(rec)
  const fakes = installFake([[init('sdk-old'), say('back')]])
  try {
    await recoverAll(x.ctx)
    await waitFor(() => fakes.fakes.length === 1)
    assert.equal((fakes.fakes[0]!.options as { resume?: string }).resume, 'sdk-old')
    assert.equal(x.items().length, 0)
  } finally { fakes.restore() }
})

// ---- legacy report ----
h('legacy report: advice per session, read-only (no file, ref or worktree changes), same answer twice', async (x) => {
  const clean = x.task('l-clean', { commit: true, push: true, over: { phase: undefined, result: undefined } })
  const merged = x.task('l-merged', { commit: true, push: true, over: { discardedAt: 3 } })
  const ahead = x.task('l-ahead', { commit: true, push: false })
  const dirty = x.task('l-dirty', { push: false, dirty: true })
  const gone = x.task('l-gone', {})
  x.fix.g(x.fix.repo, 'worktree', 'remove', gone.cwd)
  const tree = (): string => [x.fix.g(x.fix.repo, 'worktree', 'list', '--porcelain'), x.fix.g(x.fix.repo, 'branch', '-a', '-v'), ...[clean, merged, ahead, dirty].map((r) => `${r.cwd}\n${x.fix.g(r.cwd, 'status', '--porcelain')}${fs.readdirSync(r.cwd).sort().join(',')}`), JSON.stringify(sessions(x.ctx).list())].join('\n--\n')
  const before = tree()
  const rows = await buildReport(sessions(x.ctx).list(), (id) => ({ label: id === 'r1' ? 'Repo' : id, base: 'origin/main' }), Date.now())
  const by = Object.fromEntries(rows.map((r) => [r.id, r]))
  assert.equal(by[merged.id]!.advice, 'safe to remove: clean and merged')
  assert.equal(by[ahead.id]!.advice, 'has 1 unpushed commit, keep')
  assert.equal(by[dirty.id]!.advice, 'has uncommitted changes, keep')
  assert.equal(by[gone.id]!.advice, 'worktree directory gone')
  assert.match(by[clean.id]!.advice, /^clean and pushed, but not marked done/)
  assert.deepEqual([by[ahead.id]!.exists, by[ahead.id]!.dirty, by[ahead.id]!.commitsAhead, by[ahead.id]!.pushed, by[ahead.id]!.repo, by[ahead.id]!.branch], [true, false, 1, false, 'Repo', 'l-ahead'])
  assert.equal(tree(), before, 'nothing was modified')
  assert.deepEqual(await buildReport(sessions(x.ctx).list(), (id) => ({ label: id === 'r1' ? 'Repo' : id, base: 'origin/main' }), Date.now()), rows)
  // the route: owner only, same rows, still read-only
  assert.equal((await x.app('device').request('/api/claude-code/worktrees/report')).status, 403)
  const res = await x.app().request('/api/claude-code/worktrees/report')
  assert.equal(res.status, 200)
  assert.equal(((await res.json()) as { id: string }[]).length, 5)
  assert.equal(tree(), before)
  // migration is idempotent next to it
  await recoverAll(x.ctx); const s1 = JSON.stringify(sessions(x.ctx).list().map(({ phase, result }) => ({ phase, result }))); await recoverAll(x.ctx)
  assert.equal(JSON.stringify(sessions(x.ctx).list().map(({ phase, result }) => ({ phase, result }))), s1)
  assert.equal(x.get(clean.id).phase, 'ready')
})

// ---- wake from sleep ----
h('wake-gap guard: a tick gap far beyond the interval resets live activity clocks instead of failing a healthy session', async (x) => {
  const gate = new Gate()
  installFake([[init(), say('working'), { wait: gate.promise }]])
  x.ctx.settings.put({ plugins: { 'claude-code': { stallMin: 1 } } }, 'owner')
  const s = await create(x.ctx, { agentId: x.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'go', title: 'Sleeper', worktree: 'new' }) as Rec
  await waitFor(() => liveRec(x.ctx, s.id)?.state === 'running')
  tick(x.ctx) // establishes the tick clock
  x.tick(10 * 60_000) // the Mac slept for ten minutes; stallMin is 1
  tick(x.ctx)
  await watch(x.ctx)
  const live = liveRec(x.ctx, s.id)!
  assert.equal(live.state, 'running', 'not failed as stalled')
  assert.ok(sessions(x.ctx).get(s.id)!.live)
  assert.equal(((await import('./store.js')).events(x.ctx, s.id, 0, 200)).some((e) => e.kind === 'note' && /woke|sleep|asleep/i.test(e.text)), false, 'the wake is logged, not written into the transcript')
  // without a wake (ticks keep coming) a silent session still stalls
  for (let i = 0; i < 5; i++) { x.tick(15_000); tick(x.ctx) } // 75 s of ordinary ticks, no wake
  await watch(x.ctx)
  assert.equal(x.get(s.id).state, 'failed')
  assert.match(x.get(s.id).error ?? '', /Stalled/)
  gate.open()
})

h('a command that runs quietly past the stall limit is not a stall; silence after its result still is', async (x) => {
  const cmd = new Gate(), after = new Gate()
  installFake([[init(), toolUse('t1', 'Bash', { command: 'pnpm test' }), { wait: cmd.promise }, toolResult('t1', 'ok'), { wait: after.promise }]])
  x.ctx.settings.put({ plugins: { 'claude-code': { stallMin: 1 } } }, 'owner')
  const s = await create(x.ctx, { agentId: x.agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'go', title: 'Long test run', worktree: 'new' }) as Rec
  await waitFor(() => events(x.ctx, s.id, 0, 200).some((e) => e.kind === 'tool_use'))
  tick(x.ctx)
  for (let i = 0; i < 12; i++) { x.tick(15_000); tick(x.ctx) } // three minutes with the command still running and nothing said (Codex sends nothing meanwhile)
  await watch(x.ctx)
  assert.equal(x.get(s.id).state, 'running', 'a call in flight is activity')
  cmd.open()
  await waitFor(() => events(x.ctx, s.id, 0, 200).some((e) => e.kind === 'tool_result'))
  for (let i = 0; i < 5; i++) { x.tick(15_000); tick(x.ctx) }
  await watch(x.ctx)
  assert.equal(x.get(s.id).state, 'failed')
  assert.match(x.get(s.id).error ?? '', /Stalled/)
  // `after` stays closed: opening it let the fake session end on its own after the wrapper's cleanup closed the database (an unhandled rejection under full-suite load); the wrapper's stop() ends the session.
})

import { measure } from './runner.js'
import { discard } from './finish.js'
h('discard right after a measure started keeps discardedAt (the measure merges its facts into the latest record)', async (x) => {
  const r = x.task('dr1', { commit: true, push: true })
  const m = measure(x.ctx, r, true, true) // the end-of-turn measure: it read the record before its git await
  const out = await discard(x.ctx, r.id)
  await m
  assert.ok(x.get(r.id).discardedAt, 'discard was not lost')
  assert.equal(x.get(r.id).phase, 'done')
  assert.equal(out.discardedAt, x.get(r.id).discardedAt)
})

h('a session started in the checkout follows the EnterWorktree result: cwd, branch and madeWt become the worktree', async (x) => {
  const wt = path.join(x.fix.repo, '.claude', 'worktrees', 'enter-1')
  x.fix.g(x.fix.repo, 'worktree', 'add', '-q', '-b', 'worktree-enter-1', wt, 'origin/main')
  const fake = installFake([[init(), say('a'), toolResult('tu1', 'ok', { structured: { worktreePath: wt, worktreeBranch: 'worktree-enter-1', message: 'Created' } }), done()], [init(), say('b'), done()]])
  const s = await create(x.ctx, { agentId: x.agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'go', title: 'Checkout start' }) as Rec
  assert.equal(s.madeWt, '')
  await waitFor(() => x.get(s.id).cwd === wt)
  assert.equal(x.get(s.id).branch, 'worktree-enter-1')
  assert.equal(x.get(s.id).madeWt, wt)
  assert.equal(ownWorktree(x.get(s.id)), true)
  // Resume: the SDK runs from the launch folder (the CLI keys the transcript by it and restores the worktree itself); rec.cwd stays the worktree.
  await waitFor(() => !liveRec(x.ctx, s.id) || x.get(s.id).state === 'idle')
  await stop(x.ctx, s.id)
  await resume(x.ctx, s.id, 'again', undefined, undefined, { from: 'owner' })
  await waitFor(() => fake.fakes.length > 1)
  assert.equal(fake.fakes[1]!.options.cwd, x.fix.repo)
  assert.equal((fake.fakes[1]!.options as { resume?: string }).resume, 'sdk-1')
  assert.equal(x.get(s.id).cwd, wt)
})

// ---- session worktrees are locked; a folder removed behind our back is rebuilt on resume ----
const lockedLine = (x: X, r: Rec): string | undefined => x.fix.g(x.fix.repo, 'worktree', 'list', '--porcelain').split('\n\n').find((b) => b.startsWith(`worktree ${r.cwd}\n`))?.split('\n').find((l) => l.startsWith('locked'))
const lock = (x: X, r: Rec): void => void x.fix.g(x.fix.repo, 'worktree', 'lock', '--reason', `Tabs session ${r.id}`, r.cwd)

h('cleanup unlocks a locked session worktree right before removing it; a dirty one is kept and stays locked', async (x) => {
  const a = x.task('t-lock-clean', { commit: true, push: true })
  const b = x.task('t-lock-dirty', { commit: true, push: true, dirty: true })
  lock(x, a); lock(x, b)
  await cleanupWorktree(x.ctx, a.id)
  await cleanupWorktree(x.ctx, b.id)
  assert.equal(exists(a), false)
  assert.deepEqual([exists(b), x.get(b.id).result?.worktreeKept, lockedLine(x, b)], [true, 'uncommitted changes', `locked Tabs session ${b.id}`])
})

for (const locked of [true, false]) {
  h(`resume: a missing folder is recreated from its branch (${locked ? 'stale locked' : 'stale unlocked'} entry), locked again, and the transcript says what was lost`, async (x) => {
    const r = x.task('t-gone', { commit: true, push: true })
    if (locked) lock(x, r)
    fs.writeFileSync(path.join(r.cwd, 'uncommitted.txt'), 'lost')
    fs.rmSync(r.cwd, { recursive: true, force: true }) // what an outside `rm`/prune does; the admin entry stays
    await resume(x.ctx, r.id, undefined, undefined, undefined, { from: 'owner' })
    assert.equal(exists(r), true)
    assert.equal(fs.existsSync(path.join(r.cwd, 't-gone.txt')), true, 'the committed state is back')
    assert.equal(fs.existsSync(path.join(r.cwd, 'uncommitted.txt')), false)
    assert.equal(lockedLine(x, r), `locked Tabs session ${r.id}`)
    assert.equal(x.get(r.id).state === 'failed', false)
    const note = events(x.ctx, r.id).find((e) => e.kind === 'note' && /folder was missing/.test(e.text))
    assert.match(note?.kind === 'note' ? note.text : '', /recreated it from branch t-gone\. Uncommitted work from before is gone\./)
  }, { scripts: [[init(), say('hi'), done()]] })
}

h('resume: a missing folder whose branch is gone too fails with a clear message', async (x) => {
  const r = x.task('t-nobranch', { commit: true, push: true })
  fs.rmSync(r.cwd, { recursive: true, force: true })
  x.fix.g(x.fix.repo, 'worktree', 'prune')
  x.fix.g(x.fix.repo, 'branch', '-D', 't-nobranch')
  await resume(x.ctx, r.id, undefined, undefined, undefined, { from: 'owner' })
  const d = x.get(r.id)
  assert.equal(d.state, 'failed')
  assert.match(d.error!, /Folder not found: .*t-nobranch\. Tabs made it for this session, and its branch t-nobranch is gone too/)
  assert.equal(exists(r), false)
})

h('resume of a session whose folder exists locks it (a worktree made before locking existed)', async (x) => {
  const r = x.task('t-old', { commit: true, push: true })
  assert.equal(lockedLine(x, r), undefined)
  await resume(x.ctx, r.id, undefined, undefined, undefined, { from: 'owner' })
  assert.equal(lockedLine(x, r), `locked Tabs session ${r.id}`)
}, { scripts: [[init(), say('hi'), done()]] })

h('startup pass locks existing session worktrees once and ignores ones already locked', async (x) => {
  const a = x.task('t-pass-a', { commit: true, push: true })
  const b = x.task('t-pass-b', { commit: true, push: true })
  x.fix.g(x.fix.repo, 'worktree', 'lock', '--reason', 'someone else', b.cwd)
  await lockSessionWorktrees(x.ctx)
  await lockSessionWorktrees(x.ctx)
  assert.equal(lockedLine(x, a), `locked Tabs session ${a.id}`)
  assert.equal(lockedLine(x, b), 'locked someone else')
})

h('a new session worktree is locked with the session id as the reason', async (x) => {
  const s = await create(x.ctx, { agentId: x.agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'go', title: 'Lock me', worktree: 'new' }) as Rec
  assert.equal(lockedLine(x, x.get(s.id)), `locked Tabs session ${s.id}`)
}, { scripts: [[init(), say('hi'), done()]] })
