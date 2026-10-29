import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'
import { quoted } from './eventline.js'
import { routineTools } from './tools/routines.js'
import { planTools } from './tools/plan.js'
import { taskTools } from './tools/task.js'
import type { ToolCtx } from './tools/types.js'
import { closeCall } from './toolpipeline.js'

const lines = (es: Entry[]) => es.flatMap((e) => (e.body.kind === 'event_line' ? [e.body] : []))
const assistants = (es: Entry[]) => es.filter((e) => e.body.kind === 'assistant_text')

test('agent routine, watch, todo, and subagent actions persist event lines and not assistant messages', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('three options')], [text('hotels too')]]))
  try {
    const agent = ctx.agents.ensureMain()
    const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal } as unknown as ToolCtx
    const tool = (name: string) => routineTools.find((t) => t.name === name)!
    const chat = () => ctx.tx.page(agent.id)

    await tool('routine_create').run({ name: 'Morning digest', prompt: 'Summarize overnight.', cron: '0 9 * * *' }, c)
    const created = ctx.scheduler.list(agent.id)[0]!
    assert.deepEqual(lines(chat()).map((b) => b.text), ['New routine “Morning digest”'])
    assert.deepEqual(lines(chat())[0]!.open, { kind: 'routine', id: created.id })
    assert.equal(assistants(chat()).length, 0)

    await tool('routine_update').run({ id: created.id, name: 'Evening digest' }, c)
    await tool('routine_update').run({ id: created.id, paused: true }, c)
    await tool('routine_update').run({ id: created.id, paused: false }, c)
    await tool('routine_create').run({ name: 'Deploy', prompt: 'Check the deploy.', cron: '0 * * * *', until: true }, c)
    const watch = ctx.scheduler.list(agent.id).find((r) => r.name === 'Deploy')!
    await tool('routine_delete').run({ id: created.id }, c)

    assert.deepEqual(lines(chat()).map((b) => ({ text: b.text, open: b.open?.kind })), [
      { text: 'New routine “Morning digest”', open: 'routine' },
      { text: 'Updated routine “Evening digest”', open: 'routine' },
      { text: 'Paused routine “Evening digest”', open: 'routine' },
      { text: 'Resumed routine “Evening digest”', open: 'routine' },
      { text: 'Started watch “Deploy”', open: 'routine' },
      { text: 'Deleted routine “Evening digest”', open: undefined },
    ])
    assert.deepEqual(lines(chat()).find((b) => b.text.startsWith('Started watch'))!.open, { kind: 'routine', id: watch.id })
    assert.equal(assistants(chat()).length, 0)

    // Owner and server paths do not add a chat line.
    const before = lines(chat()).length
    ctx.scheduler.create(agent.id, { name: 'By hand', prompt: 'p', cron: '0 9 * * 1' })
    assert.equal(lines(chat()).length, before)

    const plan = planTools[0]!
    await plan.run({ todos: [{ id: 'a', content: 'Ship it', status: 'pending' }, { id: 'b', content: 'Write notes', status: 'pending' }] }, c)
    await plan.run({ todos: [{ id: 'a', content: 'Ship it', status: 'completed' }, { id: 'b', content: 'Write notes', status: 'pending' }] }, c)
    const todoLines = lines(chat()).slice(before)
    assert.deepEqual(todoLines.map((b) => b.text), ['Added 2 tasks', `Completed task ${quoted('Ship it')}`])
    assert.deepEqual(todoLines[0]!.items, [quoted('Ship it'), quoted('Write notes')])
    assert.ok(todoLines.every((b) => b.open?.kind === 'todo'))

    const task = taskTools.find((t) => t.name === 'task')!
    await task.run({ description: 'Research flights', prompt: 'Find three options.', background: false }, c)
    await task.run({ description: 'Research flights', prompt: 'Also hotels.', background: false, worker: ctx.tasks.list(agent.id).find((t) => t.title === 'Research flights')!.worker }, c)
    const subs = lines(chat()).filter((b) => b.text.startsWith('Started subagent'))
    assert.deepEqual(subs.map((b) => b.text), ['Started subagent “Research flights”'])
    assert.equal(subs[0]!.open?.kind, 'subagent')
    assert.equal(chat().filter((e) => e.sessionId === agent.currentSessionId && e.body.kind === 'assistant_text').length, 0)
  } finally {
    cleanup()
  }
})

