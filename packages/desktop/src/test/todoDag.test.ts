import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PlanItem, Routine } from '@boathouse/protocol'
import { orderPlan } from '../renderer/src/lib/todoDag'
import { splitRoutines } from '../renderer/src/plugins/routines/routineSplit'
import { visibleTasks } from '../renderer/src/lib/tasks'
import { subagentRows } from '../renderer/src/lib/subagents'
import { routineSubtitle } from '../renderer/src/lib/routines'

const t = (id: string, dependsOn?: string[], status: PlanItem['status'] = 'pending'): PlanItem => ({ id, content: id, status, dependsOn })

test('orderPlan sorts by dependency, keeps ties in order, splits done, tolerates cycles', () => {
  const { open, done } = orderPlan([t('c', ['b']), t('b', ['a']), t('a', undefined, 'completed'), t('d'), t('x', ['zz'])])
  assert.deepEqual(open.map((r) => r.id), ['d', 'x', 'b', 'c'])
  assert.deepEqual(done.map((r) => r.id), ['a'])
  assert.equal(orderPlan([t('a', ['b']), t('b', ['a'])]).open.length, 2)
})

test('splitRoutines hides only done one-offs', () => {
  const r = (kind: string, state: string) => ({ trigger: { kind }, state }) as unknown as Routine
  const list = [r('once', 'done'), r('once', 'active'), r('cron', 'done'), r('cron', 'paused')]
  const { visible, completed } = splitRoutines(list)
  assert.equal(completed.length, 1)
  assert.equal(visible.length, 3)
  assert.deepEqual(splitRoutines([r('once', 'done')]).visible, [])
})

test('cancelled tasks never show', () => {
  const k = (id: string, status: string) => ({ id, kind: 'subagent' as const, status: status as 'running', startedAt: 1 })
  const all = [k('a', 'running'), k('b', 'cancelled'), k('c', 'done')]
  assert.deepEqual(visibleTasks(all).map((x) => x.id), ['a', 'c'])
  assert.deepEqual(subagentRows(all).map((x) => x.id), ['a', 'c'])
})

test('cancelled plan items are dropped but dependents keep their state', () => {
  const { open } = orderPlan([t('a', undefined, 'cancelled'), t('b', ['a']), { content: 'c', status: 'pending', dependsOn: ['b'] }])
  assert.deepEqual(open.map((r) => [r.id, r.state]), [['b', 'failed'], ['3', 'waiting']])
})

test('routineSubtitle', () => {
  const r = (trigger: unknown, state = 'active') => ({ trigger, state }) as unknown as Routine
  assert.equal(routineSubtitle(r({ kind: 'cron', cron: '*/10 * * * *' })), 'Every 10 minutes')
  assert.equal(routineSubtitle(r({ kind: 'cron', cron: '1 2 3 4 5 6' })), 'Custom schedule')
  assert.equal(routineSubtitle(r({ kind: 'cron', cron: '*/10 * * * *' }, 'paused')), 'Paused')
  assert.equal(routineSubtitle(r({ kind: 'webhook' })), 'Webhook')
  assert.match(routineSubtitle(r({ kind: 'once', at: new Date(2026, 9, 21, 20, 0).getTime() })), /^Once .*21 at .*8:00.*PM$|^Once .*21.* at .*20:00$/)
})
