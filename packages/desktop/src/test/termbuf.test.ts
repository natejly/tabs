import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TERM_CHUNK, TERM_QUEUE, singleFlight, takeChunk } from '../renderer/src/plugins/coding/termbuf'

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

test('an overlapping poll is skipped, so a slow server never makes the same scrollback page land twice', async () => {
  let calls = 0
  const gate: { open(): void } = { open: () => {} }
  const pull = singleFlight(async () => { calls++; await new Promise<void>((r) => { gate.open = r }) })
  const a = pull(), b = pull(), c = pull()
  assert.equal(calls, 1)
  gate.open()
  await Promise.all([a, b, c])
  const d = pull() // free again once the first finished, even if it threw
  assert.equal(calls, 2)
  gate.open()
  await d
  const bad = singleFlight(async () => { calls++; throw new Error('x') })
  await bad().catch(() => {})
  await bad().catch(() => {})
  assert.equal(calls, 4)
})
