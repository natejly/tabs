import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hitInsets } from '../renderer/src/lib/stripHit'

const view = { left: 300, right: 1200 }

test('a tab wholly inside the strip keeps its whole no-drag box', () => {
  assert.deepEqual(hitInsets({ left: 400, right: 640 }, view), { l: 0, r: 0 })
})

test('a tab cut by either edge loses the part outside the strip (that part of the title bar drags the window)', () => {
  assert.deepEqual(hitInsets({ left: 200, right: 440 }, view), { l: 100, r: 0 })
  assert.deepEqual(hitInsets({ left: 1100, right: 1340 }, view), { l: 0, r: 140 })
  assert.deepEqual(hitInsets({ left: 200, right: 1300 }, view), { l: 100, r: 100 })
})

test('a tab scrolled out of the strip has no no-drag box at all', () => {
  assert.equal(hitInsets({ left: 0, right: 240 }, view), null)
  assert.equal(hitInsets({ left: 60, right: 300 }, view), null)
  assert.equal(hitInsets({ left: 1200, right: 1440 }, view), null)
})
