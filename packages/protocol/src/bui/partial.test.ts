import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partialJsonString } from './partial.js'

const obj = { n: 3, title: 'Q "1" \\ café', nested: { spec: 'no', a: ['x"y', 1] }, ok: true, spec: 'line1\nline2\t"q" \\ é 😀 end', after: 'z' }
const json = JSON.stringify(obj)

test('every prefix is prefix-consistent and never throws; the full text matches JSON.parse', () => {
  for (const field of ['spec', 'title', 'after', 'missing', 'nested']) {
    const want = typeof (obj as Record<string, unknown>)[field] === 'string' ? ((obj as Record<string, unknown>)[field] as string) : undefined
    let prev = ''
    for (let i = 0; i <= json.length; i++) {
      const got = partialJsonString(json.slice(0, i), field)
      if (got !== undefined) {
        assert.ok(want !== undefined && want.startsWith(got), `${field}@${i}: ${JSON.stringify(got)}`)
        assert.ok(got.startsWith(prev), `${field}@${i} regressed`)
        prev = got
      }
    }
    assert.equal(partialJsonString(json, field), want)
  }
})

test('unstarted, trailing escapes, nested decoys, whitespace', () => {
  assert.equal(partialJsonString('{"spec"', 'spec'), undefined)
  assert.equal(partialJsonString('{"spec":', 'spec'), undefined)
  assert.equal(partialJsonString('{"spec":"', 'spec'), '')
  assert.equal(partialJsonString('{"spec":"ab\\', 'spec'), 'ab')
  assert.equal(partialJsonString('{"spec":"ab\\u00', 'spec'), 'ab')
  assert.equal(partialJsonString('{"spec":"ab\\u00e9', 'spec'), 'abé')
  assert.equal(partialJsonString('{"d":{"spec":"no"},"spec":"yes', 'spec'), 'yes')
  assert.equal(partialJsonString('{"d":{"spec":"no"', 'spec'), undefined)
  assert.equal(partialJsonString(' { "spec" : "a\\"b\\\\c\\n', 'spec'), 'a"b\\c\n')
  assert.equal(partialJsonString('', 'spec'), undefined)
  assert.equal(partialJsonString('[1]', 'spec'), undefined)
  assert.equal(partialJsonString('{"spec":12}', 'spec'), undefined)
  assert.equal(partialJsonString('garbage{{"', 'spec'), undefined)
})
