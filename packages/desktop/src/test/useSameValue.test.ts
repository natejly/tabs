import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sameValue } from '../renderer/src/lib/useSameValue'

test('a re-read that changed nothing keeps the object; a change takes the new one', () => {
  const a = sameValue(undefined, { n: 1 })
  assert.equal(sameValue(a, { n: 1 }).v, a.v)
  const b = sameValue(a, { n: 2 })
  assert.deepEqual(b.v, { n: 2 })
  assert.equal(sameValue(sameValue(b, undefined), { n: 2 }).v?.n, 2)
})
