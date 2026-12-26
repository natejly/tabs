import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SNOOZE_FOREVER } from '@boathouse/protocol'
import { autoSettleDue, wake } from './lifestate.js'
import { refuseArchived, reactivate } from './store.js'

const DAY = 86_400_000
const now = 100 * DAY
const idle = { createdAt: now - 10 * DAY, endedAt: now - 8 * DAY, phase: 'ready' as const }
const rules = { days: 7, onMerge: true, keepPrs: false }

test('auto-settle: idle days, merged PR, and what blocks it', () => {
  assert.equal(autoSettleDue(idle, rules, now), true)
  assert.equal(autoSettleDue({ ...idle, endedAt: now - DAY }, rules, now), false)
  assert.equal(autoSettleDue(idle, { ...rules, days: 0 }, now), false)
  assert.equal(autoSettleDue({ ...idle, endedAt: now - DAY, result: { pr: { state: 'merged' } } as never }, rules, now), true)
  assert.equal(autoSettleDue({ ...idle, result: { pr: { state: 'open' } } as never }, { ...rules, keepPrs: true }, now), false)
  assert.equal(autoSettleDue({ ...idle, autoSettle: 'never' }, rules, now), false)
  assert.equal(autoSettleDue({ ...idle, linkedPrs: [{ url: 'u', watch: true }] }, rules, now), false, 'a watched pull request holds it')
  assert.equal(autoSettleDue({ ...idle, linkedPrs: [{ url: 'u' }] }, rules, now), true)
  assert.equal(autoSettleDue({ ...idle, phase: 'needs_you' }, rules, now), false)
  assert.equal(autoSettleDue({ ...idle, live: true }, rules, now), false)
  assert.equal(autoSettleDue({ ...idle, snoozedUntil: SNOOZE_FOREVER }, rules, now), false)
})

test('wake sets the Woke flag and unread; archived refuses messages; a message reactivates', () => {
  const s: { snoozedUntil?: number; wokeAt?: number; unreadAt?: number; settledAt?: number } = { snoozedUntil: now + DAY }
  assert.equal(wake(s as never), true)
  assert.ok(s.wokeAt && s.unreadAt && !s.snoozedUntil)
  assert.throws(() => refuseArchived({ archivedAt: 1 }), /archived/)
  refuseArchived({})
  const t = { settledAt: 5, snoozedUntil: 9 }
  reactivate(t)
  assert.deepEqual(t, {})
})
