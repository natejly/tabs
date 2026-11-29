import assert from 'node:assert/strict'
import { test } from 'node:test'
import { featureOf } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import { payerOf } from '../../usage.js'
import { FakeClaude, makeCtx } from '../../testutil.js'

test('OpenAI chosen for embeddings: status reports the local stand-in, and an env key does not change that (no key route)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    delete process.env.OPENAI_API_KEY
    ctx.settings.put({ capabilities: { retrieval: 'openai' } }, 'owner')
    const app = createApp(ctx, 'tok')
    const get = async () => (await (await app.request('/api/retrieval/status', { headers: { authorization: 'Bearer tok' } })).json()) as { provider: string; effective: string; fallback: boolean }
    const a = await get()
    assert.deepEqual([a.provider, a.effective, a.fallback], ['openai', 'local', true])
    process.env.OPENAI_API_KEY = 'sk-test-ignored' // adding a key used to flip it back; the key route is gone, so it stays on the local stand-in
    try { const b = await get(); assert.deepEqual([b.provider, b.effective, b.fallback], ['openai', 'local', true]) } finally { delete process.env.OPENAI_API_KEY }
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
