import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { FAKE, rig } from './rig.js'
import { claudeStatus, noteLimit, resetStatus } from './status.js'

test('status lists the newest rate_limit_event per window and drops windows past their reset', async () => {
  resetStatus()
  const soon = Math.floor(Date.now() / 1000) + 3600
  noteLimit({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.2, resetsAt: soon })
  noteLimit({ status: 'allowed_warning', rateLimitType: 'five_hour', utilization: 0.8, resetsAt: soon })
  noteLimit({ status: 'allowed', rateLimitType: 'seven_day', utilization: 0.1, resetsAt: 1 }) // long past
  noteLimit({ status: 'allowed' }) // no window kind: ignored
  const r = rig({ auth: { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }, turns: [[]] })
  const m = makeCtx(new FakeClaude([]))
  try {
    const s = await claudeStatus(m.ctx, FAKE)
    assert.deepEqual(s.windows, [{ kind: 'five_hour', status: 'allowed_warning', utilization: 0.8, resetsAt: soon * 1000 }])
  } finally { r.cleanup(); m.cleanup(); resetStatus() }
})
