import { test } from 'node:test'
import assert from 'node:assert/strict'
import { coversMatch } from '../renderer/src/lib/findQuery'

const bar = { x: 100, y: 0, width: 200, height: 40 }
test('find bar dodges a match under it or within 5px, not a far one', () => {
  assert.equal(coversMatch(bar, { x: 150, y: 10, width: 30, height: 10 }), true)
  assert.equal(coversMatch(bar, { x: 303, y: 10, width: 30, height: 10 }), true)
  assert.equal(coversMatch(bar, { x: 306, y: 10, width: 30, height: 10 }), false)
  assert.equal(coversMatch(bar, { x: 150, y: 100, width: 30, height: 10 }), false)
})
