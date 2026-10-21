import assert from 'node:assert/strict'
import { test } from 'node:test'
import { settingsAnchor } from '../renderer/src/lib/nav'

test('usage and activity map to settings anchors', () => {
  assert.equal(settingsAnchor('usage'), 'usage')
  assert.equal(settingsAnchor('activity'), 'activity')
  assert.equal(settingsAnchor('library'), null)
})
