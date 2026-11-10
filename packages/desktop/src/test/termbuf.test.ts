import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TERM_CHUNK, TERM_QUEUE, takeChunk } from '../renderer/src/plugins/coding/termbuf'

test('large terminal output is written a frame at a time and the queue is capped', () => {
  const big = 'a'.repeat(TERM_QUEUE + TERM_CHUNK)
  const first = takeChunk(big, false)
  assert.equal(first.reset, true)
  assert.equal(first.chunk.length, TERM_CHUNK)
  assert.equal(first.chunk.length + first.rest.length, TERM_QUEUE)
  const small = takeChunk('hi\n', false)
  assert.equal(small.chunk, 'hi\n')
  assert.equal(small.rest, '')
  assert.equal(small.reset, false)
})
