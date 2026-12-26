import assert from 'node:assert/strict'
import test from 'node:test'
import { modelDisplay } from '../renderer/src/lib/modelDisplay'

test('one friendly model name, never a raw id', () => {
  assert.equal(modelDisplay('anthropic:claude-opus-5-5'), 'Opus 5.5')
  assert.equal(modelDisplay('claude-opus-5-5'), 'Opus 5.5')
  assert.equal(modelDisplay('claude-cli:claude-fable-5-2'), 'Fable 5.2')
  assert.equal(modelDisplay('claude-3-5-sonnet-20241022'), 'Sonnet 3.5')
  assert.equal(modelDisplay('claude-sonnet-4-5-20250929'), 'Sonnet 4.5')
  assert.equal(modelDisplay('sonnet'), 'Sonnet')
  assert.equal(modelDisplay('anthropic:claude-opus-5-5', 'Claude Opus 5.5'), 'Opus 5.5')
  assert.equal(modelDisplay('gpt-5.1-codex-max'), 'GPT-5.1 Codex Max')
  assert.equal(modelDisplay('auto', 'Auto'), 'Auto') // Cursor's listed default
  assert.equal(modelDisplay('sonnet-4', 'Claude 4 Sonnet'), '4 Sonnet')
  assert.equal(modelDisplay('gpt-5', 'GPT-5 (listed)'), 'GPT-5 (listed)')
})
