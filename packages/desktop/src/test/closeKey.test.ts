import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ThreadInfo } from '@boathouse/protocol'
import { closePlan, closeTarget, isCloseKey } from '../renderer/src/lib/closeKey'
import { planClose } from '../renderer/src/lib/threads'

const th = (id: string, o: Partial<ThreadInfo> = {}): ThreadInfo => ({ id, agentId: 'a', title: id, createdAt: 1, lastActivityAt: 1, archived: false, unread: false, state: 'idle', approval: false, lastMessage: '', pinned: false, order: 0, ...o })
const key = (o: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({ key: 'w', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })

test('closeTarget: layer beats tile beats tab', () => {
  assert.equal(closeTarget({ layer: true, tiled: true }), 'layer')
  assert.equal(closeTarget({ layer: true, tiled: false }), 'layer')
  assert.equal(closeTarget({ layer: false, tiled: true }), 'tile')
  assert.equal(closeTarget({ layer: false, tiled: false }), 'tab')
})

test('isCloseKey: plain Cmd/Ctrl+W only', () => {
  assert.equal(isCloseKey(key({ metaKey: true }), true), true)
  assert.equal(isCloseKey(key({ key: 'W', metaKey: true }), true), true)
  assert.equal(isCloseKey(key({ ctrlKey: true }), true), false)
  assert.equal(isCloseKey(key({ ctrlKey: true }), false), true)
  assert.equal(isCloseKey(key({ metaKey: true, shiftKey: true }), true), false) // Cmd+Shift+W is the window
  assert.equal(isCloseKey(key({ metaKey: true, altKey: true }), true), false)
  assert.equal(isCloseKey(key({ key: 'x', metaKey: true }), true), false)
})

test('planClose: opens the most recently active other live thread', () => {
  const p = planClose([th('a', { lastActivityAt: 5 }), th('b', { lastActivityAt: 9 }), th('c', { lastActivityAt: 7 }), th('old', { lastActivityAt: 99, archived: true })], 'a')
  assert.ok(p.kind === 'close')
  assert.equal(p.next.id, 'b')
  assert.equal(p.busy, false)
  assert.equal(p.empty, false)
})

test('planClose: only thread, unloaded list and unknown thread do not close anything', () => {
  assert.equal(planClose([th('a')], 'a').kind, 'only')
  assert.equal(planClose([th('a'), th('b', { archived: true })], 'a').kind, 'only')
  assert.equal(planClose(undefined, 'a').kind, 'none')
  assert.equal(planClose([th('b')], 'a').kind, 'none')
})

test('planClose: a running or queued thread asks first; an untitled one is empty', () => {
  for (const state of ['working', 'queued'] as const) {
    const p = planClose([th('a', { state }), th('b')], 'a')
    assert.ok(p.kind === 'close' && p.busy)
  }
  const e = planClose([th('a', { title: '' }), th('b')], 'a')
  assert.ok(e.kind === 'close' && e.empty)
})

test('⌘W on a Main-chat pane closes the pane when split, does nothing when it is the only pane, never archives', () => {
  assert.equal(closePlan({ main: true, tiled: true }), 'pane')
  assert.equal(closePlan({ main: true, tiled: false }), 'none')
  assert.equal(closePlan({ main: false, tiled: true }), 'pane')
  assert.equal(closePlan({ main: false, tiled: false }), 'tab')
})
