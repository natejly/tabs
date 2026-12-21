import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { keyForBase, localKey, makeRuntime, saveEndpoint } from './index.js'

const rig = () => makeCtx(new FakeClaude([]))

test('the saved key goes away when the address changes or is cleared, and stays when the same address is saved again', () => {
  const { ctx, cleanup } = rig()
  try {
    saveEndpoint(ctx, 'http://a.example/v1', 'secret-key-A')
    assert.equal(localKey(ctx), 'secret-key-A')
    saveEndpoint(ctx, 'http://a.example/v1/') // same address (trailing slash), no key typed: keep
    assert.equal(localKey(ctx), 'secret-key-A')
    saveEndpoint(ctx, 'http://b.example/v1') // new address, no key typed: the old bearer must not follow
    assert.equal(localKey(ctx), undefined)
    saveEndpoint(ctx, 'http://b.example/v1', 'secret-key-B')
    saveEndpoint(ctx, '') // cleared
    assert.equal(localKey(ctx), undefined)
    saveEndpoint(ctx, 'http://c.example/v1', 'secret-key-C')
    saveEndpoint(ctx, 'http://c.example/v1', 'secret-key-D') // typing a key replaces it
    assert.equal(localKey(ctx), 'secret-key-D')
  } finally { cleanup() }
})

test('the key is sent to the saved server only, never to the other local runtimes', async () => {
  const { ctx, cleanup } = rig()
  const real = globalThis.fetch
  const seen: { url: string; auth: string }[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url: String(url), auth: String((init.headers as Record<string, string>).authorization) })
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 })
  }) as never
  try {
    saveEndpoint(ctx, 'http://remote.example:9000', 'secret-key-A')
    for (const id of ['ollama', 'llama', 'lmstudio', 'mlx', 'litellm'] as const) await makeRuntime(ctx, id).chat!({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })
    await makeRuntime(ctx, 'openai-compat').chat!({ model: 'm', messages: [{ role: 'user', content: 'hi' }] })
    const other = seen.slice(0, 5)
    assert.ok(other.every((s) => s.auth === 'Bearer local' && s.url.includes('127.0.0.1')), JSON.stringify(other))
    // MA-2: the base is used as typed (no forced /v1)
    assert.deepEqual(seen[5], { url: 'http://remote.example:9000/chat/completions', auth: 'Bearer secret-key-A' })
    // The chat router asks by the base it is about to call.
    assert.equal(keyForBase(ctx, 'http://remote.example:9000'), 'secret-key-A')
    assert.equal(keyForBase(ctx, 'http://remote.example:9000/v1'), undefined)
    assert.equal(keyForBase(ctx, 'http://127.0.0.1:11434/v1'), undefined)
    assert.equal(keyForBase(ctx, 'http://remote.example:9000.evil.test/v1'), undefined)
    assert.equal(keyForBase(ctx, ''), undefined)
  } finally { globalThis.fetch = real; cleanup() }
})
