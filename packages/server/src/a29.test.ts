import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spillView, STORE_MAX } from './outputs.js'
import { replaceText } from './tools/edit.js'

test('replaceText retries a multi-line edit in CRLF', () => {
  assert.deepEqual(replaceText('t', 'a\r\nb\r\nc', 'a\nb', 'x\ny', false), { text: 'x\r\ny\r\nc', n: 1 })
  assert.throws(() => replaceText('t', 'a\nb', 'a\r\nb', 'x', false), /not found/)
})

test('spillView reports the stored length when the output was cut', () => {
  assert.match(spillView('x'.repeat(STORE_MAX + 5), 'id', 25000), new RegExp(`${STORE_MAX} chars \\(cut at ${STORE_MAX}\\)`))
  assert.match(spillView('abc', 'id', 25000), /full output: 3 chars,/)
})
