import assert from 'node:assert/strict'
import { test } from 'node:test'
import { suffixOf } from '../renderer/src/lib/addrSuggest'

test('suffixOf: only a real extension of what was typed, case kept as typed', () => {
  assert.equal(suffixOf('gith', 'github.com'), 'ub.com')
  assert.equal(suffixOf('GITH', 'github.com'), 'ub.com')
  assert.equal(suffixOf('github.com', 'github.com'), '')
  assert.equal(suffixOf('x', 'github.com'), '')
  assert.equal(suffixOf('x', undefined), '')
})
