import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from './config.js'
import { configureServer } from './bind.js'
import { enqueueSSE } from './events.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx, text } from './testutil.js'

const never = () => new Promise<void>(() => {})

test('a stalled writer is closed by the write timeout, and the queue does not grow past its limits', async () => {
  let closed: string | undefined
  const send = enqueueSSE(never, { writeTimeoutMs: 30, maxFrames: 10, maxBytes: 1000, onClose: (w) => { closed = w } })
  for (let i = 0; i < 5; i++) send('entry', { i })
  assert.equal(send.closed, false)
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(closed, 'stalled')
  assert.equal(send.closed, true)
  assert.equal(send.pendingFrames, 0)
  for (let i = 0; i < 100000; i++) send('entry', { i })
  assert.equal(send.pendingFrames, 0) // closed: nothing is retained
  assert.equal(send.pendingBytes, 0)
})

test('overflow closes the subscriber instead of buffering without bound', async () => {
  let closed: string | undefined
  const send = enqueueSSE(never, { writeTimeoutMs: 60_000, maxFrames: 50, maxBytes: 1 << 20, onClose: (w) => { closed = w } })
  for (let i = 0; i < 1000; i++) send('entry', { i })
  assert.equal(closed, 'overflow')
  assert.ok(send.pendingFrames <= 50)
  const big = enqueueSSE(never, { writeTimeoutMs: 60_000, maxBytes: 100, onClose: (w) => { closed = w } })
  closed = undefined
  big('entry', { s: 'x'.repeat(500) })
  assert.equal(closed, undefined) // a lone oversized frame on an empty queue goes out; closing would make the client reconnect forever
  big('entry', { s: 'x'.repeat(500) })
  assert.equal(closed, 'overflow') // a second one behind it is over the budget
})

test('a ping behind a stalled write resolves and closes the stream', async () => {
  let closed = false
  const send = enqueueSSE(never, { writeTimeoutMs: 30, onClose: () => { closed = true } })
  send('entry', {})
  const keep = setInterval(() => {}, 50) // the write timer is unref'd; keep the loop alive for a lone test
  await send.after(async () => {}) // would hang forever on the old unbounded chain
  clearInterval(keep)
  assert.equal(closed, true)
})

test('SSE responses carry anti-buffering headers', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([[text('x')]]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const ac = new AbortController()
  try {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/events?token=${token}`, { signal: ac.signal, headers: { authorization: `Bearer ${token}` } })
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('x-accel-buffering'), 'no')
    assert.equal(r.headers.get('cache-control'), 'no-cache, no-transform')
  } finally { ac.abort(); server.close(); cleanup() }
})

test('configureServer lifts requestTimeout and sets keepalive timings', () => {
  const s = createServer()
  configureServer(s)
  assert.equal(s.requestTimeout, 0)
  assert.equal(s.keepAliveTimeout, 65_000)
  assert.ok(s.headersTimeout > s.keepAliveTimeout)
  s.close()
})
