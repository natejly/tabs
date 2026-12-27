import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextMidnight, MAX_CALLS, SOURCE } from './spend.js'
import { body, rig, type Rig } from './test/fakeComplete.js'

const tok = (input: number) => ({ input, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 })
/** A priced call of this plugin's source, as if an earlier completion cost money. */
const spendUsd = (r: Rig) => { r.ctx.usage.record({ source: SOURCE, model: 'openai:gpt-5', tokens: tok(1_000_000), billing: 'api_key' }); r.engine.spend.forget() }
/** The day's requests used up, at no cost. */
const useUp = (r: Rig) => { for (let i = r.ctx.usage.spentBySource(SOURCE).calls; i < MAX_CALLS; i++) r.ctx.usage.record({ source: SOURCE, model: 'local:tiny', tokens: tok(1), billing: 'local' }); r.engine.spend.forget() }

test('the daily request count pauses with cap and an until at the next local midnight', async () => {
  const r = rig()
  try {
    r.ctx.settings.put({ timezone: 'UTC' } as never, 'owner')
    r.ctx.usage.now = () => Date.parse('2026-10-26T12:00:00Z')
    assert.equal((await r.post('/api/complete', body())).status, 200)
    useUp(r)
    const res = await r.post('/api/complete', body({ streamId: 's2' }))
    assert.equal(res.status, 429)
    assert.deepEqual(await res.json(), { paused: 'cap', until: Date.parse('2026-10-27T00:00:00Z') })
    assert.equal(r.fake.n, 1)
  } finally { r.cleanup() }
})

test('the count resets at local midnight (fake Usage.now), in the owner time zone', async () => {
  const r = rig()
  try {
    r.ctx.settings.put({ timezone: 'Pacific/Auckland' } as never, 'owner')
    r.ctx.usage.now = () => Date.parse('2026-10-26T12:00:00Z') // 01:00 on the 27th in Auckland (UTC+13)
    useUp(r)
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

test('money never pauses completion: not the old daily dollar limit, not an old app-wide limit', async () => {
  const r = rig()
  try {
    r.set({ dailyUsd: 0.01 }) // an older app may still send it: taken and dropped
    assert.equal(r.ctx.settings.pluginSetting('inline-complete', 'dailyUsd'), undefined)
    r.ctx.settings.put({ budget: { hardStop: true, dailyUsdTotal: 0.0000001 } } as never, 'owner')
    spendUsd(r)
    assert.equal((await r.post('/api/complete', body())).status, 200)
    assert.equal(r.fake.n, 1)
  } finally { r.cleanup() }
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

test('GET models reports today usage, and the pause once the requests are used up', async () => {
  const r = rig()
  try {
    await r.post('/api/complete', body())
    r.engine.spend.forget()
    const m = (await (await r.get('/api/complete/models')).json()) as { usage: { calls: number; usd: number; paused?: string } }
    assert.equal(m.usage.calls, 1)
    assert.equal(m.usage.paused, undefined)
    useUp(r)
    assert.equal(((await (await r.get('/api/complete/models')).json()) as { usage: { paused?: string } }).usage.paused, 'cap')
  } finally { r.cleanup() }
})
