import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { announcedByDock, dockShowsPlan } from '../renderer/src/lib/steerPlan'

const e = (entryId: string, body: Entry['body']): Entry => ({ entryId, agentId: 'a', sessionId: 's', at: 1, body } as unknown as Entry)
const plan = (status: string) => e('p1', { kind: 'plan', todos: [{ id: '1', content: 'one', status }, { id: '2', content: 'two', status: 'pending' }] } as Entry['body'])
const added = e('l1', { kind: 'event_line', text: 'Added 3 tasks', open: { kind: 'todo' } } as Entry['body'])
const done = e('l2', { kind: 'event_line', text: 'Completed task "one"', open: { kind: 'todo' } } as Entry['body'])

test('the dock shows a plan with open steps, not a finished one', () => {
  assert.equal(dockShowsPlan([plan('in_progress')], true), true)
  assert.equal(dockShowsPlan([plan('completed'), e('x', { kind: 'plan', todos: [{ id: '1', content: 'one', status: 'completed' }] } as Entry['body'])], true), false)
  assert.equal(dockShowsPlan([], true), false)
})

test('while the dock shows, plan cards and the announcing line hide; other lines and a dockless view keep them', () => {
  assert.equal(announcedByDock(plan('in_progress'), true), true)
  assert.equal(announcedByDock(added, true), true)
  assert.equal(announcedByDock(done, true), false)
  assert.equal(announcedByDock(plan('completed'), false), false)
  assert.equal(announcedByDock(added, false), false)
})
