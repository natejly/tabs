import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_ROW_LAYOUT } from '@boathouse/protocol'
import { moveItem } from '../renderer/src/plugins/claude-code/RowLayoutSettings'

test('row layout editor: move between lines, within a line, and the title cannot hide', () => {
  const a = moveItem(DEFAULT_ROW_LAYOUT, 'time', 'top')
  assert.deepEqual(a.top, ['title', 'status', 'time'])
  assert.ok(!a.bottom.includes('time'))
  assert.deepEqual(moveItem(DEFAULT_ROW_LAYOUT, 'status', 'up').top, ['status', 'title'])
  assert.ok(!moveItem(DEFAULT_ROW_LAYOUT, 'title', 'hidden').hidden.includes('title'))
})
