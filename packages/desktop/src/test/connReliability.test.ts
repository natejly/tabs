import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent } from '@tabs/protocol'
import { ApiError, ApiTimeoutError, errorFrom, fetchWithTimeout, guardUpload, limiter, uploadSettleMs, request, type ReqEnv } from '../renderer/src/lib/net'
import { createStreamController, ES_CONNECTING, ES_OPEN, type ES, type StreamDeps } from '../renderer/src/lib/sseController'
import { runEventStream } from '../renderer/src/plugins/claude-code/tab/liveEvents'

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const never = () => new Promise<never>(() => {})
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status })

const env = (f: typeof fetch, extra: Partial<ReqEnv> = {}): ReqEnv => ({ fetch: f, getConnection: async () => ({ url: 'http://s', token: 't' }), platform: 'linux', ...extra })

// ---- req timeouts and 401 ----

test('req times out on a fetch that never resolves, with a typed error', async () => {
  const t0 = Date.now()
  await assert.rejects(request(env(never as unknown as typeof fetch), 'POST', '/api/sendPrompt', {}, undefined, false, 30), (e) => e instanceof ApiTimeoutError && e instanceof ApiError && e.status === 0)
  assert.ok(Date.now() - t0 < 1000)
})

test('req times out when the body never finishes after headers', async () => {
  const f = (async () => ({ ok: true, status: 200, text: never })) as unknown as typeof fetch
  await assert.rejects(request(env(f), 'GET', '/x', undefined, undefined, false, 30), ApiTimeoutError)
})

test('fetchWithTimeout covers headers only; a long body keeps flowing', async () => {
  const f = (async () => new Response('x')) as unknown as typeof fetch
  const r = await fetchWithTimeout(f, 'http://s', { timeoutMs: 20 })
  await wait(40)
  assert.equal(await r.text(), 'x')
  await assert.rejects(fetchWithTimeout(never as unknown as typeof fetch, 'http://s', { timeoutMs: 20 }), ApiTimeoutError)
})

test('timeoutMs 0 exempts a call', async () => {
  const f = (async () => { await wait(60); return json(200, { ok: 1 }) }) as unknown as typeof fetch
  assert.deepEqual(await request(env(f), 'GET', '/x', undefined, undefined, false, 0), { ok: 1 })
})

test('401 refreshes once and retries with the new token', async () => {
  let token = 'old'
  const seen: string[] = []
  const f = (async (_u: string, init: RequestInit) => { const a = (init.headers as Record<string, string>).authorization; seen.push(a); return a === 'Bearer new' ? json(200, { ok: true }) : json(401, { error: 'unauthorized' }) }) as unknown as typeof fetch
  let refreshed = 0, expired = 0, ok = 0
  const r = await request(env(f, { getConnection: async () => ({ url: 'http://s', token }), refresh: async () => { refreshed++; token = 'new'; return true }, onAuthExpired: () => expired++, onAuthOk: () => ok++ }), 'GET', '/x')
  assert.deepEqual(r, { ok: true })
  assert.deepEqual(seen, ['Bearer old', 'Bearer new'])
  assert.equal(refreshed, 1); assert.equal(expired, 0); assert.equal(ok, 1)
})

test('401 that a refresh cannot fix raises authExpired and surfaces the 401', async () => {
  const f = (async () => json(401, { error: 'unauthorized' })) as unknown as typeof fetch
  let expired = 0, refreshed = 0
  await assert.rejects(request(env(f, { refresh: async () => { refreshed++; return false }, onAuthExpired: () => expired++ }), 'GET', '/x'), (e) => e instanceof ApiError && e.status === 401)
  assert.equal(expired, 1); assert.equal(refreshed, 1)
  // refresh "succeeds" but the server still says 401: expired, and only one retry
  expired = 0; refreshed = 0
  let calls = 0
  const g = (async () => { calls++; return json(401) }) as unknown as typeof fetch
  await assert.rejects(request(env(g, { refresh: async () => { refreshed++; return true }, onAuthExpired: () => expired++ }), 'GET', '/x'), ApiError)
  assert.equal(calls, 2); assert.equal(expired, 1)
})

