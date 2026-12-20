import assert from 'node:assert/strict'
import { test } from 'node:test'
import { arrowHead, markWidth, textSize } from '../shared/imageMarks'

test('arrow head: two barbs behind the tip, none for a zero-length arrow', () => {
  const h = arrowHead([0, 0], [100, 0], 4)!
  assert.ok(h[0][0] < 100 && h[1][0] < 100) // behind the tip
  assert.ok(Math.abs(h[0][1] + h[1][1]) < 1e-9 && h[0][1] !== 0) // symmetric about the shaft
  assert.equal(arrowHead([5, 5], [5, 5], 4), null)
})

test('stroke and text scale with the picture but never vanish', () => {
  assert.equal(markWidth(100), 3)
  assert.ok(markWidth(3000) > markWidth(600))
  assert.equal(textSize(100), 16)
})
