import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeChecklist, type CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { dropTools, KEEP } from './eventcap.js'
import { newRec } from './fakesdk.js'
import { addEvent, env as clock, events, sessions } from './store.js'
import { SWEEP, sweepTools } from './toolsweep.js'

const fill = (ctx: Ctx, id: string, n: number): void => {
  const ins = ctx.db.prepare('INSERT INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)')
  const at = events(ctx, id, 0, KEEP).at(-1)?.seq ?? 0
  ctx.db.transaction(() => { for (let i = 1; i <= n; i++) { const seq = at + i; ins.run(id, seq, JSON.stringify({ seq, at: seq, ...(seq % 2 ? { kind: 'tool_use', id: `t${seq}`, name: 'Bash', input: { command: 'ls' } } : { kind: 'tool_result', toolUseId: `t${seq - 1}`, tail: 'x', isError: false }) })) } })()
}
const with_ = (fn: (ctx: Ctx) => void) => () => { const { ctx, cleanup } = makeCtx(new FakeClaude([])); try { fn(ctx) } finally { cleanup() } }

test('a long session loses its old tool calls, never a message, a plan, a failed step or a subagent\'s call', with_((ctx) => {
  addEvent(ctx, 's', { kind: 'note', text: 'Owner: the very first words', from: 'owner' })
  addEvent(ctx, 's', { kind: 'text', text: 'the first answer' })
  addEvent(ctx, 's', { kind: 'tool_use', id: 'plan', name: 'ExitPlanMode', input: { plan: 'one' } })
  addEvent(ctx, 's', { kind: 'tool_use', id: 'bad', name: 'Bash', input: { command: 'make' } })
  addEvent(ctx, 's', { kind: 'tool_result', toolUseId: 'bad', tail: 'boom', isError: true })
  addEvent(ctx, 's', { kind: 'tool_use', id: 'ag', name: 'Agent', input: {} })
  addEvent(ctx, 's', { kind: 'text', text: 'found it', agent: 'Explore', parent: 'ag' })
  addEvent(ctx, 's', { kind: 'thinking', text: 'hmm' })
  fill(ctx, 's', 5492)
  assert.equal(addEvent(ctx, 's', { kind: 'text', text: 'the last answer' }).seq, 5501)
  const all = events(ctx, 's', 0, KEEP)
  assert.ok(all.length <= KEEP, String(all.length))
  assert.deepEqual(all.slice(0, 7).map((e) => e.seq), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(all.some((e) => e.kind === 'thinking'), false)
  assert.equal(all.at(-1)!.seq, 5501)
  const uses = new Set(all.flatMap((e) => (e.kind === 'tool_use' ? [e.id] : [])))
  assert.ok(all.every((e) => e.kind !== 'tool_result' || uses.has(e.toolUseId)), 'a call and its result go together')
}))

const view = (e: CodeEvent[]) => codeChecklist(e).map((t) => `${t.content}:${t.status}`)
const call = (ctx: Ctx, id: string, name: string, input: object, tail = 'ok'): void => { addEvent(ctx, 's', { kind: 'tool_use', id, name, input }); addEvent(ctx, 's', { kind: 'tool_result', toolUseId: id, tail, isError: false }) }

test('a long session keeps its checklist, and later updates still land on it', with_((ctx) => {
  call(ctx, 'c1', 'TaskCreate', { subject: 'Read the code' }, 'Task #1 created successfully: Read the code')
  call(ctx, 'c2', 'TaskCreate', { subject: 'Write the fix' }, 'Task #2 created successfully: Write the fix')
  call(ctx, 'u1', 'TaskUpdate', { taskId: '1', status: 'completed' })
  call(ctx, 'l1', 'TaskList', {})
  fill(ctx, 's', 5492)
  addEvent(ctx, 's', { kind: 'text', text: 'on it' }) // row 5501: the log is cut here
  const cut = events(ctx, 's', 0, KEEP)
  assert.ok(cut.length <= KEEP, 'the log was cut')
  assert.equal(cut.some((e) => e.kind === 'tool_use' && e.name === 'TaskList'), false, 'a read of the list is an ordinary call')
  assert.deepEqual(view(cut), ['Read the code:completed', 'Write the fix:pending'])
  call(ctx, 'u2', 'TaskUpdate', { taskId: '2', status: 'in_progress' })
  assert.deepEqual(view(events(ctx, 's', 0, KEEP)), ['Read the code:completed', 'Write the fix:in_progress'])
  dropTools(ctx, 's') // the owner's "Delete old tool calls"
  assert.deepEqual(view(events(ctx, 's', 0, KEEP)), ['Read the code:completed', 'Write the fix:in_progress'])
}))

test('an engine that sends the whole list each time keeps only the latest one', with_((ctx) => {
  for (let i = 1; i <= 3; i++) call(ctx, `w${i}`, 'TodoWrite', { todos: [{ content: `version ${i}`, status: 'in_progress' }] }, 'Plan updated')
  fill(ctx, 's', 5494)
  addEvent(ctx, 's', { kind: 'text', text: 'on it' })
  const cut = events(ctx, 's', 0, KEEP)
  assert.deepEqual(cut.flatMap((e) => (e.kind === 'tool_use' && e.name === 'TodoWrite' ? [e.id] : [])), ['w3'])
  assert.deepEqual(view(cut), ['version 3:in_progress'])
}))

test('a talk past the cap is kept whole, and read whole', with_((ctx) => {
  const ins = ctx.db.prepare('INSERT INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)')
  ctx.db.transaction(() => { for (let seq = 1; seq < 5501; seq++) ins.run('s', seq, JSON.stringify({ seq, at: seq, kind: 'text', text: `t${seq}` })) })()
  addEvent(ctx, 's', { kind: 'text', text: 'last' })
  const all = events(ctx, 's', 0, 5000)
  assert.equal(all.length, 5501)
  assert.equal(all.at(-1)!.seq, 5501, 'the newest words are there, not only the first 5000')
}))

test('Delete old tool calls: off by default, needs a big database, and leaves running and recent sessions alone', with_((ctx) => {
  const orig = { ...SWEEP }, now = clock.now
  try {
    const old = newRec('a', '/x', { state: 'idle', live: false, createdAt: 1 }), fresh = newRec('a', '/x', { state: 'idle', live: false, createdAt: Date.now() }), live = newRec('a', '/x', { state: 'running', live: true, createdAt: 1 })
    for (const r of [old, fresh, live]) { sessions(ctx).put(r); addEvent(ctx, r.id, { kind: 'text', text: 'words' }); fill(ctx, r.id, 9) }
    assert.equal(sweepTools(ctx), 0, 'off')
    ctx.settings.put({ codeDeleteOldTools: true }, 'owner')
    assert.equal(sweepTools(ctx), 0, 'the database is small')
    SWEEP.bytes = 0
    clock.now = () => Date.now() + SWEEP.everyMs + 1
    assert.ok(sweepTools(ctx) > 0)
    const left = events(ctx, old.id, 0, 100)
    assert.equal(left[0]!.kind, 'text')
    assert.ok(left.length <= 2, 'the last row stays: the next number follows it')
    assert.equal(addEvent(ctx, old.id, { kind: 'text', text: 'more' }).seq, 11)
    assert.equal(events(ctx, fresh.id, 0, 100).length, 10)
    assert.equal(events(ctx, live.id, 0, 100).length, 10)
    assert.equal(dropTools(ctx, old.id), 1)
  } finally { Object.assign(SWEEP, orig); clock.now = now }
}))
