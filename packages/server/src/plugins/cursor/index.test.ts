import assert from 'node:assert/strict'
import { test } from 'node:test'
import plugin from './index.js'

test('Cursor is listed as an app and keeps the code icon', () => {
  assert.equal(plugin.id, 'cursor')
  assert.equal(plugin.name, 'Cursor')
  assert.equal(plugin.icon, 'code')
  assert.equal(plugin.app, true)
})
