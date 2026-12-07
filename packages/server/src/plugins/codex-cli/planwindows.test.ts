import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forgetAccountLimits, latestLimits, noteLimits, parseRateLimits, resetAtOf, windowLabel } from './usage.js'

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

// codex-cli 0.173.0: the whole reply (ids, credits and reset credits stripped). The snapshot sits under `rateLimits`, with a by-id copy beside it.
const SNAP173 = { limitId: 'codex', limitName: null, normalModelSlug: null, primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1796338469 }, secondary: { usedPercent: 16, windowDurationMins: 10080, resetsAt: 1796925269 }, credits: { hasCredits: false, unlimited: false, balance: '0' }, individualLimit: null, spendControlReached: false, planType: 'plus', rateLimitReachedType: 'rate_limit_reached' }
const REPLY173 = { ordinaryUsageAllowed: false, rateLimits: SNAP173, rateLimitsByLimitId: { codex: SNAP173 } }
const WANT173 = [{ kind: 'primary', label: '5-hour', percent: 100, resetsAt: 1796338469000 }, { kind: 'secondary', label: 'Weekly', percent: 16, resetsAt: 1796925269000 }]

test('0.173 read reply parses whole, from the reply or from the snapshot', () => {
  assert.deepEqual(parseRateLimits(REPLY173), WANT173)
  assert.deepEqual(parseRateLimits(SNAP173), WANT173)
  assert.deepEqual(parseRateLimits({ rateLimitsByLimitId: { codex: SNAP173 } }), WANT173)
})
test('snake_case snapshots (rollout files, older builds) parse too, including a relative reset', () => {
  const snake = { rate_limits: { primary: { used_percent: 42.5, window_minutes: 300, resets_at: 1796338469 }, secondary: { used_percent: 7, window_minutes: 10080, resets_in_seconds: 3600 } } }
  assert.deepEqual(parseRateLimits(snake, 1_000_000_000_000), [
    { kind: 'primary', label: '5-hour', percent: 42.5, resetsAt: 1796338469000 },
    { kind: 'secondary', label: 'Weekly', percent: 7, resetsAt: (1_000_000_000 + 3600) * 1000 },
  ])
})
test('an account/rateLimits/updated notification becomes the newest account snapshot', () => {
  forgetAccountLimits()
  assert.equal(latestLimits(), undefined)
  noteLimits('s1', { rateLimits: SNAP173 }, 5000)
  assert.deepEqual(latestLimits(), { at: 5000, windows: WANT173 })
  assert.equal(resetAtOf('s1'), 1796338469000) // the 5-hour window is used up: its reset is when use resumes
  noteLimits('s2', { rateLimits: { ...SNAP173, primary: { ...SNAP173.primary, usedPercent: 3 } } }, 6000)
  assert.equal(latestLimits()?.windows[0]?.percent, 3)
  forgetAccountLimits()
})
