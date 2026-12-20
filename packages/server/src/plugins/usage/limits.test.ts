import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCliLimits } from './cliLimits.js'
import { pool } from './limits.js'

test('CLI status text: used and left percentages, resets, lines without a percent are skipped', () => {
  const now = Date.parse('2026-12-01T00:00:00Z')
  const w = parseCliLimits('✓ Logged in as a@b.test\nUsage: 42% used, resets in 3d 4h\n\x1b[1mMonthly requests\x1b[0m - 80% left (resets 2026-12-31)\nplan: pro', now)
  assert.equal(w.length, 2)
  assert.deepEqual([w[0]!.kind, w[0]!.percent, w[0]!.resetsAt], ['usage', 42, now + 3 * 86_400_000 + 4 * 3_600_000])
  assert.deepEqual([w[1]!.label, w[1]!.percent], ['Monthly requests', 20])
  assert.equal(w[1]!.resetsAt, Date.parse('2026-12-31'))
})

test('pool: the same account counts once, the fresher window wins, empty accounts drop', () => {
  const a = { provider: 'codex' as const, account: 'X@y.test', windows: [{ kind: 'five_hour', percent: 10 }], checkedAt: 1 }
  const b = { ...a, account: 'x@y.test', windows: [{ kind: 'five_hour', percent: 30 }, { kind: 'weekly', percent: 5 }], checkedAt: 2 }
  const out = pool([a, b, { provider: 'grok', windows: [], checkedAt: 3 }])
  assert.equal(out.length, 1)
  assert.deepEqual(out[0]!.windows.map((w) => [w.kind, w.percent]), [['five_hour', 30], ['weekly', 5]])
})
