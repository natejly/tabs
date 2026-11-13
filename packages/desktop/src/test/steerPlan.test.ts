import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, PlanItem } from '@boathouse/protocol'
import { latestPlan, pendingApproval, planHead, progress, showCard, stepRows } from '../renderer/src/lib/steerPlan'

const todos: PlanItem[] = [
  { id: 's1', content: 'Find venues', status: 'completed', result: '5 found' },
  { id: 's2', content: 'Get quotes', status: 'in_progress', dependsOn: ['s1'] },
  { id: 's3', content: 'Email the venue', status: 'pending', dependsOn: ['s2'] },
  { id: 's4', content: 'Book a table', status: 'cancelled', skipped: true, dependsOn: ['s3'] },
  { id: 's5', content: 'Extra', status: 'cancelled', dependsOn: ['s3'] },
  { id: 's6', content: 'Broken', status: 'failed', reason: 'timeout' },
]
const appr = { entryId: 'e1', approvalId: 'a1' }

test('rows map plan statuses to the five card states', () => {
  const r = stepRows(todos)
  assert.deepEqual(r.map((x) => x.status), ['done', 'running', 'next', 'skipped', 'skipped', 'failed'])
  assert.equal(r[2]!.open, true)
  assert.equal(r[1]!.open, false)
  assert.equal(r[2]!.sub, 'after Get quotes')
  assert.equal(r[3]!.byOwner, true)
  assert.equal(r[3]!.sub, 'Skipped by you')
  assert.equal(r[4]!.byOwner, false)
  assert.equal(r[4]!.sub, 'Not needed')
})

test('a pending approval turns the first running step into Needs you', () => {
  const r = stepRows(todos, appr)
  assert.equal(r[1]!.status, 'needs')
  assert.equal(r[1]!.approval?.entryId, 'e1')
  assert.equal(r[1]!.sub, 'Waiting for your approval')
  const two = stepRows([{ id: 'a', content: 'a', status: 'in_progress' }, { id: 'b', content: 'b', status: 'in_progress' }], appr)
  assert.deepEqual(two.map((x) => x.status), ['needs', 'running'])
})

test('a held pause says so on the running step', () => {
  assert.equal(stepRows(todos, undefined, true)[1]!.sub, 'Paused after this step')
  assert.equal(stepRows(todos, undefined, false)[1]!.sub, undefined)
})

test('head: paused beats needs beats working; pausing names the wait', () => {
  const r = stepRows(todos, appr)
  assert.equal(planHead(r, 'held').label, 'Paused')
  assert.equal(planHead(r, 'next').pausing, true)
  assert.equal(planHead(r, undefined).tone, 'needs')
  assert.equal(planHead(stepRows(todos), undefined).label, 'Working · step 2')
})

test('progress ignores skipped steps; the card hides when idle and not paused', () => {
  const r = stepRows(todos)
  assert.deepEqual(progress(r), { done: 1, total: 4 })
  assert.equal(showCard(r, true, undefined), true)
  assert.equal(showCard(r, false, undefined), false)
  assert.equal(showCard(r, false, 'held'), true)
  assert.equal(showCard(stepRows([{ id: 'a', content: 'a', status: 'completed' }]), true, undefined), false)
})

test('latestPlan and pendingApproval read the newest entries', () => {
  const e = (body: unknown, id: string) => ({ entryId: id, body }) as unknown as Entry
  const entries = [e({ kind: 'plan', todos: [] }, 'p1'), e({ kind: 'approval', status: 'approved', approvalId: 'x', title: 't', summary: 's' }, 'a0'), e({ kind: 'plan', todos, pause: 'held' }, 'p2'), e({ kind: 'approval', status: 'pending', approvalId: 'a1', title: 'T', summary: 'S', intent: 'Why' }, 'a1')]
  assert.equal(latestPlan(entries)?.entryId, 'p2')
  assert.equal(latestPlan(entries)?.pause, 'held')
  assert.equal(pendingApproval(entries)?.entryId, 'a1')
  assert.equal(pendingApproval(entries.slice(0, 3)), undefined)
})

test('the band pill and the plan chip use the same status word for each state', async () => {
  const { bandStatus } = await import('../renderer/src/lib/workitem')
  const word = (l: string) => l.split(' · ')[0]
  for (const st of ['thinking', 'working', 'idle']) {
    const band = bandStatus({ state: 'working', approval: false }, st).label
    assert.equal(word(planHead(stepRows(todos), undefined, st).label), band)
    assert.equal(planHead(stepRows(todos), undefined, st).label, `${band} · step 2`)
  }
  assert.equal(planHead(stepRows(todos, appr), undefined, 'thinking').label, bandStatus({ state: 'working', approval: true }, 'thinking').label)
})
