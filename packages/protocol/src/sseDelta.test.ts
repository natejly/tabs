import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from './index.js'
import { applyEntryDelta, diffEntry } from './sseDelta.js'

const e = (updatedSeq: number, body: Record<string, unknown>, over: Partial<Entry> = {}): Entry =>
  ({ seq: 5, updatedSeq, entryId: 'e1', agentId: 'a1', sessionId: 's1', createdAt: 1, body: { kind: 'assistant_text', streaming: true, text: '', ...body }, ...over }) as Entry

test('append delta round-trips to the exact next entry', () => {
  const a = e(10, { text: 'Hello' }), b = e(11, { text: 'Hello, world' })
  const d = diffEntry(a, b)!
  assert.deepEqual(d, { entryId: 'e1', agentId: 'a1', base: 10, updatedSeq: 11, field: 'text', from: 5, append: ', world' })
  assert.deepEqual(applyEntryDelta(a, d), b)
})

test('anything but a pure append is a full frame', () => {
  const a = e(10, { text: 'Hello' })
  assert.equal(diffEntry(a, e(11, { text: 'Jello there' })), null) // rewrite
  assert.equal(diffEntry(a, e(11, { text: 'Hello!', streaming: false })), null) // other field changed
  assert.equal(diffEntry(a, e(11, { text: 'Hello', extra: 1 })), null) // shape change
  assert.equal(diffEntry(a, e(11, { text: 'Hello' })), null) // nothing grew
  assert.equal(diffEntry(a, e(10, { text: 'Hello!' })), null) // not newer
  assert.equal(diffEntry(a, e(11, { text: 'Hello!' }, { createdAt: 2 })), null)
  assert.equal(diffEntry(e(1, { text: 'a', summary: 'x' }), e(2, { text: 'ab', summary: 'xy' })), null) // two fields
})

test('base mismatch applies nothing', () => {
  const a = e(10, { text: 'Hello' }), d = diffEntry(a, e(11, { text: 'Hello!' }))!
  assert.equal(applyEntryDelta(undefined, d), null)
  assert.equal(applyEntryDelta(e(9, { text: 'Hello' }), d), null)
  assert.equal(applyEntryDelta(e(10, { text: 'Hel' }), d), null)
})
