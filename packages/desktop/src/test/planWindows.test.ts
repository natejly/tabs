import assert from 'node:assert/strict'
import { test } from 'node:test'
import { modelListLine, windowLines } from '../renderer/src/plugins/claude-plan/state'
import { dateClock } from '../renderer/src/lib/timeFormat'

const base = { state: 'signed_in', enabled: true, prewarm: false } as const

test('each reported window shows its exact percent and reset; none are invented', () => {
  const fmt = (ms: number) => `T${ms}`
  assert.deepEqual(windowLines({ ...base }), [])
  assert.deepEqual(
    windowLines({ ...base, windows: [
      { kind: 'five_hour', status: 'allowed', percent: 37, resetsAt: 5 },
      { kind: 'seven_day_opus', status: 'allowed_warning', percent: 4.4 },
      { kind: 'seven_day', status: 'rejected' },
    ] }, fmt),
    ['5-hour: 37% used, resets T5', 'Weekly Opus: 4.4% used', 'Weekly: limit reached'],
  )
  assert.deepEqual(windowLines({ ...base, windows: [{ kind: 'amber_ladder', status: 'allowed', percent: 12 }, { kind: 'model_scoped_0', status: 'allowed', percent: 3, label: 'Weekly Haiku' }] }, fmt), ['Amber ladder: 12% used', 'Weekly Haiku: 3% used'])
})

test('the Model list row says where the models come from and when Claude Code last answered, in one sentence', () => {
  const at = Date.UTC(2026, 11, 27, 15, 4)
  const when = dateClock(at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  assert.equal(modelListLine({ listed: 4, builtIn: 2, at }), `4 from Claude Code and 2 built in, updated ${when}.`)
  assert.equal(modelListLine({ listed: 9, builtIn: 0, at }), `9 from Claude Code, updated ${when}.`)
  assert.equal(modelListLine({ listed: 4, builtIn: 2, at, failed: true }), `Claude Code did not answer, so this is its list from ${when}.`)
  assert.equal(modelListLine({ listed: 4, builtIn: 2, failed: true }), 'Claude Code did not answer, so this is its last list.')
  assert.equal(modelListLine({ listed: 0, builtIn: 6, failed: true }), 'Claude Code did not answer, so this is the built-in list.')
})
