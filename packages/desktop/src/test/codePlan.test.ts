import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { cardModel } from '../renderer/src/plugins/claude-code/cardModel'
import { statusOf, type StatusSrc } from '../renderer/src/plugins/claude-code/status'
import { buildRows, drawable, lastPlanText, planTextFor, planAskId, todoHead, todoSummary, todosFrom, todosIdle, todosOf, type PlanRow } from '../renderer/src/plugins/claude-code/tab/model'
import { visible } from '../renderer/src/plugins/claude-code/tab/clean'

const ev = (...e: object[]): CodeEvent[] => e.map((x, i) => ({ seq: i + 1, at: 1, ...x })) as CodeEvent[]
const plans = (e: CodeEvent[], engine?: string): PlanRow[] => buildRows(e, { engine }).filter((r): r is PlanRow => r.kind === 'plan')

test('plan rows: a Claude ExitPlanMode is pending until its result; an error is a rejection, an ok result an acceptance', () => {
  const call = { kind: 'tool_use', id: 'p', name: 'ExitPlanMode', input: { plan: '1. a\n2. b' } }
  assert.deepEqual(plans(ev(call)).map((p) => [p.text, p.status]), [['1. a\n2. b', 'pending']])
  assert.equal(plans(ev(call, { kind: 'tool_result', toolUseId: 'p', tail: 'ok', isError: false }))[0]!.status, 'accepted')
  assert.equal(plans(ev(call, { kind: 'tool_result', toolUseId: 'p', tail: 'rejected', isError: true }))[0]!.status, 'rejected')
  assert.equal(buildRows(ev(call)).some((r) => r.kind === 'tool'), false) // no generic tool row for it
})
test('plan rows: a Codex plan is proposed until the owner or a Bot writes after it', () => {
  const e = [{ kind: 'tool_use', id: 'p', name: 'ExitPlanMode', input: { plan: 'x' } }, { kind: 'tool_result', toolUseId: 'p', tail: 'Plan proposed. Waiting for the owner.', isError: false }]
  assert.equal(plans(ev(...e))[0]!.status, 'proposed')
  assert.equal(plans(ev(...e, { kind: 'note', text: 'Owner: go', from: 'owner' }))[0]!.status, 'answered')
})
test('todos: the latest list of the session itself, normalised; a subagent list is its own; summary names the item in progress', () => {
  const e = ev(
    { kind: 'tool_use', id: 'a', name: 'TodoWrite', input: { todos: [{ content: 'old', status: 'pending' }] } },
    { kind: 'tool_use', id: 'b', name: 'TodoWrite', input: { todos: [{ content: 'read', status: 'completed' }, { content: 'write', status: 'in_progress', activeForm: 'Writing' }, { content: 'test', status: 'weird' }, { content: '' }] } },
    { kind: 'tool_use', id: 'c', name: 'TodoWrite', agent: 'tester', input: { todos: [{ content: 'sub', status: 'pending' }] } },
  )
  const t = todosOf(e)
  assert.deepEqual(t.map((x) => [x.content, x.status]), [['read', 'completed'], ['write', 'in_progress'], ['test', 'pending']])
  assert.deepEqual(todoSummary(t), { done: 1, total: 3, current: 'Writing' })
  assert.deepEqual(todosOf([]), [])
  assert.deepEqual(todosFrom('cut string'), []) // a capped input is a string
})
test('todos: Claude Code task tools build the checklist (ids from results, updates by taskId, deleted leaves), and are not transcript rows', () => {
  const e = ev(
    { kind: 'tool_use', id: 'w', name: 'TodoWrite', input: { todos: [{ content: 'old list', status: 'pending' }] } },
    { kind: 'tool_use', id: 'a', name: 'TaskCreate', input: { subject: 'Read the code', description: 'long', activeForm: 'Reading the code' } },
    { kind: 'tool_result', toolUseId: 'a', tail: 'Task #7 created successfully: Read the code', isError: false },
    { kind: 'tool_use', id: 'b', name: 'TaskCreate', input: { subject: 'Write the fix' } }, // no result yet: the next number
    { kind: 'tool_use', id: 'c', name: 'TaskCreate', input: { subject: 'Drop me' } },
    { kind: 'tool_result', toolUseId: 'c', tail: 'Task #9 created successfully: Drop me', isError: false },
    { kind: 'tool_use', id: 'd', name: 'TaskCreate', agent: 'tester', input: { subject: 'a subagent task' } },
    { kind: 'tool_use', id: 'u1', name: 'TaskUpdate', input: { taskId: '7', status: 'completed' } },
    { kind: 'tool_use', id: 'u2', name: 'TaskUpdate', input: { taskId: '8', status: 'in_progress', activeForm: 'Writing the fix' } },
    { kind: 'tool_use', id: 'u3', name: 'TaskUpdate', input: { taskId: '9', status: 'deleted' } },
    { kind: 'tool_use', id: 'u4', name: 'TaskUpdate', input: { taskId: '99', status: 'completed' } }, // unknown id: ignored
    { kind: 'tool_use', id: 'l', name: 'TaskList', input: {} },
  )
  const t = todosOf(e)
  assert.deepEqual(t.map((x) => [x.content, x.status]), [['Read the code', 'completed'], ['Write the fix', 'in_progress']])
  assert.deepEqual(todoSummary(t), { done: 1, total: 2, current: 'Writing the fix' })
  assert.equal(buildRows(e).some((r) => r.kind === 'tool'), false) // the checklist is their view
  assert.equal(buildRows(ev({ kind: 'tool_use', id: 'o', name: 'TaskOutput', input: { task_id: 'x' } })).some((r) => r.kind === 'tool'), true) // background-task tools stay rows
  // a TodoWrite after the task calls is the newer list
  assert.deepEqual(todosOf([...e, ...ev({ kind: 'tool_use', id: 'z', name: 'TodoWrite', input: { todos: [{ content: 'fresh', status: 'pending' }] } })]).map((x) => x.content), ['fresh'])
})
test('subagent calls carry their label on the row, and a Task call names the subagent type', () => {
  const rows = buildRows(ev({ kind: 'tool_use', id: 't', name: 'Task', input: { subagent_type: 'reviewer', description: 'check it' } }, { kind: 'tool_use', id: 'b', name: 'Bash', agent: 'reviewer', input: { command: 'ls' } })) as { summary: string; agent?: string }[]
  assert.equal(rows[0]!.summary, 'Subagent reviewer: check it')
  assert.equal(rows[1]!.agent, 'reviewer')
})
test('plan helpers: the waiting ask id only for ExitPlanMode; the last plan text; hidden characters are marked', () => {
  assert.equal(planAskId({ waiting: { kind: 'approval', approvalId: 'a', title: 't', toolName: 'ExitPlanMode' } }), 'a')
  assert.equal(planAskId({ waiting: { kind: 'approval', approvalId: 'a', title: 't', toolName: 'Bash' } }), undefined)
  assert.equal(lastPlanText(ev({ kind: 'tool_use', id: 'p', name: 'ExitPlanMode', input: { plan: 'one' } }, { kind: 'tool_use', id: 'q', name: 'ExitPlanMode', input: { plan: 'two' } })), 'two')
  assert.equal(visible('run rm‮ -rf'), 'run rm‹U+202E› -rf')
})
test('chat card: a plan ask is a compact Accept / Reject card; a long plan is read in the tab first', () => {
  const card = (w: object) => cardModel({ sessionId: 's', title: 't', repo: 'r', state: 'waiting', live: true, phase: 'needs_you', files: [], filesCount: 0, costUsd: 0, turns: 1, startedAt: 1, waiting: w } as never)
  const short = card({ kind: 'approval', approvalId: 'a', title: 'Claude Code: approve plan', toolName: 'ExitPlanMode', command: '1. add\n2. test' })
  assert.deepEqual(short.actions.map((a) => a.label), ['Accept', 'Reject', 'Open plan'])
  const long = card({ kind: 'approval', approvalId: 'a', title: 'Claude Code: approve plan', toolName: 'ExitPlanMode', command: 'x'.repeat(400) })
  assert.deepEqual(long.actions.map((a) => a.label), ['Read plan', 'Reject'])
  assert.match(long.wait!.note!, /plan is long/)
})

