import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeAttributedBody } from './attributed-body.js'
import { typedstream } from './imsg.fixture.js'

test('decodes short, 2-byte-length and 4-byte-length strings, emoji and newlines', () => {
  for (const t of ['Hi', 'Running late \u{1F600}', 'a\nb', 'x'.repeat(200), 'y'.repeat(70_000), 'café 你好']) assert.equal(decodeAttributedBody(typedstream(t)), t)
})
test('returns null for garbage, missing marker and truncated blobs', () => {
  assert.equal(decodeAttributedBody(Buffer.alloc(0)), null)
  assert.equal(decodeAttributedBody(Buffer.from('no marker here')), null)
  assert.equal(decodeAttributedBody(Buffer.from('NSString')), null)
  assert.equal(decodeAttributedBody(typedstream('hello world').subarray(0, -14)), null)
  assert.equal(decodeAttributedBody(Buffer.from('NSString\x01\x94\x84\x01+\x90abc', 'latin1')), null)
})
