import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from './http.js'
import { createCtx } from './ctx.js'
import { loadConfig } from './config.js'
import { mem, OWNER } from './plugins/optmem/optmem.js'
import { accounts, FULL_PERMS, scopesFor } from './plugins/google/client.js'
import { FakeClaude, makeCtx } from './testutil.js'
import { looksExisting, parse, settle } from './plugins/onboarding/state.js'
import { setPlanConfig } from './plugins/claude-plan/status.js'

// Env keys must not leak into `detected.models`.
for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'FIREWORKS_API_KEY']) delete process.env[k]

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
type Status = { show: boolean; done: boolean; wizardStep: string; wizardSkipped: string[]; phoneDone: boolean; detected: { models: boolean } }
const status = async (app: ReturnType<typeof createApp>) => (await app.request('/api/onboarding', { headers: H })).json() as Promise<Status>
const post = (app: ReturnType<typeof createApp>, path: string, body?: object) => app.request(`/api/onboarding/${path}`, { method: 'POST', headers: H, body: JSON.stringify(body ?? {}) })

/** A data root as a first launch finds it: makeCtx writes settings for the suite's defaults, so clear that row before the app boots. `before` seeds what an upgrade would already hold. */
const mk = (before?: (c: ReturnType<typeof makeCtx>['ctx']) => void) => {
  const m = makeCtx(new FakeClaude([]))
  m.ctx.db.prepare("DELETE FROM settings WHERE key='settings'").run()
  before?.(m.ctx)
  return { ...m, app: createApp(m.ctx, 'tok') }
}

test('a fresh data root shows the first run, at Welcome, with nothing created', async () => {
  const { app, ctx, cleanup } = mk()
  assert.deepEqual(await status(app), { show: true, done: false, phoneDone: false, wizardStep: 'welcome', wizardSkipped: [], detected: { models: false } })
  assert.equal(ctx.tx.count(ctx.agents.ensureMain().id), 0) // the old setup conversation is gone: no hidden first prompt
  cleanup()
})

test('upgrade safety: every kind of existing data root is onboarded and never shows', async () => {
  const cases: [string, (c: ReturnType<typeof makeCtx>['ctx']) => void][] = [
    ['a Bot with messages', (c) => { c.tx.add(c.agents.ensureMain().id, 's', { kind: 'notice', text: 'hi' }) }],
    ['a second Bot', (c) => { c.agents.create({ name: 'Second' }) }],
    ['shared owner memory', (c) => { mem(c).append(OWNER, 'Name: Ada', 'owner', 0, 'x') }],
    ['settings already saved', (c) => { c.settings.put({ theme: 'light' }, 'owner') }],
    ['a Google account', (c) => { accounts(c).put({ id: 'g1', email: 'a@b.c', color: 'blue', refresh: 'r', connectedAt: 1, perms: FULL_PERMS, granted: scopesFor(FULL_PERMS) }) }],
    ['a paired iPhone', (c) => { c.store('devices').put({ id: 'd1', label: 'iPhone', platform: 'ios', tokenHash: 'x', createdAt: 1, lastSeenAt: 1 }) }],
    ['a row left by the old wizard, even unfinished', (c) => { c.store('onboarding').put({ id: 'state', done: false, wizardStep: 'tour', wizardStarted: true } as never) }],
  ]
  for (const [name, before] of cases) {
    const { app, cleanup } = mk(before)
    const s = await status(app)
    assert.deepEqual([name, s.show, s.done], [name, false, true])
    cleanup()
  }
})

test('a room alone does not count as existing data', async () => {
  const { app, ctx, cleanup } = mk((c) => { c.store('crews').put({ id: 'c1', name: 'Crew', color: 'blue', collapsed: false, memberIds: [c.agents.ensureMain().id], instructions: '', threadSessionId: 's', createdAt: 1 }) })
  assert.equal((await status(app)).show, true)
  void ctx
  cleanup()
})

test('the decision is made once: a message sent during setup does not turn a fresh root into an old one', async () => {
  const { app, ctx, cleanup } = mk()
  assert.equal((await status(app)).show, true)
  ctx.tx.add(ctx.agents.ensureMain().id, 's', { kind: 'notice', text: 'hi' })
  ctx.settings.put({ theme: 'light' }, 'owner')
  assert.equal((await status(app)).show, true)
  cleanup()
})

