import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { kvSet } from '../../db.js'
import { saveCheckpoint, stepsFrom } from '../../checkpoint.js'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import { HttpError } from '../../util.js'
import { newRec, setup } from '../claude-code/fakesdk.js'
import { assertSafeArgs, claudeArgs } from '../claude-code/interactive.js'
import { sessions } from '../claude-code/store.js'
import recovery, { autoResumeOf, itemsOf, MAX_AUTO_RESUMES, stateOf } from './index.js'
import type { JEntry } from './journal.js'
import { env as renv, reconcile } from './reconcile.js'
import { sync } from './sync.js'
import { env as senv, resumeEntry } from './resume.js'

const UUID = '11111111-2222-3333-4444-555555555555'
const orig = { ...renv }
const origResume = senv.resumeSession

function t(name: string, fn: (x: { ctx: Ctx; root: string; agentId: string }) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([[text('picked up')]]))
    setup(ctx, root)
    const agentId = ctx.agents.ensureMain().id
    Object.assign(renv, orig)
    senv.resumeSession = origResume
    try { await fn({ ctx, root, agentId }) } finally { Object.assign(renv, orig); senv.resumeSession = origResume; cleanup() }
  })
}

const cc = (ctx: Ctx, agentId: string, root: string, over: Record<string, unknown> = {}): JEntry => {
  const rec = newRec(agentId, root, { state: 'idle', sdkSessionId: UUID, ...over })
  sessions(ctx).put(rec)
  const e: JEntry = { id: `claude-code:${rec.id}`, kind: 'claude-code', title: rec.title, status: 'running', agentId, startedAt: 1, updatedAt: 1, data: { recId: rec.id, sdkSessionId: UUID, worktree: root } }
  stateOf(ctx).j.entries.set(e.id, e)
  return e
}
const never = { agents: async () => new Set<string>(), alive: () => false, transcriptMtime: () => undefined }

t('reconcile: listed by claude agents -> running', async ({ ctx, root, agentId }) => {
  const e = cc(ctx, agentId, root)
  Object.assign(renv, { ...never, agents: async () => new Set([UUID]) })
  await reconcile(ctx, stateOf(ctx).j)
  assert.equal(stateOf(ctx).j.get(e.id)?.status, 'running')
})

t('reconcile: dead pid and an old transcript -> interrupted', async ({ ctx, root, agentId }) => {
  const e = cc(ctx, agentId, root)
  Object.assign(renv, { ...never, now: () => 10_000_000, transcriptMtime: () => 10_000_000 - 3 * 60_000 })
  await reconcile(ctx, stateOf(ctx).j)
  assert.equal(stateOf(ctx).j.get(e.id)?.status, 'interrupted')
  assert.equal(itemsOf(ctx)[0]?.id, e.id)
})

t('reconcile: a stored pid that is alive keeps it running', async ({ ctx, root, agentId }) => {
  const e = cc(ctx, agentId, root)
  e.data.pid = 4242
  Object.assign(renv, { ...never, alive: (p: number) => p === 4242 })
  await reconcile(ctx, stateOf(ctx).j)
  assert.equal(stateOf(ctx).j.get(e.id)?.status, 'running')
})

t('reconcile: claude agents failing is unknown, a fresh transcript still counts as alive', async ({ ctx, root, agentId }) => {
  const e = cc(ctx, agentId, root)
  Object.assign(renv, { ...never, agents: async () => undefined, now: () => 10_000_000, transcriptMtime: () => 10_000_000 - 30_000 })
  await reconcile(ctx, stateOf(ctx).j)
  assert.equal(stateOf(ctx).j.get(e.id)?.status, 'running')
})

