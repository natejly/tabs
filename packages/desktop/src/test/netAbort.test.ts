import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ApiError, request, type ReqEnv } from '../renderer/src/lib/net'

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status })
const env = (f: typeof fetch, extra: Partial<ReqEnv> = {}): ReqEnv => ({ fetch: f, getConnection: async () => ({ url: 'http://s', token: 't' }), platform: 'linux', ...extra })
const call = (e: ReqEnv, opts?: { signal?: AbortSignal; quiet?: boolean }) => request(e, 'GET', '/x', undefined, undefined, false, 5000, opts)

/** A fetch that stays pending until its signal aborts, as a real one does. */
const hanging = (seen: AbortSignal[]) => ((_u: string, init?: RequestInit) => new Promise((_, reject) => {
  const s = init!.signal!
  seen.push(s)
  s.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
})) as unknown as typeof fetch

test('an abort rejects the call and fetch sees the abort', async () => {
  const seen: AbortSignal[] = []
  const ac = new AbortController()
  const p = call(env(hanging(seen)), { signal: ac.signal })
  await new Promise((r) => setTimeout(r, 10))
  ac.abort()
  await assert.rejects(p, (e) => !(e instanceof ApiError))
  assert.equal(seen.length, 1)
  assert.equal(seen[0]!.aborted, true)
})

test('an already aborted signal never gets a successful answer', async () => {
  const seen: AbortSignal[] = []
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(call(env(hanging(seen)), { signal: ac.signal }))
  assert.equal(seen[0]?.aborted ?? true, true)
})

test('an abort during the token refresh makes no retry', async () => {
  let fetches = 0, expired = 0
  const ac = new AbortController()
  const f = (async () => { fetches++; return json(401, { error: 'no' }) }) as unknown as typeof fetch
  const e = env(f, { refresh: async () => { ac.abort(); return true }, onAuthExpired: () => { expired++ } })
  await assert.rejects(call(e, { signal: ac.signal }))
  assert.equal(fetches, 1)
  assert.equal(expired, 0)
})

test('a 401 that survives the refresh marks the sign-in expired, unless quiet', async () => {
  const f = (async () => json(401, { error: 'no' })) as unknown as typeof fetch
  let loud = 0, quiet = 0
  await assert.rejects(call(env(f, { refresh: async () => true, onAuthExpired: () => { loud++ } })), (e) => e instanceof ApiError && e.status === 401)
  assert.equal(loud, 1)
  await assert.rejects(call(env(f, { refresh: async () => true, onAuthExpired: () => { quiet++ } }), { quiet: true }), (e) => e instanceof ApiError && e.status === 401)
  await assert.rejects(call(env(f, { onAuthExpired: () => { quiet++ } }), { quiet: true }), (e) => e instanceof ApiError && e.status === 401) // no refresh possible
  assert.equal(quiet, 0)
})

test('quiet still reports a good call as signed in', async () => {
  let ok = 0
  const r = await call(env((async () => json(200, { a: 1 })) as unknown as typeof fetch, { onAuthOk: () => { ok++ } }), { quiet: true })
  assert.deepEqual(r, { a: 1 })
  assert.equal(ok, 1)
})

test('the default call is unchanged: a 401 retries once and expires when it persists', async () => {
  let fetches = 0, expired = 0
  const f = (async () => { fetches++; return json(401) }) as unknown as typeof fetch
  await assert.rejects(call(env(f, { refresh: async () => true, onAuthExpired: () => { expired++ } })))
  assert.equal(fetches, 2)
  assert.equal(expired, 1)
})
