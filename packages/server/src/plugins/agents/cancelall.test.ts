import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CANCEL_ALL } from './cancelall.js'

test('CANCEL_ALL matches only whole-message cancel-everything commands', () => {
  for (const s of ['nvm cancel all tasks', 'cancel all', 'stop everything', 'quit all please', 'Stop all workers.', 'ok, kill everything now!'])
    assert.ok(CANCEL_ALL.test(s), s)
  for (const s of ['cancel all my meetings tomorrow', 'can you stop all the lights', "don't cancel all", 'cancel all tasks except the doc', 'stop all'.repeat(2), 'cancel'])
    assert.ok(!CANCEL_ALL.test(s), s)
})