test('P6: a plan nobody waits on (stopped, restarted) stays in the transcript; only the plan being waited on is the ask at the foot', () => {
  const e = ev({ kind: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: 'one' } }, { kind: 'tool_use', id: 'p2', name: 'ExitPlanMode', input: { plan: 'two' } })
  const rows = buildRows(e)
  const ids = (w: string | undefined) => drawable(rows, w).filter((r) => r.kind === 'plan').map((r) => (r as PlanRow).id)
  assert.deepEqual(ids(undefined), ['p1', 'p2']) // nothing waits: both shown (as not answered)
  assert.deepEqual(ids('p2'), ['p1']) // waiting on p2: only p2 is the ask
  assert.deepEqual(ids('*'), ['p1']) // id unknown: the latest
})
test('M4: the plan shown for an ask is the event of the call it waits on, never the newest', () => {
  const e = ev({ kind: 'tool_use', id: 'p1', name: 'ExitPlanMode', input: { plan: 'the asked plan' } }, { kind: 'tool_use', id: 'p2', name: 'ExitPlanMode', input: { plan: 'a newer, different plan' } })
  assert.equal(planTextFor(e, 'p1'), 'the asked plan')
  assert.equal(planTextFor(e, undefined), undefined)
  assert.equal(planTextFor(e, 'gone'), undefined)
})
test('a Codex plan is answered only by the owner: a Bot\'s message after it does not count', () => {
  const plan = [{ kind: 'tool_use', id: 'p', name: 'ExitPlanMode', input: { plan: 'x' } }, { kind: 'tool_result', toolUseId: 'p', tail: 'Plan proposed. Waiting for the owner.', isError: false }]
  assert.equal(plans(ev(...plan, { kind: 'note', text: 'Bot: go ahead', from: 'bot', botId: 'b1' }))[0]!.status, 'proposed')
  assert.equal(plans(ev(...plan, { kind: 'note', text: 'Owner: go', from: 'owner' }))[0]!.status, 'answered')
})

