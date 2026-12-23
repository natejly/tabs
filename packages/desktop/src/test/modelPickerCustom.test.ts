import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pickerState, readCustom } from '../renderer/src/components/ModelPicker'

const groups = [{ label: 'Your Claude plan', options: [{ id: 'claude-cli:claude-opus-5-6', label: 'Claude Opus 5.6' }] }]

test('Opus 5.6 from the list is a known pick', () => {
  assert.deepEqual(pickerState('claude-cli:claude-opus-5-6', [], groups), { known: true, empty: false, currentLabel: undefined })
})

test('a typed Claude id the list does not name reads as custom, not dead', () => {
  assert.equal(pickerState('claude-cli:claude-opus-5-9', [], groups).currentLabel, 'Claude Opus 5.9 (custom)')
  assert.equal(pickerState('openai:gpt-9', [], groups).currentLabel, 'openai:gpt-9 (not connected)')
})

test('the custom field stores a provider:id or explains the shape', () => {
  assert.deepEqual(readCustom('claude-opus-5-6'), { id: 'claude-cli:claude-opus-5-6' })
  assert.deepEqual(readCustom('claude-cli:claude-opus-5-7'), { id: 'claude-cli:claude-opus-5-7' })
  assert.ok('error' in readCustom('opus 5.6'))
  assert.ok('error' in readCustom(''))
})
