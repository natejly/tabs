import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from './http.js'
import { mem, OWNER } from './plugins/optmem/optmem.js'
import { accounts, FULL_PERMS, scopesFor } from './plugins/google/client.js'
import { FakeClaude, makeCtx } from './testutil.js'

const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const h = { authorization: 'Bearer tok' }
  const get = async () => (await app.request('/api/onboarding', { headers: h })).json() as Promise<{ show: boolean; done: boolean; step: string; paused: boolean; entryId: string | null }>
  const complete = async () => (await app.request('/api/onboarding/complete', { method: 'POST', headers: h })).json() as Promise<{ done: boolean; at: number }>
  return { ...m, get, complete }
}

test('Transcript.count is per agent', () => {
  const { ctx, cleanup } = mk()
  assert.equal(ctx.tx.count('a'), 0)
  ctx.tx.add('a', 's', { kind: 'notice', text: 'x' })
  ctx.tx.add('a', 's', { kind: 'notice', text: 'y' })
  ctx.tx.add('b', 's', { kind: 'notice', text: 'z' })
  assert.deepEqual([ctx.tx.count('a'), ctx.tx.count('b'), ctx.tx.count('c')], [2, 1, 0])
  cleanup()
})

test('a fresh install shows onboarding and the main Bot has no seeded entry', async () => {
  const { ctx, get, cleanup } = mk()
  assert.equal(ctx.tx.count(ctx.agents.ensureMain().id), 0)
  assert.deepEqual(await get(), { show: true, done: false, step: 'gmail', paused: false, entryId: null, phoneDone: false })
  cleanup()
})

test('each condition alone hides it; a room does not count as a Bot', async () => {
  const a = mk()
  mem(a.ctx).append(OWNER, 'Name: Ada', 'owner', 0, 'x')
  assert.equal((await a.get()).show, false)
  a.cleanup()
  const b = mk()
  b.ctx.agents.create({ name: 'Second' })
  assert.equal((await b.get()).show, false)
  b.cleanup()
  const c = mk()
  c.ctx.tx.add(c.ctx.agents.ensureMain().id, 's', { kind: 'notice', text: 'hi' })
  assert.equal((await c.get()).show, false)
  c.cleanup()
  const d = mk()
  d.ctx.store('crews').put({ id: 'c1', name: 'Crew', color: 'blue', collapsed: false, memberIds: [d.ctx.agents.ensureMain().id], instructions: '', threadSessionId: 's', createdAt: 1 })
  assert.equal((await d.get()).show, true)
  d.cleanup()
  const e = mk()
  await e.complete()
  assert.deepEqual(await e.get(), { show: false, done: true, step: 'done', paused: false, entryId: null, phoneDone: false })
  e.cleanup()
})

test('complete is idempotent and keeps the first timestamp', async () => {
  const { complete, cleanup } = mk()
  const first = await complete()
  assert.equal(first.done, true)
  await new Promise((r) => setTimeout(r, 5))
  assert.equal((await complete()).at, first.at)
  cleanup()
})

test('requires auth', async () => {
  const { ctx, cleanup } = mk()
  assert.equal((await createApp(ctx, 'tok').request('/api/onboarding')).status, 401)
  cleanup()
})

test('PUT /api/settings cannot set or clear the done flag', async () => {
  const { ctx, complete, get, cleanup } = mk()
  const app = createApp(ctx, 'tok')
  const h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const cur = (await (await app.request('/api/settings', { headers: h })).json()) as Record<string, unknown>
  await app.request('/api/settings', { method: 'PUT', headers: h, body: JSON.stringify({ ...cur, onboarding: { done: true } }) })
  assert.equal((await get()).done, false)
  await complete()
  await app.request('/api/settings', { method: 'PUT', headers: h, body: JSON.stringify({ ...cur, onboarding: { done: false } }) })
  assert.equal((await get()).done, true)
  cleanup()
})

test('owner note written through POST /api/memories (shared) hides it; a per-Bot note does not', async () => {
  const { ctx, get, cleanup } = mk()
  const app = createApp(ctx, 'tok')
  const h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const id = ctx.agents.ensureMain().id
  const post = (b: object) => app.request('/api/memories', { method: 'POST', headers: h, body: JSON.stringify(b) })
  assert.equal((await post({ agentId: id, text: 'Likes tea' })).status, 201)
  assert.equal((await get()).show, true)
  assert.equal((await post({ agentId: id, text: 'x'.repeat(300), shared: true })).status, 400) // rejected note leaves it showing
  assert.equal((await get()).show, true)
  assert.equal((await post({ agentId: id, text: 'Name: Ada', shared: true })).status, 201)
  assert.equal((await get()).show, false)
  cleanup()
})

test('the onboarding plugin is not in the Apps catalog; POST needs auth; GET is read-only', async () => {
  const { ctx, cleanup } = mk()
  const app = createApp(ctx, 'tok')
  const h = { authorization: 'Bearer tok' }
  const rows = (await (await app.request('/api/apps', { headers: h })).json()) as { id: string }[]
  assert.equal(rows.some((r) => r.id === 'onboarding'), false)
  assert.equal((await app.request('/api/onboarding/complete', { method: 'POST' })).status, 401)
  assert.equal((await app.request('/api/onboarding/complete', { headers: h })).status, 404) // GET not allowed on complete
  assert.equal(ctx.agents.list().length, 1)
  cleanup()
})

