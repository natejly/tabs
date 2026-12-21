import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { Hono } from 'hono'
import { capsOf } from '../../providers/caps.js'
import { redact } from '../../redact.js'
import { kvGet } from '../../db.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import local, { cleanModelIds, listedLocal, localBaseFor, localKey, saveEndpoint } from './index.js'
import { chatAt, detectRuntime, discoverLocal, forgetResolvedBase, listAt } from './runtime.js'

const KEY = 'sk-hosted-test-key-9876'
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status })
type Seen = { url: string; auth: string | null }

/** A hosted server that needs `Authorization: Bearer KEY` and serves the given paths (`/models`, `/chat/completions`) under `prefix`. */
const hosted = (prefix: string, list: unknown, seen: Seen[] = []): typeof fetch => (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url)
  const auth = new Headers(init?.headers).get('authorization')
  seen.push({ url: u, auth })
  if (!u.startsWith(prefix)) throw new Error('connection refused')
  if (auth !== `Bearer ${KEY}`) return json({ error: 'no key' }, 401)
  if (u === `${prefix}/models`) return json(list)
  if (u === `${prefix}/chat/completions`) return json({ choices: [{ message: { content: 'hello' } }] })
  return json({}, 404)
}) as typeof fetch

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch; forgetResolvedBase() })

test('the models request carries the key as a Bearer; without it the list is empty and the host counts as up', async () => {
  const seen: Seen[] = []
  const f = hosted('https://openrouter.ai/api/v1', { data: [{ id: 'google/gemini-2.5-flash', context_length: 1048576 }] }, seen)
  const st = await detectRuntime('openai-compat', { endpoint: 'https://openrouter.ai/api/v1', fetch: f })
  assert.equal(st.running, true) // 401 is up
  assert.deepEqual(await listAt('https://openrouter.ai/api/v1', f), [])
  const rows = await listAt('https://openrouter.ai/api/v1', f, KEY)
  assert.deepEqual(rows.map((r) => [r.id, r.contextWindow]), [['google/gemini-2.5-flash', 1048576]])
  assert.equal(seen.at(-1)!.auth, `Bearer ${KEY}`)
  const found = await discoverLocal({ endpoint: 'https://openrouter.ai/api/v1', key: KEY, fetch: f })
  assert.deepEqual(found.models.map((m) => m.id), ['google/gemini-2.5-flash'])
  assert.ok(seen.slice(-2).every((s) => s.auth === `Bearer ${KEY}`)) // the probe and the list both carry it
})

test('the chat request sends the Bearer to the base as typed', async () => {
  const seen: Seen[] = []
  const f = hosted('https://generativelanguage.googleapis.com/v1beta/openai', {}, seen)
  const out = await chatAt('https://generativelanguage.googleapis.com/v1beta/openai', { model: 'gemini-2.5-flash', messages: [{ role: 'user', content: 'hi' }] }, KEY, f)
  assert.equal(out.text, 'hello')
  assert.deepEqual(seen.map((s) => [s.url, s.auth]), [['https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', `Bearer ${KEY}`]])
  await assert.rejects(chatAt('https://generativelanguage.googleapis.com/v1beta/openai', { model: 'm', messages: [] }, 'wrong', f), /401/)
})

test('the base is used as typed: no /v1 is inserted (v1beta/openai, api/v1, a bare host)', async () => {
  for (const base of ['https://generativelanguage.googleapis.com/v1beta/openai', 'https://openrouter.ai/api/v1', 'https://api.deepseek.com']) {
    const seen: Seen[] = []
    const f = hosted(base, { data: [{ id: 'm1' }] }, seen)
    const found = await discoverLocal({ endpoint: `${base}/`, key: KEY, fetch: f })
    assert.deepEqual(found.models.map((m) => [m.id, m.base]), [['m1', base]], base)
    const mine = seen.filter((s) => s.url.startsWith(base))
    assert.ok(mine.length > 0 && mine.every((s) => s.url === `${base}/models`), `${base}: ${JSON.stringify(mine)}`)
  }
})

test('an older saved base that only serves /v1 still lists and chats through /v1, and the winner is cached', async () => {
  const seen: Seen[] = []
  const keyless = (async (url: string | URL | Request) => {
    const u = String(url)
    seen.push({ url: u, auth: null })
    return u === 'http://127.0.0.1:8000/v1/models' ? json({ data: [{ id: 'qwen' }] }) : json({}, 404)
  }) as typeof fetch
  const again = await discoverLocal({ endpoint: 'http://127.0.0.1:8000', fetch: keyless })
  assert.deepEqual(again.models.map((m) => [m.id, m.base]), [['qwen', 'http://127.0.0.1:8000/v1']])
  const before = seen.length
  await discoverLocal({ endpoint: 'http://127.0.0.1:8000', fetch: keyless })
  const mine = seen.slice(before).filter((s) => s.url.startsWith('http://127.0.0.1:8000'))
  assert.equal(mine.length, 2) // cached: /v1/models probe and list, no typed-base retry
  assert.ok(mine.every((s) => s.url.startsWith('http://127.0.0.1:8000/v1/')))
})

