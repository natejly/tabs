import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { q, readCmd, sendCmd, sessionTarget, startCmd, stopCmd } from './plugins/mac/tools.js'

test('hostile input stays inside single quotes', () => {
  const evil = `'; rm -rf ~ #`
  assert.equal(q(evil), `''\\''; rm -rf ~ #'`)
  assert.ok(sendCmd('a', evil, undefined, true).includes(`-l -- ''\\''; rm -rf ~ #'`))
  assert.ok(startCmd('a', evil, evil).includes(`-c ''\\''; rm -rf ~ #' ''\\''; rm -rf ~ #'`))
})

test('names are validated and prefixed', () => {
  for (const bad of ['', 'a b', "a'b", 'a;b', '$(x)', 'a'.repeat(65), 5]) {
    assert.throws(() => sessionTarget(bad))
    assert.throws(() => stopCmd(bad))
    assert.throws(() => readCmd(bad, 10))
  }
  assert.equal(sessionTarget('work_1-x'), 'bh-work_1-x')
  assert.ok(stopCmd('x').endsWith(`kill-session -t '=bh-x'`))
  assert.ok(startCmd('x', 'c').includes(`-s 'bh-x'`))
})

test('keys are validated; empty send rejected', () => {
  assert.throws(() => sendCmd('a', '', "C-c'; x", false))
  assert.throws(() => sendCmd('a', '', undefined, true))
  assert.ok(sendCmd('a', '', 'C-c', false).includes(`send-keys -t '=bh-a:' 'C-c'`))
  assert.ok(sendCmd('a', '', 'C-c', false).includes(`has-session -t '=bh-a'`))
  assert.ok(!sendCmd('a', 'hi', undefined, false).includes('Enter'))
})

test('targets use exact-match = form', () => {
  const all = [sendCmd('a', 'hi', 'C-c', true), readCmd('a', 10), stopCmd('a')].join('\n')
  const targets = [...all.matchAll(/ -t (\S+)/g)].map((m) => m[1])
  assert.ok(targets.length >= 6)
  for (const t of targets) assert.match(t, /^'=bh-a:?'$/)
  assert.ok(readCmd('a', 10).includes(`capture-pane -p -J -t '=bh-a:'`))
})

test('startCmd uses pane targets for pipe-pane/display-message and cleans up on failure', () => {
  const c = startCmd('a', 'c', undefined, '/tmp/l')
  assert.ok(c.includes(`pipe-pane -t '=bh-a:' -o`))
  assert.ok(c.includes(`display-message -p -t '=bh-a:' '#{pane_pid}'`))
  assert.ok(c.includes(`|| { tmux kill-session -t '=bh-a'; exit 1; }`))
})

test('startCmd with a log writes the exit status next to it', () => {
  const c = startCmd('a', 'c', undefined, '/tmp/l')
  assert.ok(c.includes('echo $? > ') && c.includes('/tmp/l.exit'))
})

const hasTmux = spawnSync('sh', ['-c', 'command -v tmux']).status === 0
test('startCmd works against a real tmux', { skip: !hasTmux }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'bh-tmux-'))
  const env = { ...process.env, TMUX_TMPDIR: dir } // private tmux socket
  try {
    const run = (cmd: string) => spawnSync('bash', ['-c', cmd], { env, encoding: 'utf8' })
    const r = run(startCmd('fxt', 'sleep 30', dir, join(dir, 'x.log')))
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout.trim(), /^\d+$/)
    assert.notEqual(run(startCmd('fxt', 'sleep 30', dir, join(dir, 'x.log'))).status, 0) // duplicate
    assert.equal(run(`tmux has-session -t '=bh-fxt'`).status, 0) // failed retry left the first alone
  } finally {
    spawnSync('tmux', ['kill-server'], { env })
    rmSync(dir, { recursive: true, force: true })
  }
})
