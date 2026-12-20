import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compactBeforeExpiry, compactOnReturn } from './idlecompact.js'

test('compacts only a long Claude Code session, at the moment the setting names', () => {
  const o = { mode: 'on-return' as const, engine: undefined, tokens: 250_000, idleSince: 0, now: 6 * 60_000 }
  assert.equal(compactOnReturn(o), true)
  assert.equal(compactOnReturn({ ...o, now: 60_000 }), false) // the cache is still warm
  assert.equal(compactOnReturn({ ...o, tokens: 100_000 }), false)
  assert.equal(compactOnReturn({ ...o, engine: 'codex' }), false)
  assert.equal(compactOnReturn({ ...o, mode: 'never' }), false)
  assert.equal(compactBeforeExpiry({ mode: 'before-expiry', engine: 'claude-code', tokens: 250_000, idle: true }), true)
  assert.equal(compactBeforeExpiry({ mode: 'before-expiry', engine: 'claude-code', tokens: 250_000, idle: false }), false)
})
