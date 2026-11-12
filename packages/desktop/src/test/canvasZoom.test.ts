import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ZOOM_FIT, ZOOM_MAX, ZOOM_MIN, zoomIn, zoomOut, zoomPct, zoomStyle } from '../renderer/src/lib/canvasZoom'

test('canvas zoom steps up and down and clamps', () => {
  assert.equal(zoomIn(1), 1.25)
  assert.equal(zoomOut(1), 0.75)
  assert.equal(zoomIn(ZOOM_MAX), ZOOM_MAX)
  assert.equal(zoomOut(ZOOM_MIN), ZOOM_MIN)
  assert.equal(zoomIn(0.9), 1) // off-step values snap to the next step
  assert.equal(zoomOut(1.1), 1)
  assert.equal(ZOOM_FIT, 1)
})

test('canvas zoom label and frame box', () => {
  assert.equal(zoomPct(0.75), '75%')
  assert.deepEqual(zoomStyle(0.5), { width: '200%', height: '200%', transform: 'scale(0.5)', transformOrigin: '0 0' })
  assert.equal(zoomStyle(1).width, '100%')
})
