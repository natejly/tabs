import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isNoReply, noReplyHoldback, stripNoReply } from './noReply.js'

test('isNoReply: exact, case, punctuation, markdown', () => {
  for (const s of ['NO_REPLY', '  NO_REPLY\n', 'no_reply', 'No_Reply', 'NO_REPLY.', 'NO_REPLY!', '**NO_REPLY**', '`NO_REPLY`', '_NO_REPLY_', '"NO_REPLY"', '“NO_REPLY”.', '**`NO_REPLY`**.']) assert.equal(isNoReply(s), true, s)
})
test('isNoReply: not for real text or empty', () => {
  for (const s of ['', ' ', 'NO_REPLY please', 'Sure. NO_REPLY', 'NOREPLY', 'NO REPLY', 'Nope', 'NO_REPLY_X']) assert.equal(isNoReply(s), false, s)
})
test('stripNoReply: trailing token after real text', () => {
  assert.equal(stripNoReply('Done. NO_REPLY'), 'Done.')
  assert.equal(stripNoReply('Done.\n\n**NO_REPLY**'), 'Done.')
  assert.equal(stripNoReply('NO_REPLY'), '')
  assert.equal(stripNoReply(''), '')
  assert.equal(stripNoReply('all good'), 'all good')
  assert.equal(stripNoReply('foo_NO_REPLY'), 'foo_NO_REPLY')
})
test('noReplyHoldback: held while a prefix of NO_REPLY', () => {
  for (const s of ['', ' ', 'N', 'No', 'NO', 'NO_', 'NO_REP', 'no_repl', 'NO_REPLY', '**NO_REPLY**', '**No', 'NO_REPLY.']) assert.equal(noReplyHoldback(s), '', JSON.stringify(s))
})
test('noReplyHoldback: shown once it diverges', () => {
  for (const s of ['Nope, not today', 'Now what', 'No problem', 'NO_REPORT', 'Hello', 'No_ way']) assert.equal(noReplyHoldback(s), s, s)
})
test('noReplyHoldback: hides a trailing token and a half-typed one', () => {
  assert.equal(noReplyHoldback('Done. NO_REPLY'), 'Done.')
  assert.equal(noReplyHoldback('Done. NO_RE'), 'Done.')
  assert.equal(noReplyHoldback('Done. No'), 'Done. No')
})
