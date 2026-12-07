import assert from 'node:assert/strict'
import test from 'node:test'
import { swr } from './swr.js'

const gate = <T>() => { let ok!: (v: T) => void; let no!: (e: Error) => void; const p = new Promise<T>((a, b) => { ok = a; no = b }); return { p, ok, no } }
const tick = (): Promise<void> => new Promise((r) => setImmediate(r))

test('first get waits for the load, later gets answer at once from the cache', async () => {
  let n = 0
  const g = gate<number>()
  const c = swr({ load: () => (n++ ? Promise.resolve(2) : g.p), ttlMs: 1000, timeoutMs: 1000 })
  const first = c.get()
  g.ok(1)
  assert.equal((await first).value, 1)
  assert.equal((await c.get()).value, 1)
  assert.equal(c.loads, 1)
})

test('a stale value is served immediately while one background refresh runs, then the new value shows', async () => {
  let t = 0, v = 1
  const g = gate<number>()
  const c = swr({ load: () => (v === 1 ? Promise.resolve(1) : g.p), ttlMs: 100, timeoutMs: 1000, now: () => t })
  await c.get()
  t = 500; v = 2
  const r = await c.get() // does not wait for g
  assert.deepEqual([r.value, r.stale], [1, true])
  assert.equal(c.loads, 2)
  g.ok(2); await tick()
  assert.deepEqual([(await c.get()).value, (await c.get()).stale], [2, false])
})

test('concurrent refreshes are single-flight', async () => {
  let t = 0
  const g = gate<number>()
  let calls = 0
  const c = swr({ load: () => (calls++ ? g.p : Promise.resolve(0)), ttlMs: 10, timeoutMs: 1000, now: () => t })
  await c.get(); t = 100
  await Promise.all([c.get(), c.get(), c.get(), c.warm(), c.get()].slice(0, 4).map((p) => Promise.race([p, tick()])))
  c.invalidate(); c.invalidate()
  assert.equal(calls, 2)
  g.ok(1)
  await tick(); await tick()
  assert.equal(calls, 3) // the invalidate during the run schedules exactly one more
})

test('invalidate serves the old value as stale and refreshes in the background', async () => {
  let v = 'a'
  const c = swr({ load: async () => v, ttlMs: 60_000, timeoutMs: 1000 })
  await c.get()
  v = 'b'
  c.invalidate()
  assert.deepEqual([c.peek()!.value, c.peek()!.stale], ['a', true])
  await tick()
  assert.deepEqual([c.peek()!.value, c.peek()!.stale], ['b', false])
})

test('invalidate with nothing cached does not start a load', () => {
  const c = swr({ load: async () => 1, ttlMs: 1, timeoutMs: 1000 })
  c.invalidate()
  assert.equal(c.loads, 0)
})

test('a hung probe times out, keeps the last good value and is retried after retryMs', async () => {
  let t = 0, hang = false
  const c = swr<number>({ load: () => (hang ? new Promise(() => {}) : Promise.resolve(7)), ttlMs: 10, timeoutMs: 20, retryMs: 1000, now: () => t })
  await c.get()
  hang = true; t = 100
  assert.equal((await c.get()).value, 7) // not blocked
  await new Promise((r) => setTimeout(r, 60)) // the timeout fires, the failure is swallowed
  assert.equal(c.loads, 2)
  t = 200; await c.get(); assert.equal(c.loads, 2) // inside retryMs: no hammering
  t = 2000; await c.get(); assert.equal(c.loads, 3)
})

test('the first load that hangs rejects after the timeout instead of hanging the caller', async () => {
  const c = swr<number>({ load: () => new Promise(() => {}), ttlMs: 10, timeoutMs: 20 })
  const keep = setTimeout(() => {}, 1000) // the probe's own timer is unref'd, so a test must hold the loop open
  await assert.rejects(c.get(), /timed out/)
  clearTimeout(keep)
})

test('a failing refresh keeps serving the cached value', async () => {
  let t = 0, bad = false
  const c = swr<number>({ load: async () => { if (bad) throw new Error('boom'); return 3 }, ttlMs: 10, timeoutMs: 1000, now: () => t })
  await c.get(); bad = true; t = 100
  assert.equal((await c.get()).value, 3)
  await tick()
  assert.equal((await c.get()).value, 3)
})

test('ttl can be shortened per value and onChange fires only for a changed value', async () => {
  let t = 0, v = { ok: false }
  const seen: unknown[] = []
  const c = swr({ load: async () => ({ ...v }), ttlMs: (x) => (x.ok ? 1000 : 10), timeoutMs: 1000, now: () => t })
  c.onChange((x) => seen.push(x))
  await c.get()
  t = 50; await c.get(); await tick() // degraded: stale after 10 ms, reloaded, same value: no event
  assert.equal(seen.length, 1)
  v = { ok: true }; t = 100; await c.get(); await tick()
  assert.equal(seen.length, 2)
  t = 600; assert.equal(c.peek()!.stale, false)
})
