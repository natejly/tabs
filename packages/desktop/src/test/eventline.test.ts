import assert from 'node:assert/strict'
import { test } from 'node:test'
import { consumePane } from '../renderer/src/lib/bus'
import { openEventLine } from '../renderer/src/lib/eventline'

test('event line clicks open Settings or the side panel', () => {
  const go: string[] = []
  const reveal: string[] = []
  const nav = (t: string) => go.push(t)
  const see = (id: string) => reveal.push(id)
  openEventLine({ kind: 'routine', id: 'r1' }, nav, see)
  openEventLine({ kind: 'memory' }, nav, see)
  assert.deepEqual(go, ['settings:routines', 'settings:memory'])
  assert.deepEqual(reveal, ['routine-r1'])
  openEventLine({ kind: 'todo' }, nav, see)
  assert.deepEqual(consumePane(), { tab: 'Details', focus: undefined })
  openEventLine({ kind: 'subagent', id: 's1' }, nav, see)
  assert.deepEqual(consumePane(), { tab: 'Subagents', focus: 's1' })
  openEventLine({ kind: 'code', id: 'c1' }, nav, see)
  assert.deepEqual(consumePane(), { tab: 'Coding', focus: 'c1' })
  const opened: string[] = []
  openEventLine({ kind: 'code', id: 'c2' }, nav, see, (id) => opened.push(id)) // a session that ended opens directly, with or without a Coding tab
  assert.deepEqual(opened, ['c2'])
  assert.equal(consumePane(), null)
})
