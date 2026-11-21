import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPlan, formatPlan } from './planDag.js'

const item = (id: string, status: string, dependsOn?: string[]) => ({ id, content: id, status, ...(dependsOn ? { dependsOn } : {}) })

test('a list without dependsOn runs in order, and explicit independent items start three at a time', () => {
  const chain = applyPlan([
    { content: 'one', status: 'in_progress' },
    { content: 'two', status: 'pending' },
    { content: 'three', status: 'pending' },
  ])
  assert.deepEqual(chain.todos.map((t) => t.id), ['s1', 's2', 's3'])
  assert.deepEqual(chain.todos[1]!.dependsOn, ['s1'])
  assert.equal(chain.todos[1]!.state, 'waiting')
  assert.equal(chain.todos[1]!.reason, 'waiting on s1')
  assert.deepEqual(chain.started, [])
  const dag = applyPlan(['c', 'a', 'b', 'd', 'e'].map((id) => ({ id, content: id, status: 'pending', dependsOn: [] as string[] })))
  assert.deepEqual(dag.started, ['c', 'a', 'b'])
  assert.deepEqual(dag.ready, ['d', 'e'])
  assert.equal(dag.todos[3]!.state, 'ready')
})

test('completion starts dependents in list order, not id order', () => {
  const r = applyPlan([
    item('a', 'completed'),
    item('c', 'pending', ['a']),
    item('b', 'pending', ['a']),
  ])
  assert.deepEqual(r.started, ['c', 'b'])
  assert.deepEqual(r.todos.map((t) => t.status), ['completed', 'in_progress', 'in_progress'])
})

test('a full cap leaves newly unblocked dependents ready, in list order', () => {
  const r = applyPlan([
    item('a', 'completed'),
    item('r0', 'in_progress'),
    item('r1', 'in_progress'),
    item('r2', 'in_progress'),
    item('z', 'pending', ['a']),
    item('m', 'pending', ['a']),
  ])
  assert.deepEqual(r.started, [])
  assert.deepEqual(r.ready, ['z', 'm'])
  assert.equal(r.todos.find((t) => t.id === 'z')!.state, 'ready')
  assert.equal(r.todos.find((t) => t.id === 'm')!.state, 'ready')
})

test('in_progress is rejected until every dependency is completed', () => {
  assert.throws(
    () => applyPlan([item('a', 'pending'), item('b', 'in_progress', ['a'])]),
    /"b" can be in_progress only when a is completed/,
  )
})

test('more than three in_progress items are rejected', () => {
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, content: id, status: 'in_progress', dependsOn: [] as string[] }))
  assert.throws(() => applyPlan(items), /at most 3 items can be in_progress/)
})

test('cycles and unknown ids are rejected', () => {
  assert.throws(
    () => applyPlan([item('a', 'pending', ['b']), item('b', 'pending', ['a'])]),
    /cycle: a → b → a/,
  )
  assert.throws(
    () => applyPlan([item('a', 'pending', ['missing'])]),
    /unknown id "missing"/,
  )
  assert.throws(
    () => applyPlan([item('a', 'pending'), item('a', 'pending')]),
    /id "a" is used more than once/,
  )
})

test('failure and cancel fail every transitive dependent, naming the upstream', () => {
  const failed = applyPlan([
    item('a', 'failed'),
    item('b', 'pending', ['a']),
    item('c', 'in_progress', ['b']),
  ])
  assert.deepEqual(failed.todos.map((t) => t.status), ['failed', 'failed', 'failed'])
  assert.equal(failed.todos[1]!.reason, 'failed because a (failed)')
  assert.equal(failed.todos[1]!.state, 'failed')
  assert.equal(failed.todos[1]!.blockedBy, 'a')
  assert.equal(failed.todos[2]!.reason, 'failed because b (failed)')
})

test('a cancelled step is skipped: what waits on it still runs (A3)', () => {
  const r = applyPlan([item('a', 'completed'), item('b', 'cancelled', ['a']), item('c', 'pending', ['b']), item('d', 'pending', ['c'])])
  assert.deepEqual(r.todos.map((t) => t.status), ['completed', 'cancelled', 'in_progress', 'pending'])
  assert.deepEqual(r.started, ['c'])
  assert.equal(r.todos[3]!.state, 'waiting')
  // a real failure upstream still fails everything below it
  const f = applyPlan([item('a', 'failed'), item('b', 'cancelled', ['a']), item('c', 'pending', ['b'])])
  assert.deepEqual(f.todos.map((t) => t.status), ['failed', 'failed', 'failed'])
})

