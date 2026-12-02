import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import steerplan from './index.js'

const steps = (s1: string, s2: string, s3: string) => [{ id: 's1', content: 'one', status: s1 }, { id: 's2', content: 'two', status: s2 }, { id: 's3', content: 'three', status: s3 }]
type PlanEntry = Entry & { body: Extract<Entry['body'], { kind: 'plan' }> }
const cards = (m: ReturnType<typeof makeCtx>, id: string) => [...m.ctx.tx.page(id, undefined, 200, m.ctx.agents.get(id)!.currentSessionId)].filter((e): e is PlanEntry => e.body.kind === 'plan')

test('a step completed or cancelled in a later turn updates the existing card (no second card, nothing stale)', async () => {
  const m = makeCtx(new FakeClaude([
    [toolUse('p1', 'todo_write', { todos: steps('in_progress', 'pending', 'pending') })], [text('step one running')],
    [toolUse('p2', 'todo_write', { todos: steps('completed', 'cancelled', 'in_progress') })], [text('moved on')],
  ]))
  try {
    const id = m.ctx.agents.ensureMain().id
    await m.ctx.loop.sendPrompt({ agentId: id, messageId: 'u1', text: 'go', initiator: 'user' })
    await m.ctx.loop.idle(id)
    assert.equal(cards(m, id).length, 1)
    const first = cards(m, id)[0]!.entryId
    await m.ctx.loop.sendPrompt({ agentId: id, messageId: 'u2', text: 'carry on', initiator: 'user' })
    await m.ctx.loop.idle(id)
    const all = cards(m, id)
    assert.equal(all.length, 1, 'the same card, updated in place')
    assert.equal(all[0]!.entryId, first)
    assert.deepEqual(all[0]!.body.todos.map((t) => t.status), ['completed', 'cancelled', 'in_progress'])
  } finally { m.cleanup() }
})

test('a finished plan is not reopened: the next plan gets its own card', async () => {
  const m = makeCtx(new FakeClaude([
    [toolUse('p1', 'todo_write', { todos: steps('completed', 'completed', 'cancelled') })], [text('done')],
    [toolUse('p2', 'todo_write', { todos: [{ id: 's1', content: 'new job', status: 'in_progress' }] })], [text('ok')],
  ]))
  try {
    const id = m.ctx.agents.ensureMain().id
    await m.ctx.loop.sendPrompt({ agentId: id, messageId: 'u1', text: 'go', initiator: 'user' })
    await m.ctx.loop.idle(id)
    await m.ctx.loop.sendPrompt({ agentId: id, messageId: 'u2', text: 'something else', initiator: 'user' })
    await m.ctx.loop.idle(id)
    assert.equal(cards(m, id).length, 2)
  } finally { m.cleanup() }
})

test('Stop takes every in_progress step off the spinner: back to pending with a reason, card marked stopped', async () => {
  const m = makeCtx(new FakeClaude([[toolUse('p1', 'todo_write', { todos: steps('completed', 'in_progress', 'pending') })], [text('working')]]))
  try {
    const id = m.ctx.agents.ensureMain().id
    await m.ctx.loop.sendPrompt({ agentId: id, messageId: 'u1', text: 'go', initiator: 'user' })
    await m.ctx.loop.idle(id)
    assert.equal(cards(m, id)[0]!.body.todos[1]!.status, 'in_progress')
    steerplan.onInterrupt!(m.ctx, { agentId: id, sessionId: m.ctx.agents.get(id)!.currentSessionId })
    const c = cards(m, id)[0]!.body
    assert.equal(c.stopped, true)
    assert.equal(c.todos.some((t) => t.status === 'in_progress'), false)
    assert.deepEqual(c.todos.map((t) => t.status), ['completed', 'pending', 'pending'])
    assert.equal(c.todos[1]!.reason, 'Stopped before it finished')
  } finally { m.cleanup() }
})
