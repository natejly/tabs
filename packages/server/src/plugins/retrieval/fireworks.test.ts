import assert from 'node:assert/strict'
import test from 'node:test'
import { FireworksEmbedder } from './fireworks.js'

test('fireworks request shape, batching of 64, key header, query instruction', async () => {
  const calls: { url: string; auth: string; body: any }[] = []
  const f = (async (url: string, init: any) => {
    const body = JSON.parse(init.body)
    calls.push({ url, auth: init.headers.authorization, body })
    return new Response(JSON.stringify({ data: body.input.map((_: string, i: number) => ({ index: i, embedding: Array.from({ length: 256 }, () => 2) })) }), { status: 200 })
  }) as unknown as typeof fetch
  const e = new FireworksEmbedder(() => 'k123', f)
  const out = await e.embed(Array.from({ length: 70 }, (_, i) => `d${i}`), 'document')
  assert.equal(out.length, 70)
  assert.deepEqual(calls.map((c) => c.body.input.length), [64, 6])
  assert.equal(calls[0]!.auth, 'Bearer k123')
  assert.equal(calls[0]!.url, 'https://api.fireworks.ai/inference/v1/embeddings')
  assert.deepEqual({ ...calls[0]!.body, input: 0 }, { model: 'fireworks/qwen3-embedding-8b', input: 0, dimensions: 256, normalize: true })
  assert.equal(calls[0]!.body.input[0], 'd0')
  assert.ok(Math.abs(Math.hypot(...out[0]!) - 1) < 1e-5)
  await e.embed(['hi'], 'query')
  assert.equal(calls[2]!.body.input[0], 'Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: hi')
  await assert.rejects(new FireworksEmbedder(() => undefined, f).embed(['x'], 'query'), /No Fireworks API key/)
})
