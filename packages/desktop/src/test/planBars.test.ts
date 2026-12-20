import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barTone, paceText, resetText, windowTitle } from '../renderer/src/lib/planBars'
import { claudePlanWindows, claudeUsageBars } from '../renderer/src/plugins/claude-plan/state'

test('bar colour: normal below 75, warning from 75, danger from 90', () => {
  assert.deepEqual([0, 37, 74.9, 75, 89, 90, 100].map(barTone), ['ok', 'ok', 'ok', 'warn', 'warn', 'bad', 'bad'])
})
test('hover text names the window, exact percent and reset', () => {
  const noon = new Date(2026, 0, 5, 12, 0).getTime()
  assert.match(windowTitle({ kind: 'primary', label: '5-hour', percent: 37, resetsAt: new Date(2026, 0, 5, 15, 0).getTime() }, noon), /^5-hour: 37% used, resets 3:00\s?PM$/)
  assert.equal(windowTitle({ kind: 'x', percent: 250 }), 'x: 100% used')
})
test('claude windows: signed in only, labelled, percent-less ones dropped', () => {
  const base = { enabled: true, prewarm: false }
  const w = [{ kind: 'five_hour', status: 'allowed', percent: 37 }, { kind: 'seven_day', status: 'allowed' }]
  assert.deepEqual(claudePlanWindows({ ...base, state: 'signed_in', windows: w }), [{ kind: 'five_hour', label: '5-hour', percent: 37 }])
  assert.deepEqual(claudePlanWindows({ ...base, state: 'expired', windows: w }), [])
})

test('resetText: time today, weekday and time on another day', () => {
  const noon = new Date(2026, 0, 5, 12, 0).getTime()
  assert.match(resetText(new Date(2026, 0, 5, 15, 40).getTime(), noon), /^Resets 3:40\s?PM$/)
  assert.match(resetText(new Date(2026, 0, 11, 5, 0).getTime(), noon), /^Resets Sun,? 5:00\s?AM$/)
})

test('usage bars: session, weekly, then per model; real numbers only', () => {
  const base = { enabled: true, prewarm: false } as const
  const w = [{ kind: 'seven_day', status: 'allowed', percent: 80, resetsAt: 5 }, { kind: 'model_scoped_0', status: 'allowed', percent: 12, label: 'Weekly Opus' }, { kind: 'five_hour', status: 'allowed', percent: 30 }, { kind: 'extra_usage', status: 'allowed', percent: 1 }, { kind: 'seven_day_sonnet', status: 'allowed' }]
  assert.deepEqual(claudeUsageBars({ ...base, state: 'signed_in', windows: w }).map((b) => [b.label, b.percent]), [['Current session', 30], ['Weekly (all models)', 80], ['Weekly Opus', 12]])
  assert.deepEqual(claudeUsageBars({ ...base, state: 'signed_out', windows: w }), [])
})
test('usage bars: no plan numbers falls back to the session notice, indeterminate unless it has a utilization', () => {
  const none = { enabled: true, prewarm: false, state: 'signed_in' } as const
  assert.deepEqual(claudeUsageBars(none, { status: 'allowed_warning', kind: 'seven_day', resetsAt: 9 }), [{ kind: 'seven_day', label: 'Weekly (all models)', note: 'Near limit', resetsAt: 9 }])
  assert.deepEqual(claudeUsageBars(none, { status: 'rejected', kind: 'five_hour' }), [{ kind: 'five_hour', label: 'Current session', note: 'Limit reached' }])
  assert.equal(claudeUsageBars(none, { status: 'allowed_warning', kind: 'seven_day', utilization: 0.8 })[0]!.percent, 80)
  assert.deepEqual(claudeUsageBars(none, { status: 'allowed' }), [])
  assert.deepEqual(claudeUsageBars(null), [])
})

test('pace: compares used share with an even burn over the window', () => {
  const now = Date.parse('2026-01-05T12:00:00Z'), reset = now + 2.5 * 3_600_000 // halfway through a 5-hour window
  assert.equal(paceText({ kind: 'five_hour', percent: 50, resetsAt: reset }, now), 'On pace')
  assert.equal(paceText({ kind: 'five_hour', percent: 80, resetsAt: reset }, now), '30 points ahead of an even pace')
  assert.equal(paceText({ kind: 'five_hour', percent: 20, resetsAt: reset }, now), '30 points under an even pace')
  assert.equal(paceText({ kind: 'mystery', percent: 20, resetsAt: reset }, now), '')
})