// ---- upload stall guard ----

test('upload with no progress is aborted; progress keeps it alive', async () => {
  const why: string[] = []
  const g = guardUpload({ idleMs: 40, capMs: 5000, onTimeout: (w: string) => { why.push(w) } })
  for (let i = 0; i < 4; i++) { await wait(20); g.progress() }
  assert.deepEqual([...why], [], 'steady progress is not a stall')
  await wait(80)
  assert.deepEqual([...why], ['idle'])
  const h = guardUpload({ idleMs: 1000, capMs: 30, onTimeout: (w: string) => { why.push(w) } })
  await wait(60)
  assert.deepEqual([...why], ['idle', 'cap'])
  h.done()
  const done = guardUpload({ idleMs: 20, capMs: 20, onTimeout: (w: string) => { why.push(w) } })
  done.done(); await wait(50)
  assert.equal(why.length, 2, 'done() disarms both timers')
})

test('an upload has no total time limit, and the server gets longer to file a bigger one', async () => {
  const why: string[] = []
  const g = guardUpload({ idleMs: 40, onTimeout: (w: string) => { why.push(w) } })
  for (let i = 0; i < 8; i++) { await wait(20); g.progress() }
  g.progress(200) // the whole body is sent
  await wait(100)
  assert.deepEqual(why, [])
  g.done()
  assert.ok(uploadSettleMs(10 * 1024 ** 3) > 4 * uploadSettleMs(1))
})

test('uploads past the limit wait their turn, and a failed one frees its place', async () => {
  const run = limiter(2)
  let busy = 0, most = 0
  const job = (fail: boolean) => run(async () => { most = Math.max(most, ++busy); await wait(5); busy--; if (fail) throw new Error('no'); return 1 })
  const r = await Promise.allSettled([job(true), job(false), job(true), job(false), job(false)])
  assert.deepEqual(r.map((x) => x.status), ['rejected', 'fulfilled', 'rejected', 'fulfilled', 'fulfilled'])
  assert.equal(most, 2)
})

// ---- stream controller ----

class FakeES implements ES {
  static all: FakeES[] = []
  readyState = ES_CONNECTING
  onopen: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  closed = false
  handlers = new Map<string, (e: unknown) => void>()
  constructor(public url: string) { FakeES.all.push(this) }
  addEventListener(t: string, f: (e: any) => void) { this.handlers.set(t, f) }
  close() { this.closed = true; this.readyState = 2 }
  open() { this.readyState = ES_OPEN; this.onopen?.({}) }
  err() { this.onerror?.({}) }
}

function mk(over: Partial<StreamDeps> = {}) {
  FakeES.all = []
  const log: string[] = []
  const d: StreamDeps = {
    getConnection: async () => ({ url: 'http://s', token: 't' }),
    fetch: (async () => json(200, { ticket: 'tk' })) as unknown as typeof fetch,
    newEventSource: (u) => new FakeES(u),
    buildUrl: (c, t) => `${c.url}/events?ticket=${t}`,
    channels: ['entry'], pingEvent: 'ping', resyncEvent: 'resync',
    onFrame: () => {}, onOpen: () => log.push('open'), onResync: () => {},
    onConnected: (u) => log.push(u ? 'up' : 'down'),
    stallMs: 5000, ticketMs: 1000, connectMs: 5000, authBackoffMs: 10_000, rand: () => 0.5,
    ...over,
  }
  return { d, log, c: createStreamController(d) }
}

test('a stale EventSource error does not close or disturb the new stream', async () => {
  const { c } = mk()
  c.start(); await wait(10)
  const first = FakeES.all[0]
  c.kick(true); await wait(10)
  const second = FakeES.all[1]
  assert.ok(first.closed, 'the replaced source is closed by reference')
  second.open()
  first.err(); first.open() // late callbacks of the dead attempt
  assert.equal(second.closed, false)
  assert.equal(FakeES.all.length, 2, 'no extra connection from the stale error')
  c.stop()
})

