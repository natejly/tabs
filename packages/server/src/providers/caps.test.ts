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

test('capsOf: providerCaps gives the wire-level flags for a provider with no model', () => {
  assert.equal(providerCaps('anthropic').toolSearch, true)
  for (const p of ['openai', 'fireworks', 'local', 'claude-cli', 'acme']) assert.equal(providerCaps(p).toolSearch, false, p)
})