test('done survives a restart on the same data dir', async () => {
  const a = mk()
  await a.complete()
  a.ctx.db.close()
  const { createCtx } = await import('./ctx.js')
  const { loadConfig } = await import('./config.js')
  const ctx2 = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, a.root) })
  assert.equal((await (await createApp(ctx2, 'tok').request('/api/onboarding', { headers: { authorization: 'Bearer tok' } })).json() as { done: boolean }).done, true)
  ctx2.plugins.stop(); ctx2.scheduler.stop(); ctx2.db.close()
  const fs = await import('node:fs'); fs.rmSync(a.root, { recursive: true, force: true })
})

const journey = () => {
  const m = mk()
  const app = createApp(m.ctx, 'tok')
  const h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const start = async (resume = false) => {
    const r = await app.request('/api/onboarding/start', { method: 'POST', headers: h, body: JSON.stringify({ resume }) })
    assert.equal(r.status, 200, await r.clone().text())
    return await r.json() as { done: boolean; entryId: string; step: string; paused: boolean }
  }
  const act = async (id: string, action: string, input?: object) => {
    const r = await app.request(`/api/widgets/${id}/action`, { method: 'POST', headers: h, body: JSON.stringify({ action, input }) })
    const text = await r.text()
    assert.equal(r.status, 200, text)
    return JSON.parse(text).entry as { body: { data: { step?: string; check?: string; detail?: string; paused?: boolean; tasks?: string[]; title?: string }; state: string; note?: string } }
  }
  return { ...m, start, act }
}

test('setup: check fails, skip, pause, resume, defaults, tasks stay in scope, finish once', async () => {
  const { ctx, start, act, cleanup } = journey()
  try {
    const a = await start()
    assert.equal((await start()).entryId, a.entryId)
    let e = await act(a.entryId, 'check')
    assert.equal(e.body.data.check, 'fail')
    assert.match(e.body.data.detail ?? '', /Not connected/)
    e = await act(a.entryId, 'check')
    assert.equal(e.body.data.check, 'fail')
    e = await act(a.entryId, 'skip')
    assert.equal(e.body.data.step, 'calendar')
    e = await act(a.entryId, 'pause')
    assert.equal(e.body.data.title, 'Setup paused')
    const resumed = await start(true)
    assert.equal(resumed.paused, false)
    assert.equal(resumed.step, 'calendar')
    e = await act(a.entryId, 'skip')
    assert.equal(e.body.data.step, 'cursor')
    for (const step of ['claude', 'model', 'defaults']) {
      e = await act(a.entryId, 'skip')
      assert.equal(e.body.data.step, step)
    }
    ctx.settings.put({ approvalModes: { ...ctx.settings.get().approvalModes, outbound: 'always-allow' }, budget: { ...ctx.settings.get().budget, ntfy: false } })
    e = await act(a.entryId, 'confirm')
    assert.equal(ctx.settings.get().approvalModes.outbound, 'needs-approval')
    assert.equal(ctx.settings.get().approvalModes.host_shell, 'needs-approval')
    assert.equal(ctx.settings.get().budget.ntfy, true)
    assert.equal(e.body.data.step, 'templates')
    e = await act(a.entryId, 'skip')
    assert.equal(e.body.data.step, 'phone')
    e = await act(a.entryId, 'skip')
    assert.ok((e.body.data.tasks ?? []).every((t) => !/email|calendar|bug/i.test(t)))
    assert.equal(e.body.data.tasks?.length, 3)
    e = await act(a.entryId, 'finish')
    assert.equal(e.body.state, 'done')
    assert.equal(e.body.note, 'Setup complete')
    assert.equal((await start()).done, true)
    assert.equal(ctx.tx.count(ctx.agents.ensureMain().id), 1)
  } finally { cleanup() }
})

test('a passing Gmail check turns Google on for the main Bot', async () => {
  const { ctx, start, act, cleanup } = journey()
  try {
    accounts(ctx).put({ id: 'g1', email: 'a@b.c', color: 'blue', refresh: 'r', connectedAt: 1, perms: FULL_PERMS, granted: scopesFor(FULL_PERMS) })
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: main.plugins!.filter((p) => p !== 'google') }) // google is default-on
    assert.equal(ctx.agents.get(main.id)!.plugins!.includes('google'), false)
    const e = await act((await start()).entryId, 'check')
    assert.equal(e.body.data.check, 'pass')
    assert.equal(ctx.agents.get(main.id)!.plugins!.includes('google'), true)
  } finally { cleanup() }
})

test('a skipped step is still the current step after a restart', async () => {
  const a = journey()
  const id = (await a.start()).entryId
  assert.equal((await a.act(id, 'skip')).body.data.step, 'calendar')
  a.ctx.db.close()
  const { createCtx } = await import('./ctx.js')
  const { loadConfig } = await import('./config.js')
  const ctx2 = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, a.root) })
  const body = await (await createApp(ctx2, 'tok').request('/api/onboarding', { headers: { authorization: 'Bearer tok' } })).json() as { step: string; done: boolean; paused: boolean }
  assert.deepEqual(body, { ...body, step: 'calendar', done: false, paused: false })
  ctx2.plugins.stop(); ctx2.scheduler.stop(); ctx2.db.close()
  const fs = await import('node:fs'); fs.rmSync(a.root, { recursive: true, force: true })
})
