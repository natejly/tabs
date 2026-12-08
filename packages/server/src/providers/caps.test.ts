import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { ModelInfo } from '@boathouse/protocol'
import { contextWindow } from '../context.js'
import { capsInfo, capsOf, DEFAULT_WINDOW, LOCAL_DEFAULT_WINDOW, providerCaps } from './caps.js'
import { OPENAI_MODELS } from './models.js'
import { noteModels, setModelConfig } from './registry.js'

afterEach(() => setModelConfig(undefined, undefined))

test('capsOf: providerCaps gives the wire-level flags for a provider with no model', () => {
  assert.equal(providerCaps('anthropic').toolSearch, true)
  for (const p of ['openai', 'fireworks', 'local', 'claude-cli', 'acme']) assert.equal(providerCaps(p).toolSearch, false, p)
})

// Claude: Claude Code 2.1.334 bundle model catalog (context.window) and platform.claude.com/docs/en/models/overview, read 2026-12-02.
const CLAUDE_1M = ['fable-5-2', 'mythos-5-2', 'fable-5-1', 'mythos-5-1', 'fable-5', 'mythos-5', 'opus-5-5', 'opus-5', 'opus-4-8', 'opus-4-7', 'sonnet-5-5', 'sonnet-5', 'haiku-5-5']
const CLAUDE_200K = ['haiku-4-5', 'opus-4-5', 'sonnet-4-5', 'opus-4-1']

test('window table: every Claude model the plan serves resolves to its documented window under every spelling', () => {
  for (const id of CLAUDE_1M) for (const prefix of ['claude-cli:', 'anthropic:', '']) assert.equal(capsOf(`${prefix}claude-${id}`).contextWindow, 1_000_000, `${prefix}claude-${id}`)
  for (const id of CLAUDE_200K) assert.equal(capsOf(`claude-cli:claude-${id}`).contextWindow, 200_000, id)
  // The offered plan trio, through the same helper the loop and the context report use.
  for (const id of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) assert.equal(contextWindow(`claude-cli:${id}`), 1_000_000, id)
})

test('window table: 4.6 is 1M on the API (docs) but the plan runs it at 200K unless [1m] (the CLI catalog)', () => {
  for (const id of ['opus-4-6', 'sonnet-4-6']) {
    assert.equal(capsOf(`anthropic:claude-${id}`).contextWindow, 200_000) // anthropic: ids are rewritten onto the plan
    assert.equal(capsOf(`claude-cli:claude-${id}`).contextWindow, 200_000)
    assert.equal(capsOf(`claude-cli:claude-${id}[1m]`).contextWindow, 1_000_000)
  }
})

// OpenAI: developers.openai.com/api/docs/models/<id>, read 2026-12-02.
const OPENAI_WINDOWS: Record<string, number> = {
  'gpt-6-astra': 1_050_000, 'gpt-6.1-sol': 1_050_000, 'gpt-6.1-terra': 1_050_000, 'gpt-6-sol': 1_050_000, 'gpt-6-luna': 1_050_000,
  'gpt-5.6-sol': 1_050_000, 'gpt-5.6-terra': 1_050_000, 'gpt-5.6-luna': 1_050_000, 'gpt-5.5': 1_050_000, 'gpt-5.4': 1_050_000,
  'gpt-5.4-mini': 400_000, 'gpt-5.4-nano': 400_000, 'gpt-5.2': 400_000, 'gpt-5.1': 400_000, 'gpt-5': 400_000, 'gpt-5-mini': 400_000, 'gpt-5-nano': 400_000,
}

test('window table: every OpenAI catalog row has its documented window, and the pin covers the whole catalog', () => {
  assert.deepEqual(OPENAI_MODELS.map((m) => m.id).sort(), Object.keys(OPENAI_WINDOWS).sort())
  for (const [id, w] of Object.entries(OPENAI_WINDOWS)) assert.equal(capsOf(`openai:${id}`).contextWindow, w, id)
  assert.equal(capsOf('openai:gpt-6.2-sol').contextWindow, 1_050_000) // newer 6.x ids the plan serves (docs: 1.05M)
})

test('window default: 200K for an unknown model, 32K for an unknown local one', () => {
  assert.equal(capsOf('openai:o3').contextWindow, DEFAULT_WINDOW)
  assert.equal(capsOf('local:qwen3-8b').contextWindow, LOCAL_DEFAULT_WINDOW)
  assert.equal(capsInfo('local:qwen3-8b').from.contextWindow, 'default')
})

test('window precedence: the provider-listed value beats the table, an owner override beats both', () => {
  const info = (id: string, contextWindow: number): ModelInfo => ({ id, label: id, contextWindow })
  noteModels([info('claude-cli:claude-opus-5-5', 500_000), info('openai:gpt-5', 123_456), info('local:qwen3-8b', 8_192)])
  assert.equal(capsOf('claude-cli:claude-opus-5-5').contextWindow, 500_000)
  assert.equal(capsInfo('claude-cli:claude-opus-5-5').from.contextWindow, 'provider')
  assert.equal(capsOf('openai:gpt-5').contextWindow, 123_456)
  assert.equal(capsOf('local:qwen3-8b').contextWindow, 8_192)
  setModelConfig(undefined, { 'openai:gpt-5': { contextWindow: 77_000 } })
  assert.equal(capsOf('openai:gpt-5').contextWindow, 77_000)
  assert.equal(capsInfo('openai:gpt-5').from.contextWindow, 'override')
})
