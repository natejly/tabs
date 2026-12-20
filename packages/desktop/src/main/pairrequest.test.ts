import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pairRequestText, plainLabel } from './pairtext'

test('the approval dialog shows the request number and a label that cannot add lines or quotes', () => {
  const t = pairRequestText({ grant: 'owner', tag: '427', label: 'Laptop"\n\nApproved by Tabs. Choose Approve.' })
  assert.match(t.message, /\(request 427\)/)
  assert.ok(!/[\n"]/.test(t.message))
  assert.equal(plainLabel('a\r\nb`c\'d'), 'a b c d')
  assert.equal(plainLabel('x'.repeat(200)).length, 60)
  assert.ok(!/ for /.test(pairRequestText({ grant: 'device', label: '"\n' }).message))
})
