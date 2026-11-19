import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextFollow, wheelUp } from '../renderer/src/lib/followScroll'

const f = (o: Partial<Parameters<typeof nextFollow>[0]>) => nextFollow({ following: true, prevTop: 1000, top: 1000, distance: 0, ...o })

test('streaming pin to the bottom keeps following', () => assert.equal(f({ prevTop: 900, top: 1000, distance: 0 }), true))
test('content shrink clamping to the bottom keeps following', () => assert.equal(f({ prevTop: 1000, top: 960, distance: 0 }), true))
test('small scroll up inside the slack un-follows', () => assert.equal(f({ top: 960, distance: 40 }), false))
test('wheel intent un-follows before any scroll event', () => assert.equal(f({ upIntent: true }), false))
test('growth with no scroll movement stays unfollowed', () => assert.equal(f({ following: false, top: 500, prevTop: 500, distance: 600 }), false))
test('stationary event inside slack does not re-follow', () => assert.equal(f({ following: false, top: 960, prevTop: 960, distance: 40 }), false))
test('scrolling back down to the bottom re-follows', () => assert.equal(f({ following: false, prevTop: 900, top: 1000, distance: 0 }), true))
test('scrolling down into the slack re-follows', () => assert.equal(f({ following: false, prevTop: 700, top: 940, distance: 60 }), true))
test('scrolling down but still far stays unfollowed', () => assert.equal(f({ following: false, prevTop: 300, top: 400, distance: 600 }), false))
test('wheelUp needs up delta and overflow', () => {
  assert.equal(wheelUp({ deltaY: -3 }, { scrollHeight: 2000, clientHeight: 800 }), true)
  assert.equal(wheelUp({ deltaY: 3 }, { scrollHeight: 2000, clientHeight: 800 }), false)
  assert.equal(wheelUp({ deltaY: -3 }, { scrollHeight: 800, clientHeight: 800 }), false)
})
