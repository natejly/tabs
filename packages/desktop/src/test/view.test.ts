import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pickView } from '../renderer/src/plugins/coding/view'

test('coding session view defaults to terminal', () => {
  assert.equal(pickView(null, null), 'terminal')
  assert.equal(pickView('nope', null), 'terminal')
  assert.equal(pickView('summary', null), 'terminal')
  assert.equal(pickView('terminal', 'summary'), 'summary')
  assert.equal(pickView('summary', 'terminal'), 'terminal')
})
