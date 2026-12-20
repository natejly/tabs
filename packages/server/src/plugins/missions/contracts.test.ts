import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkValues, parseReturns } from './plan.js'

test('typed returns: parsed from name:type, checked on the way back', () => {
  const rs = parseReturns(['count:number', 'ok:boolean', 'note'])
  assert.deepEqual(rs, [{ name: 'count', type: 'number' }, { name: 'ok', type: 'boolean' }, { name: 'note', type: 'string' }])
  assert.deepEqual(checkValues(rs, '{"count":3,"ok":true,"note":"hi"}'), { count: 3, ok: true, note: 'hi' })
  assert.throws(() => checkValues(rs, '{"count":"3","ok":true,"note":"hi"}'), /values\.count" must be a number/)
  assert.throws(() => checkValues(rs, 'nope'), /JSON object/)
  assert.deepEqual(checkValues([], undefined), {}) // no contract: anything goes
})
