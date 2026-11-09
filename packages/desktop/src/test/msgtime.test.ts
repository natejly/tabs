import test from 'node:test'
import assert from 'node:assert/strict'
import { msgTime } from '../renderer/src/lib/msgTime'

test('msgTime: today is time only, earlier days add the date', () => {
  const now = new Date(2026, 9, 27, 15, 4).getTime()
  assert.match(msgTime(new Date(2026, 9, 27, 9, 5).getTime(), now), /^\d{1,2}:05/)
  assert.ok(!msgTime(new Date(2026, 9, 27, 9, 5).getTime(), now).includes(','))
  assert.ok(msgTime(new Date(2026, 9, 26, 9, 5).getTime(), now).includes(','))
})
