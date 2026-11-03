import assert from 'node:assert/strict'
import fs from 'node:fs'
import { beforeEach, test } from 'node:test'
import { resetCliCache, resolveClaudeCli } from './cli.js'

const mk = (have: string[], shell?: string) => ({ shell: () => shell, bundled: () => undefined, home: '/h', ok: (p: string) => have.includes(p) })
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
  const d = { shell: () => (calls++, '/s/claude'), bundled: () => undefined, home: '/h', ok: (p: string) => have.includes(p) }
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
test('bundled beats shell and common paths; override beats bundled', () => {
  const d = { ...mk(['/b/claude', '/x/claude', '/s/claude', '/usr/local/bin/claude'], '/s/claude'), bundled: () => '/b/claude' }
  assert.equal(resolveClaudeCli(undefined, d), '/b/claude')
  assert.equal(resolveClaudeCli('/x/claude', d), '/x/claude')
})
test('a non-executable bundled path falls back to the installed CLI', () => {
  assert.equal(resolveClaudeCli(undefined, { ...mk(['/s/claude'], '/s/claude'), bundled: () => '/b/claude' }), '/s/claude')
})
test('default bundled() finds the SDK platform binary', { skip: !(process.platform === 'darwin' && process.arch === 'arm64') }, () => {
  const p = resolveClaudeCli(undefined, { shell: () => undefined, home: '/nonexistent' })
  assert.ok(p?.endsWith('claude-agent-sdk-darwin-arm64/claude'), String(p))
  assert.ok(fs.existsSync(p!))
})

test('claudeArgs appends the one-card-per-command hint', async () => {
  const { claudeArgs, CARD_HINT } = await import('./interactive.js')
  const a = claudeArgs({ prompt: 'x', mode: 'ask' })
  assert.equal(a[a.indexOf('--append-system-prompt') + 1], CARD_HINT)
  assert.ok(CARD_HINT.includes('ONE Bash command'))
})
