import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_SNOOZE_PRESETS, parseSnoozePresets, snoozeAt, snoozeLabel } from './codeSnooze.js'

test('presets: unset or bad is the defaults, a valid list is kept, capped at 8', () => {
  assert.deepEqual(parseSnoozePresets(''), DEFAULT_SNOOZE_PRESETS)
  assert.deepEqual(parseSnoozePresets('nope'), DEFAULT_SNOOZE_PRESETS)
  assert.deepEqual(parseSnoozePresets('[]'), [])
  assert.deepEqual(parseSnoozePresets('["in:30","x","in:30"]'), ['in:30'])
  assert.equal(parseSnoozePresets(JSON.stringify(Array.from({ length: 12 }, (_, i) => `in:${i + 1}`))).length, 8)
})

test('labels and times', () => {
  assert.equal(snoozeLabel('in:60'), '1 hour')
  assert.equal(snoozeLabel('in:90'), '90 minutes')
  assert.equal(snoozeLabel('at:1:09:00'), 'Monday 09:00')
  const now = new Date(2026, 11, 16, 10, 0).getTime() // a Wednesday
  assert.equal(snoozeAt('in:60', now), now + 3_600_000)
  assert.equal(snoozeAt('at:today:09:00', now), undefined)
  assert.equal(new Date(snoozeAt('at:today:18:00', now)!).getHours(), 18)
  assert.equal(new Date(snoozeAt('at:tomorrow:09:00', now)!).getDate(), 17)
  const mon = new Date(snoozeAt('at:1:09:00', now)!)
  assert.equal(mon.getDay(), 1); assert.equal(mon.getDate(), 21)
})
