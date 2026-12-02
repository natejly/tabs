import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipLong } from '../renderer/src/lib/clipLong'

test('a short message is shown whole; a very long one is clipped', () => {
  assert.equal(clipLong('hello'), undefined)
  assert.equal(clipLong('a\n'.repeat(15) + 'a'), undefined)
  assert.equal(clipLong('x'.repeat(1500)), undefined)
  assert.equal(clipLong('x'.repeat(61_000))?.length, 1501)
  assert.equal(clipLong('a\n'.repeat(40))?.split('\n').length, 16)
})
