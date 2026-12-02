import assert from 'node:assert/strict'
import { test } from 'node:test'
import { windowLines } from '../renderer/src/plugins/claude-plan/state'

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
