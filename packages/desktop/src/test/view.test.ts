import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pickView } from '../renderer/src/lib/code/view'

test('coding session view defaults to summary', () => {
  assert.equal(pickView(null, null), 'summary')
  assert.equal(pickView('nope', null), 'summary')
  assert.equal(pickView('terminal', null), 'terminal')
  assert.equal(pickView('terminal', 'summary'), 'summary')
  assert.equal(pickView('summary', 'terminal'), 'terminal')
})