test('when several upstreams have failed, the reason names the earliest in list order', () => {
  const r = applyPlan([
    item('d', 'failed'),
    item('a', 'failed'),
    item('c', 'pending', ['a', 'd']),
  ])
  assert.equal(r.todos[2]!.reason, 'failed because d (failed)')
  assert.equal(r.todos[2]!.blockedBy, 'd')
})

test('retrying a failed node resets downstream to pending', () => {
  const prev = applyPlan([
    item('a', 'failed'),
    item('b', 'pending', ['a']),
    item('c', 'pending', ['b']),
  ]).todos
  const r = applyPlan([
    item('a', 'pending'),
    item('b', 'failed', ['a']),
    item('c', 'completed', ['b']),
  ], prev)
  assert.equal(r.todos[0]!.status, 'in_progress')
  assert.equal(r.todos[1]!.status, 'pending')
  assert.equal(r.todos[1]!.state, 'waiting')
  assert.equal(r.todos[1]!.reason, 'waiting on a')
  assert.equal(r.todos[2]!.status, 'pending')
  assert.equal(r.todos[2]!.state, 'waiting')
  assert.equal(r.todos[2]!.blockedBy, undefined)
})

test('a dependent of another still-failed node stays failed after a retry', () => {
  const prev = applyPlan([
    item('a', 'failed'),
    item('d', 'failed'),
    item('c', 'pending', ['a', 'd']),
  ]).todos
  const r = applyPlan([
    item('a', 'completed'),
    item('d', 'failed'),
    item('c', 'failed', ['a', 'd']),
  ], prev)
  assert.equal(r.todos.find((t) => t.id === 'c')!.status, 'failed')
  assert.equal(r.todos.find((t) => t.id === 'c')!.reason, 'failed because d (failed)')
})

test('a rejected update does not change the previous list', () => {
  const prev = applyPlan([item('a', 'completed'), item('b', 'pending', ['a'])]).todos
  const snapshot = structuredClone(prev)
  assert.throws(() => applyPlan([item('a', 'pending'), item('b', 'in_progress', ['a'])], prev))
  assert.deepEqual(prev, snapshot)
})

test('the tool result includes each item state and reason', () => {
  const r = applyPlan([item('a', 'in_progress'), item('b', 'pending', ['a'])])
  const text = formatPlan(r)
  assert.match(text, /0\/2 done/)
  assert.match(text, /Running 1\/3/)
  assert.match(text, /b \[waiting\] b dependsOn a \(waiting on a\)/)
})

test('a complex DAG: transitive failure, several prerequisites, retry, and an unrelated branch', () => {
  const base = [
    item('a', 'failed'),
    item('b', 'pending', ['a']),
    item('c', 'in_progress', ['b']),
    item('d', 'pending', ['b', 'e']),
    item('e', 'in_progress'),
    item('f', 'pending', ['e']),
  ]
  const failed = applyPlan(base)
  assert.deepEqual(failed.todos.filter((t) => t.status === 'failed').map((t) => t.id), ['a', 'b', 'c', 'd'])
  assert.equal(failed.todos.find((t) => t.id === 'd')!.reason, 'failed because b (failed)')
  assert.equal(failed.todos.find((t) => t.id === 'e')!.status, 'in_progress')
  assert.equal(failed.todos.find((t) => t.id === 'f')!.state, 'waiting')
  assert.equal(failed.todos.find((t) => t.id === 'f')!.reason, 'waiting on e')
  const prev = failed.todos
  const retried = applyPlan([
    item('a', 'pending'),
    item('b', 'failed', ['a']),
    item('c', 'failed', ['b']),
    item('d', 'failed', ['b', 'e']),
    item('e', 'in_progress'),
    item('f', 'pending', ['e']),
  ], prev)
  assert.equal(retried.todos.find((t) => t.id === 'a')!.status, 'in_progress')
  for (const id of ['b', 'c', 'd']) {
    assert.equal(retried.todos.find((t) => t.id === id)!.status, 'pending', id)
    assert.equal(retried.todos.find((t) => t.id === id)!.state, 'waiting', id)
  }
  assert.equal(retried.todos.find((t) => t.id === 'e')!.status, 'in_progress')
  assert.equal(retried.todos.find((t) => t.id === 'f')!.state, 'waiting')
  assert.equal(retried.todos.find((t) => t.id === 'f')!.reason, 'waiting on e')
  const both = applyPlan([
    item('p', 'failed'),
    item('q', 'failed'),
    item('r', 'pending', ['p', 'q']),
    item('s', 'completed'),
  ])
  assert.equal(both.todos.find((t) => t.id === 'r')!.status, 'failed')
  assert.equal(both.todos.find((t) => t.id === 's')!.status, 'completed')
})
