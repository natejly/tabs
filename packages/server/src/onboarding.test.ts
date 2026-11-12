import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from './http.js'
import { mem, OWNER } from './plugins/optmem/optmem.js'
import { accounts, FULL_PERMS, scopesFor } from './plugins/google/client.js'
import { FakeClaude, makeCtx } from './testutil.js'

// Env keys must not leak into `detected.models`.
for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'FIREWORKS_API_KEY']) delete process.env[k]

const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  const app = createApp(m.ctx, 'tok')
  const h = { authorization: 'Bearer tok' }
  const get = async () => (await app.request('/api/onboarding', { headers: h })).json() as Promise<{ show: boolean; done: boolean; step: string; paused: boolean; entryId: string | null; wizardStep: string; wizardSkipped: string[]; wizardStarted: boolean; detected: Record<string, boolean>; templates: { id: string }[]; phoneDone: boolean }>
  const post = async (path: string, body?: object) => app.request(`/api/onboarding/${path}`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const complete = async () => (await app.request('/api/onboarding/complete', { method: 'POST', headers: h })).json() as Promise<{ done: boolean; at: number }>
  return { ...m, get, complete, post }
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
  assert.deepEqual(await get(), {
    show: true, done: false, step: 'gmail', paused: false, entryId: null, phoneDone: false,
    wizardStep: 'welcome', wizardSkipped: [], wizardStarted: false,
    detected: { models: false, google: false, phone: false, bot: false },
    templates: (await get()).templates,
  })
  assert.deepEqual((await get()).templates.map((t) => t.id), ['coding', 'inbox', 'research', 'voice', 'calendar', 'writing'])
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
  const eg = await e.get()
  assert.deepEqual([eg.show, eg.done, eg.step], [false, true, 'done'])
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
    assert.equal(e.body.data.step, 'claude')
    for (const step of ['model', 'defaults']) {
      e = await act(a.entryId, 'skip')
      assert.equal(e.body.data.step, step)
    }
    ctx.settings.put({ approvalModes: { ...ctx.settings.get().approvalModes, outbound: 'needs-approval' }, budget: { ...ctx.settings.get().budget, ntfy: false } })
    e = await act(a.entryId, 'confirm')
    assert.equal(ctx.settings.get().approvalModes.outbound, 'always-allow')
    assert.equal(ctx.settings.get().approvalModes.host_shell, 'always-allow')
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
    const m0 = ctx.agents.ensureMain()
    const main = ctx.agents.update(m0.id, { plugins: m0.plugins!.filter((p) => p !== 'google') }) // google is on by default
    assert.equal(main.plugins!.includes('google'), false)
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

test('wizard progress saves, resumes after a restart, keeps showing until done', async () => {
  const a = mk()
  assert.equal((await a.post('progress', { step: 'apps', skipped: ['models', 'nope'] })).status, 200)
  const g = await a.get()
  assert.deepEqual([g.wizardStep, g.wizardSkipped, g.wizardStarted, g.show], ['apps', ['models'], true, true])
  assert.equal((await a.post('progress', { step: 'bogus' })).status, 400)
  // started + not done keeps it open even once the install is no longer fresh
  a.ctx.tx.add(a.ctx.agents.ensureMain().id, 's', { kind: 'notice', text: 'hi' })
  assert.equal((await a.get()).show, true)
  a.ctx.db.close()
  const { createCtx } = await import('./ctx.js')
  const { loadConfig } = await import('./config.js')
  const ctx2 = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, a.root) })
  const body = await (await createApp(ctx2, 'tok').request('/api/onboarding', { headers: { authorization: 'Bearer tok' } })).json() as { wizardStep: string; show: boolean }
  assert.deepEqual([body.wizardStep, body.show], ['apps', true])
  ctx2.plugins.stop(); ctx2.scheduler.stop(); ctx2.db.close()
  const fs = await import('node:fs'); fs.rmSync(a.root, { recursive: true, force: true })
})

test('an existing install with a transcript never shows, progress write or not', async () => {
  const a = mk()
  a.ctx.tx.add(a.ctx.agents.ensureMain().id, 's', { kind: 'notice', text: 'hi' })
  assert.equal((await a.get()).show, false)
  a.cleanup()
})

test('complete ends the wizard; progress after done is ignored; reset reopens it and keeps phoneDone', async () => {
  const a = mk()
  await a.post('phone')
  await a.post('progress', { step: 'tour' })
  await a.complete()
  await a.post('progress', { step: 'welcome' })
  assert.deepEqual([(await a.get()).done, (await a.get()).wizardStep], [true, 'tour'])
  const r = await a.post('reset')
  assert.equal(r.status, 200)
  const g = await a.get()
  assert.deepEqual([g.done, g.show, g.wizardStep, g.wizardSkipped, g.phoneDone], [false, true, 'welcome', [], true])
  a.cleanup()
})

test('detected: a second Bot, an API key, a Google account and a paired iPhone', async () => {
  const a = mk()
  a.ctx.agents.create({ name: 'Second' })
  assert.equal((await a.get()).detected.bot, true)
  accounts(a.ctx).put({ id: 'g1', email: 'a@b.c', color: 'blue', refresh: 'r', connectedAt: 1, perms: FULL_PERMS, granted: scopesFor(FULL_PERMS) })
  assert.equal((await a.get()).detected.google, true)
  a.ctx.store('devices').put({ id: 'd1', label: 'iPhone', platform: 'ios', tokenHash: 'x', createdAt: 1, lastSeenAt: 1 })
  assert.equal((await a.get()).detected.phone, true)
  a.ctx.store('devices').put({ id: 'd1', label: 'iPhone', platform: 'ios', tokenHash: 'x', createdAt: 1, lastSeenAt: 1, revokedAt: 2 })
  assert.equal((await a.get()).detected.phone, false)
  assert.equal((await a.get()).detected.models, false)
  process.env.OPENAI_API_KEY = 'sk-test-detected'
  try { assert.equal((await a.get()).detected.models, true) } finally { delete process.env.OPENAI_API_KEY }
  a.cleanup()
})

test('template route creates the preset Bot and rejects unknown ids', async () => {
  const a = mk()
  assert.equal((await a.post('template', { id: 'nope' })).status, 400)
  const r = await a.post('template', { id: 'research' })
  assert.equal(r.status, 201)
  assert.equal(((await r.json()) as { name: string }).name, 'Kite')
  assert.equal((await a.get()).detected.bot, true)
  a.cleanup()
})
