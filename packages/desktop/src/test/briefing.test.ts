import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MORNING_OFF, morningValue, withMorningChoice } from '../renderer/src/lib/briefing'

const cfg = (enabled: boolean) => ({ agentId: 'a', morning: { enabled, time: '07:00', notify: true } })

test('time change while on leaves enabled alone', () => assert.deepEqual(withMorningChoice(cfg(true), '08:15').morning, { enabled: true, time: '08:15', notify: true }))
test('time pick while off turns it on explicitly', () => assert.deepEqual(withMorningChoice(cfg(false), '08:15').morning, { enabled: true, time: '08:15', notify: true }))
test('Off turns it off and keeps the time', () => {
  assert.deepEqual(withMorningChoice(cfg(true), MORNING_OFF).morning, { enabled: false, time: '07:00', notify: true })
  assert.equal(morningValue(cfg(false).morning), MORNING_OFF)
  assert.equal(morningValue(cfg(true).morning), '07:00')
})
