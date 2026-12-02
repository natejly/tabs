import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, PlanItem } from '@boathouse/protocol'
import { canDo, latestPlan, pendingApproval, planDiff, planHead, progress, showCard, stepRows } from '../renderer/src/lib/steerPlan'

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

test('progress ignores skipped steps; the card shows while a step can still go or has failed, and hides for a finished plan', () => {
  const r = stepRows(todos)
  assert.deepEqual(progress(r), { done: 1, total: 4 })
  assert.equal(showCard(r), true)
  assert.equal(showCard(stepRows([{ id: 'a', content: 'a', status: 'completed' }])), false)
  assert.equal(showCard(stepRows([{ id: 'a', content: 'a', status: 'completed' }, { id: 'b', content: 'b', status: 'failed' }])), true, 'a failed step is retried from the card')
  assert.equal(showCard(stepRows([{ id: 'a', content: 'a', status: 'completed' }]), { status: 'proposed' }), true)
})

test('idle plan says Ready; a running one keeps its working words', () => {
  assert.equal(planHead(stepRows(todos), undefined, 'working', false).label, 'Ready')
  assert.equal(planHead(stepRows(todos), 'held', 'working', false).label, 'Paused')
})

test('which actions each step state allows', () => {
  const t = (status: PlanItem['status']): PlanItem => ({ id: 'x', content: 'x', status })
  const none = { edit: false, skip: false, retry: false, remove: false, up: false, down: false }
  assert.deepEqual(canDo(t('completed'), t('pending'), t('pending')), none)
  assert.deepEqual(canDo(t('in_progress'), t('pending'), t('pending')), none)
  assert.deepEqual(canDo(t('pending'), t('pending'), t('pending')), { edit: true, skip: true, retry: false, remove: true, up: true, down: true })
  assert.deepEqual(canDo(t('failed'), t('completed'), t('failed')), { edit: true, skip: true, retry: true, remove: false, up: false, down: false })
  assert.deepEqual(canDo(t('cancelled'), t('pending'), undefined), { edit: false, skip: false, retry: false, remove: true, up: true, down: false })
  // a step cannot move above one that has started or finished, or below one
  assert.equal(canDo(t('pending'), t('completed'), t('pending')).up, false)
  assert.equal(canDo(t('pending'), t('pending'), t('in_progress')).down, false)
  assert.equal(canDo(t('pending'), undefined, t('pending')).up, false)
  const r = stepRows(todos)
  assert.equal(r[0]!.can.edit, false) // done
  assert.equal(r[2]!.can.up, false) // s2 above it is running
  assert.equal(r[5]!.can.retry, true) // the failed one
})

test('diff: added, removed, changed and unchanged; a finished step is never removed', () => {
  const base: PlanItem[] = [{ id: 'a', content: 'A', status: 'completed' }, { id: 'b', content: 'B', status: 'failed' }, { id: 'c', content: 'C', status: 'pending' }, { id: 'd', content: 'D', status: 'pending' }]
  const next: PlanItem[] = [{ id: 'b', content: 'B better', status: 'pending' }, { id: 'c', content: 'C', status: 'pending' }, { id: 'e', content: 'E', status: 'pending' }]
  const d = planDiff(base, next)
  assert.deepEqual(d.added.map((t) => t.id), ['e'])
  assert.deepEqual(d.removed.map((t) => t.id), ['d'], 'a was left out but it is done: it stays')
  assert.deepEqual(d.changed.map((c) => [c.before.content, c.after.content]), [['B', 'B better']])
  assert.equal(d.kept, 1)
  assert.deepEqual(planDiff(base, base), { added: [], removed: [], changed: [], kept: 4 })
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

test('a step Stop took off in_progress, or left running when the run ended, reads Not finished (never spinning)', () => {
  const stopped = stepRows([{ id: 'a', content: 'a', status: 'completed' }, { id: 'b', content: 'b', status: 'pending', reason: 'Stopped before it finished' }])
  assert.deepEqual(stopped.map((r) => r.status), ['done', 'stopped'])
  const ended = stepRows([{ id: 'a', content: 'a', status: 'in_progress' }], undefined, false, true)
  assert.equal(ended[0]!.status, 'stopped')
  assert.equal(stepRows([{ id: 'a', content: 'a', status: 'in_progress' }])[0]!.status, 'running')
  assert.equal(showCard(ended), true)
})
