const mem = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { noteSelected } from '../renderer/src/lib/bus'
import { segmentOf, stageGet, stageReset } from '../renderer/src/lib/stage'
import { openEventLine } from '../renderer/src/lib/eventline'

test('event line clicks open Settings or the side panel', () => {
  stageReset(); noteSelected('b1')
  const go: string[] = []
  const reveal: string[] = []
  const nav = (t: string) => go.push(t)
  const see = (id: string) => reveal.push(id)
  openEventLine({ kind: 'routine', id: 'r1' }, nav, see)
  openEventLine({ kind: 'memory' }, nav, see)
  assert.deepEqual(go, ['settings:bots', 'settings:memory'])
  assert.deepEqual(reveal, ['routine-r1'])
  openEventLine({ kind: 'todo' }, nav, see)
  assert.equal(segmentOf('b1'), 'Details') // a segment of the Stage panel, which shows
  assert.equal(stageGet().shown, true)
  openEventLine({ kind: 'subagent', id: 's1' }, nav, see)
  assert.equal(stageGet().current, 'pane:b1:Subagents')
  const opened: string[] = []
  openEventLine({ kind: 'code', id: 'c2' }, nav, see, (id) => opened.push(id)) // a coding task's line opens its Log in the side viewer
  assert.deepEqual(opened, ['c2'])
  openEventLine({ kind: 'code', id: 'c1' }, nav, see) // nowhere to open it: nothing happens, and no Coding tab is requested
  assert.equal(stageGet().items.some((i) => i.ref === 'Coding'), false)
})
