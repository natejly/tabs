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
