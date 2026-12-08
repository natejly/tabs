import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTermReport } from '../renderer/src/plugins/coding/termReport'

test('answers to terminal queries are reports', () => {
  for (const d of ['\x1b[1;87R', '\x1b[1;87R\x1b[1;36R', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[0n', '\x1b[8;24;80t', '\x1b]11;rgb:1e1e/1e1e/1e1e\x07', '\x1b]10;rgb:ffff/ffff/ffff\x1b\\', '\x1bP1$r0m\x1b\\']) assert.equal(isTermReport(d), true, JSON.stringify(d))
})

test('keys and pastes are not reports', () => {
  for (const d of ['a', 'ls\r', '\x1b[A', '\x1b[3~', '\x1bOP', '\x1b', '\x03', '\x1b[200~R\x1b[201~', '1;87R', '\x1b[I', '\x1b[<0;10;5M']) assert.equal(isTermReport(d), false, JSON.stringify(d))
})
