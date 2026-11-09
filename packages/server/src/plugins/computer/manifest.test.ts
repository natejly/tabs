import assert from 'node:assert/strict'
import { test } from 'node:test'
import computer from './index.js'

test('halt exists and stops nothing (setup timer is not agent work)', async () => {
  assert.equal(typeof computer.halt, 'function')
  assert.equal(await computer.halt!({} as never), 0)
})

test('iOS keeps its bespoke handoff card: no generic CardSpec for computer', () => {
  assert.equal(computer.client?.ios, 'bespoke')
  assert.equal(computer.cards, undefined)
})

test('widgets still include handoff, newfiles and delivered', () => {
  for (const k of ['computer.handoff', 'computer.newfiles', 'computer.delivered']) assert.ok(computer.widgets?.[k], k)
})
