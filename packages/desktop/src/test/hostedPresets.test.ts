import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPreset, HOSTED_PRESETS, parseModelIds, presetFor } from '../renderer/src/lib/hostedPresets'

test('a preset fills the address only, Custom keeps what is typed', () => {
  assert.equal(applyPreset('gemini', 'http://x'), 'https://generativelanguage.googleapis.com/v1beta/openai')
  assert.equal(applyPreset('openrouter', ''), 'https://openrouter.ai/api/v1')
  assert.equal(applyPreset('custom', 'http://127.0.0.1:8000'), 'http://127.0.0.1:8000')
  assert.deepEqual(HOSTED_PRESETS.map((p) => p.label), ['OpenRouter', 'Gemini', 'DeepSeek', 'Groq', 'Together', 'Custom'])
})

test('a saved address selects its preset, anything else is Custom', () => {
  assert.equal(presetFor('https://api.groq.com/openai/v1/'), 'groq')
  assert.equal(presetFor('http://127.0.0.1:8000'), 'custom')
  assert.equal(presetFor(''), 'custom')
})

test('model ids split on commas, spaces and new lines, deduped', () => {
  assert.deepEqual(parseModelIds('a/b:c, d  e\nd'), ['a/b:c', 'd', 'e'])
  assert.deepEqual(parseModelIds('  '), [])
})
