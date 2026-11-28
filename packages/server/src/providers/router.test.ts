import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRouter } from './router.js'

const stream = { start() {}, delta() {} }
const base = { system: [], messages: [], tools: [], effort: 'low' as const }

test('prewarm does nothing off Anthropic (no network)', async () => {
  const r = createRouter(() => 'k', (async () => { throw new Error('network!') }) as unknown as typeof fetch)
  assert.deepEqual((await r.prewarm!({ ...base, model: 'openai:gpt-5' })).content, [])
})

