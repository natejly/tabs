import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shouldExpand } from '../renderer/src/plugins/meetings/lib/expand'
import { nearestSegment, parseMeetingLink } from '../renderer/src/plugins/meetings/lib/text'

test('parseMeetingLink', () => {
  assert.deepEqual(parseMeetingLink('meeting:abc-1?t=125000'), { id: 'abc-1', t: 125000 })
  assert.deepEqual(parseMeetingLink('meeting:abc'), { id: 'abc', t: 0 })
  assert.equal(parseMeetingLink('https://x.com'), null)
  assert.equal(parseMeetingLink(undefined), null)
})

test('nearestSegment', () => {
  const s = [{ t0: 0 }, { t0: 30_000 }, { t0: 60_000 }]
  assert.equal(nearestSegment(s, 41_000), s[1])
  assert.equal(nearestSegment(s, 99_000), s[2])
  assert.equal(nearestSegment([], 5), null)
})

test('shouldExpand', () => {
  const base = { lastNotes: 'a', notes: 'a', lastCount: 2, count: 2, inFlight: false, lastAt: 0, now: 60_000 }
  assert.equal(shouldExpand(base), false) // nothing changed
  assert.equal(shouldExpand({ ...base, count: 3 }), true)
  assert.equal(shouldExpand({ ...base, notes: 'b', inFlight: true }), false)
  assert.equal(shouldExpand({ ...base, notes: 'b', now: 10_000 }), false) // too soon
})
