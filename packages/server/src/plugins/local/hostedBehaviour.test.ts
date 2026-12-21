// Behaviour tests that import only names the parent commit also exports, so each fails on the parent for the behaviour itself.
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { capsOf } from '../../providers/caps.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { keyForBase, listedLocal, localKey, saveEndpoint } from './index.js'
import { chatAt, detectRuntime, discoverLocal, listAt } from './runtime.js'

const KEY = 'sk-hosted-test-key-9876'
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status })
type Seen = { url: string; auth: string | null }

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
afterEach(() => { globalThis.fetch = realFetch })

test('Bearer: the list and the probe carry the key; without it the list is empty', async () => {
  const seen: Seen[] = []
  const f = hosted('https://openrouter.ai/api/v1', { data: [{ id: 'google/gemini-2.5-flash', context_length: 1048576 }] }, seen)
  assert.deepEqual(await listAt('https://openrouter.ai/api/v1', f), [])
  const rows = await listAt('https://openrouter.ai/api/v1', f, KEY)
  assert.deepEqual(rows.map((r) => r.id), ['google/gemini-2.5-flash'])
  const found = await discoverLocal({ endpoint: 'https://openrouter.ai/api/v1', key: KEY, fetch: f })
  assert.deepEqual(found.models.map((m) => m.id), ['google/gemini-2.5-flash'])
  const st = await detectRuntime('openai-compat', { endpoint: 'https://openrouter.ai/api/v1', fetch: f })
  assert.equal(st.running, true)
})

test('base as typed: v1beta/openai and a bare host get no /v1 inserted', async () => {
  for (const base of ['https://generativelanguage.googleapis.com/v1beta/openai', 'https://api.deepseek.com']) {
    const seen: Seen[] = []
    const found = await discoverLocal({ endpoint: base, key: KEY, fetch: hosted(base, { data: [{ id: 'm1' }] }, seen) })
    assert.deepEqual(found.models.map((m) => [m.id, m.base]), [['m1', base]], base)
    assert.ok(seen.filter((s) => s.url.startsWith(base)).every((s) => s.url === `${base}/models`), base)
  }
})

test('chat sends the Bearer to the base as typed', async () => {
  const base = 'https://generativelanguage.googleapis.com/v1beta/openai'
  const seen: Seen[] = []
  const out = await chatAt(base, { model: 'g', messages: [{ role: 'user', content: 'hi' }] }, KEY, hosted(base, {}, seen))
  assert.equal(out.text, 'hello')
  assert.equal(seen[0].url, `${base}/chat/completions`)
})

test('caps: the list window reaches capsOf without a picker read', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    saveEndpoint(ctx, 'https://openrouter.ai/api/v1', KEY)
    globalThis.fetch = hosted('https://openrouter.ai/api/v1', { data: [{ id: 'vendor/big-model', context_length: 777_000 }] })
    await listedLocal(ctx, true)
    assert.equal(capsOf('local:vendor/big-model').contextWindow, 777_000)
  } finally { cleanup() }
})

test('a saved key does not follow an endpoint change to another host', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    saveEndpoint(ctx, 'https://openrouter.ai/api/v1', KEY)
    assert.equal(localKey(ctx), KEY)
    const seen: Seen[] = []
    saveEndpoint(ctx, 'https://api.groq.com/openai/v1')
    assert.equal(localKey(ctx), undefined)
    globalThis.fetch = hosted('https://api.groq.com/openai/v1', { data: [{ id: 'm' }] }, seen)
    await listedLocal(ctx, true)
    assert.ok(seen.length > 0)
    assert.ok(seen.every((s) => s.auth === null), JSON.stringify(seen))
    // same URL re-saved with a blank key: the key stays; same host, other path: it does not (build's identical-URL rule)
    saveEndpoint(ctx, 'https://openrouter.ai/api/v1', KEY)
    saveEndpoint(ctx, 'https://openrouter.ai/api/v1/', undefined, ['a/b'])
    assert.equal(localKey(ctx), KEY)
    saveEndpoint(ctx, 'https://openrouter.ai/api/v2')
    assert.equal(localKey(ctx), undefined)
  } finally { cleanup() }
})

test('keyForBase matches the typed base and a cached resolved /v1 base', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    saveEndpoint(ctx, 'http://127.0.0.1:48555', KEY)
    assert.equal(keyForBase(ctx, 'http://127.0.0.1:48555'), KEY)
    assert.equal(keyForBase(ctx, 'http://127.0.0.1:48556'), undefined)
    assert.equal(keyForBase(ctx, 'http://127.0.0.1:11434/v1'), undefined)
  } finally { cleanup() }
})