t('reconcile: turn with an inflight row -> interrupted; without -> finished', async ({ ctx, agentId }) => {
  const { j } = stateOf(ctx)
  const base = { kind: 'turn' as const, title: 'T', status: 'running' as const, agentId, startedAt: 1, updatedAt: 1, data: {} }
  j.entries.set('turn:a', { ...base, id: 'turn:a' })
  kvSet(ctx.db, `inflight:${agentId}`, JSON.stringify({ session: 's', source: 'user' }))
  await reconcile(ctx, j)
  assert.equal(j.get('turn:a')?.status, 'interrupted')
  kvSet(ctx.db, `inflight:${agentId}`, '')
  j.entries.set('turn:b', { ...base, id: 'turn:b', agentId })
  await reconcile(ctx, j)
  assert.equal(j.get('turn:b')?.status, 'finished')
})

t('reconcile: a task failed by tasks.recover("server restarted") -> interrupted', async ({ ctx, agentId }) => {
  const { task } = ctx.tasks.start(agentId, 'cli', 'build it', undefined, { watchPid: false })
  ctx.tasks.recover()
  const j = stateOf(ctx).j
  j.entries.set(`task:${task.id}`, { id: `task:${task.id}`, kind: 'task', title: 'build it', status: 'running', agentId, startedAt: 1, updatedAt: 1, data: { taskId: task.id } })
  await reconcile(ctx, j)
  assert.equal(j.get(`task:${task.id}`)?.status, 'interrupted')
  await ctx.loop.idle(agentId) // tasks.recover queues a follow-up turn
})

t('duplicate guard: alive -> 409, runner resume never called, entry marked running', async ({ ctx, root, agentId }) => {
  const e = cc(ctx, agentId, root)
  let called = 0
  senv.resumeSession = (async () => { called++; return undefined }) as typeof senv.resumeSession
  Object.assign(renv, { ...never, agents: async () => new Set([UUID]) })
  stateOf(ctx).j.setStatus(e.id, 'interrupted', 5)
  await assert.rejects(resumeEntry(ctx, stateOf(ctx).j, e.id), (err: unknown) => err instanceof HttpError && err.status === 409)
  assert.equal(called, 0)
  assert.equal(stateOf(ctx).j.get(e.id)?.status, 'running')
})

t('resume refuses a journal id whose session is not in the Tabs store', async ({ ctx, agentId }) => {
  let called = 0
  senv.resumeSession = (async () => { called++; return undefined }) as typeof senv.resumeSession
  const id = 'claude-code:foreign'
  stateOf(ctx).j.entries.set(id, { id, kind: 'claude-code', title: 'x', status: 'interrupted', agentId, startedAt: 1, updatedAt: 1, data: { recId: 'foreign', sdkSessionId: UUID } })
  Object.assign(renv, never)
  await assert.rejects(resumeEntry(ctx, stateOf(ctx).j, id), (err: unknown) => err instanceof HttpError && err.status === 404)
  assert.equal(called, 0)
})

t('dead claude-code session resumes through the runner with the worktree as an extra dir', async ({ ctx, root, agentId }) => {
  const e = cc(ctx, agentId, root)
  stateOf(ctx).j.setStatus(e.id, 'interrupted', 5)
  Object.assign(renv, never)
  const seen: unknown[][] = []
  senv.resumeSession = (async (...a: unknown[]) => { seen.push(a); return undefined }) as typeof senv.resumeSession
  const r = await resumeEntry(ctx, stateOf(ctx).j, e.id)
  assert.equal(r.status, 'resumed')
  assert.match(String(seen[0]![2]), /^Tabs restarted while you were working\. cd into .+ and continue where you left off\.$/)
  assert.deepEqual(seen[0]![4], [root])
})

test('claudeArgs: resume + addDir gives --resume <uuid> --add-dir <wt>, bypass still throws', () => {
  const a = claudeArgs({ prompt: 'go', mode: 'ask', model: 'm', resume: UUID, addDirs: ['/wt'] })
  const i = a.indexOf('--resume')
  assert.deepEqual(a.slice(i, i + 4), ['--resume', UUID, '--add-dir', '/wt'])
  assert.throws(() => assertSafeArgs([...a.slice(0, 2), '--dangerously-skip-permissions', '--', 'x']))
  assert.throws(() => claudeArgs({ prompt: 'go', mode: 'ask', addDirs: ['--dangerously-skip-permissions'] }))
})

