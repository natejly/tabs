import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampFloat, defaultFloat, resizeFloat, parseFloat_, FLOAT } from '../renderer/src/lib/floatGeometry'

const A = { w: 1000, h: 700 }

test('default is 320 wide, bottom-right, above the composer', () => {
  const b = defaultFloat(A, 120)
  assert.equal(b.w, FLOAT.w)
  assert.ok(b.x + b.w <= A.w && b.y + b.h <= A.h - 120)
})

test('clamp keeps minimum size and stays clear of the composer', () => {
  const b = clampFloat({ x: 990, y: 690, w: 100, h: 50 }, A, 120)
  assert.equal(b.w, FLOAT.minW)
  assert.equal(b.h, FLOAT.minH)
  assert.ok(b.x + b.w <= A.w && b.y + b.h <= A.h - 120)
})

test('resizing the left edge past the minimum does not slide the box', () => {
  const s = { x: 500, y: 100, w: 320, h: 200 }
  const b = resizeFloat(s, { l: true }, 400, 0, A)
  assert.equal(b.w, FLOAT.minW)
  assert.equal(b.x + b.w, 820)
})

test('resizing the bottom edge cannot reach the composer', () => {
  const b = resizeFloat({ x: 10, y: 400, w: 320, h: 200 }, { b: true }, 500, 500, A, 120)
  assert.equal(b.y + b.h, A.h - 120)
})

test('parse rejects junk', () => {
  assert.equal(parseFloat_('x'), null)
  assert.equal(parseFloat_('{"x":1,"y":2,"w":0,"h":5}'), null)
  assert.deepEqual(parseFloat_('{"x":1,"y":2,"w":300,"h":200}'), { x: 1, y: 2, w: 300, h: 200 })
})