test('connecting cannot stick: a ticket fetch that never answers is abandoned and retried', async () => {
  let n = 0
  const { c } = mk({ ticketMs: 30, connectMs: 60, fetch: (async () => (++n === 1 ? never() : json(200, { ticket: 'tk' }))) as unknown as typeof fetch })
  c.start()
  await wait(10)
  assert.equal(c.state().connecting, true)
  await wait(1300) // ticket timeout -> backoff ~1 s -> second attempt
  assert.ok(FakeES.all.length >= 1, 'a later attempt reached the EventSource')
  c.stop()
})

test('connect watchdog: an EventSource stuck CONNECTING is dropped and retried', async () => {
  const { c, log } = mk({ connectMs: 40 })
  c.start(); await wait(20)
  assert.equal(c.state().connecting, true)
  await wait(60)
  assert.equal(c.state().connecting, false, 'flag cleared by the watchdog')
  assert.ok(FakeES.all[0].closed)
  assert.ok(log.includes('down'))
  c.stop()
})

test('kick while CONNECTING does not stack a second live source; online replaces an OPEN one', async () => {
  const { c } = mk()
  c.start(); await wait(10)
  c.kick(false) // focus while still connecting: nothing to do
  assert.equal(FakeES.all.length, 1)
  FakeES.all[0].open()
  c.kick(false) // focus while healthy
  assert.equal(FakeES.all.length, 1)
  c.kick(true) // online: the stream may be half-open
  await wait(10)
  assert.equal(FakeES.all.length, 2)
  assert.ok(FakeES.all[0].closed)
  assert.equal(FakeES.all.filter((e) => !e.closed).length, 1)
  c.stop()
})

test('stall watchdog drops a silent stream and reconnects', async () => {
  const { c, log } = mk({ stallMs: 30 })
  c.start(); await wait(10)
  FakeES.all[0].open()
  await wait(60)
  assert.ok(FakeES.all[0].closed)
  assert.equal(log.at(-1), 'down')
  c.stop()
})

test('401 on the ticket: refresh succeeds -> reconnects at once with no expiry', async () => {
  let calls = 0, refreshed = 0, expired = 0
  const { c } = mk({ fetch: (async () => (++calls === 1 ? json(401) : json(200, { ticket: 'tk' }))) as unknown as typeof fetch, refreshAuth: async () => { refreshed++; return true }, onAuthExpired: () => expired++ })
  c.start(); await wait(30)
  assert.equal(refreshed, 1); assert.equal(expired, 0); assert.equal(FakeES.all.length, 1)
  c.stop()
})

test('401 that refresh cannot fix: authExpired is raised and retries back off long, not 15 s', async () => {
  let calls = 0, expired = 0
  const { c } = mk({ fetch: (async () => { calls++; return json(401) }) as unknown as typeof fetch, refreshAuth: async () => false, onAuthExpired: () => expired++, authBackoffMs: 10_000 })
  c.start(); await wait(1500) // a normal backoff (1 s) would have retried by now
  assert.equal(expired, 1)
  assert.equal(calls, 1)
  assert.equal(c.state().authDead, true)
  c.kick(false) // user action / focus tries again
  await wait(20)
  assert.equal(calls, 2)
  c.stop()
})

// ---- liveEvents ----

const enc = new TextEncoder()
const ev = (seq: number) => ({ kind: 'note', text: `n${seq}`, seq, at: 0 }) as CodeEvent
const frameOf = (e: CodeEvent) => `event: ev\ndata: ${JSON.stringify(e)}\n\n`
/** A stream the test feeds by hand; honours the abort signal like fetch. */
function feed(signal: AbortSignal) {
  let ctl!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(c) { ctl = c }, cancel() {} })
  signal.addEventListener('abort', () => { try { ctl.error(new Error('aborted')) } catch { /* closed */ } })
  return { res: new Response(body), push: (s: string) => ctl.enqueue(enc.encode(s)) }
}
const noTarget = { addEventListener() {}, removeEventListener() {} }

