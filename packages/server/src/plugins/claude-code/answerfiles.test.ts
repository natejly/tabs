import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { answerFileIds } from './answerfiles.js'

describe('answerFileIds', () => {
  it('reads each question\'s file ids and ignores bad JSON', () => {
    assert.deepEqual(answerFileIds(JSON.stringify({ q1: { options: ['o1'], files: ['a', 'a', 'b'] }, q2: { other: 'x' } })), { q1: ['a', 'b'] })
    assert.deepEqual(answerFileIds('nope'), {})
  })
  it('takes any number of files across one set of answers', () => {
    const files = Array.from({ length: 101 }, (_, i) => String(i))
    assert.equal(answerFileIds(JSON.stringify({ q1: { other: 'x', files } })).q1!.length, 101)
  })
})
