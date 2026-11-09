import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { createClaude, describeApiError, guardTiming, withGuards, type TurnRequest } from './claude.js'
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
