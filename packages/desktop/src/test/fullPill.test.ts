import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pillLine } from '../renderer/src/lib/fullPill'

test('pill line: approvals beat work, work shimmers, idle shows the reply', () => {
  assert.deepEqual(pillLine({ status: 'working', activity: 'Reading a file', pending: 2 }), { text: '2 approvals waiting', shimmer: false })
  assert.deepEqual(pillLine({ status: 'waiting', pending: 0 }), { text: 'Needs your approval', shimmer: false })
  assert.deepEqual(pillLine({ status: 'working', activity: 'Reading a file…', pending: 0 }), { text: 'Reading a file', shimmer: true })
  assert.deepEqual(pillLine({ status: 'thinking', pending: 0 }), { text: 'Thinking', shimmer: true })
  assert.deepEqual(pillLine({ status: 'idle', reply: 'Done: **3** files, see [docs](x)', pending: 0 }), { text: 'Done: 3 files, see docs', shimmer: false })
  assert.deepEqual(pillLine({ status: 'idle', pending: 0 }), { text: 'Ready', shimmer: false })
})
