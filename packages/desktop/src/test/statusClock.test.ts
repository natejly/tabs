import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answeringStartedAt, lastActivityAt, statusClock, turnStartedAt } from '../renderer/src/lib/statusClock'

const S = 1000
const at = (turn: number, last: number, now: number, offline = false) => statusClock({ now, turnStart: turn, lastActivity: last, offline })

test('statusClock: nothing extra for the first 10 s', () => {
  assert.deepEqual(at(0, 0, 9_999), { suffix: '', spoken: '' })
})
test('statusClock: seconds in steps of 5 from 10 s, then whole minutes', () => {
  assert.equal(at(0, 0, 10 * S).suffix, ' · 10s')
  assert.equal(at(0, 0, 14_999).suffix, ' · 10s')
  assert.equal(at(0, 0, 40 * S).suffix, ' · 40s')
  assert.equal(at(0, 59_000, 59_999).suffix, ' · 55s')
  assert.equal(at(0, 119_000, 120 * S).suffix, ' · 2m')
  assert.equal(at(0, 3_850_000, 3_900_000).suffix, ' · 65m')
})
test('statusClock: 60 s without activity says so, based on the last activity not the turn start', () => {
  assert.equal(at(0, 40 * S, 99_999).suffix, ' · 1m')
  assert.equal(at(0, 40 * S, 100 * S).suffix, ' · 1m · No update for 1m')
  assert.equal(at(0, 0, 190 * S).suffix, ' · 3m · No update for 3m')
})
test('statusClock: any activity resets the quiet notice', () => {
  assert.equal(at(0, 0, 100 * S).suffix, ' · 1m · No update for 1m')
  assert.equal(at(0, 95 * S, 100 * S).suffix, ' · 1m')
})
test('statusClock: spoken text changes only when the state does, never per tick', () => {
  assert.equal(at(0, 0, 12 * S).spoken, '')
  assert.equal(at(0, 0, 45 * S).spoken, '')
  assert.equal(at(0, 0, 61 * S).spoken, 'No update for over a minute')
  assert.equal(at(0, 0, 400 * S).spoken, 'No update for over a minute')
})
test('statusClock: offline replaces the status', () => {
  assert.deepEqual(statusClock({ now: 50 * S, turnStart: 0, lastActivity: 0, offline: true }), { replace: 'Waiting for connection', suffix: '', spoken: 'Waiting for connection' })
})
test('statusClock: unknown turn start or a clock ahead of the server shows no clock', () => {
  assert.deepEqual(statusClock({ now: 50 * S, lastActivity: 49 * S }), { suffix: '', spoken: '' })
  assert.deepEqual(statusClock({ now: 1 * S, turnStart: 5 * S, lastActivity: 5 * S }), { suffix: '', spoken: '' })
})

const e = (kind: string, createdAt: number, extra: object = {}) => ({ createdAt, sessionId: 's', body: { kind, ...extra } })
test('turnStartedAt: newest owner message of this session', () => {
  const es = [e('user_message', 1, { initiator: 'user' }), e('assistant_text', 2), e('user_message', 5, { initiator: 'user' }), e('tool_call', 6), { ...e('user_message', 99, { initiator: 'user' }), sessionId: 'other' }]
  assert.equal(turnStartedAt(es, 's'), 5)
  assert.equal(turnStartedAt([e('assistant_text', 2)], 's'), undefined)
})
test('lastActivityAt: newest of the live event time and the turn entries', () => {
  const es = [e('user_message', 5, { initiator: 'user' }), e('tool_call', 8)]
  assert.equal(lastActivityAt(es, 's', undefined), 8)
  assert.equal(lastActivityAt(es, 's', 12), 12)
  assert.equal(lastActivityAt(es, 's', 3), 8)
})

test('answeringStartedAt: the live owner turn only; a wake with no owner message has no start', () => {
  const es = [{ ...e('user_message', 5, { initiator: 'user' }), entryId: 'm1' }, { ...e('user_message', 90, { initiator: 'user' }), entryId: 'm2' }, { ...e('assistant_text', 100), entryId: 'r1' }]
  assert.equal(answeringStartedAt(es, ['m1']), 5)
  assert.equal(answeringStartedAt(es, ['m1', 'm2']), 5) // steered or two live turns: the oldest, so the clock keeps counting the work on screen
  assert.equal(answeringStartedAt(es, []), undefined)
  assert.equal(answeringStartedAt(es, undefined), undefined)
  assert.equal(answeringStartedAt(es, ['gone']), undefined)
})
test('statusClock: quiet cannot exceed the time the line has been on screen (a wake hours after the last entry)', () => {
  const H3 = 3 * 3600 * S
  assert.deepEqual(statusClock({ now: H3, lastActivity: 0, shownAt: H3 - 2 * S }), { suffix: '', spoken: '' })
  assert.equal(statusClock({ now: H3 + 61 * S, lastActivity: 0, shownAt: H3 }).suffix, ' · No update for 1m')
  assert.equal(statusClock({ now: H3 + 61 * S, lastActivity: H3 + 30 * S, shownAt: H3 }).suffix, '')
})
