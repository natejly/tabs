import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newlyJoined } from '../renderer/src/plugins/devices/joined'

test('Add a computer: the one that used the code is a new one, or one that was paired but offline and is connected now', () => {
  const pc = (id: string, online: boolean) => ({ id, label: id, online })
  const before = [pc('home', true), pc('b', false)]
  assert.equal(newlyJoined(before, before), undefined)
  assert.equal(newlyJoined(before, [...before, pc('new', false)])?.id, 'new')
  assert.equal(newlyJoined(before, [pc('home', true), pc('b', true)])?.id, 'b', 'joined again with the box ticked: its pairing was kept and no code was used')
  assert.equal(newlyJoined(before, [pc('home', true), pc('b', true), pc('new', false)])?.id, 'new')
})
