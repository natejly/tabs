import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRouter } from './router.js'

const stream = { start() {}, delta() {} }
const base = { system: [], messages: [], tools: [], effort: 'low' as const }

test('routes by prefix; each provider uses its own key and endpoint', async () => {
  const urls: string[] = []
  const f = (async (u: string, init: any) => {
    urls.push(`${u} ${init.headers.authorization}`)
    return new Response(JSON.stringify({ error: { message: 'stop' } }), { status: 400 })
  }) as unknown as typeof fetch
  const r = createRouter((p) => `key-${p}`, f)
  await assert.rejects(r.stream({ ...base, model: 'openai:gpt-5' }, stream), /stop/)
  await assert.rejects(r.stream({ ...base, model: 'fireworks:accounts/x/models/y' }, stream), /stop/)
  assert.deepEqual(urls, ['https://api.openai.com/v1/responses Bearer key-openai', 'https://api.fireworks.ai/inference/v1/chat/completions Bearer key-fireworks'])
})

test('missing keys fail the call (reviewer fails closed upstream); anthropic keeps its message', async () => {
  const r = createRouter(() => undefined)
  await assert.rejects(r.review({ model: 'openai:gpt-5', system: '', user: '', schema: {} }), /No OpenAI API key/)
  await assert.rejects(r.review({ model: 'fireworks:x', system: '', user: '', schema: {} }), /No Fireworks API key/)
  await assert.rejects(r.stream({ ...base, model: 'anthropic:claude-sonnet-5-5' }, stream), /No Claude API key/)
  await assert.rejects(r.stream({ ...base, model: 'claude-sonnet-5-5' }, stream), /No Claude API key/)
})

test('prewarm does nothing off Anthropic (no network)', async () => {
  const r = createRouter(() => 'k', (async () => { throw new Error('network!') }) as unknown as typeof fetch)
  assert.deepEqual((await r.prewarm!({ ...base, model: 'openai:gpt-5' })).content, [])
})

test('runsUnattended: API-key providers run, claude-cli follows its client and is false without one', () => {
  const seen: string[][] = []
  const cli = { stream: async () => ({}), review: async () => ({}), runsUnattended: (m: string, s: string) => (seen.push([m, s]), s === 'user') } as never
  const none = createRouter(() => 'k')
  for (const m of ['anthropic:x', 'claude-sonnet-5-5', 'openai:gpt-5', 'fireworks:y', 'local:z']) assert.equal(none.runsUnattended?.(m, 'agent'), true, m)
  assert.equal(none.runsUnattended?.('claude-cli:x', 'user'), false)
  const r = createRouter(() => 'k', undefined, undefined, undefined, () => cli)
  assert.equal(r.runsUnattended?.('claude-cli:x', 'user'), true)
  assert.equal(r.runsUnattended?.('claude-cli:x', 'agent'), false)
  assert.deepEqual(seen, [['claude-cli:x', 'user'], ['claude-cli:x', 'agent']])
  const bare = createRouter(() => 'k', undefined, undefined, undefined, () => ({ stream: async () => ({}), review: async () => ({}) }) as never)
  assert.equal(bare.runsUnattended?.('claude-cli:x', 'agent'), true, 'a client that does not say is assumed to run')
})