function interrupted(ctx: Ctx, agentId: string): void {
  const s = ctx.agents.get(agentId)!.currentSessionId
  ctx.msgs.append(s, { role: 'user', content: 'finish the thing' })
  kvSet(ctx.db, `inflight:${agentId}`, JSON.stringify({ session: s, source: 'user' }))
}
const settle = async (ctx: Ctx, agentId: string): Promise<void> => { await ctx.loop.idle(agentId) }

t('ask mode holds the interrupted turn; Resume runs it', async ({ ctx, agentId }) => {
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'ask' }) // these cover the held (ask) path
  interrupted(ctx, agentId)
  ctx.loop.resume()
  await settle(ctx, agentId)
  assert.equal(ctx.loop.hasActiveRun(agentId), false)
  assert.equal(itemsOf(ctx).filter((i) => i.kind === 'turn').length, 1)
  assert.equal(ctx.msgs.last(ctx.agents.get(agentId)!.currentSessionId)?.role, 'user') // nothing answered
  const r = await resumeEntry(ctx, stateOf(ctx).j, `turn:${agentId}`)
  assert.equal(r.status, 'resumed')
  await settle(ctx, agentId)
  assert.equal(ctx.msgs.last(ctx.agents.get(agentId)!.currentSessionId)?.role, 'assistant')
})

t('autoResume defaults to auto; a stored ask is kept; careful still holds it', async ({ ctx }) => {
  assert.equal(autoResumeOf(ctx), 'auto')
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'ask' })
  assert.equal(autoResumeOf(ctx), 'ask')
})

t('auto mode resumes the turn on boot unless autonomy is careful', async ({ ctx, agentId }) => {
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' })
  assert.equal(autoResumeOf(ctx), 'auto')
  ctx.settings.put({ autonomy: 'careful' }, 'owner')
  interrupted(ctx, agentId)
  ctx.loop.resume()
  await settle(ctx, agentId)
  assert.equal(ctx.msgs.last(ctx.agents.get(agentId)!.currentSessionId)?.role, 'user') // held for the owner
  assert.equal(itemsOf(ctx).length, 1)
  ctx.settings.put({ autonomy: 'high' }, 'owner')
  stateOf(ctx).j.entries.clear()
  ctx.loop.resume()
  await settle(ctx, agentId)
  assert.equal(ctx.msgs.last(ctx.agents.get(agentId)!.currentSessionId)?.role, 'assistant')
  assert.equal(itemsOf(ctx).length, 0)
})

t('auto mode on boot resumes claude-code but leaves an interrupted routine for the owner', async ({ ctx, root, agentId }) => {
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' })
  ctx.settings.put({ autonomy: 'high' }, 'owner')
  const e = cc(ctx, agentId, root)
  const r: JEntry = { id: 'routine:r1', kind: 'routine', title: 'send digest', status: 'interrupted', startedAt: 1, updatedAt: 1, interruptedAt: 2, data: { routineId: 'r1' } }
  stateOf(ctx).j.entries.set(r.id, r)
  Object.assign(renv, never)
  stateOf(ctx).j.setStatus(e.id, 'interrupted', 5)
  const seen: string[] = []
  senv.resumeSession = (async (_c: unknown, id: string) => { seen.push(id); return undefined }) as typeof senv.resumeSession
  recovery.booted?.(ctx)
  await new Promise((res) => setTimeout(res, 50))
  assert.equal(seen.length, 1) // only the claude-code session
  assert.equal(stateOf(ctx).j.get(r.id)?.status, 'interrupted')
  assert.deepEqual(itemsOf(ctx).map((i) => i.id), [r.id])
})

