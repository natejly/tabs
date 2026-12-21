import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TIMEOUT_MS } from './route.js'
import { SLOW_AFTER, SLOW_MS, Stats } from './stats.js'
import { body, rig } from './test/fakeComplete.js'

const tick = () => new Promise<void>((r) => setImmediate(r))

test('server overhead around a zero-delay fake is under 20 ms in the median over 100 requests', async () => {
  const r = rig()
  try {
    r.ctx.settings.put({ budget: { hardStop: true, dailyUsdTotal: 1000 } } as never, 'owner')
    const times: number[] = []
    for (let i = 0; i < 100; i++) {
      const t = performance.now()
      const res = await r.post('/api/complete', body({ streamId: `s${i}`, prefix: `call${i}(` }))
      times.push(performance.now() - t)
      assert.equal(res.status, 200)
    }
    times.sort((a, b) => a - b)
    assert.ok(times[50]! < 20, `median ${times[50]}`)
  } finally { r.cleanup() }
})

test('a hanging provider is cut at 2.5 s on the injected clock and answers 204', async () => {
  const r = rig()
  try {
    r.fake.mode = 'hang'
    const run = r.post('/api/complete', body())
    await tick()
    r.clock.advance(TIMEOUT_MS - 1)
    await tick()
    assert.equal(r.fake.seen[0]!.signal!.aborted, false)
    r.clock.advance(1)
    const res = await run
    assert.equal(res.status, 204)
    assert.equal(r.fake.seen[0]!.signal!.aborted, true)
    assert.equal(r.engine.stats.failures('local:tiny'), 1)
    assert.equal(r.engine.stats.p50('local:tiny'), TIMEOUT_MS)
  } finally { r.cleanup() }
})

test('Stats: ring of 50, p50 and p95, failures counted, reset', () => {
  const s = new Stats()
  for (let i = 1; i <= 100; i++) s.record('m', i, i % 10 !== 0)
  assert.equal(s.count('m'), 100)
  assert.equal(s.failures('m'), 10)
  assert.equal(s.p50('m'), 75) // the last 50 are 51..100
  assert.equal(s.p95('m'), 98)
  s.reset('m')
  assert.equal(s.count('m'), 0)
  assert.equal(s.slow('m'), false)
})

test('after 20 slow requests the model is paused as slow; a fast "Test this model" run releases it', async () => {
  const r = rig()
  try {
    // 19 slow requests are not enough
    for (let i = 0; i < SLOW_AFTER - 1; i++) r.engine.stats.record('local:tiny', SLOW_MS + 500, true)
    assert.equal(r.engine.stats.slow('local:tiny'), false)
    assert.equal((await r.post('/api/complete', body())).status, 200) // the 20th request: the median is now over the limit
    assert.equal(r.engine.stats.slow('local:tiny'), true)
    const paused = await r.post('/api/complete', body({ streamId: 's3', prefix: 'third(' }))
    assert.equal(paused.status, 429)
    assert.deepEqual(await paused.json(), { paused: 'slow' })
    const n = r.fake.n
    // a slow test run does not release it
    r.fake.hold = async () => { r.clock.advance(2000) }
    const slow = await (await r.post('/api/complete/test', { model: 'local:tiny' })).json() as { ok: boolean; ms: number }
    assert.equal(slow.ok, true)
    assert.equal(slow.ms, 2000)
    assert.equal((await r.post('/api/complete', body({ streamId: 's4', prefix: 'fourth(' }))).status, 429)
    // a fast one does
    r.fake.hold = undefined
    const fast = await (await r.post('/api/complete/test', { model: 'local:tiny' })).json() as { ok: boolean; ms: number; strategy: string }
    assert.deepEqual([fast.ok, fast.strategy], [true, 'chat'])
    assert.equal((await r.post('/api/complete', body({ streamId: 's5', prefix: 'fifth(' }))).status, 200)
    assert.equal(r.fake.n, n + 3) // two test runs and the last request
  } finally { r.cleanup() }
})

test('Test this model: owner only body check, unsupported and unknown models, a failing provider, the ledger', async () => {
  const r = rig()
  try {
    assert.equal((await r.post('/api/complete/test', { nope: 1 })).status, 400)
    const unknown = await (await r.post('/api/complete/test', { model: 'local:gone' })).json() as { ok: boolean }
    assert.equal(unknown.ok, false)
    const calls = r.fake.n
    assert.equal(calls, 0)
    r.fake.mode = 'throw'
    assert.equal(((await (await r.post('/api/complete/test', { model: 'local:tiny' })).json()) as { ok: boolean; error: string }).error, 'failed')
    r.fake.mode = 'ok'
    r.fake.truncated = true
    const ok = await (await r.post('/api/complete/test', { model: 'local:tiny' })).json() as { ok: boolean; truncated: boolean }
    assert.equal(ok.truncated, true)
    assert.equal(r.rows().length, 1) // the answered test call is in the ledger like any other
    assert.equal(r.rows()[0]!.source, 'inline-complete')
    assert.equal(r.fake.seen.at(-1)!.suffix, '\n}\n')
  } finally { r.cleanup() }
})
