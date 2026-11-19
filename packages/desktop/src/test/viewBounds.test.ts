import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boundsIn, sameBox } from '../renderer/src/lib/viewBounds'

const layer = { left: 100, top: 40, width: 800, height: 600 }

test('rect to integer bounds in the layer', () => {
  assert.deepEqual(boundsIn({ left: 150.4, top: 80.6, width: 200.2, height: 100.7 }, layer, 800), { left: 50, top: 41, width: 200, height: 100 })
})

test('zoomed root: rendered size over layout size scales the box back', () => {
  const z = { left: 0, top: 0, width: 744, height: 558 } // zoom 0.93 of an 800x600 layout
  assert.deepEqual(boundsIn({ left: 372, top: 0, width: 372, height: 558 }, z, 800, 600), { left: 400, top: 0, width: 400, height: 600 })
})

test('clamps to the layer and never goes negative', () => {
  assert.deepEqual(boundsIn({ left: 50, top: 0, width: 300, height: 900 }, layer, 800), { left: 0, top: 0, width: 250, height: 600 })
  assert.deepEqual(boundsIn({ left: 950, top: 40, width: 100, height: 100 }, layer, 800), { left: 800, top: 0, width: 0, height: 100 })
})

test('sameBox detects change', () => {
  const b = { left: 1, top: 2, width: 3, height: 4 }
  assert.ok(sameBox(b, { ...b })); assert.ok(!sameBox(b, { ...b, width: 4 })); assert.ok(!sameBox(b, null)); assert.ok(sameBox(null, null))
})
