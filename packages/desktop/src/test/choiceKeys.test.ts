import assert from 'node:assert/strict'
import { test } from 'node:test'
import { choiceIndex, isApproveKey } from '../renderer/src/lib/choiceKeys'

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

test('isApproveKey: Cmd+Enter on the Mac, Ctrl+Enter elsewhere, never the other platform\'s modifier', () => {
  const k = (o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean }>) => ({ key: 'Enter', metaKey: false, ctrlKey: false, ...o })
  assert.equal(isApproveKey(k({ metaKey: true }), true), true)
  assert.equal(isApproveKey(k({ ctrlKey: true }), true), false) // Ctrl+Enter on a Mac is not it
  assert.equal(isApproveKey(k({ metaKey: true, ctrlKey: true }), true), false)
  assert.equal(isApproveKey(k({ ctrlKey: true }), false), true)
  assert.equal(isApproveKey(k({ metaKey: true }), false), false) // Super+Enter elsewhere
  assert.equal(isApproveKey(k({}), true), false)
  assert.equal(isApproveKey(k({ key: 'a', metaKey: true }), true), false)
})
