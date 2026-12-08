import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GESTURE_MS, POPUP_BAR_H, gestureActive, originStrip, popupAllowed, popupBounds, withPopupAllowed } from '../shared/popupPolicy'

test('a gesture counts for five seconds, and only a real one', () => {
  assert.equal(gestureActive(undefined, 1000), false)
  assert.equal(gestureActive(1000, 1000 + GESTURE_MS), true)
  assert.equal(gestureActive(1000, 1001 + GESTURE_MS), false)
  assert.equal(gestureActive(2000, 1000), false) // a clock that went back is not a gesture
})

test('a popup is centered over the app, inside the screen, with room for the strip', () => {
  const parent = { x: 100, y: 100, width: 1000, height: 800 }, work = { x: 0, y: 0, width: 1920, height: 1080 }
  assert.deepEqual(popupBounds(500, 600, parent, work), { x: 350, y: 100 + Math.round((800 - 600 - POPUP_BAR_H) / 2), width: 500, height: 600 + POPUP_BAR_H })
  const edge = popupBounds(500, 600, { x: 1800, y: 900, width: 400, height: 300 }, work)
  assert.ok(edge.x + edge.width <= 1920 && edge.y + edge.height <= 1080 && edge.x >= 0 && edge.y >= 0)
  assert.equal(popupBounds(3000, 3000, parent, { x: 0, y: 0, width: 800, height: 600 }).width, 800)
})

test('the strip shows the origin, never the path, and flags pages without a lock', () => {
  assert.deepEqual(originStrip('https://accounts.google.com/o/oauth2/auth?x=1'), { text: 'accounts.google.com', secure: true })
  assert.deepEqual(originStrip('http://localhost:3000/a'), { text: 'http://localhost:3000', secure: false })
  assert.equal(originStrip('about:blank').secure, false)
  assert.equal(originStrip('https://evil.example/https://google.com').text, 'evil.example')
})

test('always-allow is per site and bounded', () => {
  assert.equal(popupAllowed(['a.com'], 'a.com'), true)
  assert.equal(popupAllowed(['a.com'], 'b.com'), false)
  assert.equal(popupAllowed(['a.com'], null), false)
  assert.deepEqual(withPopupAllowed(['a.com'], 'b.com'), ['a.com', 'b.com'])
  assert.deepEqual(withPopupAllowed(['a.com'], 'a.com'), ['a.com'])
  assert.equal(withPopupAllowed(Array.from({ length: 600 }, (_, i) => `s${i}.com`), 'z.com').length, 500)
})