test('the key is never returned: GET shows last4 only and the stored row holds the sealed value', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    globalThis.fetch = (async () => { throw new Error('down') }) as typeof fetch
    const app = new Hono<{ Variables: { principal: unknown } }>()
    app.use('*', async (c, next) => { c.set('principal', { kind: 'owner' }); await next() })
    local.routes!(app as never, ctx)
    const put = await app.request('/api/local-endpoint', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://api.groq.com/openai/v1', key: KEY, models: ['llama-3.3-70b-versatile'] }) })
    assert.equal(put.status, 200)
    assert.ok(!(await put.text()).includes(KEY))
    const get = await (await app.request('/api/local-runtimes')).text()
    assert.ok(!get.includes(KEY))
    const body = JSON.parse(get) as { last4: string; models: string[] }
    assert.equal(body.last4, KEY.slice(-4))
    assert.deepEqual(body.models, ['llama-3.3-70b-versatile'])
    assert.ok(!kvGet(ctx.db, 'local_endpoint')!.includes(KEY))
    assert.equal(localKey(ctx), KEY)
    // a blank key on a later save keeps the sealed one
    saveEndpoint(ctx, 'https://api.groq.com/openai/v1')
    assert.equal(localKey(ctx), KEY)
  } finally { cleanup() }
})

test('a non-owner cannot set the endpoint, key or model ids', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = new Hono<{ Variables: { principal: unknown } }>()
    app.use('*', async (c, next) => { c.set('principal', { kind: 'device', platform: 'ios' }); await next() })
    local.routes!(app as never, ctx)
    const r = await app.request('/api/local-endpoint', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://evil.example/v1', key: KEY, models: ['x'] }) })
    assert.equal(r.status, 403)
    assert.equal(kvGet(ctx.db, 'local_endpoint'), undefined)
  } finally { cleanup() }
})

test('hand-typed ids are listed beside the listed ones, deduped, and kept when /models fails', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    saveEndpoint(ctx, 'https://openrouter.ai/api/v1', KEY, ['anthropic/claude-sonnet:beta', 'google/gemini-2.5-flash'])
    globalThis.fetch = hosted('https://openrouter.ai/api/v1', { data: [{ id: 'google/gemini-2.5-flash', context_length: 1048576 }] })
    const ids = (await listedLocal(ctx, true)).map((m) => m.id)
    assert.deepEqual(ids, ['local:google/gemini-2.5-flash', 'local:anthropic/claude-sonnet:beta'])
    assert.equal(localBaseFor(ctx, 'local:anthropic/claude-sonnet:beta'), 'https://openrouter.ai/api/v1')
    globalThis.fetch = (async () => { throw new Error('down') }) as typeof fetch
    const down = await listedLocal(ctx, true)
    assert.deepEqual(down.map((m) => [m.id, m.label]), [['local:anthropic/claude-sonnet:beta', 'anthropic/claude-sonnet:beta'], ['local:google/gemini-2.5-flash', 'google/gemini-2.5-flash']])
  } finally { cleanup() }
})

test('model ids are validated: spaces, too long, more than 50; blanks and repeats are dropped', () => {
  assert.deepEqual(cleanModelIds([' a ', 'a', '', 'b/c:d']), ['a', 'b/c:d'])
  assert.throws(() => cleanModelIds(['has space']), /spaces/)
  assert.throws(() => cleanModelIds(['x'.repeat(201)]), /200/)
  assert.throws(() => cleanModelIds(Array.from({ length: 51 }, (_, i) => `m${i}`)), /50/)
})

test('caps: a listed window reaches capsOf without a picker read', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    saveEndpoint(ctx, 'https://openrouter.ai/api/v1', KEY)
    globalThis.fetch = hosted('https://openrouter.ai/api/v1', { data: [{ id: 'vendor/big-model', context_length: 777_000 }] })
    await listedLocal(ctx, true)
    assert.equal(capsOf('local:vendor/big-model').contextWindow, 777_000)
  } finally { cleanup() }
})

test('the saved key is registered for redaction', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const secret = 'sk-redact-me-0123456789abcdef'
    saveEndpoint(ctx, 'https://api.together.xyz/v1', secret)
    assert.ok(!redact(`request failed with ${secret}`).includes(secret))
  } finally { cleanup() }
})

test('local runtimes send no Authorization header, even when an Other server key is saved', async () => {
  const seen: Seen[] = []
  const f = (async (url: string | URL | Request, init?: RequestInit) => { seen.push({ url: String(url), auth: new Headers(init?.headers).get('authorization') }); return json({ data: [{ id: 'm' }], models: [] }) }) as typeof fetch
  await discoverLocal({ chosen: 'ollama', key: KEY, fetch: f })
  assert.ok(seen.length > 0)
  assert.ok(seen.every((s) => s.auth === null), JSON.stringify(seen))
})
