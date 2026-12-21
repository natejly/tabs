import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BudgetError } from '../../claude.js'
import { nextMidnight, dailyUsdOf, MAX_CALLS, SOURCE } from './spend.js'
import { body, rig, type Rig } from './test/fakeComplete.js'

const tok = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
/** A priced call of this plugin's source, as if an earlier completion cost money. */
const spendUsd = (r: Rig) => { r.ctx.usage.record({ source: SOURCE, model: 'openai:gpt-5', tokens: tok(1_000_000), billing: 'api_key' }); r.engine.spend.forget() }
const audits = (r: Rig) => (r.ctx.db.prepare("SELECT COUNT(*) n FROM audit WHERE kind='budget_refusal'").get() as { n: number }).n

test('the dollar cap pauses with cap and an until at the next local midnight', async () => {
  const r = rig()
  try {
    r.ctx.settings.put({ timezone: 'UTC' } as never, 'owner')
    r.ctx.usage.now = () => Date.parse('2026-10-26T12:00:00Z')
    assert.equal((await r.post('/api/complete', body())).status, 200)
    spendUsd(r)
    const res = await r.post('/api/complete', body({ streamId: 's2' }))
    assert.equal(res.status, 429)
    assert.deepEqual(await res.json(), { paused: 'cap', until: Date.parse('2026-10-27T00:00:00Z') })
    assert.equal(r.fake.n, 1)
  } finally { r.cleanup() }
})

test('the cap resets at local midnight (fake Usage.now), in the owner time zone', async () => {
  const r = rig()
  try {
    r.ctx.settings.put({ timezone: 'Pacific/Auckland' } as never, 'owner')
    r.ctx.usage.now = () => Date.parse('2026-10-26T12:00:00Z') // 01:00 on the 27th in Auckland (UTC+13)
    spendUsd(r)
    const res = await r.post('/api/complete', body())
    assert.equal(res.status, 429)
    assert.equal(((await res.json()) as { until: number }).until, Date.parse('2026-10-27T11:00:00Z')) // midnight of the 28th in Auckland
    r.ctx.usage.now = () => Date.parse('2026-10-27T11:00:01Z')
    assert.equal((await r.post('/api/complete', body())).status, 200)
  } finally { r.cleanup() }
})

test('nextMidnight is exact across a short and a long day', () => {
  assert.equal(nextMidnight(Date.parse('2026-10-26T12:00:00Z'), 'UTC'), Date.parse('2026-10-27T00:00:00Z'))
  assert.equal(nextMidnight(Date.parse('2026-03-29T00:30:00Z'), 'Europe/London'), Date.parse('2026-03-29T23:00:00Z')) // the 23 hour day: BST starts at 01:00 UTC
  assert.equal(nextMidnight(Date.parse('2026-10-25T12:00:00Z'), 'Europe/London'), Date.parse('2026-10-26T00:00:00Z')) // the 25 hour day
})

test('dailyUsd 0 turns off the dollar cap but not the 1,500 request failsafe', async () => {
  const r = rig()
  try {
    r.set({ dailyUsd: 0 })
    spendUsd(r)
    assert.equal((await r.post('/api/complete', body())).status, 200)
    for (let i = 0; i < MAX_CALLS - 2; i++) r.ctx.usage.record({ source: SOURCE, model: 'local:tiny', tokens: tok(1), billing: 'local' }) // plan and local calls cost $0
    r.engine.spend.forget()
    assert.equal(r.ctx.usage.spentBySource(SOURCE).calls, MAX_CALLS) // the priced one, the answered one, and these
    const res = await r.post('/api/complete', body({ streamId: 's2' }))
    assert.equal(res.status, 429)
    assert.equal(((await res.json()) as { paused: string }).paused, 'cap')
  } finally { r.cleanup() }
})

test('dailyUsd reads are clamped and a bad value is the default', () => {
  assert.equal(dailyUsdOf(5000), 1000)
  assert.equal(dailyUsdOf(-1), 0)
  assert.equal(dailyUsdOf('nope'), 1)
  assert.equal(dailyUsdOf(undefined), 1)
  assert.equal(dailyUsdOf(0.25), 0.25)
})

test('a budget refusal is silent: BudgetError, no audit row, no paused Bot', async () => {
  const r = rig()
  try {
    r.ctx.settings.put({ budget: { hardStop: true, dailyUsdTotal: 0.0000001 } } as never, 'owner')
    r.ctx.usage.record({ source: 'user', model: 'openai:gpt-5', tokens: tok(1_000_000), billing: 'api_key' })
    await assert.rejects(r.ctx.claude.complete!({ model: 'local:tiny', prompt: 'x', maxTokens: 8, source: SOURCE }), BudgetError)
    assert.equal(audits(r), 0)
    assert.equal(r.ctx.usage.isPaused(''), false)
    assert.equal(r.fake.n, 0)
    // the route answers budget without calling the provider either
    const res = await r.post('/api/complete', body())
    assert.equal(res.status, 429)
    assert.equal(((await res.json()) as { paused: string }).paused, 'budget')
    assert.equal(audits(r), 0)
  } finally { r.cleanup() }
  // control: a source that is not silent audits the same refusal
  const c = rig()
  try {
    c.ctx.settings.put({ budget: { hardStop: true, dailyUsdTotal: 0.0000001 } } as never, 'owner')
    c.ctx.usage.record({ source: 'user', model: 'openai:gpt-5', tokens: tok(1_000_000), billing: 'api_key' })
    await assert.rejects(c.ctx.claude.complete!({ model: 'local:tiny', prompt: 'x', maxTokens: 8, source: 'other-source' }), BudgetError)
    assert.equal(audits(c), 1)
  } finally { c.cleanup() }
})

test('the ledger gets one usage_calls row per call with the plugin source, and a request adds no chat rows', async () => {
  const r = rig()
  try {
    await r.post('/api/complete', body())
    await r.post('/api/complete', body({ streamId: 's2', prefix: 'other(' }))
    const rows = r.rows()
    assert.equal(rows.length, 2)
    for (const x of rows) assert.equal(x.source, SOURCE)
    for (const t of ['messages', 'transcript']) {
      try { assert.equal((r.ctx.db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n, 0, t) } catch (e) { if (!/no such table/.test(String((e as Error).message))) throw e }
    }
  } finally { r.cleanup() }
})

test('GET models reports today usage and the cap', async () => {
  const r = rig()
  try {
    await r.post('/api/complete', body())
    r.engine.spend.forget()
    const m = (await (await r.get('/api/complete/models')).json()) as { usage: { calls: number; usd: number; capUsd: number; paused?: string } }
    assert.equal(m.usage.calls, 1)
    assert.equal(m.usage.capUsd, 1)
    assert.equal(m.usage.paused, undefined)
    spendUsd(r)
    assert.equal(((await (await r.get('/api/complete/models')).json()) as { usage: { paused?: string } }).usage.paused, 'cap')
  } finally { r.cleanup() }
})