t('held plan continuation is also released by resumeHeld', async ({ ctx, agentId }) => {
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'ask' }) // these cover the held (ask) path
  const s = ctx.agents.get(agentId)!.currentSessionId
  saveCheckpoint(ctx.db, agentId, { sessionId: s, source: 'user', todos: stepsFrom([{ id: 'a', content: 'first', status: 'pending', dependsOn: [] }]), effects: [] })
  kvSet(ctx.db, `inflight:${agentId}`, JSON.stringify({ session: s, source: 'user' })) // a crashed turn leaves its marker
  ctx.loop.resume()
  assert.equal(ctx.loop.hasActiveRun(agentId), false)
  assert.equal(ctx.loop.resumeHeld(agentId), true)
  await settle(ctx, agentId)
})

t('routes: GET shape, settings validation, 404 and dismiss', async ({ ctx, root, agentId }) => {
  const e = cc(ctx, agentId, root)
  stateOf(ctx).j.setStatus(e.id, 'interrupted', 5)
  const app = new Hono()
  app.use('*', async (c, next) => { c.set('principal' as never, { kind: 'owner' } as never); await next() }) // the settings route is owner-only
  app.onError((e, c) => c.json({ error: e.message }, e instanceof HttpError ? (e.status as 400) : 500))
  recovery.routes!(app, ctx)
  const get = (await (await app.request('/api/recovery')).json()) as { items: { id: string; status: string }[]; autoResume: string }
  assert.deepEqual([get.items.map((i) => i.id), get.autoResume], [[e.id], 'auto']) // deliberately changed from 'ask': an unset install resumes on its own
  assert.equal((await app.request('/api/recovery/settings', { method: 'PUT', body: JSON.stringify({ autoResume: 'sure' }) })).status, 400)
  assert.equal((await app.request('/api/recovery/settings', { method: 'PUT', body: JSON.stringify({ autoResume: 'auto' }) })).status, 200)
  assert.equal((await app.request('/api/recovery/nope/dismiss', { method: 'POST' })).status, 404)
  assert.equal((await app.request(`/api/recovery/${encodeURIComponent(e.id)}/dismiss`, { method: 'POST' })).status, 200)
  assert.equal(itemsOf(ctx).length, 0)
})

t('A14: a turn that crashes on every boot is auto-resumed twice, then held for the owner', async ({ ctx, agentId }) => {
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' })
  ctx.settings.put({ autonomy: 'high' }, 'owner')
  const agent = ctx.agents.get(agentId)!
  const j = stateOf(ctx).j
  const held: boolean[] = []
  for (let boot = 0; boot < MAX_AUTO_RESUMES + 1; boot++) {
    held.push(recovery.holdResume!(ctx, agent, { source: 'user', kind: 'turn' }))
    // the resumed turn runs (sync sees it) and dies again: reconcile marks it interrupted
    kvSet(ctx.db, `inflight:${agentId}`, JSON.stringify({ session: agent.currentSessionId, source: 'user' }))
    ctx.loop.hasActiveRun = () => true
    sync(ctx, j)
    delete (ctx.loop as { hasActiveRun?: unknown }).hasActiveRun
    j.setStatus(`turn:${agentId}`, 'interrupted', 9)
  }
  assert.deepEqual(held, [false, false, true])
  assert.equal(j.get(`turn:${agentId}`)?.status, 'interrupted')
  assert.equal(itemsOf(ctx).filter((i) => i.kind === 'turn').length, 1)
})

t('A14: a finished turn starts the count over', async ({ ctx, agentId }) => {
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' })
  ctx.settings.put({ autonomy: 'high' }, 'owner')
  const agent = ctx.agents.get(agentId)!
  const j = stateOf(ctx).j
  recovery.holdResume!(ctx, agent, { source: 'user', kind: 'turn' })
  recovery.holdResume!(ctx, agent, { source: 'user', kind: 'turn' })
  j.setStatus(`turn:${agentId}`, 'finished', 9)
  assert.equal(recovery.holdResume!(ctx, agent, { source: 'user', kind: 'turn' }), false)
})

