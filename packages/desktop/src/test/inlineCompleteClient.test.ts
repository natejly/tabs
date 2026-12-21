import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError } from '../renderer/src/lib/net'
import { BODY_FIELDS, complete, TIMEOUT_MS, type CompleteRequest } from '../renderer/src/plugins/inline-complete/client'

const body: CompleteRequest = { streamId: 's', surface: 'editor', mode: 'line', prefix: 'a', suffix: '', maxLines: 2, path: 'n.md', language: 'markdown', recent: ['x'] }

function fake(result: () => unknown) {
  const seen: { method: string; path: string; body: unknown; timeoutMs?: number; opts?: { signal?: AbortSignal; quiet?: boolean } }[] = []
  const req = (async (method: string, path: string, b?: unknown, _raw?: undefined, _asText?: boolean, timeoutMs?: number, opts?: { signal?: AbortSignal; quiet?: boolean }) => {
    seen.push({ method, path, body: b, timeoutMs, opts })
    return result()
  }) as never
  return { req, seen }
}
const throwing = (e: unknown) => () => { throw e }

test('the request keys are exactly the server schema fields', () => {
  for (const k of Object.keys(body)) assert.ok((BODY_FIELDS as readonly string[]).includes(k), k)
  assert.equal(BODY_FIELDS.length, 9)
})

test('POST /api/complete with a 3 s timeout, quiet and the signal', async () => {
  const ac = new AbortController()
  const f = fake(() => ({ text: ' hi', model: 'm', strategy: 'chat', ms: 7 }))
  const r = await complete(f.req, body, ac.signal)
  assert.deepEqual(r, { kind: 'text', text: ' hi', model: 'm', strategy: 'chat', ms: 7 })
  const c = f.seen[0]!
  assert.equal(c.method, 'POST'); assert.equal(c.path, '/api/complete'); assert.deepEqual(c.body, body)
  assert.equal(c.timeoutMs, TIMEOUT_MS); assert.equal(TIMEOUT_MS, 3000)
  assert.equal(c.opts?.quiet, true); assert.equal(c.opts?.signal, ac.signal)
})

test('204 is none, 429 is paused (not a failure), the rest fail', async () => {
  const s = new AbortController().signal
  assert.deepEqual(await complete(fake(() => undefined).req, body, s), { kind: 'none' })
  assert.deepEqual(await complete(fake(throwing(new ApiError(429, JSON.stringify({ paused: 'cap', until: 5 })))).req, body, s), { kind: 'paused', paused: 'cap', until: 5 })
  assert.deepEqual(await complete(fake(throwing(new ApiError(429, JSON.stringify({ paused: 'slow' })))).req, body, s), { kind: 'paused', paused: 'slow' })
  assert.deepEqual(await complete(fake(throwing(new ApiError(500, 'boom'))).req, body, s), { kind: 'failed', status: 500 })
  assert.deepEqual(await complete(fake(throwing(new ApiError(401, 'no'))).req, body, s), { kind: 'failed', status: 401 })
  assert.deepEqual(await complete(fake(throwing(new Error('network'))).req, body, s), { kind: 'failed' })
})

test('an aborted call is aborted, not a failure', async () => {
  const ac = new AbortController(); ac.abort()
  assert.deepEqual(await complete(fake(throwing(new Error('aborted'))).req, body, ac.signal), { kind: 'aborted' })
})
