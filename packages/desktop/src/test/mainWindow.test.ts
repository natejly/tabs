import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isMainUrl } from '../../e2e/mainWindow'

test('isMainUrl: the Quick panel is not the main window', () => {
  assert.equal(isMainUrl('file:///app/out/renderer/index.html'), true)
  assert.equal(isMainUrl('http://localhost:5173/#/chat'), true)
  assert.equal(isMainUrl('file:///app/out/renderer/index.html#/quick'), false)
})
