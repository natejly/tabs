import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify, deadlineIn, parseWhen, type Signal } from './rules.js'

const TZ = 'UTC'
const NOW = Date.parse('2026-10-21T12:00:00Z')
const HOUR = 3_600_000
const mail = (o: Partial<Signal> = {}): Signal => ({ source: 'gmail', key: 'm1', title: 'Hello', text: '', from: 'Sam', at: NOW - HOUR, threadId: 't1', ...o })
const ev = (key: string, title: string, startH: number, endH: number, o: Partial<Signal> = {}): Signal =>
  ({ source: 'calendar', key, title, text: title, at: NOW, start: NOW + startH * HOUR, end: NOW + endH * HOUR, ...o })

test('parseWhen reads iso, month names, slashes, relative days and times', () => {
  assert.equal(parseWhen('on 2026-10-30', NOW, TZ), Date.parse('2026-10-30T23:59:00Z'))
  assert.equal(parseWhen('Oct 30 at 5pm', NOW, TZ), Date.parse('2026-10-30T17:00:00Z'))
  assert.equal(parseWhen('10/30/2026 09:15', NOW, TZ), Date.parse('2026-10-30T09:15:00Z'))
  assert.equal(parseWhen('tomorrow 6:30 pm', NOW, TZ), Date.parse('2026-10-22T18:30:00Z'))
  assert.equal(parseWhen('by Friday', NOW, TZ), Date.parse('2026-10-23T23:59:00Z'))
  assert.equal(parseWhen('soon', NOW, TZ), undefined)
})

test('deadline phrase with a future date inside 14 days is a deadline', () => {
  const [c] = classify([mail({ from: 'Hotel', title: 'Your stay', text: 'Free cancellation until Oct 25 at 6pm.' })], NOW, TZ)
  assert.equal(c!.kind, 'deadline')
  assert.equal(c!.deadline, Date.parse('2026-10-25T18:00:00Z'))
  assert.equal(deadlineIn('cancel by 2026-11-01', NOW, TZ), Date.parse('2026-11-01T23:59:00Z'))
})

test('an unanswered ask is a waiting party', () => {
  const [c] = classify([mail({ from: 'Recruiter', title: 'References', text: 'Could you send your references when you can?' })], NOW, TZ)
  assert.equal(c!.kind, 'waiting')
  assert.equal(c!.waitingOn, 'Recruiter')
  assert.equal(c!.threadId, 't1')
})

test('negatives: newsletter, no date, past date, far date, answered thread', () => {
  const all: Signal[] = [
    mail({ key: 'a', from: 'Shop', text: 'Could you check our sale? Deadline Oct 25', bulk: true }),
    mail({ key: 'b', from: 'noreply@x.co', text: 'Please confirm. Expires Oct 25' }),
    mail({ key: 'c', text: 'Lovely weather, talk soon.' }),
    mail({ key: 'd', text: 'Offer expires Oct 1' }),
    mail({ key: 'e', text: 'Deadline Dec 25' }),
    mail({ key: 'f', text: 'Could you send it? Deadline Oct 25', lastFromMe: true }),
    { source: 'gtasks', key: 'g', title: 'Far task', text: '', at: NOW, due: NOW + 9 * 24 * HOUR },
  ]
  assert.deepEqual(classify(all, NOW, TZ), [])
})

test('overlapping accepted events conflict; a declined one does not; back-to-back does not', () => {
  const [c] = classify([ev('a', 'Standup', 1, 2), ev('b', 'Dentist', 1.5, 3)], NOW, TZ)
  assert.equal(c!.kind, 'conflict')
  assert.equal(c!.deadline, NOW + HOUR)
  assert.deepEqual(classify([ev('a', 'Standup', 1, 2), ev('b', 'Dentist', 1.5, 3, { declined: true })], NOW, TZ), [])
  assert.deepEqual(classify([ev('a', 'Standup', 1, 2), ev('b', 'Dentist', 2, 3)], NOW, TZ), [])
})

test('a booking with no confirmation email is flagged; a confirmation clears it; no mail read means no flag', () => {
  const flight = ev('f', 'Flight to Lisbon', 48, 52)
  assert.equal(classify([flight, mail({ text: 'Lunch?', from: 'Sam' })], NOW, TZ)[0]?.kind, 'confirm')
  assert.deepEqual(classify([flight, mail({ title: 'Booking confirmed: Lisbon', text: 'Your trip', bulk: true })], NOW, TZ), [])
  assert.deepEqual(classify([flight], NOW, TZ), [])
})

test('an open task due within 3 days is a deadline; a farther one is not', () => {
  const t = (key: string, d: number): Signal => ({ source: 'gtasks', key, title: key, text: '', at: NOW, due: NOW + d * 24 * HOUR })
  assert.deepEqual(classify([t('soon', 2), t('later', 5)], NOW, TZ).map((c) => c.key), ['soon'])
})
