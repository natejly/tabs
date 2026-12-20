import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLegacyModel, pickerSections, providerLocked, stepEngine } from './modelPickerModel'

const m = (id: string, fav = false) => ({ id, label: id, fav })
test('older families fold, the current model and favorites stay out of Legacy', () => {
  assert.ok(isLegacyModel('claude-3-5-sonnet-20241022'))
  assert.ok(isLegacyModel('gpt-4.1'))
  assert.ok(!isLegacyModel('claude-opus-4-5'))
  assert.ok(!isLegacyModel('sonnet'))
  const s = pickerSections([m('opus'), m('gpt-4o', true), m('claude-3-opus'), m('gpt-4')], '', 'gpt-4')
  assert.deepEqual(s.legacy.map((x) => x.id), ['claude-3-opus'])
  assert.deepEqual(s.main.map((x) => x.id), ['opus', 'gpt-4o', 'gpt-4'])
})
test('a search is flat and covers legacy models', () => {
  const s = pickerSections([m('opus'), m('claude-3-opus')], 'opus', undefined)
  assert.equal(s.main.length, 2); assert.equal(s.legacy.length, 0)
})
test('provider stepping wraps', () => {
  assert.equal(stepEngine(['a', 'b', 'c'], 'c', 1), 'a')
  assert.equal(stepEngine(['a', 'b', 'c'], 'a', -1), 'c')
  assert.equal(stepEngine(['a'], 'a', 1), 'a')
})
test('the provider is locked once a thread has begun', () => {
  assert.equal(providerLocked({ turns: 0, state: 'idle', live: true } as never), false)
  assert.equal(providerLocked({ turns: 1, state: 'idle', live: true } as never), true)
  assert.equal(providerLocked({ turns: 0, state: 'running', live: true } as never), true)
})
