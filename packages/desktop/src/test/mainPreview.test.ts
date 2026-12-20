import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ThreadInfo } from '@boathouse/protocol'
import { mainPreview } from '../renderer/src/lib/threads'

const th = (o: Partial<ThreadInfo>): ThreadInfo => ({ id: 's', title: '', createdAt: 1, lastActivityAt: 5, state: 'idle', approval: false, lastMessage: '', ...o }) as ThreadInfo
test('mainPreview: last message of the Main chat on one line, else null', () => {
  assert.equal(mainPreview(undefined), null)
  assert.equal(mainPreview([th({ main: true })]), null)
  assert.deepEqual(mainPreview([th({ id: 'old', lastMessage: 'old' }), th({ main: true, lastMessage: 'Done.\n  Shipped it', lastActivityAt: 9 })]), { text: 'Done. Shipped it', at: 9 })
})
