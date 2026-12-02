import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stopNotices } from './stopNotice.js'

test('a Stop leaves one notice per chat, however many messages were unsent', () => {
  assert.deepEqual(stopNotices([]), [])
  assert.equal(stopNotices([{ sid: 'a' }]).length, 1)
  const r = stopNotices([{ sid: 'a' }, { sid: 'a' }, { sid: 'a' }, { sid: 'b' }])
  assert.deepEqual(r.map((x) => x.sid), ['a', 'b'])
  assert.match(r[0].text, /your 3 messages/)
  assert.doesNotMatch(r[1].text, /messages/)
})
