import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../http.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { forgetModels, listAnthropic } from './keys.js'

const auth = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const real = globalThis.fetch
const withFetch = async (fn: (calls: string[]) => Promise<void>, ok = true) => {
  const calls: string[] = []
  globalThis.fetch = (async (u: string) => {
    calls.push(String(u))
    if (!ok) return new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-bad' } }), { status: 401 })
    return new Response(JSON.stringify({ data: [{ id: 'gpt-5' }, { id: 'whisper-1' }, { id: 'gpt-5-mini' }] }))
  }) as typeof fetch
  try { await fn(calls) } finally { globalThis.fetch = real }
}
const clearEnv = () => { for (const k of ['OPENAI_API_KEY', 'FIREWORKS_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_KEY']) delete process.env[k] }

test('PUT validates then stores encrypted; GET shows last4 only; DELETE removes', async () => {
  clearEnv()
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  await withFetch(async (calls) => {
    const r = await app.request('/api/providers/openai', { method: 'PUT', headers: auth, body: JSON.stringify({ key: 'sk-secret-ABCD' }) })
    assert.equal(r.status, 200)
    const info = await r.json() as any
    assert.deepEqual([info.connected, info.source, info.last4], [true, 'settings', 'ABCD'])
    assert.deepEqual(info.models.map((m: any) => m.id), ['openai:gpt-5', 'openai:gpt-5-mini'])
    assert.ok(calls.every((c) => c.startsWith('https://api.openai.com/')))
    const list = (await (await app.request('/api/providers', { headers: auth })).json()) as any[]
    assert.deepEqual(list.map((p) => [p.id, p.connected]), [['anthropic', false], ['openai', true], ['fireworks', false], ['local', false], ['claude-cli', false], ['opencode', false]])
    assert.ok(!JSON.stringify(list).includes('sk-secret'))
    const raw = JSON.stringify(ctx.db.prepare('SELECT data FROM provider_keys').all())
    assert.ok(!raw.includes('sk-secret'), 'stored encrypted')
    const del = (await (await app.request('/api/providers/openai', { method: 'DELETE', headers: auth })).json()) as any
    assert.equal(del.connected, false)
  })
  cleanup()
})

test('a rejected key is not stored and the error is plain', async () => {
  clearEnv()
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  await withFetch(async () => {
    const r = await app.request('/api/providers/fireworks', { method: 'PUT', headers: auth, body: JSON.stringify({ key: 'fw_badbadbad' }) })
    assert.equal(r.status, 400)
    const { error } = (await r.json()) as any
    assert.match(error, /Fireworks didn't accept that key/)
    assert.ok(!error.includes('fw_bad'))
    assert.equal((ctx.db.prepare('SELECT count(*) AS n FROM provider_keys').get() as { n: number }).n, 0)
  }, false)
  assert.equal((await app.request('/api/providers/nope', { method: 'PUT', headers: auth, body: JSON.stringify({ key: 'x'.repeat(10) }) })).status, 404)
  cleanup()
})

test('.env key shows as env and models are cached', async () => {
  clearEnv()
  process.env.OPENAI_API_KEY = 'sk-env-WXYZ'
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  forgetModels(ctx, 'openai')
  await withFetch(async (calls) => {
    const a = ((await (await app.request('/api/providers', { headers: auth })).json()) as any[]).find((p) => p.id === 'openai')
    assert.deepEqual([a.connected, a.source, a.last4], [true, 'env', 'WXYZ'])
    await app.request('/api/providers', { headers: auth })
    assert.equal(calls.length, 1)
  })
  clearEnv()
  cleanup()
})

test('providers without a key list locked models separately, with a reason; `models` stays usable-only', async () => {
  clearEnv()
  const { providerInfo, storeKey } = await import('./keys.js')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = await providerInfo(ctx, 'anthropic'), o = await providerInfo(ctx, 'openai'), f = await providerInfo(ctx, 'fireworks'), l = await providerInfo(ctx, 'local')
    assert.deepEqual([a.models, o.models, f.models], [[], [], []])
    assert.ok(a.unavailable!.length > 0 && a.unavailable!.every((m) => m.unavailable === 'Needs an Anthropic API key' && m.id.startsWith('anthropic:')))
    assert.ok(o.unavailable!.some((m) => m.id === 'openai:gpt-6.1-sol') && o.unavailable!.every((m) => m.unavailable === 'Needs an OpenAI API key'))
    assert.ok(f.unavailable!.every((m) => m.unavailable === 'Needs a Fireworks API key') && f.unavailable!.length > 0)
    assert.equal(l.unavailable, undefined)
    storeKey(ctx, 'openai', 'sk-test-1234567890')
    await withFetch(async () => { assert.equal((await providerInfo(ctx, 'openai')).unavailable, undefined) })
  } finally { cleanup() }
})

test('listAnthropic passes max_input_tokens through as the context window', async () => {
  const f = (async () => new Response(JSON.stringify({ data: [{ id: 'claude-haiku-4-5', max_input_tokens: 200_000 }, { id: 'claude-opus-5-5', max_input_tokens: 1_000_000 }, { id: 'claude-x-1' }] }))) as unknown as typeof fetch
  assert.deepEqual((await listAnthropic('k', f)).map((m) => [m.id, m.contextWindow]), [['anthropic:claude-haiku-4-5', 200_000], ['anthropic:claude-opus-5-5', 1_000_000], ['anthropic:claude-x-1', undefined]])
})
