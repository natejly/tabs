import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Flights, MAX_STREAMS } from './flight.js'
import { body, rig } from './test/fakeComplete.js'

const tick = () => new Promise<void>((r) => setImmediate(r))

test('a second request with the same streamId aborts the first at once', async () => {
  const r = rig()
  try {
    r.fake.mode = 'hang'
    const first = r.post('/api/complete', body({ prefix: 'aaa(' }))
    await tick()
    assert.equal(r.engine.flights.size, 1)
    const t0 = r.clock.now()
    r.fake.mode = 'ok'
    const second = r.post('/api/complete', body({ prefix: 'bbb(' }))
    assert.equal((await first).status, 204) // the client already moved on
    assert.equal(r.clock.now() - t0, 0) // no timer ran: the abort was not the timeout
    assert.equal((await second).status, 200)
    assert.equal(r.fake.seen[0]!.signal!.aborted, true)
  } finally { r.cleanup() }
})

test('a client disconnect aborts the provider call', async () => {
  const r = rig()
  try {
    r.fake.mode = 'hang'
    const off = new AbortController()
    const run = r.engine.complete(body() as never, off.signal)
    await tick()
    off.abort()
    assert.deepEqual(await run, { status: 204 })
    assert.equal(r.fake.seen[0]!.signal!.aborted, true)
    assert.equal(r.engine.flights.size, 0)
  } finally { r.cleanup() }
})

test('two identical in-flight requests make one provider call; each leaves on its own abort', async () => {
  const r = rig()
  try {
    let open!: () => void
    r.fake.gate = () => new Promise<void>((ok) => { open = ok })
    const a = r.post('/api/complete', body({ streamId: 'a' }))
    await tick()
    const b = r.post('/api/complete', body({ streamId: 'b' }))
    await tick()
    open()
    const [ra, rb] = await Promise.all([a, b])
    assert.equal(ra.status, 200)
    assert.equal(rb.status, 200)
    assert.equal(r.fake.n, 1)
    assert.equal(r.engine.flights.sharedSize, 0)
    // a different caret text is a different call
    r.fake.gate = undefined
    await r.post('/api/complete', body({ streamId: 'a', prefix: 'zzz(' }))
    assert.equal(r.fake.n, 2)
  } finally { r.cleanup() }
})

test('aborting one of two sharers leaves the call running for the other; aborting both stops it', async () => {
  const f = new Flights()
  let calls = 0, sig!: AbortSignal
  const make = (s: AbortSignal) => { calls++; sig = s; return new Promise<string>((ok) => s.addEventListener('abort', () => ok('late'))) }
  const one = new AbortController(), two = new AbortController()
  const p1 = f.join('k', one.signal, make)
  const p2 = f.join('k', two.signal, make)
  assert.equal(calls, 1)
  one.abort()
  await assert.rejects(p1, /aborted/)
  assert.equal(sig.aborted, false)
  two.abort()
  await assert.rejects(p2, /aborted/)
  assert.equal(sig.aborted, true)
  assert.equal(f.sharedSize, 0)
})

test('the registry is empty after completion and capped at 64, the oldest aborted', async () => {
  const r = rig()
  try {
    await r.post('/api/complete', body())
    assert.equal(r.engine.flights.size, 0)
  } finally { r.cleanup() }
  const f = new Flights()
  const first = f.begin('s0')
  for (let i = 1; i <= MAX_STREAMS; i++) f.begin(`s${i}`)
  assert.equal(f.size, MAX_STREAMS)
  assert.equal(first.signal.aborted, true)
  const last = f.begin(`s${MAX_STREAMS}`) // same id again aborts and replaces, size unchanged
  assert.equal(f.size, MAX_STREAMS)
  last.end()
  assert.equal(f.size, MAX_STREAMS - 1)
})
