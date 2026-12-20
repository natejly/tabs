import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dragStarted, dropSlot, flipDeltas, shiftSigns, shouldDetach } from '../renderer/src/lib/stripMotion'

test('flipDeltas reports only tabs that moved, and ignores new ones', () => {
  const d = flipDeltas(new Map([['a', 0], ['b', 400], ['c', 800]]), new Map([['a', 0], ['b', 400.4], ['c', 600], ['n', 900]]))
  assert.deepEqual([...d], [['c', 200]])
})

test('drag: 10 px starts it, 15 px above or below the strip detaches', () => {
  assert.equal(dragStarted(0, 0, 6, 6), false); assert.equal(dragStarted(0, 0, 10, 0), true)
  assert.equal(shouldDetach(120, 100, 130), false); assert.equal(shouldDetach(146, 100, 130), true); assert.equal(shouldDetach(84, 100, 130), true)
})

test('dropSlot keeps pinned and unpinned apart; shiftSigns slides the tabs the drop passes', () => {
  const ids = ['p', 'a', 'b', 'c'], pins = new Set(['p'])
  assert.equal(dropSlot(ids, 'c', 'a', false, pins), 1)
  assert.equal(dropSlot(ids, 'c', 'p', false, pins), 1) // an unpinned tab cannot pass a pinned one
  assert.equal(dropSlot(ids, 'p', 'c', true, pins), 0) // nor the other way
  assert.deepEqual([...shiftSigns(ids, 'a', 3)], [['b', -1], ['c', -1]])
  assert.deepEqual([...shiftSigns(ids, 'c', 1)], [['a', 1], ['b', 1]])
  assert.equal(shiftSigns(ids, 'b', 2).size, 0)
})
