import assert from 'node:assert/strict'
import test from 'node:test'
import { windowAway } from '../renderer/src/lib/windowState'

test('windowAway: a click into a web page keeps the app awake, another app in front does not', () => {
  assert.equal(windowAway(false, false, true), false, 'the page has the DOM focus, but this is still the window in use')
  assert.equal(windowAway(false, true, false), true, 'main says another window is in front')
  assert.equal(windowAway(true, true, true), true, 'minimized or covered')
})

test('windowAway: until main has said, the DOM focus decides', () => {
  assert.equal(windowAway(false, true), false)
  assert.equal(windowAway(false, false), true)
})
