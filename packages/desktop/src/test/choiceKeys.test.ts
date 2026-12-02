import assert from 'node:assert/strict'
import { test } from 'node:test'
import { choiceIndex } from '../renderer/src/lib/choiceKeys'

test('number keys answer a choice card: 1 is the first option, never while typing, with a modifier, or past the list', () => {
  assert.equal(choiceIndex({ key: '1' }, 3, false), 0)
  assert.equal(choiceIndex({ key: '3' }, 3, false), 2)
  assert.equal(choiceIndex({ key: '4' }, 3, false), null)
  assert.equal(choiceIndex({ key: '0' }, 3, false), null)
  assert.equal(choiceIndex({ key: 'a' }, 3, false), null)
  assert.equal(choiceIndex({ key: '1' }, 3, true), null)
  assert.equal(choiceIndex({ key: '1', metaKey: true }, 3, false), null)
  assert.equal(choiceIndex({ key: '2', ctrlKey: true }, 3, false), null)
  assert.equal(choiceIndex({ key: '2', altKey: true }, 3, false), null)
  assert.equal(choiceIndex({ key: '2', isComposing: true }, 3, false), null)
})
