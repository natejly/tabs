import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clickTarget, groupNotes } from '../main/logic'
import { parseChatLink } from '../main/remote'
import type { ThreadInfo } from '@boathouse/protocol'
import { oldThreads, threadStatus, threadTitle } from '../renderer/src/lib/threads'
import { openMain } from '../renderer/src/lib/mainChat'
import { loadState, shownTabs, wbGet, wbReset } from '../renderer/src/lib/workbench'

const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) } // the workbench store saves on every change
const th = (id: string, o: Partial<ThreadInfo> = {}): ThreadInfo => ({ id, agentId: 'a', title: id, createdAt: 1, lastActivityAt: 1, state: 'idle', approval: false, lastMessage: '', ...o })

test('a Bot has one chat: Main is labeled, every other row is an old thread, newest first', () => {
  assert.equal(threadTitle(th('m', { main: true, title: 'Plan the trip' })), 'Main chat')
  assert.equal(threadTitle(th('s', { title: '' })), 'Old thread')
  assert.deepEqual(oldThreads([th('a', { lastActivityAt: 9 }), th('m', { main: true, lastActivityAt: 99 }), th('b', { lastActivityAt: 5 })]).map((t) => t.id), ['a', 'b'])
  assert.deepEqual(oldThreads(undefined), [])
})

test('status: running, waiting on you, or nothing', () => {
  assert.equal(threadStatus(th('m', { state: 'working' })), 'working')
  assert.equal(threadStatus(th('m', { state: 'queued' })), 'needs')
  assert.equal(threadStatus(th('m', { approval: true })), 'needs')
  assert.equal(threadStatus(th('m')), undefined)
})

test('notification links open the Bot\'s chat; a pushed ?thread= suffix is tolerated and ignored', () => {
  assert.equal(clickTarget({ agentId: 'a' }), 'chat:a')
  const note = (sessionId?: string) => ({ agentId: 'a', agentName: 'A', title: 't', body: 'b', ...(sessionId ? { sessionId } : {}) })
  assert.equal(groupNotes([note('s1'), note('s1')]).length, 1)
  assert.equal(parseChatLink('boathouse://chat/bot-1?thread=abc~p1'), 'bot-1')
  assert.equal(parseChatLink('boathouse://chat/bot-1'), 'bot-1')
})

test('a Bot click shows its one chat as a pane, never a tab, and refocuses it', () => {
  wbReset()
  openMain('a')
  assert.deepEqual(shownTabs(wbGet()), ['main:a'])
  assert.equal(wbGet().tabs.length, 0)
  openMain('b', { beside: true })
  assert.deepEqual(shownTabs(wbGet()), ['main:a', 'main:b'])
  openMain('a')
  assert.equal(wbGet().focus, 'main:a')
  assert.deepEqual(shownTabs(wbGet()), ['main:a', 'main:b'])
})

test('chat tabs from before (kind thread) are dropped on load; other tabs stay', () => {
  const st = { getItem: () => JSON.stringify({ v: 2, tabs: [{ id: 'thread:t1', kind: 'thread', ref: 't1', botId: 'a', title: 'x' }, { id: 'file:f', kind: 'file', ref: 'f', botId: 'a', title: 'f' }], focus: { kind: 'tab', tabId: 'thread:t1' } }), setItem: () => {}, removeItem: () => {} }
  const s = loadState(st)
  assert.deepEqual(s.tabs.map((t) => t.kind), ['file'])
  assert.equal(s.focus, 'file:f')
})
