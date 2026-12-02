import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseRateLimits, windowLabel } from './usage.js'

// Shape captured from `codex app-server` account/rateLimits/read (codex-cli 0.172.0), ids and credits stripped.
const REAL = { limitId: 'codex', limitName: null, primary: { usedPercent: 14, windowDurationMins: 300, resetsAt: 1796152941 }, secondary: { usedPercent: 9, windowDurationMins: 10080, resetsAt: 1796338291 }, credits: { hasCredits: false, unlimited: false, balance: '0' }, planType: 'plus', rateLimitReachedType: null }

test('real rate-limit snapshot -> 5-hour and Weekly windows, reset in ms', () => {
  assert.deepEqual(parseRateLimits(REAL), [
    { kind: 'primary', label: '5-hour', percent: 14, resetsAt: 1796152941000 },
    { kind: 'secondary', label: 'Weekly', percent: 9, resetsAt: 1796338291000 },
  ])
})
test('labels follow the real window length', () => {
  assert.equal(windowLabel(300), '5-hour')
  assert.equal(windowLabel(10080), 'Weekly')
  assert.equal(windowLabel(1440), '1-day')
  assert.equal(windowLabel(43200), '30-day')
  assert.equal(windowLabel(45), '45-minute')
  assert.equal(windowLabel(null, 'Usage'), 'Usage')
})
test('malformed or missing windows are skipped; percent is clamped', () => {
  assert.deepEqual(parseRateLimits(null), [])
  assert.deepEqual(parseRateLimits({ primary: { usedPercent: 'x' }, secondary: null }), [])
  assert.deepEqual(parseRateLimits({ primary: { usedPercent: 130, windowDurationMins: 300, resetsAt: null } }), [{ kind: 'primary', label: '5-hour', percent: 100 }])
})
