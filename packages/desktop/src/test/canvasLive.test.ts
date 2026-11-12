import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clockText, refreshing, statusLine } from '../renderer/src/lib/canvasLive'

const UTC = 'UTC'
const at = (h: number, m = 0, d = 12) => Date.UTC(2026, 10, d, h, m)

test('linked canvas: updated and next time', () => {
  assert.equal(statusLine({ updatedAt: at(9), linked: true, nextRunAt: at(10), now: at(9, 30), timeZone: UTC }), 'Updated 9:00 AM · next 10:00 AM')
})
test('unlinked canvas: updated only', () => {
  assert.equal(statusLine({ updatedAt: at(9), linked: false, nextRunAt: at(10), now: at(9, 30), timeZone: UTC }), 'Updated 9:00 AM')
})
test('another day gets a weekday, paused and no-next cases', () => {
  assert.equal(clockText(at(8, 5, 13), at(9), UTC), 'Fri 8:05 AM')
  assert.equal(statusLine({ updatedAt: at(9), linked: true, nextRunAt: at(8, 0, 13), now: at(9, 30), timeZone: UTC }), 'Updated 9:00 AM · next Fri 8:00 AM')
  assert.equal(statusLine({ updatedAt: at(9), linked: true, paused: true, nextRunAt: null, now: at(9, 30), timeZone: UTC }), 'Updated 9:00 AM · paused')
  assert.equal(statusLine({ linked: false, now: at(9), timeZone: UTC }), 'Not updated yet')
})
test('refreshing: run started after its last result and is under 30 min old', () => {
  const r = { state: 'active' as const, lastRunAt: at(9), lastResult: { at: at(8), outcome: 'quiet' as const } }
  assert.equal(refreshing(r, at(9, 5)), true)
  assert.equal(refreshing({ ...r, lastResult: { at: at(9, 2), outcome: 'quiet' } }, at(9, 5)), false)
  assert.equal(refreshing(r, at(10)), false)
  assert.equal(refreshing({ ...r, state: 'paused' }, at(9, 5)), false)
  assert.equal(refreshing(undefined, at(9)), false)
})
