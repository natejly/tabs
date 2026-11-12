import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CALL_VIEW, callClock, callStage, ringScale } from './callView'

test('muted and ended win over the phase', () => {
  assert.equal(callStage('speaking', true, false), 'muted')
  assert.equal(callStage('speaking', true, true), 'ended')
  assert.equal(callStage('thinking', false, false), 'thinking')
})

test('each stage maps to the mockup mood and affordances', () => {
  assert.deepEqual([CALL_VIEW.listening.mood, CALL_VIEW.listening.ring, CALL_VIEW.listening.dots], ['thinking', true, false])
  assert.deepEqual([CALL_VIEW.thinking.mood, CALL_VIEW.thinking.dots, CALL_VIEW.thinking.ring], ['thinking', true, false])
  assert.deepEqual([CALL_VIEW.speaking.mood, CALL_VIEW.speaking.talk], ['happy', true])
  assert.equal(CALL_VIEW.muted.mood, 'sleepy')
  assert.equal(CALL_VIEW.ended.mood, 'done')
  assert.ok(Object.values(CALL_VIEW).every((v) => v.talk === (v === CALL_VIEW.speaking)))
})

test('clock and ring', () => {
  assert.equal(callClock(247_000), '4:07')
  assert.equal(callClock(-5), '0:00')
  assert.equal(ringScale(0, false), 1)
  assert.ok(ringScale(0.1, false) > 1.09 && ringScale(5, false) === 1.12)
  assert.equal(ringScale(0.3, true), 1)
})
