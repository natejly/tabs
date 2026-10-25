import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PlanItem, Routine } from '@boathouse/protocol'
import { buildTodoDag } from '../renderer/src/lib/todoDag'
import { splitRoutines } from '../renderer/src/lib/routineSplit'
import { visibleTasks } from '../renderer/src/lib/tasks'
import { subagentRows } from '../renderer/src/lib/subagents'
import { routineSubtitle } from '../renderer/src/lib/routines'

const t = (id: string, dependsOn?: string[], status: PlanItem['status'] = 'pending'): PlanItem => ({ id, content: id, status, dependsOn })

test('depth is longest path and unknown deps are ignored', () => {
  const { nodes, edges } = buildTodoDag([t('a'), t('b', ['a']), t('c', ['a', 'b', 'zz'])])
  assert.deepEqual(nodes.map((n) => n.depth), [0, 1, 2])
  assert.deepEqual(edges, [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'c' }])
})

test('cycles terminate', () => {
  const { nodes } = buildTodoDag([t('a', ['b']), t('b', ['a']), t('c', ['c'])])
  assert.equal(nodes.length, 3)
  assert.ok(nodes.every((n) => Number.isFinite(n.depth)))
})

test('missing ids fall back to position and state follows shown()', () => {
  const { nodes } = buildTodoDag([{ content: 'x', status: 'completed' }, { content: 'y', status: 'pending', dependsOn: ['1'] }])
  assert.deepEqual(nodes.map((n) => [n.id, n.state]), [['1', 'completed'], ['2', 'ready']])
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
  const { nodes, edges } = buildTodoDag([t('a', undefined, 'cancelled'), t('b', ['a']), { content: 'c', status: 'pending', dependsOn: ['b'] }])
  assert.deepEqual(nodes.map((n) => [n.id, n.state, n.depth]), [['b', 'failed', 1], ['3', 'waiting', 2]])
  assert.deepEqual(edges, [{ from: 'b', to: '3' }])
})

test('routineSubtitle', () => {
  const r = (trigger: unknown, state = 'active') => ({ trigger, state }) as unknown as Routine
  assert.equal(routineSubtitle(r({ kind: 'cron', cron: '*/10 * * * *' })), 'Every 10 minutes')
  assert.equal(routineSubtitle(r({ kind: 'cron', cron: '1 2 3 4 5 6' })), 'Custom schedule')
  assert.equal(routineSubtitle(r({ kind: 'cron', cron: '*/10 * * * *' }, 'paused')), 'Paused')
  assert.equal(routineSubtitle(r({ kind: 'webhook' })), 'Webhook')
  assert.match(routineSubtitle(r({ kind: 'once', at: new Date(2026, 9, 21, 20, 0).getTime() })), /^Once .*21 at .*8:00.*PM$|^Once .*21.* at .*20:00$/)
})
