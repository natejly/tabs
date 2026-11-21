import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampBox, defaultBox, foldsOnLeave, parseBox, parseExpanded, clampSide, parseSide, resizeBox, MIN_BOX, SIDE } from '../renderer/src/lib/dockChat'

const B = { w: 1000, h: 700 }
const start = { w: 420, h: 500, b: 50 }

test('parseBox rejects junk, accepts a stored box', () => {
  assert.equal(parseBox(null), null)
  assert.equal(parseBox('nope'), null)
  assert.equal(parseBox('{"w":400,"h":"x","b":1}'), null)
  assert.equal(parseBox('{"w":-1,"h":400,"b":1}'), null)
  assert.deepEqual(parseBox('{"w":400,"h":500,"b":20}'), { w: 400, h: 500, b: 20 })
})
test('expanded parses only "1"', () => {
  assert.equal(parseExpanded('1'), true)
  assert.equal(parseExpanded(null), false)
  assert.equal(parseExpanded('true'), false)
})
test('sidebar width: default, min, 60% max, junk', () => {
  assert.equal(clampSide(null, 1500), SIDE.def)
  assert.equal(clampSide(100, 1500), SIDE.min)
  assert.equal(clampSide(5000, 1500), 900)
  assert.equal(clampSide(5000, 400), SIDE.min)
  assert.equal(parseSide('500'), 500)
  assert.equal(parseSide('x'), null)
  assert.equal(parseSide(null), null)
})
test('clampBox enforces min, max and the bottom gap', () => {
  assert.deepEqual(clampBox({ w: 10, h: 10, b: -5 }, B), { w: MIN_BOX.w, h: MIN_BOX.h, b: 0 })
  assert.deepEqual(clampBox({ w: 5000, h: 5000, b: 900 }, B), { w: 1000, h: 700, b: 0 })
  assert.deepEqual(clampBox({ w: 400, h: 400, b: 900 }, B), { w: 400, h: 400, b: 300 })
})
test('a tiny Stage shrinks the minimum instead of overflowing', () => {
  assert.deepEqual(defaultBox({ w: 300, h: 300 }), { w: 300, h: 300, b: 0 })
})
test('left edge grows the width leftward, clamped', () => {
  assert.equal(resizeBox(start, { l: true }, -100, 0, B).w, 520)
  assert.equal(resizeBox(start, { l: true }, 500, 0, B).w, MIN_BOX.w)
  assert.equal(resizeBox(start, { l: true }, -9999, 0, B).w, 1000)
})
test('top edge keeps the bottom fixed', () => {
  const r = resizeBox(start, { t: true }, 0, -100, B)
  assert.deepEqual([r.h, r.b], [600, 50])
  assert.equal(resizeBox(start, { t: true }, 0, -9999, B).h, 650)
})
test('bottom edge keeps the top fixed', () => {
  const r = resizeBox(start, { b: true }, 0, 30, B)
  assert.deepEqual([r.h, r.b, r.h + r.b], [530, 20, 550])
  const lo = resizeBox(start, { b: true }, 0, 9999, B)
  assert.deepEqual([lo.h, lo.b], [550, 0])
  assert.equal(resizeBox(start, { b: true }, 0, -9999, B).h, MIN_BOX.h)
})
test('corner moves two edges at once', () => {
  const r = resizeBox(start, { l: true, t: true }, -50, -50, B)
  assert.deepEqual([r.w, r.h], [470, 550])
})
test('only a hover-opened, unpinned chat folds when the pointer leaves', () => {
  assert.equal(foldsOnLeave('hover', false), true)
  assert.equal(foldsOnLeave('hover', true), false)
  assert.equal(foldsOnLeave('click', false), false)
})
import { windowRect, pillTop, PILL_H, WIN } from '../renderer/src/lib/dockChat'
test('window: 560 tall at the bottom gap, shrinks with the Stage; the tab is centred on it', () => {
  assert.deepEqual(windowRect(900), { top: 900 - WIN.gap - 560, height: 560 })
  assert.deepEqual(windowRect(500), { top: WIN.gap, height: 500 - 2 * WIN.gap })
  assert.equal(windowRect(10).height, 0)
  for (const h of [400, 640, 900, 1400]) { const w = windowRect(h); assert.equal(pillTop(w) + PILL_H / 2, w.top + w.height / 2) }
})
