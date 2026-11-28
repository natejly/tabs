import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModelInfo } from '@boathouse/protocol'
import { contextWindow } from '../context.js'
import { capsOf, providerCaps } from './caps.js'
import { toChatRequest } from './fireworks.js'
import { priceOf } from './models.js'
import { toResponsesRequest } from './openai.js'
import { noteModels, setModelConfig } from './registry.js'

// Characterization of the provider-string conditionals as they were BEFORE capsOf (generated from the old code on origin/build):
// model, context window, images sent, old vision notice, PDFs, anthropic wire (context editing + cache marks + tool search), reasoning param, [price in, out].
type Row = [string, number, boolean, boolean, boolean, boolean, boolean, [number, number] | null]
const OLD: Row[] = [
  ['anthropic:claude-sonnet-5-5', 1000000, true, false, true, true, true, [2, 10]],
  ['anthropic:claude-opus-5-5', 1000000, true, false, true, true, true, [4, 20]],
  ['anthropic:claude-opus-4-5', 200000, true, false, true, true, true, [5, 25]],
  ['anthropic:claude-haiku-4-5', 200000, true, false, true, true, true, [1, 5]],
  ['anthropic:claude-haiku-5-5', 1000000, true, false, true, true, true, [0.1, 0.5]],
  ['claude-sonnet-4-5', 200000, true, false, true, true, true, [3, 15]],
  ['anthropic:claude-sonnet-5-5[1m]', 1000000, true, false, true, true, true, [2, 10]],
  ['openai:gpt-6-astra', 1050000, true, false, false, false, true, [10, 50]],
  ['openai:gpt-6.1-sol', 1050000, true, false, false, false, true, [2, 10]],
  ['openai:gpt-5.4', 200000, true, false, false, false, true, [2.5, 15]],
  ['openai:gpt-5-mini', 200000, true, false, false, false, true, [0.25, 2]],
  ['openai:o3', 200000, true, false, false, false, true, null],
  ['openai:gpt-4o', 200000, true, false, false, false, false, null],
  ['fireworks:accounts/fireworks/models/glm-5p3', 200000, false, true, false, false, true, [1.4, 4.4]],
  ['fireworks:accounts/fireworks/models/glm-5p3-flash', 200000, false, true, false, false, true, [0.15, 0.5]],
  ['fireworks:accounts/fireworks/models/llama-v3p2-11b-vision-instruct', 200000, true, false, false, false, true, null],
  ['fireworks:accounts/fireworks/models/llama4-maverick-instruct-basic', 200000, true, false, false, false, true, null],
  ['fireworks:accounts/fireworks/models/qwen3-vl-235b', 200000, true, false, false, false, true, null],
  ['fireworks:accounts/fireworks/models/kimi-k2-instruct', 200000, false, true, false, false, true, null],
  ['local:default', 200000, false, false, false, false, false, null],
  ['local:llava-1.6', 200000, true, false, false, false, false, null],
  ['local:qwen3-8b', 200000, false, false, false, false, false, null],
  ['claude-cli:claude-sonnet-5-5', 200000, true, false, false, false, true, null],
]

test('characterization: capsOf reproduces every decision the old provider-string checks made', () => {
  setModelConfig([], {})
  for (const [m, ctx, vision, oldNotice, documents, wire, reasoning, price] of OLD) {
    const c = capsOf(m)
    assert.equal(c.contextWindow, ctx, `${m} context`)
    assert.equal(contextWindow(m), ctx, `${m} contextWindow()`)
    assert.equal(c.vision, vision, `${m} vision`)
    assert.equal(c.documents, documents, `${m} documents`)
    assert.equal(c.contextEditing, wire, `${m} context editing`)
    assert.equal(c.cacheBreakpoints, wire, `${m} cache breakpoints`)
    assert.equal(c.toolSearch, wire, `${m} tool search`)
    assert.equal(c.reasoning, reasoning, `${m} reasoning`)
    assert.deepEqual(price && [c.priceIn, c.priceOut], price, `${m} price`)
    assert.deepEqual(price && priceOf(m) && [priceOf(m)!.in, priceOf(m)!.out], price, `${m} priceOf`)
    // The owner notice used to fire for Fireworks only; it now fires for any non-vision model, so Local rows are the one intended change.
    assert.equal(!c.vision, m.startsWith('local:') ? !vision : oldNotice, `${m} notice`)
  }
})

test('characterization: the wire builders follow capsOf (images kept or swapped for the note; reasoning param sent or not)', () => {
  setModelConfig([], {})
  const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
  const req = { model: '', system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }, png] }], tools: [], effort: 'high' } as never
  for (const [m, , vision, , , , reasoning] of OLD) {
    const { provider, id } = { provider: m.slice(0, m.indexOf(':')), id: m.slice(m.indexOf(':') + 1) }
    if (provider === 'fireworks' || provider === 'local') {
      const body = toChatRequest({ ...(req as object), model: m } as never, id, capsOf(m).vision) as any
      assert.equal(JSON.stringify(body.messages).includes('image_url'), vision, `${m} image sent`)
    }
    if (provider === 'openai') assert.equal('reasoning' in (toResponsesRequest({ ...(req as object), model: m } as never, id) as object), reasoning, `${m} reasoning param`)
  }
})

test('capsOf: a provider models list fills the context window and vision; an owner override beats it; unknown models get the defaults', () => {
  const list: ModelInfo[] = [{ id: 'acme:big', label: 'big', contextWindow: 128_000, vision: true, priceIn: 1, priceOut: 3 }, { id: 'fireworks:accounts/x/models/m', label: 'm', contextWindow: 65_536 }]
  setModelConfig([{ id: 'acme', name: 'Acme', baseUrl: 'https://acme.test/v1', keyRef: 'custom:acme' }], {})
  noteModels(list)
  assert.equal(capsOf('acme:big').contextWindow, 128_000)
  assert.equal(contextWindow('acme:big'), 128_000)
  assert.equal(capsOf('acme:big').vision, true)
  assert.deepEqual([capsOf('acme:big').priceIn, capsOf('acme:big').priceOut], [1, 3])
  assert.equal(contextWindow('fireworks:accounts/x/models/m'), 65_536, 'Fireworks context_length now reaches the window')
  assert.equal(contextWindow('acme:other'), 200_000, 'unlisted: the default')
  assert.equal(capsOf('acme:other').vision, false)
  assert.equal(capsOf('acme:other').priceIn, undefined)

  setModelConfig([{ id: 'acme', name: 'Acme', baseUrl: 'https://acme.test/v1', keyRef: 'custom:acme' }], { 'acme:big': { contextWindow: 32_000, vision: false, reasoning: true, priceIn: 5, priceOut: 9 }, 'acme:other': { vision: true } })
  const c = capsOf('acme:big')
  assert.deepEqual([c.contextWindow, c.vision, c.reasoning, c.priceIn, c.priceOut], [32_000, false, true, 5, 9])
  assert.equal(contextWindow('acme:big'), 32_000)
  assert.equal(priceOf('acme:big')!.in, 5)
  assert.equal(capsOf('acme:other').vision, true)
  setModelConfig([], {})
})

test('capsOf: providerCaps gives the wire-level flags for a provider with no model', () => {
  assert.equal(providerCaps('anthropic').toolSearch, true)
  for (const p of ['openai', 'fireworks', 'local', 'claude-cli', 'acme']) assert.equal(providerCaps(p).toolSearch, false, p)
})
