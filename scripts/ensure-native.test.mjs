import test from 'node:test'
import assert from 'node:assert/strict'
import { isAbiMismatch, nodeMatches } from './ensure-native.mjs'

test('isAbiMismatch', () => {
  assert.ok(isAbiMismatch('was compiled against a different Node.js version using NODE_MODULE_VERSION 115'))
  assert.ok(isAbiMismatch("code: 'ERR_DLOPEN_FAILED'"))
  assert.ok(!isAbiMismatch("Cannot find module 'better-sqlite3'"))
  assert.ok(!isAbiMismatch(undefined))
})
test('nodeMatches compares major only', () => {
  assert.ok(nodeMatches('v20.16.0', '20.16.0\n'))
  assert.ok(nodeMatches('v20.1.0', 'v20'))
  assert.ok(!nodeMatches('v22.3.0', '20.16.0'))
})
