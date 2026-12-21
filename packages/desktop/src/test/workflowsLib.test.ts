import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkflowRun } from '@boathouse/protocol'
import { answerBody, keyOf, linkOf, needKind, NO_FILTERS, parseRunRef, reasonTarget, runRef, selectAfter, serverQuery, visibleRuns } from '../renderer/src/plugins/workflows/lib'

const run = (id: string, o: Partial<WorkflowRun>): WorkflowRun => ({ id, workflow: 'w', version: '1', status: 'done', tags: [], startedAt: 1, updatedAt: 1, ...o })

test('Needs you lists open questions, failed and paused runs; filters, search, order and skipped apply', () => {
  const runs = [
    run('q', { status: 'waiting', waiting: { kind: 'ask', name: 'a', text: 'Ship it?' }, startedAt: 3 }),
    run('f', { status: 'failed', error: 'boom', startedAt: 2, workflow: 'other' }),
    run('s', { status: 'skipped', startedAt: 5 }),
    run('d', { status: 'done', startedAt: 4 }),
    run('w', { status: 'waiting', waiting: { kind: 'wait', name: 'x' }, startedAt: 1 }),
  ]
  assert.deepEqual(runs.map(needKind), ['question', 'failed', null, null, null])
  assert.deepEqual(visibleRuns(runs, NO_FILTERS, 'needs').map((r) => r.id), ['q', 'f'])
  assert.deepEqual(visibleRuns(runs, { ...NO_FILTERS, kind: 'failed' }, 'needs').map((r) => r.id), ['f'])
  assert.deepEqual(visibleRuns(runs, { ...NO_FILTERS, order: 'oldest' }, 'all').map((r) => r.id), ['w', 'f', 'q', 'd'])
  assert.deepEqual(visibleRuns(runs, { ...NO_FILTERS, skipped: true }, 'all').map((r) => r.id)[0], 's')
  assert.deepEqual(visibleRuns(runs, { ...NO_FILTERS, text: 'ship' }, 'all').map((r) => r.id), ['q'])
  assert.deepEqual(visibleRuns(runs, { ...NO_FILTERS, workflow: 'other' }, 'all').map((r) => r.id), ['f'])
})

test('after an answer the selection moves to the next item; keys map as T3 documents', () => {
  assert.equal(selectAfter(['a', 'b', 'c'], ['a', 'c'], 'b'), 'c')
  assert.equal(selectAfter(['a', 'b', 'c'], ['a', 'b'], 'c'), 'b')
  assert.equal(selectAfter(['a'], [], 'a'), null)
  assert.equal(selectAfter(['a', 'b'], ['a', 'b'], 'b'), 'b')
  assert.deepEqual([keyOf({ key: 'j' }), keyOf({ key: 'K' }), keyOf({ key: '3' }), keyOf({ key: '/' }), keyOf({ key: 'r', metaKey: true }), keyOf({ key: 'x' })], [{ act: 'move', by: 1 }, { act: 'move', by: -1 }, { act: 'pick', n: 3 }, { act: 'filter' }, null, null])
  assert.equal(linkOf(run('x', { subject: 'https://github.com/o/r/pull/1' })), 'https://github.com/o/r/pull/1')
  assert.equal(linkOf(run('x', { subject: 'issue 12' })), null)
})

test('R answers with a reason on a question and still resumes a failed run; a run on a linked computer keeps its server in routes and tab refs', () => {
  assert.deepEqual(keyOf({ key: 'r' }), { act: 'reason' }) // was Resume in P84: the reason key now (Resume is still R on a failed or paused run)
  assert.equal(reasonTarget(run('q', { status: 'waiting', waiting: { kind: 'ask', name: 'a' } })), 'reason')
  assert.equal(reasonTarget(run('f', { status: 'failed' })), 'resume')
  assert.equal(reasonTarget(run('d', { status: 'done' })), null)
  assert.equal(reasonTarget(null), null)
  assert.deepEqual(answerBody('ok?', 'yes', '  checked  '), { name: 'ok?', choice: 'yes', reason: 'checked' })
  assert.deepEqual(answerBody('ok?', null, '   '), { name: 'ok?', choice: null })
  assert.equal(serverQuery('p 1'), '?server=p%201')
  assert.equal(serverQuery('this'), '')
  assert.equal(serverQuery('all'), '')
  assert.equal(runRef({ id: 'r1' }), 'r1')
  assert.equal(runRef({ id: 'r1', server: { id: 'this' } }), 'r1')
  assert.deepEqual(parseRunRef(runRef({ id: 'r1', server: { id: 'p9' } })), { server: 'p9', id: 'r1' })
  assert.deepEqual(parseRunRef('r1'), { id: 'r1' })
})
