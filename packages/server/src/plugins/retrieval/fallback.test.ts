import assert from 'node:assert/strict'
import { test } from 'node:test'
import { featureOf } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { payerOf } from '../../usage.js'
import { FakeClaude, makeCtx } from '../../testutil.js'

test('no key for the chosen embedding engine: status reports the local stand-in; a key flips back', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    delete process.env.OPENAI_API_KEY
    ctx.settings.put({ capabilities: { retrieval: 'openai' } }, 'owner')
    const app = createApp(ctx, 'tok')
    const get = async () => (await (await app.request('/api/retrieval/status', { headers: { authorization: 'Bearer tok' } })).json()) as { provider: string; effective: string; fallback: boolean }
    const a = await get()
    assert.deepEqual([a.provider, a.effective, a.fallback], ['openai', 'local', true])
    storeKey(ctx, 'openai', 'sk-test-SECRETKEY1234')
    const b = await get()
    assert.deepEqual([b.provider, b.effective, b.fallback], ['openai', 'openai', false])
    ctx.settings.put({ capabilities: { retrieval: 'keyword' } }, 'owner')
    assert.equal((await get()).fallback, false)
  } finally { cleanup() }
})

test('new ledger sources keep their budget feature and payer', () => {
  for (const s of ['voice', 'triage', 'stt', 'tts', 'realtime']) assert.equal(featureOf(s), 'chat') // were 'user': the chat cap still counts them
  for (const s of ['embeddings', 'rerank', 'meetings']) assert.equal(featureOf(s), 'background')
  assert.equal(featureOf('codex'), 'claude-code')
  assert.equal(payerOf('subscription', 'openai:codex', 'codex'), 'codex')
  assert.equal(payerOf('subscription', 'cursor:auto', 'cursor'), 'cursor')
  assert.equal(payerOf('local', 'local:embeddinggemma', 'embeddings'), 'local')
})
