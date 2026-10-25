import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { UP } from './browser.js'
import { showWrap } from './tools.js'

test('UP: its pgrep pattern cannot match the bash command line that runs it (it always did, so the browser was never relaunched)', () => {
  const pat = UP.match(/-f '([^']+)'/)![1]
  assert.ok(!new RegExp(pat).test(`bash -lc ${UP}`))
  assert.ok(new RegExp(pat).test('node /usr/local/bin/box-cdp-broker'))
  assert.match(UP, /-r R,S,D/)
})

test('showWrap: keeps the exit code and survives quotes and $ in the command', () => {
  const cmd = `echo "it's $HOME" 'x'; exit 7`
  const w = showWrap(cmd)
  assert.ok(!w.includes(cmd))
  // skip the xterm-opening line (needs a screen); run the rest against a temp log
  const lines = w.split('\n').filter((l) => !l.startsWith('pgrep')).join('\n').replace('LOG=/tmp/box-shell.log', 'LOG=$(mktemp)')
  let out = '', code = 0
  try { out = execFileSync('bash', ['-c', lines], { encoding: 'utf8' }) } catch (e) { const x = e as { status: number; stdout: string }; code = x.status; out = x.stdout }
  assert.equal(code, 7)
  assert.equal(out.trim(), `it's ${process.env.HOME} x`)
})
