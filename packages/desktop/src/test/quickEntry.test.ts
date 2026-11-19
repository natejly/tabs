import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clampQuickHeight, createDraftStore, cycleBot, quickKey } from '../renderer/src/lib/quickEntry'

test('quickKey map', () => {
  assert.equal(quickKey({ key: 'Enter' }), 'send')
  assert.equal(quickKey({ key: 'Enter', shiftKey: true }), 'newline')
  assert.equal(quickKey({ key: 'Enter', metaKey: true }), 'send-open-main')
  assert.equal(quickKey({ key: 'Enter', isComposing: true }), 'none')
  assert.equal(quickKey({ key: 'ArrowUp', metaKey: true }), 'cycle-prev')
  assert.equal(quickKey({ key: 'ArrowDown', metaKey: true }), 'cycle-next')
  assert.equal(quickKey({ key: 'ArrowUp' }), 'none')
})

test('cycleBot wraps and handles unknown current', () => {
  assert.equal(cycleBot(['a', 'b', 'c'], 'c', 1), 'a')
  assert.equal(cycleBot(['a', 'b', 'c'], 'a', -1), 'c')
  assert.equal(cycleBot(['a', 'b'], undefined, 1), 'a')
  assert.equal(cycleBot(['a', 'b'], 'zz', -1), 'b')
  assert.equal(cycleBot([], 'a', 1), undefined)
})

test('draft kept 60s after blur then dropped; clear empties', () => {
  let t = 0
  const d = createDraftStore(() => t)
  d.save('hello'); t = 59_000
  assert.equal(d.restore(), 'hello')
  t = 61_000
  assert.equal(d.restore(), '')
  d.save('x'); d.clear()
  assert.equal(d.restore(), '')
})

test('clampQuickHeight rounds, clamps and rejects non-numbers', () => {
  assert.equal(clampQuickHeight(88.4), 88)
  assert.equal(clampQuickHeight(5), 40)
  assert.equal(clampQuickHeight(9999), 400)
  assert.equal(clampQuickHeight('90'), null)
  assert.equal(clampQuickHeight(NaN), null)
})
