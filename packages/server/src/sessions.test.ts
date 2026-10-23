import assert from 'node:assert/strict'
import { test } from 'node:test'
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
