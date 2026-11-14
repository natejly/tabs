import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clickTarget, groupNotes } from '../main/logic'
import { parseChatLink, parseChatThread } from '../main/remote'
import type { ThreadInfo } from '@boathouse/protocol'
import { mainFirst, mainOf, mainTarget, planClose, routeTarget, setThreads, threadTitle } from '../renderer/src/lib/threads'
import { openMain, wantThread } from '../renderer/src/lib/mainChat'
import { openTab, shownTabs, wbDispatch, wbGet, wbReset } from '../renderer/src/lib/workbench'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) } // the workbench store saves on every change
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

test('open routing: a side thread id opens that thread, none (or Main, or unknown) opens Main', () => {
  const list = [th('m', { main: true }), th('s')]
  assert.equal(routeTarget(list, 's', 'open'), 's')
  assert.equal(routeTarget(list, undefined, 'open'), 'm')
  assert.equal(routeTarget(list, 'm', 'open'), 'm')
  assert.equal(routeTarget(list, 'gone', 'open'), 'm')
  assert.equal(routeTarget(list, 's', 'open'), 's')
  assert.equal(routeTarget([th('s', { archived: true }), th('m', { main: true })], 's', 'open'), 's') // a card in a closed thread still opens it
})

test('notification and push links carry the thread; without one they open Main', () => {
  assert.equal(clickTarget({ agentId: 'a', sessionId: 's1' }), 'chat:a?thread=s1')
  assert.equal(clickTarget({ agentId: 'a' }), 'chat:a')
  const note = (sessionId?: string) => ({ agentId: 'a', agentName: 'A', title: 't', body: 'b', ...(sessionId ? { sessionId } : {}) })
  assert.equal(groupNotes([note('s1')])[0]!.sessionId, 's1')
  assert.equal(groupNotes([note('s1'), note('s1')])[0]!.sessionId, 's1')
  assert.equal(groupNotes([note('s1'), note('s2')])[0]!.sessionId, undefined)
  assert.equal(parseChatLink('boathouse://chat/bot-1?thread=abc~p1'), 'bot-1')
  assert.equal(parseChatThread('boathouse://chat/bot-1?thread=abc'), 'abc')
  assert.equal(parseChatThread('boathouse://chat/bot-1'), undefined)
})

test('Bot clicks open one Main tab and refocus it from another split pane', async () => {
  setThreads('a', [th('m', { main: true }), th('s')])
  setThreads('b', [th('mb', { main: true, agentId: 'b' })])
  wbReset()
  openTab({ kind: 'thread', ref: 's', botId: 'a', title: 's' })
  await openMain('a', 's')
  assert.equal(wbGet().focus, 'thread:m')
  assert.deepEqual(wbGet().tabs.map((t) => t.id), ['thread:s', 'thread:m'])
  openTab({ kind: 'thread', ref: 's', botId: 'a', title: 's' })
  await openMain('a', 's')
  assert.equal(wbGet().focus, 'thread:m')
  assert.equal(wbGet().tabs.length, 2) // focused, not duplicated
  await openMain('b', 'mb', { beside: true })
  assert.equal(wbGet().focus, 'thread:mb')
  const count = wbGet().tabs.length
  await openMain('a', 's')
  assert.equal(wbGet().focus, 'thread:m')
  assert.equal(wbGet().tabs.length, count)
  assert.deepEqual(shownTabs(wbGet()), ['thread:m', 'thread:mb'])
})

test('a Main pane showing (page-tab question, rail drag) is absorbed by the rail click, not left beside its own tab', async () => {
  setThreads('a', [th('m', { main: true }), th('s')])
  wbReset()
  openTab({ kind: 'thread', ref: 's', botId: 'a', title: 's' })
  wbDispatch({ t: 'main', botId: 'a', beside: true })
  assert.deepEqual(shownTabs(wbGet()), ['thread:s', 'main:a'])
  await openMain('a', 's')
  assert.deepEqual(shownTabs(wbGet()), ['thread:s', 'thread:m'])
})

test('a side-thread deep link opens that thread as a tab', async () => {
  setThreads('a', [th('m', { main: true }), th('s')])
  wbReset()
  wantThread('a', 's')
  await openMain('a', 'm')
  assert.deepEqual(wbGet().tabs.map((t) => t.id), ['thread:s'])
  assert.equal(wbGet().focus, 'thread:s')
})

test('a rail click after a deep link opens Main', async () => {
  setThreads('a', [th('m', { main: true }), th('s')])
  wbReset()
  wantThread('a', 's')
  await openMain('a', 'm')
  await openMain('a', 'm')
  assert.deepEqual(wbGet().tabs.map((t) => t.id), ['thread:s', 'thread:m'])
  assert.equal(wbGet().focus, 'thread:m')
})
