import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barTone, windowTitle } from '../renderer/src/lib/planBars'
import { claudePlanWindows } from '../renderer/src/plugins/claude-plan/state'

test('bar colour: green below 70, amber from 70, red from 90', () => {
  assert.deepEqual([0, 37, 69.9, 70, 89, 90, 100].map(barTone), ['ok', 'ok', 'ok', 'warn', 'warn', 'bad', 'bad'])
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
