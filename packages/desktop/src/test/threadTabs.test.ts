import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ThreadInfo } from '@boathouse/protocol'
import { splitThreads, stepThread, tabBudget, TAB_MAX, TAB_MIN } from '../renderer/src/lib/threads'

const th = (n: number, over: Partial<ThreadInfo> = {}): ThreadInfo => ({ id: `t${n}`, agentId: 'a', title: `T${n}`, createdAt: n, lastActivityAt: n * 10, archived: false, unread: false, state: 'idle', ...over })
const twelve = Array.from({ length: 12 }, (_, i) => th(i + 1))
const ids = (l: ThreadInfo[]) => l.map((t) => t.id)

test('tabBudget: as many as fit, between 2 and 5', () => {
  assert.equal(tabBudget(0), TAB_MIN)
  assert.equal(tabBudget(300), 2)
  assert.equal(tabBudget(420), 3)
  assert.equal(tabBudget(5000), TAB_MAX)
})

test('splitThreads: active + most recent fill the budget, shown in creation order', () => {
  const r = splitThreads(twelve, 't2', 5)
  assert.deepEqual(ids(r.strip), ['t2', 't9', 't10', 't11', 't12'])
  assert.equal(r.more.length, 7)
  assert.equal(r.all.length, 12)
  assert.deepEqual(ids(r.all), twelve.map((t) => t.id))
})

test('splitThreads: running and waiting threads outrank recency, and the active one outranks them', () => {
  const l = twelve.map((t) => (t.id === 't1' ? { ...t, state: 'working' as const } : t.id === 't3' ? { ...t, unread: true } : t))
  assert.deepEqual(ids(splitThreads(l, 't12', 4).strip), ['t1', 't3', 't11', 't12'])
  assert.deepEqual(ids(splitThreads(l, 't5', 2).strip), ['t3', 't5']) // budget runs out: active first, then the most recent busy one
})

test('splitThreads: order does not change when activity changes between the same set', () => {
  const a = splitThreads(twelve, 't12', 3).strip
  const b = splitThreads(twelve.map((t) => (t.id === 't11' ? { ...t, lastActivityAt: 5 } : t.id === 't10' ? { ...t, lastActivityAt: 999 } : t)), 't12', 3).strip
  assert.deepEqual(ids(a), ['t10', 't11', 't12'])
  assert.deepEqual(ids(b), ['t9', 't10', 't12'])
  assert.deepEqual(ids(b), [...ids(b)].sort((x, y) => Number(x.slice(1)) - Number(y.slice(1))))
})

test('splitThreads: a thread opened from More takes a tab and bumps the least recent', () => {
  const before = splitThreads(twelve, 't12', 5)
  assert.equal(ids(before.strip).includes('t3'), false)
  const after = splitThreads(twelve.map((t) => (t.id === 't3' ? { ...t, lastActivityAt: 10_000 } : t)), 't3', 5)
  assert.deepEqual(ids(after.strip), ['t3', 't10', 't11', 't12'].concat('t9').sort((x, y) => Number(x.slice(1)) - Number(y.slice(1))))
})

test('splitThreads: archived threads never get tabs; fewer threads than budget shows all', () => {
  const l = [th(1), th(2, { archived: true }), th(3)]
  const r = splitThreads(l, 't1', 5)
  assert.deepEqual(ids(r.strip), ['t1', 't3'])
  assert.deepEqual(ids(r.archived), ['t2'])
  assert.deepEqual(ids(r.all), ['t1', 't3'])
})

test('stepThread cycles through every thread, hidden ones included', () => {
  const all = splitThreads(twelve, 't12', 3).all
  assert.equal(stepThread(all, 't12', 1)?.id, 't1')
  assert.equal(stepThread(all, 't1', -1)?.id, 't12')
  assert.equal(stepThread(all, 't5', 1)?.id, 't6')
})