test('progress saves, survives a restart on the same root, and complete ends it for good', async () => {
  const a = mk()
  assert.equal((await post(a.app, 'progress', { step: 'browser', skipped: ['model', 'nope'] })).status, 200)
  assert.deepEqual(await status(a.app).then((s) => [s.wizardStep, s.wizardSkipped, s.show]), ['browser', ['model'], true])
  assert.equal((await post(a.app, 'progress', { step: 'tour' })).status, 400) // an old step name
  a.ctx.tx.add(a.ctx.agents.ensureMain().id, 's', { kind: 'notice', text: 'hi' })
  a.ctx.db.close()
  const ctx2 = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, a.root) })
  const app2 = createApp(ctx2, 'tok')
  assert.deepEqual(await status(app2).then((s) => [s.wizardStep, s.show]), ['browser', true]) // quit and resume at the same step
  await post(app2, 'complete')
  await post(app2, 'progress', { step: 'welcome' }) // ignored once done
  assert.deepEqual(await status(app2).then((s) => [s.done, s.show, s.wizardStep]), [true, false, 'browser'])
  ctx2.plugins.stop(); ctx2.scheduler.stop(); ctx2.db.close()
  const fs = await import('node:fs'); fs.rmSync(a.root, { recursive: true, force: true })
})

test('Run setup again reopens Welcome on an existing root and keeps phoneDone', async () => {
  const { app, cleanup } = mk((c) => { c.agents.create({ name: 'Second' }) })
  await post(app, 'phone')
  assert.equal((await status(app)).show, false)
  const r = await post(app, 'reset')
  assert.equal(r.status, 200)
  assert.deepEqual(await status(app).then((s) => [s.done, s.show, s.wizardStep, s.wizardSkipped, s.phoneDone]), [false, true, 'welcome', [], true])
  cleanup()
})

test('requires auth; PUT /api/settings cannot set or clear the done flag', async () => {
  const { app, cleanup } = mk()
  assert.equal((await app.request('/api/onboarding')).status, 401)
  assert.equal((await app.request('/api/onboarding/complete', { method: 'POST' })).status, 401)
  const cur = (await (await app.request('/api/settings', { headers: H })).json()) as Record<string, unknown>
  await app.request('/api/settings', { method: 'PUT', headers: H, body: JSON.stringify({ ...cur, onboarding: { done: true } }) })
  assert.equal((await status(app)).done, false)
  cleanup()
})

test('detected.models turns on with the Claude plan (pasted keys are gone, and an env key no longer counts)', async () => {
  const { app, ctx, cleanup } = mk()
  assert.equal((await status(app)).detected.models, false)
  process.env.OPENAI_API_KEY = 'sk-test-detected'
  try { assert.equal((await status(app)).detected.models, false) } finally { delete process.env.OPENAI_API_KEY }
  setPlanConfig(ctx, { enabled: true })
  assert.equal((await status(app)).detected.models, true)
  cleanup()
})

test('state: settle decides once; parse drops old step names', () => {
  const none = { messages: false, extraBots: false, ownerMemory: false, settings: false, accounts: false, phone: false }
  assert.equal(looksExisting(none), false)
  assert.equal(settle(parse(undefined), false, none, 5).done, false)
  assert.equal(settle(parse(undefined), false, { ...none, messages: true }, 5).done, true)
  assert.equal(settle(parse({ done: false }), true, none, 5).done, true) // legacy row
  const decided = settle(parse(undefined), false, none, 5)
  assert.equal(settle(decided, true, { ...none, messages: true }, 9), decided) // already checked: untouched
  assert.equal(parse({ wizardStep: 'tour', wizardSkipped: ['models', 'bot'] }).wizardStep, 'welcome')
  assert.deepEqual(parse({ wizardSkipped: ['models', 'bot'] }).wizardSkipped, ['bot'])
})

test('a position saved by the five-step flow still loads on the one-page one; one from before it starts at the top', () => {
  for (const step of ['welcome', 'model', 'browser', 'apps', 'bot'] as const) assert.equal(parse({ checked: true, wizardStep: step, wizardSkipped: ['model', step] }).wizardStep, step)
  assert.equal(parse({ checked: true, wizardStep: 'tour' }).wizardStep, 'welcome')
})

test('every section of the page can be saved, and an existing install still never sees it', async () => {
  const { ONBOARDING_STEPS } = await import('@boathouse/protocol')
  assert.deepEqual([...ONBOARDING_STEPS], ['welcome', 'model', 'look', 'browser', 'projects', 'apps', 'phone', 'bot'])
  const a = mk()
  for (const step of ['model', 'look', 'browser', 'projects', 'apps', 'phone', 'bot']) {
    assert.equal((await post(a.app, 'progress', { step })).status, 200)
    assert.equal((await status(a.app)).wizardStep, step)
  }
  a.cleanup()
  const b = mk((c) => { c.store('onboarding').put({ id: 'state', done: false, wizardStep: 'apps', wizardSkipped: ['model'] } as never) }) // a half-finished five-step row
  assert.deepEqual(await status(b.app).then((s) => [s.show, s.done]), [false, true])
  b.cleanup()
})
