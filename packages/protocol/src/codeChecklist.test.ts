import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent } from './index.js'
import { codeChecklist, codeChecklistCalls, codeTodoSummary, codeTodosFrom } from './codeChecklist.js'

const ev = (...e: object[]): CodeEvent[] => e.map((x, i) => ({ seq: i + 1, at: 1, ...x })) as CodeEvent[]
const use = (id: string, name: string, input: object, more: object = {}) => ({ kind: 'tool_use', id, name, input, ...more })
const res = (toolUseId: string, tail: string, isError = false) => ({ kind: 'tool_result', toolUseId, tail, isError })
const view = (e: CodeEvent[]) => codeChecklist(e).map((t) => `${t.content}:${t.status}`)
const two = [use('a', 'TaskCreate', { subject: 'One' }), res('a', 'Task #1 created'), use('b', 'TaskCreate', { subject: 'Two' }), res('b', 'Task #2 created')]

test('live: the list follows each event as it arrives, and only the engine moves a status', () => {
  const all = ev(
    ...two,
    use('u1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }), res('u1', 'Updated task #1 status'),
    use('x', 'Bash', { command: 'pnpm test' }), res('x', 'all tests passed'), // a success that is not about the list
    use('u2', 'TaskUpdate', { taskId: '1', status: 'completed' }), res('u2', 'Updated task #1 status'),
    use('u3', 'TaskUpdate', { taskId: '2', status: 'in_progress', activeForm: 'Doing two' }),
    { kind: 'result', stopped: false }, // the turn ends
    { kind: 'status', state: 'stopped' },
  )
  const at = (n: number) => view(all.slice(0, n))
  assert.deepEqual(at(1), ['One:pending'])
  assert.deepEqual(at(4), ['One:pending', 'Two:pending'])
  assert.deepEqual(at(8), ['One:in_progress', 'Two:pending'], 'a passing command completes nothing')
  assert.deepEqual(at(9), ['One:completed', 'Two:pending'])
  assert.deepEqual(at(13), ['One:completed', 'Two:in_progress'], 'the turn ending and the session stopping leave the item in progress')
  assert.deepEqual(codeTodoSummary(codeChecklist(all)), { done: 1, total: 2, current: 'Doing two' })
})

test('a call that failed changed nothing: an update, a delete, a create and a whole list', () => {
  const both = ['One:pending', 'Two:pending']
  assert.deepEqual(view(ev(...two, use('u', 'TaskUpdate', { taskId: '1', status: 'completed' }))), ['One:completed', 'Two:pending'], 'shown at once, before its result')
  assert.deepEqual(view(ev(...two, use('u', 'TaskUpdate', { taskId: '1', status: 'completed' }), res('u', 'Task not found', true))), both)
  assert.deepEqual(view(ev(...two, use('u', 'TaskUpdate', { taskId: '1', status: 'deleted' }), res('u', 'denied', true))), both)
  assert.deepEqual(view(ev(...two, use('c', 'TaskCreate', { subject: 'Three' }), res('c', 'failed', true))), both)
  assert.deepEqual(view(ev(...two, use('w', 'TodoWrite', { todos: 'not a list' }), res('w', 'Invalid input', true))), both)
  // side by side: only the one that failed is taken back, whatever the order of the results
  assert.deepEqual(view(ev(...two, use('u1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }), use('u2', 'TaskUpdate', { taskId: '1', status: 'completed' }), res('u2', 'ok'), res('u1', 'no', true))), ['One:completed', 'Two:pending'])
})

test('ids: from the results, also out of order; a task made after a delete does not take its number; numbers that start again are a new list', () => {
  assert.deepEqual(view(ev(use('a', 'TaskCreate', { subject: 'A' }), use('b', 'TaskCreate', { subject: 'B' }), res('b', 'Task #1 created'), res('a', 'Task #2 created'), use('u', 'TaskUpdate', { taskId: '1', status: 'completed' }))), ['A:pending', 'B:completed'])
  assert.deepEqual(view(ev(...two, use('d', 'TaskUpdate', { taskId: '2', status: 'deleted' }), use('c', 'TaskCreate', { subject: 'Three' }), res('c', 'Task #3 created'), use('u', 'TaskUpdate', { taskId: '3', status: 'completed' }))), ['One:pending', 'Three:completed'])
  assert.deepEqual(view(ev(...two, use('n', 'TaskCreate', { subject: 'New' }), res('n', 'Task #1 created'))), ['New:pending'])
})

test('numbers that start again under a list with a gap at its low numbers are a new list from its first task on', () => {
  const make = (id: string, subject: string, n: number) => [use(id, 'TaskCreate', { subject }), res(id, `Task #${n} created`)]
  const go = (id: string, taskId: string) => use(id, 'TaskUpdate', { taskId, status: 'in_progress' })
  // #1 was deleted, then the conversation was cleared (same log)
  const gap = [...two, use('d', 'TaskUpdate', { taskId: '1', status: 'deleted' }), res('d', 'Updated task #1 deleted')]
  const again = [...gap, ...make('n1', 'New one', 1), ...make('n2', 'New two', 2), go('g', '1')]
  assert.deepEqual(view(ev(...again)), ['New one:in_progress', 'New two:pending'])
  assert.deepEqual(view(ev(...again).slice(0, gap.length + 2)), ['New one:pending'], 'the old list goes with the first new task, not when a number collides')
  // only #3 is left of a log an older version cut
  assert.deepEqual(view(ev(...make('o', 'Old three', 3), ...make('n1', 'New one', 1), ...make('n2', 'New two', 2), ...make('n3', 'New three', 3), go('g', '2'))), ['New one:pending', 'New two:in_progress', 'New three:pending'])
  // made side by side, the results in any order, and numbered in any order (one of them above every old number)
  const side = (a: number, b: number, c: number) => ev(...gap, ...['x', 'y', 'z'].map((id) => use(id, 'TaskCreate', { subject: id })), res('z', `Task #${c} created`), res('x', `Task #${a} created`), res('y', `Task #${b} created`), go('g', '1'), ...make('w', 'w', 4))
  assert.deepEqual(view(side(1, 2, 3)), ['x:in_progress', 'y:pending', 'z:pending', 'w:pending'])
  assert.deepEqual(view(side(3, 1, 2)), ['x:pending', 'y:in_progress', 'z:pending', 'w:pending'])
  assert.deepEqual(view(side(2, 3, 1)), ['x:pending', 'y:pending', 'z:in_progress', 'w:pending'])
})

test('one conversation that only counts up keeps its whole list: deletes, gaps and side-by-side tasks with late results are no restart', () => {
  assert.deepEqual(view(ev(
    ...two, use('d', 'TaskUpdate', { taskId: '1', status: 'deleted' }), res('d', 'ok'),
    use('c', 'TaskCreate', { subject: 'Four' }), use('e', 'TaskCreate', { subject: 'Three' }), res('e', 'Task #3 created'), res('c', 'Task #4 created'),
    use('f', 'TaskCreate', { subject: 'Nine' }), res('f', 'Task #9 created'), use('g', 'TaskCreate', { subject: 'Ten' }),
  )), ['Two:pending', 'Four:pending', 'Three:pending', 'Nine:pending', 'Ten:pending'])
})

test('a list longer than 50 tasks still shows the open one at its end', () => {
  const e = ev(...Array.from({ length: 60 }, (_, i) => [use(`c${i}`, 'TaskCreate', { subject: `T${i + 1}` }), res(`c${i}`, `Task #${i + 1} created`), ...(i < 59 ? [use(`u${i}`, 'TaskUpdate', { taskId: String(i + 1), status: 'completed' })] : [])]).flat())
  assert.deepEqual(codeTodoSummary(codeChecklist(e)), { done: 59, total: 60 })
  assert.equal(view(e).at(-1), 'T60:pending')
})

test('the calls a list is built from: the latest whole list and the task calls since, never a subagent\'s or a failed one', () => {
  const ids = (...e: object[]) => codeChecklistCalls(ev(...e)).map((c) => c.id)
  const w = (id: string, more = {}) => use(id, 'TodoWrite', { todos: [{ content: id, status: 'in_progress' }] }, more)
  assert.deepEqual(ids(w('w1'), use('x', 'Bash', {}), w('w2'), use('s', 'TaskCreate', { subject: 'sub' }, { agent: 'tester' }), w('w3', { agent: 'tester' })), ['w2'])
  assert.deepEqual(ids(use('old', 'TaskCreate', { subject: 'old' }), w('w1'), use('c', 'TaskCreate', { subject: 'New' }), use('l', 'TaskList', {})), ['w1', 'c'])
  assert.deepEqual(ids(w('w1'), w('w2'), res('w2', 'no', true)), ['w1'])
  assert.deepEqual(view(ev(w('w1'), use('c', 'TaskCreate', { subject: 'New' }))), ['New:pending'], 'task calls after a whole list start a new one')
  assert.deepEqual(view(ev(w('mine'), w('sub', { agent: 'tester' }))), ['mine:in_progress'])
})

test('an unknown status is pending, never done; an input that is no list gives none', () => {
  assert.deepEqual(codeTodosFrom({ todos: [{ content: 'a', status: 'done' }, { content: 'b', status: 'completed' }, { content: '' }] }).map((t) => t.status), ['pending', 'completed'])
  assert.deepEqual(codeTodosFrom('cut string'), [])
})
