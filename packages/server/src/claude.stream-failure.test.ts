import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { createClaude, describeApiError, guardTiming, withGuards, type TurnRequest } from './claude.js'
import { createFireworks } from './providers/fireworks.js'
import { createOpenAI } from './providers/openai.js'
import { StreamStall } from './providers/wire.js'

guardTiming.retryMs = 1
guardTiming.scale = 0.001

function serve(handler: (res: http.ServerResponse, n: number) => void) {
  let n = 0
  const sockets = new Set<any>()
  const s = http.createServer((req, res) => { n++; req.resume(); req.on('end', () => handler(res, n)) })
  s.on('connection', (c) => { sockets.add(c); c.on('close', () => sockets.delete(c)) })
  return new Promise<{ url: string; count: () => number; close: () => void }>((ok) => s.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, count: () => n, close: () => { sockets.forEach((c) => c.destroy()); s.close() } })))
}
const sse = (res: http.ServerResponse, evs: [string, unknown][]) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const [e, d] of evs) res.write(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`) }
const start: [string, unknown] = ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [], stop_reason: null, usage: { input_tokens: 12000, output_tokens: 1 } } }]
const blockStart: [string, unknown] = ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }]
const delta: [string, unknown] = ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'one two three four' } }]

async function run(handler: Parameters<typeof serve>[0], req: Partial<TurnRequest> = {}) {
  const srv = await serve(handler)
  const prevUrl = process.env.ANTHROPIC_BASE_URL
  const prevStall = process.env.BOATHOUSE_STREAM_STALL_MS
  process.env.ANTHROPIC_BASE_URL = srv.url
  process.env.BOATHOUSE_STREAM_STALL_MS = '200'
  const rows: any[] = []
  const retries: unknown[] = []
  const c = withGuards(createClaude('sk-test'), {
    usage: { check: () => undefined, record: (r: any) => rows.push(r), pause() {} } as any,
    settings: () => ({ halted: false }) as any, onBudgetRefusal() {}, audit() {},
    trace: (r) => { if (r.type === 'model_retry') retries.push(r) },
  })
  const t0 = Date.now()
  try {
    const err = await c.stream({ model: 'claude-sonnet-5-5', system: [], messages: [{ role: 'user', content: 'go' }], tools: [], effort: 'low', ...req } as TurnRequest, { start() {}, delta() {} }).then(() => undefined, (e: unknown) => e)
    return { err, rows, retries, requests: srv.count(), ms: Date.now() - t0 }
  } finally {
    srv.close()
    if (prevUrl === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = prevUrl
    if (prevStall === undefined) delete process.env.BOATHOUSE_STREAM_STALL_MS; else process.env.BOATHOUSE_STREAM_STALL_MS = prevStall
  }
}

test('A3: a stream that stalls after message_start still records its usage', async () => {
  const r = await run((res) => sse(res, [start, blockStart, delta]))
  assert.ok(r.err instanceof StreamStall)
  assert.equal(r.rows.length, 1)
  assert.equal(r.rows[0].tokens.input, 12000)
  assert.equal(r.rows[0].billing, 'api_key')
})

test('A3: a Stop after message_start records the usage too, with the request billing source', async () => {
  const ac = new AbortController()
  const r = await run((res) => { sse(res, [start, blockStart, delta]); setTimeout(() => ac.abort(), 50) }, { signal: ac.signal, paid: { billing: 'subscription' } })
  assert.ok(r.err)
  assert.equal(r.rows.length, 1)
  assert.equal(r.rows[0].tokens.input, 12000)
  assert.equal(r.rows[0].billing, 'subscription')
})

test('A3: a stream that never sent message_start records nothing', async () => {
  const r = await run(() => {})
  assert.equal(r.rows.length, 0)
})

test('A4: a stall after text says how far it got, not "didn\'t start"', async () => {
  const r = await run((res) => sse(res, [start, blockStart, delta]))
  const d = describeApiError(r.err)
  assert.equal(d.code, 'timeout')
  assert.match(d.message, /stopped responding after 4 words/)
  assert.doesNotMatch(d.message, /didn't start/)
})

test('A4: a stall before any output says it did not start', async () => {
  const r = await run(() => {})
  assert.deepEqual(describeApiError(r.err), { message: "The model didn't start responding", code: 'timeout' })
})

test('A4: every provider path shares the copy (typed StreamStall)', () => {
  const after = Object.assign(new StreamStall(90_000), { words: 1 })
  assert.equal(describeApiError(after).message, 'The model stopped responding after 1 word')
  assert.equal(describeApiError(Object.assign(new StreamStall(90_000), { words: 0 })).message, 'The model stopped responding mid-answer')
  assert.equal(describeApiError(new StreamStall(90_000)).message, "The model didn't start responding")
})

test('A5: a silent connection is tried twice, shows a retry, then fails', async () => {
  const r = await run(() => {})
  assert.ok(r.requests <= 2, `requests ${r.requests}`)
  assert.equal(r.retries.length, 1)
  assert.ok(r.ms < 1500, `${r.ms} ms`)
})

// ---- B12: the SDK no longer retries (maxRetries 0); withGuards is the only retry layer ----
const fail = (status: number, type: string, headers: Record<string, string> = {}) => (res: http.ServerResponse) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(JSON.stringify({ type: 'error', error: { type, message: type } }))
}

test('B12: an overloaded (529) stream costs 5 HTTP requests (1 + MAX_RETRIES), not ~20', async () => {
  const r = await run(fail(529, 'overloaded_error'))
  assert.equal(r.requests, 5)
  assert.equal(r.retries.length, 4)
  assert.equal(describeApiError(r.err).code, 'overloaded')
})

test('B12: a 429 with retry-after: 1 is retried twice, about a second each (3 requests)', async () => {
  const prev = guardTiming.scale
  guardTiming.scale = 1
  try {
    const r = await run(fail(429, 'rate_limit_error', { 'retry-after': '1' }))
    assert.equal(r.requests, 3)
    assert.ok(r.ms >= 1900 && r.ms < 4000, `waited ${r.ms}ms`)
  } finally { guardTiming.scale = prev }
})

test('B12: 408 and 409 (which the SDK used to retry) are retried by the guard', async () => {
  for (const [s, t] of [[408, 'timeout_error'], [409, 'conflict_error']] as const) assert.equal((await run(fail(s, t))).requests, 5, String(s))
})

test('B12: a dropped connection is retried by the guard', async () => {
  const r = await run((res) => res.socket?.destroy())
  assert.equal(r.requests, 5)
})

// ---- the OpenAI/Fireworks wire must not retry under the guard (fetchWithPolicy used to: 503 = 15 requests, 429 = 9) ----
async function wireRequests(make: (f: typeof fetch) => ReturnType<typeof createOpenAI>, status: number, headers: Record<string, string> = {}) {
  let n = 0
  const f = (async () => { n++; return new Response(JSON.stringify({ error: { message: 'nope' } }), { status, headers: { 'content-type': 'application/json', ...headers } }) }) as typeof fetch
  const c = withGuards(make(f), { usage: { check: () => undefined, record() {}, pause() {} } as any, settings: () => ({ halted: false }) as any, onBudgetRefusal() {}, audit() {} })
  const prev = guardTiming.scale
  guardTiming.scale = 0.001
  try { await c.stream({ model: 'x:m', system: [], messages: [{ role: 'user', content: 'go' }], tools: [], effort: 'low' } as TurnRequest, { start() {}, delta() {} }).then(() => assert.fail('should reject'), () => {}) } finally { guardTiming.scale = prev }
  return n
}
const providers = {
  OpenAI: (f: typeof fetch) => createOpenAI({ key: () => 'sk-test', fetch: f }),
  Fireworks: (f: typeof fetch) => createFireworks({ key: () => 'fw-test', fetch: f }),
}
for (const [name, make] of Object.entries(providers)) {
  test(`${name}: a 503 costs at most 5 requests (guard only, no fetch-layer retry)`, async () => {
    const n = await wireRequests(make, 503)
    assert.ok(n <= 5, `requests ${n}`)
    console.log(`# ${name} 503 requests: ${n}`)
  })
  test(`${name}: a 429 with retry-after is retried twice (3 requests)`, async () => {
    const n = await wireRequests(make, 429, { 'retry-after': '1' })
    assert.equal(n, 3)
    console.log(`# ${name} 429 requests: ${n}`)
  })
  test(`${name}: 408 is retried by the guard`, async () => {
    const n = await wireRequests(make, 408)
    assert.equal(n, 5)
    console.log(`# ${name} 408 requests: ${n}`)
  })
}