test('liveEvents: a silent stream (no bytes, no pings) is dropped after stallMs and reconnects from the cursor', async () => {
  const opens: number[] = []
  let cursor = 0
  const feeds: ReturnType<typeof feed>[] = []
  const stop = runEventStream({
    open: async (a, s) => { opens.push(a); const f = feed(s); feeds.push(f); return f.res },
    getAfter: () => cursor, onEvents: (b) => { cursor = b.at(-1)!.seq }, onSnapshot: () => {}, onUp: () => {},
    sleep: async () => {}, stallMs: 40, target: noTarget,
  })
  await wait(10)
  feeds[0].push(frameOf(ev(1)))
  await wait(10)
  assert.equal(opens.length, 1)
  await wait(80) // silence past stallMs
  assert.ok(opens.length >= 2, 'reconnected after the stall')
  assert.equal(opens[1], 1, 'from getAfter()')
  stop()
})

test('liveEvents: pings keep a quiet stream alive', async () => {
  let opens = 0
  let f!: ReturnType<typeof feed>
  const stop = runEventStream({ open: async (_a, s) => { opens++; f = feed(s); return f.res }, getAfter: () => 0, onEvents: () => {}, onSnapshot: () => {}, onUp: () => {}, sleep: async () => {}, stallMs: 50, target: noTarget })
  await wait(5)
  for (let i = 0; i < 5; i++) { await wait(25); f.push('event: ping\ndata: {}\n\n') }
  assert.equal(opens, 1)
  stop()
})

test('liveEvents: backoff is jittered', async () => {
  const waits: number[] = []
  let n = 0
  const rands = [0, 1]
  const stop = runEventStream({
    open: async () => { if (++n > 2) return never(); throw new Error('down') },
    getAfter: () => 0, onEvents: () => {}, onSnapshot: () => {}, onUp: () => {},
    sleep: async (ms) => { waits.push(ms) }, rand: () => rands[waits.length] ?? 0.5, target: noTarget,
  })
  await wait(30)
  stop()
  assert.deepEqual(waits.slice(0, 2), [800, 2400], '1 s * 0.8 and 2 s * 1.2')
})

test('liveEvents: online replaces a stream that still looks open; focus does not', async () => {
  const listeners = new Map<string, () => void>()
  const target = { addEventListener: (t: string, f: () => void) => { listeners.set(t, f) }, removeEventListener: (t: string) => { listeners.delete(t) } }
  let opens = 0
  const stop = runEventStream({ open: async (_a, s) => { opens++; return feed(s).res }, getAfter: () => 0, onEvents: () => {}, onSnapshot: () => {}, onUp: () => {}, sleep: async () => {}, target, isHidden: () => false })
  await wait(10)
  listeners.get('focus')!(); await wait(10)
  assert.equal(opens, 1, 'focus leaves a healthy stream alone')
  listeners.get('online')!(); await wait(20)
  assert.equal(opens, 2, 'online reconnects even though the stream looked fine')
  stop()
  assert.equal(listeners.size, 0, 'listeners removed on stop')
})

test('liveEvents: kick during a backoff reconnects now', async () => {
  let opens = 0
  let release: () => void = () => {}
  const stop = runEventStream({
    open: async () => { opens++; throw new Error('down') },
    getAfter: () => 0, onEvents: () => {}, onSnapshot: () => {}, onUp: () => {},
    sleep: () => new Promise<void>((r) => { release = r; setTimeout(r, 5000).unref() }), target: noTarget,
  })
  await wait(20)
  assert.equal(opens, 1)
  stop.kick()
  await wait(20)
  assert.ok(opens >= 2)
  stop(); release()
})

test('an error reply shows its sentence, not its code word', () => {
  const said = (body: unknown) => errorFrom(502, typeof body === 'string' ? body : JSON.stringify(body), 'Bad Gateway').message
  assert.equal(said({ error: 'peer_offline', message: 'Studio is offline.' }), 'Studio is offline.')
  assert.deepEqual(errorFrom(502, '{"error":"peer_offline","message":"Studio is offline."}', '').body, { error: 'peer_offline', message: 'Studio is offline.' }) // the code is still there for a caller
  assert.equal(said({ error: 'That code expired.', message: 'internal detail' }), 'That code expired.') // a sentence in `error` stays the one shown
  assert.equal(said({ error: 'peer_offline' }), 'peer_offline')
  assert.equal(said({ message: 'Only this' }), 'Only this')
  assert.equal(said('plain text'), 'plain text')
})
