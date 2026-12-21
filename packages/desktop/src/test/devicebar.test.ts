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
import { nudge, lockedSize, deviceByName } from '../shared/devices'
test('there are 17 presets and a setting names one', () => {
  assert.equal(DEVICES.length, 17)
  assert.equal(new Set(DEVICES.map((d) => d.name)).size, 17)
  assert.deepEqual(deviceByName('iPad Mini'), { w: 768, h: 1024 })
  assert.equal(deviceByName('fill'), null)
})
test('arrow keys nudge 10 px, 50 with Shift, and stop at the limits', () => {
  assert.deepEqual(nudge({ w: 400, h: 400 }, 'ArrowRight', false), { w: 410, h: 400 })
  assert.deepEqual(nudge({ w: 400, h: 400 }, 'ArrowUp', true), { w: 400, h: 350 })
  assert.deepEqual(nudge({ w: 245, h: 400 }, 'ArrowLeft', true), { w: 240, h: 400 })
  assert.equal(nudge({ w: 400, h: 400 }, 'a', false), null)
})
test('the aspect lock keeps the ratio when one side changes', () => {
  assert.deepEqual(lockedSize(2, 600, 0, 'w'), { w: 600, h: 300 })
  assert.deepEqual(lockedSize(2, 0, 400, 'h'), { w: 800, h: 400 })
  assert.deepEqual(lockedSize(2, 5000, 0, 'w'), { w: 3840, h: 1920 })
})
