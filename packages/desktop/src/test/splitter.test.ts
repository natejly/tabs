import assert from 'node:assert/strict'
import { test } from 'node:test'
import { savedSize, snapSize } from '../renderer/src/components/Splitter'

test('below the snap point collapses to min', () => { assert.equal(snapSize(149, 72, 150), 72); assert.equal(snapSize(80, 72, 150), 72) })
test('at or above the snap point is kept', () => { assert.equal(snapSize(150, 72, 150), 150); assert.equal(snapSize(300, 72, 150), 300) })
test('snapAt 0 never snaps', () => assert.equal(snapSize(73, 72, 0), 73))
test('savedSize rejects corrupt and collapsed values when restoring a wide pane', () => {
  assert.equal(savedSize('240', 264, 150), 240)
  for (const value of [null, '', '72', '-1', 'nope', 'Infinity']) assert.equal(savedSize(value, 264, 150), 264)
})
