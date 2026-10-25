import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentForDigit, shortcutLabel } from '../renderer/src/lib/shortcuts'

test('labels come from the registry', () => {
  assert.equal(shortcutLabel('details'), 'I')
  assert.equal(shortcutLabel('tweaker'), '⇧T')
  assert.equal(shortcutLabel('agent:3'), '3')
  assert.equal(shortcutLabel('agent:0'), null)
})
test('digit maps to sidebar position', () => {
  assert.equal(agentForDigit('1', ['a', 'b']), 'a')
  assert.equal(agentForDigit('2', ['a', 'b']), 'b')
  assert.equal(agentForDigit('3', ['a', 'b']), undefined)
  assert.equal(agentForDigit('0', ['a']), undefined)
})
