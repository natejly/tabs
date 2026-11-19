import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodeEvent } from '@boathouse/protocol'
import { cardModel } from '../renderer/src/plugins/claude-code/cardModel'
import { buildRows, lastPlanText, planAskId, todoSummary, todosFrom, todosOf, type PlanRow } from '../renderer/src/plugins/claude-code/tab/model'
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
test('plan rows: an ACP progress plan draws one read-only card per turn, and the other engines draw none from a todo list', () => {
  const todo = (n: number) => ({ kind: 'tool_use', id: `t${n}`, name: 'TodoWrite', input: { todos: [{ content: 'one', status: 'completed' }, { content: 'two', status: 'pending' }] } })
  const e = ev(todo(1), todo(2), { kind: 'result', costUsd: 0, turns: 1, durationMs: 1, subtype: 'success' }, todo(3))
  const acp = plans(e, 'acp')
  assert.deepEqual(acp.map((p) => [p.status, p.text]), [['shown', '- [x] one\n- [ ] two'], ['shown', '- [x] one\n- [ ] two']])
  assert.equal(plans(e, 'claude-code').length, 0)
  assert.equal(buildRows(e).length, 1) // only the turn divider: a TodoWrite is never a tool row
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
