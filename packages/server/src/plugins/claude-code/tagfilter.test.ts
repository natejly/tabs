import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hiddenSessionIds } from './tagfilter.js'

const ctxWith = (rows: object[], settings: Record<string, unknown>) => ({
  settings: { pluginSetting: (_p: string, k: string) => settings[k] },
  store: () => ({ list: () => rows }),
}) as never

test('hidden tags hide a session, its helpers and side chats; off hides nothing', () => {
  const rows = [{ id: 'a', tags: ['WIP'] }, { id: 'b', delegatedBy: 'a' }, { id: 'c', sideOf: { sessionId: 'b' } }, { id: 'd' }]
  const on = { hideTaggedThreads: true, hiddenThreadTags: 'wip' }
  assert.deepEqual([...hiddenSessionIds(ctxWith(rows, on))].sort(), ['a', 'b', 'c'])
  assert.equal(hiddenSessionIds(ctxWith(rows, { ...on, hideTaggedThreads: false })).size, 0)
})
