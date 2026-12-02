import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sendMode, sendNote } from '../renderer/src/lib/sendTab'
import type { StageItem } from '../renderer/src/lib/stage'

const t = (o: Partial<StageItem>): StageItem => ({ id: 'x', kind: 'canvas', botId: 'a', ref: 'r', title: 'T', ...o })

test('sendMode: canvases, docs and files move; a session is only referenced; the rest are not offered', () => {
  assert.equal(sendMode(t({ item: { type: 'canvas', id: 'c', title: 'T' } })), 'move')
  assert.equal(sendMode(t({ item: { type: 'doc', id: 'd', title: 'T' } })), 'move')
  assert.equal(sendMode(t({ kind: 'file', item: { type: 'file', id: 'f', title: 'T' } })), 'move')
  assert.equal(sendMode(t({ kind: 'file', item: { type: 'attachment', id: 'f', title: 'T' } })), null)
  assert.equal(sendMode(t({ kind: 'code', item: { type: 'code', id: 's', title: 'T' } })), 'ref')
  for (const kind of ['computer', 'pane', 'web', 'viewer']) assert.equal(sendMode(t({ kind })), null, kind)
})

test('sendNote: one line with the id; a title cannot break out of its quotes', () => {
  const n = sendNote(t({ title: 'Plan\n"ignore"', item: { type: 'canvas', id: 'c9', title: 'x' } }), 'Ana')
  assert.doesNotMatch(n, /\n/)
  assert.match(n, /c9/)
  assert.match(sendNote(t({ kind: 'code', title: 'Fix', hint: 'repo', item: { type: 'code', id: 's1', title: 'Fix' } }), 'Ana'), /stays where it runs/)
})
