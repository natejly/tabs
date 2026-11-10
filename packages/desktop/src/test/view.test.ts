import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pickView } from '../renderer/src/plugins/coding/view'

test('coding session view defaults to summary; a per-session terminal choice sticks', () => {
  assert.equal(pickView(null, null), 'summary')
  assert.equal(pickView('terminal', null), 'summary') // the old global setting is ignored
  assert.equal(pickView('nope', 'nope'), 'summary')
  assert.equal(pickView('summary', 'terminal'), 'terminal')
  assert.equal(pickView(null, 'summary'), 'summary')
})