t('A16: auto-resume on boot leaves task entries alone (tasks.recover already woke the Bot)', async ({ ctx, agentId }) => {
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' })
  ctx.settings.put({ autonomy: 'high' }, 'owner')
  const e: JEntry = { id: 'task:t1', kind: 'task', title: 'build it', status: 'interrupted', agentId, startedAt: 1, updatedAt: 1, interruptedAt: 2, data: { taskId: 't1' } }
  stateOf(ctx).j.entries.set(e.id, e)
  recovery.booted?.(ctx)
  await new Promise((res) => setTimeout(res, 50))
  assert.equal(stateOf(ctx).j.get(e.id)?.status, 'interrupted')
  assert.equal(ctx.msgs.last(ctx.agents.get(agentId)!.currentSessionId), undefined) // no second wake queued
})

t('E19: auto mode on boot does not resume claude-code while halted; after Resume it behaves as before', async ({ ctx, root, agentId }) => {
  ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' })
  ctx.settings.put({ autonomy: 'high' }, 'owner')
  const e = cc(ctx, agentId, root)
  Object.assign(renv, never)
  stateOf(ctx).j.setStatus(e.id, 'interrupted', 5)
  const seen: string[] = []
  senv.resumeSession = (async (_c: unknown, id: string) => { seen.push(id); return undefined }) as typeof senv.resumeSession
  ctx.settings.setHalted(true)
  recovery.booted?.(ctx)
  await new Promise((res) => setTimeout(res, 50))
  assert.equal(seen.length, 0)
  assert.equal(stateOf(ctx).j.get(e.id)?.status, 'interrupted')
  ctx.settings.setHalted(false)
  recovery.booted?.(ctx)
  await new Promise((res) => setTimeout(res, 50))
  assert.equal(seen.length, 1)
})

test('task resume on a model that refuses background turns: no prompt, no "Resumed", an honest note', async () => {
  const claude = Object.assign(new FakeClaude([]), { runsUnattended: () => false })
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agentId = ctx.agents.ensureMain().id
    ctx.agents.update(agentId, { model: 'claude-cli:claude-sonnet-5-5' })
    const sent: unknown[] = []
    ctx.loop.sendPrompt = (async (r: unknown) => void sent.push(r)) as never
    const e: JEntry = { id: 'task:t1', kind: 'task', title: 'build it', status: 'interrupted', agentId, startedAt: 1, updatedAt: 1, interruptedAt: 2, data: { taskId: 't1' } }
    stateOf(ctx).j.entries.set(e.id, e)
    const r = await resumeEntry(ctx, stateOf(ctx).j, e.id)
    assert.equal(sent.length, 0)
    const texts = ctx.tx.page(agentId).flatMap((x) => (x.body.kind === 'assistant_text' ? [x.body.text] : []))
    assert.equal(texts.length, 1)
    assert.match(texts[0]!, /"build it" was interrupted by a restart and was not re-run/)
    assert.match(texts[0]!, /only runs chats the owner starts/)
    assert.doesNotMatch(texts[0]!, /Resumed/)
    assert.equal(r.status, 'resumed')
  } finally { cleanup() }
})

t('sec-9-14: the service status (it names the plist path under the owner\'s home) is for the home device only', async ({ ctx }) => {
  const app = (kind: string) => {
    const a = new Hono()
    a.use('*', async (c, next) => { c.set('principal' as never, { kind } as never); await next() })
    recovery.routes!(a, ctx)
    return a
  }
  for (const kind of ['device', 'scoped', 'public', 'anonymous']) assert.equal((await app(kind).request('/api/recovery/service')).status, 403, kind)
  assert.equal((await new Hono().use('*', async (_c, next) => next()).request('/api/recovery/service')).status, 404) // sanity: no routes, no answer
  const bare = new Hono(); recovery.routes!(bare, ctx)
  assert.equal((await bare.request('/api/recovery/service')).status, 403, 'no principal at all')
  assert.equal((await app('owner').request('/api/recovery/service')).status, 200)
})
