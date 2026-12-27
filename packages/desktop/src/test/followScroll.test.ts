import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextFollow, touchUp, wheelUp } from '../renderer/src/lib/followScroll'

const f = (o: Partial<Parameters<typeof nextFollow>[0]>) => nextFollow({ following: true, prevTop: 1000, top: 1000, distance: 0, ...o })

test('streaming pin to the bottom keeps following', () => assert.equal(f({ prevTop: 900, top: 1000, distance: 0 }), true))
test('content shrink clamping to the bottom keeps following', () => assert.equal(f({ prevTop: 1000, top: 960, distance: 0 }), true))
test('small scroll up inside the slack un-follows', () => assert.equal(f({ top: 960, distance: 40 }), false))
test('wheel intent un-follows before any scroll event', () => assert.equal(f({ upIntent: true }), false))
test('growth with no scroll movement stays unfollowed', () => assert.equal(f({ following: false, top: 500, prevTop: 500, distance: 600 }), false))
test('stationary event inside slack does not re-follow', () => assert.equal(f({ following: false, top: 960, prevTop: 960, distance: 40 }), false))
test('a nudge down while the text grows keeps following', () => assert.equal(f({ prevTop: 122, top: 124, distance: 122 }), true))
test('scrolling back down to the bottom re-follows', () => assert.equal(f({ following: false, prevTop: 900, top: 1000, distance: 0 }), true))
test('scrolling down into the slack re-follows', () => assert.equal(f({ following: false, prevTop: 700, top: 940, distance: 60 }), true))
test('scrolling down but still far stays unfollowed', () => assert.equal(f({ following: false, prevTop: 300, top: 400, distance: 600 }), false))
test('wheelUp needs up delta and overflow', () => {
  assert.equal(wheelUp({ deltaY: -3 }, { scrollHeight: 2000, clientHeight: 800 }), true)
  assert.equal(wheelUp({ deltaY: 3 }, { scrollHeight: 2000, clientHeight: 800 }), false)
  assert.equal(wheelUp({ deltaY: -3 }, { scrollHeight: 800, clientHeight: 800 }), false)
})

const log = { scrollHeight: 2000, clientHeight: 800 }
const code = (scrollTop: number, scrollHeight = 800) => ({ scrollHeight, clientHeight: 200, scrollTop, parentElement: log })
test('wheel up over a code block that cannot scroll vertically still scrolls the log', () => assert.equal(wheelUp({ deltaY: -3, target: code(0, 200) }, log), true))
test('wheel up over a nested scroller with room above is eaten', () => assert.equal(wheelUp({ deltaY: -3, target: code(50) }, log), false))
test('nested scroller at its top hands the wheel to the log', () => assert.equal(wheelUp({ deltaY: -3, target: code(0) }, log), true))
test('horizontal-dominant swipe over a wide table does not un-follow', () => assert.equal(wheelUp({ deltaY: -1, deltaX: 20, target: code(0, 200) }, log), false))
test('touch drag down un-follows, a tap or drag up does not', () => {
  assert.equal(touchUp(100, 160, null, log), true)
  assert.equal(touchUp(100, 102, null, log), false)
  assert.equal(touchUp(100, 40, null, log), false)
  assert.equal(touchUp(100, 160, code(30), log), false)
})
