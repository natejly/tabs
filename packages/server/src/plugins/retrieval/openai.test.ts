import assert from 'node:assert/strict'
import test from 'node:test'
import { OpenAIEmbedder } from './openai.js'

test('openai request shape, batching of 64, key header, no query prefix, index order', async () => {
  const calls: { url: string; auth: string; body: any }[] = []
  const f = (async (url: string, init: any) => {
    const body = JSON.parse(init.body)
    calls.push({ url, auth: init.headers.authorization, body })
    return new Response(JSON.stringify({ data: body.input.map((_: string, i: number) => ({ index: i, embedding: Array.from({ length: 256 }, (_, k) => (k === i ? 3 : 0)) })).reverse() }), { status: 200 })
  }) as unknown as typeof fetch
  const e = new OpenAIEmbedder(() => 'k123', f)
  assert.equal(e.id, 'openai:text-embedding-3-small@256')
  const out = await e.embed(Array.from({ length: 70 }, (_, i) => `d${i}`), 'document')
  assert.equal(out.length, 70)
  assert.deepEqual(calls.map((c) => c.body.input.length), [64, 6])
  assert.equal(calls[0]!.auth, 'Bearer k123')
  assert.equal(calls[0]!.url, 'https://api.openai.com/v1/embeddings')
  assert.deepEqual({ ...calls[0]!.body, input: 0 }, { model: 'text-embedding-3-small', input: 0, dimensions: 256 })
  assert.equal(out[2]![2], 1) // sorted back by index despite the reversed response
  assert.ok(Math.abs(Math.hypot(...out[0]!) - 1) < 1e-5)
  await e.embed(['hi'], 'query')
  assert.equal(calls[2]!.body.input[0], 'hi')
  await assert.rejects(new OpenAIEmbedder(() => undefined, f).embed(['x'], 'query'), /No OpenAI API key.*Settings → Providers/)
})
