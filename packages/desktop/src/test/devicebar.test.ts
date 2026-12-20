import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampSize, rotate, DEVICES } from '../shared/devices'

test('clampSize keeps a size inside the limits', () => {
  assert.deepEqual(clampSize(10, 99999), { w: 240, h: 2160 })
  assert.deepEqual(clampSize(5000, 300.4), { w: 3840, h: 300 })
  assert.deepEqual(clampSize(NaN, 500), { w: 240, h: 500 })
})
test('rotate swaps the sides, and every preset survives it', () => {
  assert.deepEqual(rotate({ w: 375, h: 667 }), { w: 667, h: 375 })
  for (const d of DEVICES) assert.deepEqual(rotate(rotate(d)), { w: d.w, h: d.h })
})
