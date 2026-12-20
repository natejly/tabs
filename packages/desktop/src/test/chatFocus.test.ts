import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isChatFocused } from '../renderer/src/lib/chatFocus'

test('isChatFocused: the Bot chat by default, a chat tab only once it holds focus', () => {
  assert.equal(isChatFocused(null, 'a', false), true)
  assert.equal(isChatFocused(null, 'b', true), false)
  assert.equal(isChatFocused('b', 'b', true), true)
  assert.equal(isChatFocused('b', 'a', false), false)
})