test('checklist: an item left in progress reads Not finished once nothing is running, and is never shown as done', () => {
  const todos = todosOf(ev(
    { kind: 'tool_use', id: 'a', name: 'TaskCreate', input: { subject: 'Read the code' } },
    { kind: 'tool_use', id: 'b', name: 'TaskCreate', input: { subject: 'Write the fix', activeForm: 'Writing the fix' } },
    { kind: 'tool_use', id: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } },
    { kind: 'tool_use', id: 'u2', name: 'TaskUpdate', input: { taskId: '2', status: 'in_progress' } },
    { kind: 'result', failed: true },
    { kind: 'status', state: 'failed' },
  ))
  assert.deepEqual(todoSummary(todos), { done: 1, total: 2, current: 'Writing the fix' })
  assert.deepEqual(todoHead(todos, false), { done: 1, total: 2, current: 'Writing the fix', unfinished: false, allDone: false })
  assert.deepEqual(todoHead(todos, true), { done: 1, total: 2, current: 'Writing the fix', unfinished: true, allDone: false }) // the tab writes "Not finished: Writing the fix"
  assert.equal(todoHead([{ content: 'a', status: 'completed' }], true).allDone, true)
  assert.equal(todoHead([{ content: 'a', status: 'completed' }, { content: 'b', status: 'pending' }], true).allDone, false)
})
test('checklist: whether anything works on it is read from the same status as the header, so a live session between turns counts as idle', () => {
  const idle = (r: Partial<StatusSrc>, agents = 0) => todosIdle(statusOf({ state: 'idle', live: false, files: [], ...r }).kind, agents)
  // The server's phase is 'running' for every live session: an owner-opened one stays live after its turn ended, failed or was stopped.
  assert.equal(idle({ live: true, state: 'idle', phase: 'running' }), true, 'the turn ended')
  assert.equal(idle({ live: true, state: 'idle', phase: 'running', error: 'error_during_execution' }), true, 'the turn failed')
  assert.equal(idle({ live: true, state: 'idle', phase: 'running' }, 1), false, 'an agent it started still runs')
  for (const state of ['queued', 'running'] as const) assert.equal(idle({ live: true, state, phase: 'running' }), false, state)
  // Waiting on the owner, for a usage limit to lift or for its computer: the turn goes on after it.
  assert.equal(idle({ live: true, state: 'waiting', phase: 'needs_you', waiting: { kind: 'question', title: 'Which one?' } }), false)
  assert.equal(idle({ live: true, state: 'waiting', phase: 'needs_you', step: 'Resumes at 17:25' }), false)
  assert.equal(idle({ live: true, state: 'waiting', phase: 'running', notice: { kind: 'offline', text: 'away' } as StatusSrc['notice'] }), false)
  // Closed: no turn is running whatever it ended as.
  assert.equal(idle({ state: 'failed', phase: 'failed' }), true)
  assert.equal(idle({ state: 'stopped', phase: 'stopped' }), true)
  for (const phase of ['ready', 'no_changes', 'done'] as const) assert.equal(idle({ phase }), true, phase)
  assert.equal(idle({ phase: 'ready' }, 1), false)
})
