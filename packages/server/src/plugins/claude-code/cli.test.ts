import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { resetCliCache, resolveClaudeCli } from './cli.js'

const mk = (have: string[], shell?: string) => ({ shell: () => shell, home: '/h', ok: (p: string) => have.includes(p) })
beforeEach(resetCliCache)

test('override wins; a bad override throws', () => {
  assert.equal(resolveClaudeCli('/x/claude', mk(['/x/claude', '/usr/local/bin/claude'], '/s/claude')), '/x/claude')
  assert.throws(() => resolveClaudeCli('/x/claude', mk(['/usr/local/bin/claude'])), /not found at \/x\/claude/)
})
test('shell result beats the fallback list', () => assert.equal(resolveClaudeCli(undefined, mk(['/s/claude', '/usr/local/bin/claude'], '/s/claude')), '/s/claude'))
test('fallbacks are tried in order; non-executable shell result is skipped', () => {
  assert.equal(resolveClaudeCli(undefined, mk(['/usr/local/bin/claude', '/h/.claude/local/claude'], '/gone/claude')), '/usr/local/bin/claude')
  resetCliCache()
  assert.equal(resolveClaudeCli(undefined, mk(['/h/.claude/local/claude', '/opt/homebrew/bin/claude'])), '/opt/homebrew/bin/claude')
  resetCliCache()
  assert.equal(resolveClaudeCli(undefined, mk(['/h/.claude/local/claude', '/h/.local/bin/claude'])), '/h/.local/bin/claude')
})
test('nothing found is undefined', () => assert.equal(resolveClaudeCli(undefined, mk([])), undefined))
test('cache is reused, but not for a negative result or a vanished path', () => {
  let calls = 0
  const have = ['/s/claude']
  const d = { shell: () => (calls++, '/s/claude'), home: '/h', ok: (p: string) => have.includes(p) }
  assert.equal(resolveClaudeCli(undefined, d), '/s/claude')
  assert.equal(resolveClaudeCli(undefined, d), '/s/claude')
  assert.equal(calls, 1)
  have.length = 0
  assert.equal(resolveClaudeCli(undefined, d), undefined)
  assert.equal(calls, 2)
  have.push('/s/claude')
  assert.equal(resolveClaudeCli(undefined, d), '/s/claude')
  assert.equal(calls, 3)
})
