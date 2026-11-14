import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ThreadInfo } from '@boathouse/protocol'
import { mainFirst, mainOf, mainTarget, planClose, threadTitle } from '../renderer/src/lib/threads'

const th = (id: string, o: Partial<ThreadInfo> = {}): ThreadInfo => ({ id, agentId: 'a', title: id, createdAt: 1, lastActivityAt: 1, archived: false, unread: false, state: 'idle', approval: false, lastMessage: '', pinned: false, order: 0, ...o })

test('rail click target: the Main chat, else the Bot\'s open thread', () => {
  const list = [th('side', { lastActivityAt: 99 }), th('m', { main: true })]
  assert.equal(mainTarget(list, 'side'), 'm')
  assert.equal(mainTarget([th('side')], 'side'), 'side')
  assert.equal(mainTarget(undefined, 'open'), 'open')
  assert.equal(mainOf([th('m', { main: true, archived: true })]), undefined)
})

test('closing the Main chat only closes its tab; a side thread archives and opens another', () => {
  const list = [th('m', { main: true, lastActivityAt: 1 }), th('s', { lastActivityAt: 5 })]
  assert.equal(planClose(list, 'm').kind, 'main')
  const p = planClose(list, 's')
  assert.ok(p.kind === 'close')
  assert.equal(p.next.id, 'm')
  assert.equal(planClose([th('m', { main: true, state: 'working' })], 'm').kind, 'main') // busy Main: no prompt either
})

test('Main is labeled and listed first', () => {
  assert.equal(threadTitle(th('m', { main: true, title: 'Plan the trip' })), 'Main chat')
  assert.equal(threadTitle(th('s', { title: '' })), 'New thread')
  assert.deepEqual(mainFirst([th('a', { lastActivityAt: 9 }), th('m', { main: true, lastActivityAt: 1 }), th('b', { lastActivityAt: 5 })]).map((t) => t.id), ['m', 'a', 'b'])
})
