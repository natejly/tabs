import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeChecklist, type CodeEvent } from '@boathouse/protocol'
import { openTodos } from './handoff.js'
import { capEventInput } from './plan.js'

const ev = (...e: object[]): CodeEvent[] => e.map((x, i) => ({ seq: i + 1, at: 1, ...x })) as CodeEvent[]
const use = (id: string, name: string, input: unknown) => ({ kind: 'tool_use', id, name, input: capEventInput(name, input) })
const res = (toolUseId: string, tail: string, isError = false) => ({ kind: 'tool_result', toolUseId, tail, isError })

test('a task call keeps its fields however long its description is, so the task is on the list', () => {
  assert.deepEqual(capEventInput('TaskCreate', { subject: 'Write the fix', description: 'd'.repeat(6000), activeForm: 'Writing the fix', metadata: { a: 1 } }), { subject: 'Write the fix', description: 'd'.repeat(500), activeForm: 'Writing the fix' })
  assert.deepEqual(capEventInput('TaskUpdate', { taskId: 3, status: 'completed', description: 'x'.repeat(6000) }), { taskId: '3', status: 'completed', description: 'x'.repeat(500) })
  assert.deepEqual(codeChecklist(ev(use('a', 'TaskCreate', { subject: 'Write the fix', description: 'd'.repeat(6000) }))), [{ content: 'Write the fix', status: 'pending' }])
})

test('hand-off: open items come from the task list too, and a stopped session keeps its item in progress', () => {
  const tasks = [use('a', 'TaskCreate', { subject: 'Read the code' }), res('a', 'Task #1 created'), use('b', 'TaskCreate', { subject: 'Write the fix' }), res('b', 'Task #2 created'), use('u1', 'TaskUpdate', { taskId: '1', status: 'completed' }), use('u2', 'TaskUpdate', { taskId: '2', status: 'in_progress' })]
  assert.deepEqual(openTodos(ev(...tasks, { kind: 'result', stopped: true }, { kind: 'status', state: 'stopped' })), ['- [~] Write the fix'])
  assert.deepEqual(openTodos(ev(use('w', 'TodoWrite', { todos: [{ content: 'an old list', status: 'pending' }] }), ...tasks, use('u3', 'TaskUpdate', { taskId: '2', status: 'completed' }))), [], 'a finished task list does not bring an older list back')
  assert.deepEqual(openTodos(ev(use('p', 'update_plan', { plan: [{ step: 'by another name', status: 'in_progress' }] }))), ['- [~] by another name'])
})

test('hand-off: a list the tab does not show is not open work: one that came back as an error, or a subagent\'s, under any name', () => {
  const list = { todos: [{ content: 'an item', status: 'pending' }] }
  for (const name of ['TodoWrite', 'todowrite', 'update_plan']) {
    assert.deepEqual(openTodos(ev(use('w', name, list), res('w', 'denied', true))), [], `${name}: failed`)
    assert.deepEqual(openTodos(ev({ ...use('w', name, list), agent: 'tester' }, res('w', 'ok'))), [], `${name}: a subagent's`)
    assert.deepEqual(openTodos(ev(use('w', name, list), res('w', 'ok'), { ...use('s', name, { todos: [{ content: 'sub item', status: 'pending' }] }), agent: 'tester' }, use('x', name, { todos: [] }), res('x', 'denied', true))), ['- [ ] an item'], `${name}: the session's last good list`)
  }
})
