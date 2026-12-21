// MA-4: MCP image parts reach the model as images; the web plugin tells the owner when the model has no search.
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { setModelConfig } from '../providers/registry.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { imagesOf, MAX_MCP_IMAGES, MAX_MCP_IMAGE_BYTES } from './mcp/servers.js'
import web, { NO_SEARCH_NOTICE, searchHint } from './web/index.js'

afterEach(() => setModelConfig(undefined, undefined))

const PNG = Buffer.from('png-bytes-here').toString('base64')

test('MA-4 mcp: image parts are collected (png/jpeg/gif/webp), capped at 4, oversize and bad mime or data ignored', () => {
  const part = (mimeType: string, data = PNG) => ({ type: 'image', data, mimeType })
  const r = imagesOf({ content: [{ type: 'text', text: 'hi' }, part('image/png'), part('image/svg+xml'), part('image/jpeg', 'not base64!!'), { type: 'image', mimeType: 'image/png' }, part('image/webp')] })
  assert.deepEqual(r.map((i) => i.mediaType), ['image/png', 'image/webp'])
  assert.equal(imagesOf({ content: Array.from({ length: 9 }, () => part('image/gif')) }).length, MAX_MCP_IMAGES)
  const big = 'A'.repeat(Math.ceil(((MAX_MCP_IMAGE_BYTES + 10) * 4) / 3))
  assert.equal(imagesOf({ content: [part('image/png', big)] }).length, 0)
  assert.deepEqual(imagesOf({ content: 'nope' as never }), [])
})

test('MA-4 web: no search source on this model gives the owner hint; a key or a native search removes it', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]) as any, undefined, [web])
  const saved = process.env.BRAVE_API_KEY
  try {
    delete process.env.BRAVE_API_KEY
    const main = ctx.agents.ensureMain()
    assert.equal(searchHint(ctx, main, 'local:mistral-7b'), NO_SEARCH_NOTICE)
    assert.equal(searchHint(ctx, main, 'openai:gpt-5'), undefined, 'OpenAI has a built-in search')
    process.env.BRAVE_API_KEY = 'k'
    assert.equal(searchHint(ctx, main, 'local:mistral-7b'), undefined, 'a Brave key is a search source')
  } finally { if (saved === undefined) delete process.env.BRAVE_API_KEY; else process.env.BRAVE_API_KEY = saved; cleanup() }
})
