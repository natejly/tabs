import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toLine, toPreview } from '../renderer/src/lib/scrollSync'

const a = [{ line: 1, top: 0 }, { line: 5, top: 100 }, { line: 9, top: 300 }]

test('source line maps onto the preview: exact anchors, between two, clamped outside', () => {
  assert.equal(toPreview(a, 5), 100)
  assert.equal(toPreview(a, 3), 50)
  assert.equal(toPreview(a, 7.5), 100 + 125)
  assert.equal(toPreview(a, 0), 0)
  assert.equal(toPreview(a, 20), 300)
  assert.equal(toPreview([], 4), 0)
})

test('preview offset maps back to the source line', () => {
  assert.equal(toLine(a, 100), 5)
  assert.equal(toLine(a, 50), 3)
  assert.equal(toLine(a, 200), 7)
  assert.equal(toLine(a, -5), 1)
  assert.equal(toLine(a, 999), 9)
  for (const l of [1, 2.5, 6, 8.9]) assert.ok(Math.abs(toLine(a, toPreview(a, l)) - l) < 1e-9)
})
