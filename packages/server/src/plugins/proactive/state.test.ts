import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candidate } from './rules.js'
import { CAP, expired, fingerprint, prioritize, shouldSurface, transition, type Nudge } from './state.js'

const NOW = 1_000_000_000_000
const HOUR = 3_600_000
const cand = (o: Partial<Candidate> = {}): Candidate => ({ key: 'k', kind: 'waiting', source: 'gmail', title: 't', why: 'w', next: 'n', at: 100, waitingOn: 'Sam', ...o })
const rec = (o: Partial<Nudge> = {}): Nudge => ({ id: 'nudge:k', agentId: 'a', kind: 'waiting', source: 'gmail', title: 't', why: 'w', next: 'n', at: 100, fp: fingerprint(cand()), status: 'open', near: false, firstSeenAt: 1, surfacedAt: 1, updatedAt: 1, ...o })

test('shouldSurface: new, muted, handled, dismissed, open', () => {
  assert.equal(shouldSurface(undefined, cand(), NOW), 'surface')
  assert.equal(shouldSurface(rec({ status: 'muted' }), cand({ at: 999 }), NOW), 'skip')
  assert.equal(shouldSurface(rec({ status: 'handled' }), cand(), NOW), 'skip')
  assert.equal(shouldSurface(rec({ status: 'handled' }), cand({ at: 200 }), NOW), 'surface')
  assert.equal(shouldSurface(rec({ status: 'dismissed' }), cand(), NOW), 'skip')
  assert.equal(shouldSurface(rec({ status: 'dismissed' }), cand({ at: 200 }), NOW), 'surface')
  const d = cand({ deadline: NOW + 5 * HOUR })
  assert.equal(shouldSurface(rec({ status: 'dismissed', fp: fingerprint(d), near: false }), d, NOW), 'surface')
  assert.equal(shouldSurface(rec({ status: 'dismissed', fp: fingerprint(d), near: true }), d, NOW), 'skip')
  assert.equal(shouldSurface(rec(), cand(), NOW), 'quiet')
  assert.equal(shouldSurface(rec(), cand({ at: 300 }), NOW), 'surface')
  assert.equal(shouldSurface(rec({ fp: fingerprint(d) }), d, NOW), 'surface')
  assert.equal(shouldSurface(rec({ fp: fingerprint(d), near: true }), d, NOW), 'quiet')
})

test('transition maps done, dismiss, mute and records closeness', () => {
  const r = rec({ deadline: NOW + 2 * HOUR })
  assert.equal(transition(r, 'done', NOW).status, 'handled')
  assert.equal(transition(r, 'dismiss', NOW).status, 'dismissed')
  assert.equal(transition(r, 'dismiss', NOW).near, true)
  assert.equal(transition(r, 'mute', NOW).status, 'muted')
  assert.equal(transition(rec(), 'mute', NOW).near, false)
})

test('expired only after a day past the deadline', () => {
  assert.equal(expired(rec({ deadline: NOW - 2 * HOUR }), NOW), false)
  assert.equal(expired(rec({ deadline: NOW - 25 * HOUR }), NOW), true)
  assert.equal(expired(rec(), NOW), false)
})

test('prioritize: deadline first, then waiting party, then oldest; capped at 5', () => {
  const a = cand({ key: 'a', deadline: NOW + 3 * HOUR })
  const b = cand({ key: 'b', deadline: NOW + HOUR })
  const c = cand({ key: 'c', at: 50 })
  const { waitingOn: _, ...noWait } = cand({ key: 'd', at: 10 })
  assert.deepEqual(prioritize([c, a, b]).map((x) => x.key), ['b', 'a', 'c'])
  assert.deepEqual(prioritize([{ ...noWait, key: 'd' } as Candidate, c]).map((x) => x.key), ['c', 'd'])
  assert.equal(prioritize(Array.from({ length: 9 }, (_, i) => cand({ key: `k${i}`, at: i }))).length, CAP)
})
