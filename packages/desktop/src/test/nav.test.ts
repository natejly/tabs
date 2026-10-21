import assert from 'node:assert/strict'
import { test } from 'node:test'
import { navVisible, settingsAnchor } from '../renderer/src/lib/nav'

test('tasks and routines show only in advanced mode', () => {
  for (const v of ['tasks', 'routines']) { assert.equal(navVisible(v, false), false); assert.equal(navVisible(v, true), true) }
  for (const v of ['library', 'settings']) assert.equal(navVisible(v, false), true)
})

test('usage and activity map to settings anchors', () => {
  assert.equal(settingsAnchor('usage'), 'usage')
  assert.equal(settingsAnchor('activity'), 'activity')
  assert.equal(settingsAnchor('library'), null)
})
