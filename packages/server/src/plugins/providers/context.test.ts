import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import providers from './index.js'

test('providers context names the serving model', async () => {
  const ctx = { settings: { modelFor: () => 'openai:gpt-6.1-sol' } } as never
  const out = await providers.context!(ctx, {} as Agent, () => false)
  assert.ok(providers.ambient)
  assert.match(String(out), /openai:gpt-6\.1-sol/)
})
