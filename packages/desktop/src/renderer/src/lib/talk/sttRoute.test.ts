import assert from 'node:assert/strict'
import { test } from 'node:test'
import { liveRetryMs, pickTranscriber } from './sttRoute'

test('defaults to live when it is up', () => {
  assert.equal(pickTranscriber(undefined, true, true), 'live')
  assert.equal(pickTranscriber('live', true, false), 'live')
})
test('falls back to Apple on-device when the live socket is down', () => {
  assert.equal(pickTranscriber('live', false, true), 'apple')
})
test('returns to live on the next turn once it recovers', () => {
  const turns: [boolean, boolean][] = [[false, true], [false, true], [true, true]]
  assert.deepEqual(turns.map(([l, a]) => pickTranscriber('live', l, a)), ['apple', 'apple', 'live'])
})
test('honours an Apple choice, and uses live when Apple is unavailable', () => {
  assert.equal(pickTranscriber('apple', true, true), 'apple')
  assert.equal(pickTranscriber('apple', true, false), 'live')
})
test('null when neither is up (file path)', () => {
  assert.equal(pickTranscriber('live', false, false), null)
  assert.equal(pickTranscriber('apple', false, false), null)
})
test('liveRetryMs backs off and caps', () => {
  assert.deepEqual([0, 1, 2, 10].map(liveRetryMs), [1000, 2000, 4000, 30000])
})
