import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeChecklist, isChecklistSnapshot, type CodeEvent } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec } from './fakesdk.js'
import { openTodos } from './handoff.js'
import { capEventInput } from './plan.js'
import { addEvent, eventKeep, events, sessions } from './store.js'

// A coding session's checklist from the stored events: what the tab shows when it is opened again, and what a hand-off tells the next agent.
const view = (e: CodeEvent[]) => codeChecklist(e).map((t) => `${t.id ?? '-'}:${t.content}:${t.status}`)

function withSession(fn: (x: { ctx: ReturnType<typeof makeCtx>['ctx']; id: string; add(e: object): void; all(): CodeEvent[] }) => void, keep = 20): void {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const was = eventKeep.n
  eventKeep.n = keep
  try {
    const rec = newRec(ctx.agents.ensureMain().id, root, { state: 'running', live: true })
    sessions(ctx).put(rec)
    fn({ ctx, id: rec.id, add: (e) => void addEvent(ctx, rec.id, e as never), all: () => events(ctx, rec.id, 0, 1000) })
  } finally { eventKeep.n = was; cleanup() }
}
const use = (id: string, name: string, input: unknown) => ({ kind: 'tool_use', id, name, input: capEventInput(name, input) })
const res = (toolUseId: string, tail: string, isError = false) => ({ kind: 'tool_result', toolUseId, tail, isError })

test('a task call keeps its fields however long its description is, so the task is on the list', () => {
  const c = capEventInput('TaskCreate', { subject: 'Write the fix', description: 'd'.repeat(6000), activeForm: 'Writing the fix', metadata: { a: 1 } }) as Record<string, string>
  assert.equal(c.subject, 'Write the fix')
  assert.equal(c.description!.length, 500)
  assert.equal(c.activeForm, 'Writing the fix')
  assert.deepEqual(capEventInput('TaskUpdate', { taskId: 3, status: 'completed', description: 'x'.repeat(6000) }), { taskId: '3', status: 'completed', description: 'x'.repeat(500) })
  const e = [{ seq: 1, at: 1, ...use('a', 'TaskCreate', { subject: 'Write the fix', description: 'd'.repeat(6000) }) }] as CodeEvent[]
  assert.deepEqual(view(e), ['1:Write the fix:pending'])
})

test('reopen: a long session whose early task calls were trimmed still shows the whole list, and later updates land on it', () => withSession(({ add, all }) => {
  add(use('a', 'TaskCreate', { subject: 'Read the code' })); add(res('a', 'Task #1 created successfully: Read the code'))
  add(use('b', 'TaskCreate', { subject: 'Write the fix' })); add(res('b', 'Task #2 created successfully: Write the fix'))
  add(use('c', 'TaskCreate', { subject: 'Run the tests' })); add(res('c', 'Task #3 created successfully: Run the tests'))
  add(use('u1', 'TaskUpdate', { taskId: '1', status: 'completed' }))
  add(use('u2', 'TaskUpdate', { taskId: '2', status: 'in_progress' }))
  const before = view(all())
  assert.deepEqual(before, ['1:Read the code:completed', '2:Write the fix:in_progress', '3:Run the tests:pending'])
  for (let i = 0; i < 40; i++) { add(use(`x${i}`, 'Bash', { command: `echo ${i}` })); add(res(`x${i}`, 'ok')) } // far past what the log keeps
  const stored = all()
  assert.ok(stored.length <= 21, 'the log was trimmed')
  assert.equal(stored.some((e) => e.kind === 'tool_use' && e.name === 'TaskCreate'), false, 'the calls that built the list are gone')
  assert.equal(stored.filter(isChecklistSnapshot).length <= 1, true)
  assert.deepEqual(view(stored), before, 'a tab opened now reads the same list')
  add(use('u3', 'TaskUpdate', { taskId: '2', status: 'completed' }))
  add(use('d', 'TaskCreate', { subject: 'Open the PR' }))
  assert.deepEqual(view(all()), ['1:Read the code:completed', '2:Write the fix:completed', '3:Run the tests:pending', '4:Open the PR:pending'])
  assert.deepEqual(openTodos(all()), ['- [ ] Run the tests', '- [ ] Open the PR'])
}))

test('trim: one snapshot covers a run of task calls, and a session whose newest whole list is still stored gets none', () => {
  withSession(({ add, all }) => {
    for (let i = 1; i <= 6; i++) { add(use(`c${i}`, 'TaskCreate', { subject: `Task ${i}` })); add(res(`c${i}`, `Task #${i} created`)) }
    for (let i = 0; i < 30; i++) add({ kind: 'text', text: `line ${i}` })
    assert.equal(all().filter(isChecklistSnapshot).length, 1, 'six trimmed creates, one snapshot')
    assert.equal(codeChecklist(all()).length, 6)
    for (let i = 0; i < 30; i++) add({ kind: 'text', text: `more ${i}` }) // the snapshot itself is trimmed in turn
    assert.equal(all().filter(isChecklistSnapshot).length, 1)
    assert.equal(codeChecklist(all()).length, 6)
  })
  withSession(({ add, all }) => { // Codex and ACP send the whole list each time
    for (let i = 0; i < 60; i++) { add(use(`w${i}`, 'TodoWrite', { todos: [{ content: 'step', status: i % 2 ? 'in_progress' : 'pending' }] })); add({ kind: 'text', text: `t${i}` }) }
    assert.equal(all().some(isChecklistSnapshot), false)
    assert.deepEqual(view(all()), ['-:step:in_progress'])
  })
})

test('hand-off: open items come from the task list too, and a stopped session keeps its item in progress', () => {
  const e = [use('a', 'TaskCreate', { subject: 'Read the code' }), res('a', 'Task #1 created'), use('b', 'TaskCreate', { subject: 'Write the fix' }), res('b', 'Task #2 created'), use('u1', 'TaskUpdate', { taskId: '1', status: 'completed' }), use('u2', 'TaskUpdate', { taskId: '2', status: 'in_progress' }), { kind: 'result', stopped: true }, { kind: 'status', state: 'stopped' }]
    .map((x, i) => ({ seq: i + 1, at: 1, ...x })) as CodeEvent[]
  assert.deepEqual(openTodos(e), ['- [~] Write the fix'])
})
