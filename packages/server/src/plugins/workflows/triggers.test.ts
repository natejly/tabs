import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { resolveMode } from './agent.js'
import { Engine, type Host, type Resolver, type WorkflowDef } from './engine.js'
import { setTrigger, sources, tickTriggers, triggerHookRoutes, triggersOf, triggerViews, POLL_MS } from './triggers.js'

const wf: WorkflowDef = { name: 'w', version: '1', triggers: { every: '1h', webhook: true, issues: true }, run: (_w, input) => input }
const defs: Resolver = { resolve: () => wf, latest: (n) => (n === 'w' ? wf : undefined) }
const host: Host = { async runAgent() { return { summary: '', files: [], values: {} } }, ask: () => '', closeAsk() {}, halt() {} }

test('a trigger fires only once the owner switches it on, and counts from then', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const engine = new Engine(ctx, host, defs, () => true)
  const saved = sources.issues
  const t0 = Date.now()
  sources.issues = async () => [{ url: 'u/old', title: 'old', createdAt: new Date(t0 - 1000).toISOString() }, { url: 'u/new', title: 'new', createdAt: new Date(t0 + 1000).toISOString() }]
  try {
    await tickTriggers(ctx, engine, defs, t0 + 2 * 3_600_000)
    assert.equal(engine.list().length, 0)
    setTrigger(ctx, defs, 'w', 'every', true, t0)
    setTrigger(ctx, defs, 'w', 'issues', true, t0)
    await tickTriggers(ctx, engine, defs, t0 + POLL_MS)
    assert.deepEqual(engine.list().map((r) => r.key), ['issues:u/new']) // the hour has not passed, the old issue never fires
    await tickTriggers(ctx, engine, defs, t0 + 3_600_001)
    await tickTriggers(ctx, engine, defs, t0 + 3_600_002 + POLL_MS)
    assert.deepEqual(engine.list().map((r) => r.trigger).sort(), ['every', 'issues']) // once each
    setTrigger(ctx, defs, 'w', 'every', false)
    await tickTriggers(ctx, engine, defs, t0 + 9 * 3_600_000)
    assert.equal(engine.list().length, 2)
    assert.throws(() => setTrigger(ctx, defs, 'w', 'pulls', true), /declares no pulls trigger/)
    assert.throws(() => triggersOf({ every: '2s' }, 'x'), /at least one minute/)
  } finally { sources.issues = saved; cleanup() }
})

test('the webhook passes the routines gate, dedupes a delivery, and stops with the switch', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const engine = new Engine(ctx, host, defs, () => true)
  const app = new Hono()
  triggerHookRoutes(app, ctx, () => ({ engine, defs }))
  const post = (url: string, id = 'd1') => app.request(url, { method: 'POST', headers: { 'x-github-delivery': id }, body: '{"a":1}' })
  try {
    assert.equal((await post('/hooks/workflows/w?k=x')).status, 404)
    setTrigger(ctx, defs, 'w', 'webhook', true)
    const path = triggerViews(ctx, defs, ['w']).find((v) => v.kind === 'webhook')!.path!
    assert.equal((await post('/hooks/workflows/w?k=wrong')).status, 404)
    ctx.settings.put({ allowWebhooks: false }, 'owner')
    assert.equal((await post(path)).status, 503)
    ctx.settings.put({ allowWebhooks: true }, 'owner')
    assert.equal((await post(path)).status, 202)
    assert.equal((await post(path)).status, 202)
    await waitFor(() => engine.list()[0]?.status === 'done')
    assert.equal(engine.list().length, 1)
    assert.deepEqual(engine.list()[0]!.output, { trigger: 'webhook', body: { a: 1 } })
    setTrigger(ctx, defs, 'w', 'webhook', false)
    assert.equal((await post(path, 'd2')).status, 404)
  } finally { cleanup() }
})

test('a run started by outside text never gets a step grant', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const run = { id: 'r', workflow: 'w', trigger: 'webhook' } as never
    assert.equal(await resolveMode(ctx, run, 'n', { brief: 'x', mode: 'full_access' }, new AbortController().signal), 'ask')
  } finally { cleanup() }
})

test('a daily trigger follows the timezone in Settings, once a day', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const w: WorkflowDef = { ...wf, triggers: { daily: '09:00' } }
  const d: Resolver = { resolve: () => w, latest: () => w }
  const engine = new Engine(ctx, host, d, () => true)
  try {
    ctx.settings.put({ timezone: 'Asia/Tokyo' }, 'owner')
    const at = (iso: string) => Date.parse(iso)
    setTrigger(ctx, d, 'w', 'daily', true, at('2026-03-01T23:00:00Z')) // 08:00 on the 2nd in Tokyo
    await tickTriggers(ctx, engine, d, at('2026-03-01T23:59:00Z'))
    assert.equal(engine.list().length, 0)
    await tickTriggers(ctx, engine, d, at('2026-03-02T00:01:00Z'))
    await tickTriggers(ctx, engine, d, at('2026-03-02T12:00:00Z'))
    assert.deepEqual(engine.list().map((r) => r.key), ['daily:2026-03-02'])
  } finally { cleanup() }
})
