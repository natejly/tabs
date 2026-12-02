import assert from 'node:assert/strict'
import { test } from 'node:test'
import { outputTail } from './outputtail.js'

test('outputTail: short output is kept whole', () => {
  assert.deepEqual(outputTail('a\nb', 100), { tail: 'a\nb' })
})

test('outputTail: cuts on a line boundary and counts the lines left out', () => {
  const s = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n')
  const r = outputTail(s, 60)
  assert.ok(r.tail.length <= 60 && /^line \d+/.test(r.tail) && r.tail.endsWith('line 99'))
  assert.equal(r.cut, 100 - r.tail.split('\n').length)
  assert.equal(r.partial, undefined)
  const exact = outputTail('aaaa\nbbbb\ncccc\n', 10) // the window starts right after a newline
  assert.deepEqual(exact, { tail: 'bbbb\ncccc\n', cut: 1 })
})

test('outputTail: one huge last line is the only mid-line case, and says so', () => {
  const r = outputTail(`first\n${'x'.repeat(500)}`, 100)
  assert.equal(r.tail.length, 100)
  assert.equal(r.partial, true)
  assert.equal(r.cut, 1)
})
