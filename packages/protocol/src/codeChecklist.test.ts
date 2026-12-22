import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeEvent } from './index.js'
import { codeChecklist, codeTodoSummary, codeTodosFrom, isChecklistSnapshot } from './codeChecklist.js'

const ev = (...e: object[]): CodeEvent[] => e.map((x, i) => ({ seq: i + 1, at: 1, ...x })) as CodeEvent[]
const use = (id: string, name: string, input: object, more: object = {}) => ({ kind: 'tool_use', id, name, input, ...more })
const res = (toolUseId: string, tail: string, isError = false) => ({ kind: 'tool_result', toolUseId, tail, isError })
const view = (e: CodeEvent[]) => codeChecklist(e).map((t) => `${t.id ?? '-'}:${t.content}:${t.status}`)

test('live: the list follows each event as it arrives, and only the engine moves a status', () => {
  const all = ev(
    use('a', 'TaskCreate', { subject: 'Read the code' }), res('a', 'Task #1 created successfully: Read the code'),
    use('b', 'TaskCreate', { subject: 'Write the fix' }), res('b', 'Task #2 created successfully: Write the fix'),
    use('u1', 'TaskUpdate', { taskId: '1', status: 'in_progress' }), res('u1', 'Updated task #1 status'),
    use('x', 'Bash', { command: 'pnpm test' }), res('x', 'all tests passed'), // a success that is not about the list
    use('u2', 'TaskUpdate', { taskId: '1', status: 'completed' }), res('u2', 'Updated task #1 status'),
    use('u3', 'TaskUpdate', { taskId: '2', status: 'in_progress' }),
    { kind: 'result', stopped: false }, // the turn ends
    { kind: 'status', state: 'stopped' },
  )
  const at = (n: number) => view(all.slice(0, n))
  assert.deepEqual(at(1), ['1:Read the code:pending'])
  assert.deepEqual(at(4), ['1:Read the code:pending', '2:Write the fix:pending'])
  assert.deepEqual(at(5), ['1:Read the code:in_progress', '2:Write the fix:pending'])
  assert.deepEqual(at(8), ['1:Read the code:in_progress', '2:Write the fix:pending'], 'a passing command completes nothing')
  assert.deepEqual(at(9), ['1:Read the code:completed', '2:Write the fix:pending'])
  assert.deepEqual(at(11), ['1:Read the code:completed', '2:Write the fix:in_progress'])
  assert.deepEqual(at(13), ['1:Read the code:completed', '2:Write the fix:in_progress'], 'the turn ending and the session stopping leave the item in progress')
  assert.deepEqual(codeTodoSummary(codeChecklist(all)), { done: 1, total: 2, current: 'Write the fix' })
})

test('a task call that failed changed nothing: the update, the delete and the create are taken back', () => {
  const base = [use('a', 'TaskCreate', { subject: 'One' }), res('a', 'Task #1 created'), use('b', 'TaskCreate', { subject: 'Two' }), res('b', 'Task #2 created')]
  assert.deepEqual(view(ev(...base, use('u', 'TaskUpdate', { taskId: '1', status: 'completed' }), res('u', 'Task not found', true))), ['1:One:pending', '2:Two:pending'])
  assert.deepEqual(view(ev(...base, use('u', 'TaskUpdate', { taskId: '1', status: 'deleted' }), res('u', 'denied', true))), ['1:One:pending', '2:Two:pending'])
  assert.deepEqual(view(ev(...base, use('c', 'TaskCreate', { subject: 'Three' }), res('c', 'failed', true))), ['1:One:pending', '2:Two:pending'])
  // shown at once, before its result: the update is live
  assert.deepEqual(view(ev(...base, use('u', 'TaskUpdate', { taskId: '2', status: 'in_progress' }))), ['1:One:pending', '2:Two:in_progress'])
})

test('retry: a new turn after a failed one carries the same list on', () => {
  const e = ev(
    use('a', 'TaskCreate', { subject: 'One' }), res('a', 'Task #1 created'),
    use('u', 'TaskUpdate', { taskId: '1', status: 'in_progress' }),
    { kind: 'result', failed: true }, { kind: 'status', state: 'failed' },
    { kind: 'note', text: 'Owner: continue', from: 'owner' }, { kind: 'status', state: 'running' },
    use('b', 'TaskCreate', { subject: 'Two' }), res('b', 'Task #2 created'),
    use('u2', 'TaskUpdate', { taskId: '1', status: 'completed' }),
  )
  assert.deepEqual(view(e.slice(0, 5)), ['1:One:in_progress'], 'failed: still in progress, not done and not reset')
  assert.deepEqual(view(e), ['1:One:completed', '2:Two:pending'])
})

test('reopen after a trim: a snapshot carries the ids, so later updates still find their task', () => {
  const snap = use('checklist-9', 'TodoWrite', { snapshot: true, todos: [{ id: '4', content: 'Read', status: 'completed' }, { id: '7', content: 'Write', status: 'in_progress', activeForm: 'Writing' }] })
  assert.equal(isChecklistSnapshot(ev(snap)[0]!), true)
  assert.deepEqual(view(ev(snap)), ['4:Read:completed', '7:Write:in_progress'])
  const e = ev(snap, use('u', 'TaskUpdate', { taskId: '7', status: 'completed' }), use('c', 'TaskCreate', { subject: 'Test' }))
  assert.deepEqual(view(e), ['4:Read:completed', '7:Write:completed', '8:Test:pending'])
  // a plain TodoWrite is a whole list of its own: task calls after it start a new list
  assert.deepEqual(view(ev(use('w', 'TodoWrite', { todos: [{ content: 'old', status: 'pending' }] }), use('c', 'TaskCreate', { subject: 'New' }))), ['1:New:pending'])
})

test('an unknown status is pending, never done; a subagent list is not the session list', () => {
  assert.deepEqual(codeTodosFrom({ todos: [{ content: 'a', status: 'done' }, { content: 'b', status: 'completed' }, { content: '' }] }).map((t) => t.status), ['pending', 'completed'])
  assert.deepEqual(codeTodosFrom('cut string'), [])
  assert.deepEqual(view(ev(use('w', 'TodoWrite', { todos: [{ content: 'mine', status: 'in_progress' }] }), use('s', 'TodoWrite', { todos: [{ content: 'sub', status: 'completed' }] }, { agent: 'tester' }), use('t', 'TaskCreate', { subject: 'sub task' }, { agent: 'tester' }))), ['-:mine:in_progress'])
})
