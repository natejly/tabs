import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PlanItem, Routine } from '@boathouse/protocol'
import { buildTodoDag } from '../renderer/src/lib/todoDag'
import { splitRoutines } from '../renderer/src/lib/routineSplit'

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