test('todo_write does not re-emit "Added N tasks" when a continuation turn replans with identical tasks', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const mkCtx = (turn: object) =>
      ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
    const plan = planTools[0]!
    const tasks = {
      todos: [
        { id: 's1', content: 'Find promotional mail', status: 'pending' },
        { id: 's2', content: 'Confirm candidates', status: 'pending' },
        { id: 's3', content: 'Archive approved messages', status: 'pending' },
      ],
    }
    const chat = () => ctx.tx.page(agent.id)
    const added = (es: ReturnType<typeof chat>) => es.filter((e) => e.body.kind === 'event_line' && e.body.kind === 'event_line' && e.body.text.startsWith('Added 3'))

    // Turn 1: plan is created; checkpoint saved
    const turn1 = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
    await plan.run(tasks, mkCtx(turn1))
    assert.equal(added(chat()).length, 1)

    // Turn 2: continuation — fresh TurnState with no planEntryId.
    // Identical tasks should NOT emit a second "Added 3 tasks".
    const turn2 = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
    await plan.run(tasks, mkCtx(turn2))
    assert.equal(added(chat()).length, 1, 'duplicate "Added 3 tasks" must not appear on continuation turn')
  } finally {
    cleanup()
  }
})

test('todo_write dedupes by content: re-sent tasks with new ids are not "Added", reused id with new content is "New task"', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const mkCtx = () =>
      ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
    const plan = planTools[0]!
    const texts = () => ctx.tx.page(agent.id).flatMap((e) => (e.body.kind === 'event_line' ? [e.body.text] : []))
    const mk = (ids: string[]) => ({ todos: ['Find mail', 'Confirm', 'Archive'].map((content, i) => ({ id: ids[i]!, content, status: 'pending' })) })
    await plan.run(mk(['a', 'b', 'c']), mkCtx())
    await plan.run(mk(['x', 'y', 'z']), mkCtx())
    assert.equal(texts().filter((t) => t.startsWith('Added 3')).length, 1)
    await plan.run({ todos: [{ id: 'x', content: 'Brand new', status: 'pending' }, ...mk(['x', 'y', 'z']).todos.slice(1)] }, mkCtx())
    assert.ok(texts().some((t) => t.startsWith('New task') && t.includes('Brand new')))
    await plan.run({ todos: [{ id: 'q', content: 'Confirm', status: 'completed' }] }, mkCtx())
    assert.ok(texts().some((t) => t.startsWith('Completed task') && t.includes('Confirm')))
  } finally {
    cleanup()
  }
})

test('todo_write: complete-all, reopen one, complete-all in one turn announces "Completed 3 tasks" once', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const turn = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
    const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn, source: 'user', isChild: false, signal: new AbortController().signal } as unknown as ToolCtx
    const plan = planTools[0]!
    const mk = (st: string[]) => ({ todos: st.map((status, i) => ({ id: `s${i + 1}`, content: `Step ${i + 1}`, status })) })
    await plan.run(mk(['pending', 'pending', 'pending']), c)
    await plan.run(mk(['completed', 'completed', 'completed']), c)
    await plan.run(mk(['in_progress', 'completed', 'completed']), c)
    await plan.run(mk(['completed', 'completed', 'completed']), c)
    const texts = ctx.tx.page(agent.id).flatMap((e) => (e.body.kind === 'event_line' ? [e.body.text] : []))
    assert.equal(texts.filter((t) => t.startsWith('Completed')).length, 1)
  } finally {
    cleanup()
  }
})

test('a saved memory is an event line on the tool card close, never an assistant message', async () => {
  const claude = new FakeClaude([
    [toolUse('n1', 'memory_note', { text: 'allergic to peanuts' })],
    [text('Noted.')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const agent = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: agent.id, messageId: 'm1', text: 'remember that' })
    await ctx.loop.idle(agent.id)
    const es = ctx.tx.page(agent.id)
    const mem = lines(es)
    assert.deepEqual(mem.map((b) => b.text), ['Saved a memory “allergic to peanuts”'])
    assert.deepEqual(mem[0]!.open, { kind: 'memory' })
    const replies = assistants(es)
    assert.equal(replies.length, 1)
    const reply = replies[0]!.body
    assert.equal(reply.kind === 'assistant_text' && reply.text, 'Noted.')
    // a refused shared note does not pretend it was saved
    const entryId = ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'tool_call', toolUseId: 'n2', name: 'memory_note', input: { text: 'nope', scope: 'owner' }, status: 'running', startedAt: 1 }).entryId
    closeCall(ctx, entryId, agent.id, { tool: 'memory_note', input: { text: 'nope', scope: 'owner' }, source: 'user', status: 'done', output: 'Shared memory can only be written from a normal chat' })
    assert.equal(lines(ctx.tx.page(agent.id)).length, 1)
  } finally {
    cleanup()
  }
})
