import assert from 'node:assert/strict'
import { test } from 'node:test'
import { usageLimitsText } from '../renderer/src/lib/usageLimitsText'

const now = Date.UTC(2026, 11, 20, 12)
test('/usage-limits: one line per account with a number, used or left, none says where to look', () => {
  const r = { accounts: [
    { provider: 'claude' as const, account: 'me', windows: [{ kind: 'five_hour', label: '5-hour', percent: 42 }, { kind: 'x', label: 'Unknown' }], checkedAt: now },
    { provider: 'codex' as const, plan: 'plus', windows: [{ kind: 'weekly', label: 'Weekly', percent: 10 }], checkedAt: now },
    { provider: 'grok' as const, windows: [], checkedAt: now },
  ] }
  const used = usageLimitsText(r, false, now).split('\n')
  assert.equal(used.length, 2) // the account with no numbers is left out
  assert.match(used[0]!, /^Claude \(me\): 5-hour: 42% used/)
  assert.match(usageLimitsText(r, true, now), /Codex \(plus\): Weekly: 90% left/)
  assert.match(usageLimitsText({ accounts: [] }, false, now), /No usage limits/)
  const many = { accounts: Array.from({ length: 6 }, (_, i) => ({ provider: 'http' as const, account: `a${i}`, windows: [{ kind: 'k', percent: 1 }], checkedAt: now })) }
  assert.match(usageLimitsText(many, false, now), /and 2 more/)
})
