import assert from 'node:assert/strict'
import test from 'node:test'
import { outClamp, outKey, outMax } from '../renderer/src/plugins/claude-code/tab/outputSize'

test('the output goes from 16px to 640px, 60% of the window, or the end of what there is', () => {
  assert.equal(outMax(2000, 5000), 640)
  assert.equal(outMax(801, 5000), 480)
  assert.equal(outMax(2000, 410.2), 411)
  assert.equal(outMax(10, 5000), 16, 'never under the smallest')
  assert.equal(outClamp(3, 640), 16); assert.equal(outClamp(900, 640), 640); assert.equal(outClamp(300.4, 640), 300)
})

test('the handle\u2019s keys: arrows move 16px, Home and End go to the limits, Enter is the default size, any other key is not its own', () => {
  assert.equal(outKey('ArrowDown', 384, 640), 400); assert.equal(outKey('ArrowUp', 384, 640), 368)
  assert.equal(outKey('ArrowDown', 636, 640), 640); assert.equal(outKey('ArrowUp', 20, 640), 16)
  assert.equal(outKey('Home', 384, 640), 16); assert.equal(outKey('End', 384, 640), 640)
  assert.equal(outKey('Enter', 384, 640), null)
  assert.equal(outKey('a', 384, 640), undefined); assert.equal(outKey('Tab', 384, 640), undefined)
})
