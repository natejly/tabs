import assert from 'node:assert/strict'
import { test } from 'node:test'
import { body, rig } from './test/fakeComplete.js'

test('owner gets an answer; a paired device and the tabs command get 403 and no provider call', async () => {
  const r = rig()
  try {
    const ok = await r.post('/api/complete', body())
    assert.equal(ok.status, 200)
    const j = await ok.json() as { text: string; model: string; strategy: string; ms: number }
    assert.equal(j.text, 'world();')
    assert.equal(j.model, 'local:tiny')
    assert.equal(j.strategy, 'chat')
    assert.equal(typeof j.ms, 'number')
    const n = r.fake.n
    assert.equal((await r.post('/api/complete', body(), 'device')).status, 403)
    assert.equal((await r.post('/api/complete', body(), 'owner', 'cli')).status, 403)
    assert.equal((await r.get('/api/complete/models', 'device')).status, 403)
    assert.equal((await r.get('/api/complete/models', 'owner')).status, 200)
    assert.equal((await r.post('/api/complete/test', { model: 'local:tiny' }, 'device')).status, 403)
    assert.equal((await r.post('/api/complete/test', { model: 'local:tiny' }, 'owner', 'cli')).status, 403)
    assert.equal(r.fake.n, n)
  } finally { r.cleanup() }
})

test('body validation: every bad body is a 400 and costs no call', async () => {
  const r = rig()
  try {
    const bad: Record<string, unknown>[] = [
      { streamId: undefined },
      { streamId: '' },
      { streamId: 'x'.repeat(81) },
      { prefix: 'x'.repeat(6001) },
      { suffix: 'x'.repeat(3001) },
      { mode: 'paragraph' },
      { maxLines: 0 },
      { maxLines: 4 },
      { maxLines: 1.5 },
      { surface: 'sidebar' },
      { extra: true },
      { path: 5 },
      { recent: ['a', 'b', 'c'] },
    ]
    for (const b of bad) assert.equal((await r.post('/api/complete', body(b))).status, 400, JSON.stringify(Object.keys(b)))
    assert.equal((await r.post('/api/complete', 'not an object')).status, 400)
    assert.equal(r.fake.n, 0)
    for (const surface of ['editor', 'composer', 'coding-composer', 'terminal']) assert.equal((await r.post('/api/complete', body({ surface }))).status, 200, surface)
  } finally { r.cleanup() }
})

test('204 for an empty answer, a refusal, an echo and a filtered request', async () => {
  const r = rig()
  try {
    for (const mode of ['empty', 'refusal'] as const) { r.fake.mode = mode; assert.equal((await r.post('/api/complete', body())).status, 204, mode) }
    r.fake.mode = 'echo'
    assert.equal((await r.post('/api/complete', body({ suffix: ')' }))).status, 204)
    r.fake.mode = 'ok'
    const n = r.fake.n
    assert.equal((await r.post('/api/complete', body({ path: '/home/me/.env' }))).status, 204)
    assert.equal(r.fake.n, n)
    r.fake.mode = 'throw'
    assert.equal((await r.post('/api/complete', body())).status, 204) // a client failure is nothing to show
    assert.equal(r.engine.stats.failures('local:tiny'), 1)
  } finally { r.cleanup() }
})

test('next-prompt without recent text is refused with 204; with recent text it runs', async () => {
  const r = rig()
  try {
    assert.equal((await r.post('/api/complete', body({ mode: 'next-prompt', surface: 'composer' }))).status, 204)
    assert.equal(r.fake.n, 0)
    assert.equal((await r.post('/api/complete', body({ mode: 'next-prompt', surface: 'composer', recent: ['hi'] }))).status, 200)
  } finally { r.cleanup() }
})

test('429 off: a switched-off surface answers at once, no call; until is only on cap and budget', async () => {
  const r = rig()
  try {
    r.set({ editors: false })
    const res = await r.post('/api/complete', body())
    assert.equal(res.status, 429)
    assert.deepEqual(await res.json(), { paused: 'off' })
    assert.equal((await r.post('/api/complete', body({ surface: 'composer' }))).status, 200) // composers are a separate switch
    r.set({ composers: false })
    assert.equal((await r.post('/api/complete', body({ surface: 'coding-composer' }))).status, 429)
    assert.equal(r.fake.n, 1)
  } finally { r.cleanup() }
})

test('429 cap carries until; 429 budget carries until; 429 slow does not', async () => {
  const r = rig()
  try {
    r.set({ dailyUsd: 0.5 })
    assert.equal((await r.post('/api/complete', body())).status, 200)
    r.ctx.usage.record({ source: 'inline-complete', model: 'openai:gpt-5', tokens: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 }, billing: 'api_key' })
    r.engine.spend.forget()
    const cap = await r.post('/api/complete', body())
    assert.equal(cap.status, 429)
    const cj = await cap.json() as { paused: string; until: number }
    assert.equal(cj.paused, 'cap')
    assert.ok(cj.until > r.ctx.usage.now())
    assert.equal(r.fake.n, 1)
  } finally { r.cleanup() }
  const b = rig()
  try {
    b.ctx.settings.put({ budget: { hardStop: true, dailyUsdTotal: 0.0000001 } } as never, 'owner')
    b.ctx.usage.record({ source: 'user', model: 'openai:gpt-5', tokens: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 }, billing: 'api_key' })
    const res = await b.post('/api/complete', body())
    assert.equal(res.status, 429)
    const j = await res.json() as { paused: string; until?: number }
    assert.equal(j.paused, 'budget')
    assert.equal(typeof j.until, 'number')
    assert.equal(b.fake.n, 0)
  } finally { b.cleanup() }
  const s = rig()
  try {
    for (let i = 0; i < 20; i++) s.engine.stats.record('local:tiny', 2000, true)
    const res = await s.post('/api/complete', body())
    assert.equal(res.status, 429)
    assert.deepEqual(await res.json(), { paused: 'slow' })
    assert.equal(s.fake.n, 0)
  } finally { s.cleanup() }
})

test('the response never carries tools, and a request adds no thread, session or message row', async () => {
  const r = rig()
  try {
    const count = () => ['messages', 'sessions', 'agents'].map((t) => { try { return (r.ctx.db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n } catch { return -1 } })
    const before = count()
    await r.post('/api/complete', body())
    assert.deepEqual(count(), before)
    assert.equal('tools' in (r.fake.seen[0] as object), false)
  } finally { r.cleanup() }
})
