import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { FAKE, rig } from './rig.js'
import { claudeStatus, noteLimit, parseUsage, resetStatus } from './status.js'

const auth = { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }
// Shape of the CLI's get_usage answer (utilization is 0-100; null windows and non-window keys are skipped).
const usage = { subscription_type: 'max', rate_limits_available: true, rate_limits: {
  five_hour: { utilization: 37, resets_at: '2099-01-01T05:00:00+00:00' }, seven_day: { utilization: 60.5, resets_at: '2099-01-07T10:00:00.984348+00:00' },
  seven_day_opus: null, seven_day_sonnet: { utilization: null, resets_at: null }, amber_ladder: { utilization: 9, resets_at: null },
  model_scoped: [{ display_name: 'Haiku', utilization: 2, resets_at: null }], pace: { text: 'x' }, extra_usage: { is_enabled: false, utilization: null },
} }

test('parseUsage keeps every non-null window with its 0-100 percent and reset', () => {
  assert.deepEqual(parseUsage(usage).map((w) => [w.kind, w.percent, w.label]), [['five_hour', 37, undefined], ['seven_day', 60.5, undefined], ['amber_ladder', 9, undefined], ['model_scoped_0', 2, 'Weekly Haiku']])
  assert.equal(parseUsage(usage)[0]!.resetsAt, Date.parse('2099-01-01T05:00:00+00:00'))
  assert.deepEqual(parseUsage({ rate_limits: null }), [])
})

test('status serves the get_usage windows from the CLI', async () => {
  resetStatus()
  const r = rig({ auth, usage, turns: [[]] })
  const m = makeCtx(new FakeClaude([]))
  try {
    const s = await claudeStatus(m.ctx, FAKE)
    assert.deepEqual(s.windows?.map((w) => w.kind), ['five_hour', 'seven_day', 'amber_ladder', 'model_scoped_0'])
  } finally { r.cleanup(); m.cleanup(); resetStatus() }
})

test('without a usage answer, status falls back to the rate_limit_events (newest per window, past-reset dropped)', async () => {
  resetStatus()
  const soon = Math.floor(Date.now() / 1000) + 3600
  noteLimit({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.2, resetsAt: soon })
  noteLimit({ status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.8, resetsAt: soon })
  noteLimit({ status: 'allowed', rateLimitType: 'seven_day', utilization: 0.1, resetsAt: 1 })
  noteLimit({ status: 'allowed' })
  const r = rig({ auth, turns: [[]] })
  const m = makeCtx(new FakeClaude([]))
  try {
    const s = await claudeStatus(m.ctx, FAKE)
    assert.deepEqual(s.windows, [{ kind: 'five_hour', status: 'allowed_warning', percent: 80, resetsAt: soon * 1000 }])
  } finally { r.cleanup(); m.cleanup(); resetStatus() }
})
