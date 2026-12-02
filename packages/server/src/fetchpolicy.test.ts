import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sse } from './providers/wire.js'
import { fetchWithPolicy, PLAN_POLICY } from './util.js'

const seq = (...rs: (Response | Error)[]) => { let n = 0; const f = (async () => { const r = rs[n++]; if (r instanceof Error) throw r; return r })
  return Object.assign(f as unknown as typeof fetch, { calls: () => n }) }
const R = (status: number, h: Record<string, string> = {}) => new Response('x', { status, headers: h })

test('retries 429/5xx and network errors, then returns the good response', async () => {
  const f = seq(R(503), new Error('ECONNRESET'), R(429, { 'retry-after': '0' }), R(200))
  assert.equal((await fetchWithPolicy(f, 'u', {}, { retries: 3 })).status, 200)
  assert.equal(f.calls(), 4)
})
test('gives up after the retry budget and returns the last status; 4xx is not retried', async () => {
  const f = seq(R(500), R(500), R(500))
  assert.equal((await fetchWithPolicy(f, 'u')).status, 500)
  assert.equal(f.calls(), 3)
  const g = seq(R(400))
  assert.equal((await fetchWithPolicy(g, 'u')).status, 400)
  assert.equal(g.calls(), 1)
})
test('retry:false makes one attempt', async () => {
  const f = seq(R(503), R(200))
  assert.equal((await fetchWithPolicy(f, 'u', {}, { retry: false })).status, 503)
  assert.equal(f.calls(), 1)
})
test('a hung request times out; a caller abort is not retried', async () => {
  const hang = ((_u: unknown, i: RequestInit) => new Promise((_, rej) => i.signal!.addEventListener('abort', () => rej(i.signal!.reason)))) as unknown as typeof fetch
  await assert.rejects(fetchWithPolicy(hang, 'u', {}, { timeoutMs: 30, retries: 0 }), /timed out/)
  const ac = new AbortController(); let n = 0
  const f = ((_u: unknown, i: RequestInit) => { n++; return new Promise((_, rej) => i.signal!.addEventListener('abort', () => rej(i.signal!.reason))) }) as unknown as typeof fetch
  const p = fetchWithPolicy(f, 'u', { signal: ac.signal }); setTimeout(() => ac.abort(new Error('user')), 20)
  await assert.rejects(p, /user/)
  assert.equal(n, 1)
})
test('sse throws when the stream goes idle', async () => {
  const res = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: a\n\n')) } }))
  const seen: string[] = []
  await assert.rejects((async () => { for await (const e of sse(res, 50)) seen.push(e.data) })(), /stalled/)
  assert.deepEqual(seen, ['a'])
})

test('PLAN_POLICY surfaces a 429 at once but still retries 5xx', async () => {
  let n = 0
  const limited = (async () => { n++; return new Response('', { status: 429 }) }) as typeof fetch
  assert.equal((await fetchWithPolicy(limited, 'u', {}, PLAN_POLICY)).status, 429)
  assert.equal(n, 1)
  let m = 0
  const flaky = (async () => new Response('', { status: ++m < 2 ? 503 : 200 })) as typeof fetch
  assert.equal((await fetchWithPolicy(flaky, 'u', {}, PLAN_POLICY)).status, 200)
  assert.equal(m, 2)
})
