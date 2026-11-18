import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import type { TurnRequest } from '../../claude.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'

const steps = (s1 = 'in_progress', s2 = 'pending', s3 = 'pending') => [{ id: 's1', content: 'Find the problem set', status: s1 }, { id: 's2', content: 'Derive the answers', status: s2 }, { id: 's3', content: 'Save the file', status: s3 }]
const tail = (r: TurnRequest) => JSON.stringify(r.messages.at(-1)?.content)

const latch = { started: false, go: () => {} }
const slow: PluginManifest = {
  id: 'slowtool', name: 'Slow', icon: 'x', version: '1', description: 'slow', hot: ['slow_step'], outbound: [], defaultEnabled: false,
  tools: [{ name: 'slow_step', description: 'waits', properties: {}, required: [], readOnly: true, summary: () => 'slow', run: () => new Promise<string>((r) => { latch.started = true; latch.go = () => r('slow done') }) }],
}

const setup = (script: ConstructorParameters<typeof FakeClaude>[0]) => {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude, undefined, [slow])
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'slowtool'] })
  const sid = () => m.ctx.agents.get(main.id)!.currentSessionId
  const cards = () => [...m.ctx.tx.page(main.id, undefined, 200, sid())].filter((e): e is Entry & { body: Extract<Entry['body'], { kind: 'plan' }> } => e.body.kind === 'plan')
  const step = (id: string) => cards().at(-1)!.body.todos.find((t) => t.id === id)
  return { ...m, claude, main, sid, cards, step }
}
const send = (s: ReturnType<typeof setup>, id: string, msg: string) => s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: id, text: msg, initiator: 'user' })

test('an owner message that steers into a running turn asks the Bot to revise its open plan, once', async () => {
  latch.started = false
  let r3: TurnRequest | undefined
  let r4: TurnRequest | undefined
  const s = setup([
    [toolUse('p', 'todo_write', { todos: steps() })],
    [toolUse('slow', 'slow_step', {})],
    (req) => { r3 = req; return [toolUse('slow2', 'read_only_noop', {})] },
    (req) => { r4 = req; return [text('done')] },
  ])
  try {
    await send(s, 'u', 'go')
    await waitFor(() => latch.started)
    assert.equal((await send(s, 'u2', 'the problem set is in the pdf link')).mode, 'steered')
    latch.go()
    await s.ctx.loop.idle(s.main.id)
    assert.match(tail(r3!), /plan-check/)
    assert.match(tail(r3!), /s1 \[in_progress\] Find the problem set/)
    assert.doesNotMatch(tail(r4!), /plan-check/, 'asked once, not at every boundary')
  } finally { s.cleanup() }
})

test('a new owner turn is reminded of the plan that is still open, and updates the same card', async () => {
  let r2: TurnRequest | undefined
  const s = setup([
    [toolUse('p', 'todo_write', { todos: steps() })],
    [text('Should I carry on?')],
    (req) => { r2 = req; return [toolUse('p2', 'todo_write', { todos: steps('completed', 'in_progress', 'pending') })] },
    [text('step one done')],
  ])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    await send(s, 'u2', 'how is it going')
    await s.ctx.loop.idle(s.main.id)
    assert.match(tail(r2!), /open-plan/)
    assert.match(tail(r2!), /s1 \[in_progress\] Find the problem set/)
    assert.equal(s.cards().length, 1, 'the second todo_write updated the card, it did not add one')
    assert.equal(s.step('s1')?.status, 'completed')
  } finally { s.cleanup() }
})

test('no reminder once the plan is finished', async () => {
  let r2: TurnRequest | undefined
  const s = setup([[toolUse('p', 'todo_write', { todos: steps('completed', 'completed', 'completed') })], [text('all done')], (req) => { r2 = req; return [text('hi')] }])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    await send(s, 'u2', 'thanks')
    await s.ctx.loop.idle(s.main.id)
    assert.doesNotMatch(tail(r2!), /open-plan/)
  } finally { s.cleanup() }
})

test('a worker started under a running step finishes it, and the Bot is told on its wake message', async () => {
  let wake: TurnRequest | undefined
  const s = setup([[toolUse('p', 'todo_write', { todos: steps() })], [text('Waiting on the worker.')], (req) => { wake = req; return [text('noted')] }])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    const { task } = s.ctx.tasks.start(s.main.id, 'subagent', 'Find and solve', undefined, { sessionId: s.sid(), homeAgentId: s.main.id })
    s.ctx.tasks.finish(task.id, 'done', 'Found it: pages 366-367.', true)
    await waitFor(() => !!wake)
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.step('s1')?.status, 'completed')
    assert.match(s.step('s1')?.result ?? '', /pages 366-367/)
    assert.equal(s.step('s2')?.status, 'pending', 'only the worker\'s own step moves')
    assert.match(tail(wake!), /plan-update/)
    assert.match(tail(wake!), /marked completed/)
    assert.equal(s.cards().length, 1)
  } finally { s.cleanup() }
})

test('a failed worker fails its step; a step the Bot already moved on is left alone', async () => {
  const s = setup([[toolUse('p', 'todo_write', { todos: steps() })], [text('Waiting on it?')], [text('a?')], [toolUse('p2', 'todo_write', { todos: steps('completed', 'in_progress', 'pending') })], [text('b')], [text('c')]])
  try {
    await send(s, 'u', 'go')
    await s.ctx.loop.idle(s.main.id)
    const a = s.ctx.tasks.start(s.main.id, 'subagent', 'First', undefined, { sessionId: s.sid(), homeAgentId: s.main.id })
    s.ctx.tasks.finish(a.task.id, 'failed', 'could not reach the site', true)
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.step('s1')?.status, 'failed')
    // the Bot reopens s1 as completed and starts s2; a second worker under s2 that is then cancelled changes nothing
    await send(s, 'u2', 'carry on')
    await s.ctx.loop.idle(s.main.id)
    const b = s.ctx.tasks.start(s.main.id, 'subagent', 'Second', undefined, { sessionId: s.sid(), homeAgentId: s.main.id })
    s.ctx.tasks.finish(b.task.id, 'cancelled', 'Cancelled', false)
    assert.equal(s.step('s2')?.status, 'in_progress')
  } finally { s.cleanup() }
})

test('Stop parks only the step that was running; finished and not-yet-started steps keep their state', async () => {
  latch.started = false
  const s = setup([[toolUse('p', 'todo_write', { todos: steps('completed', 'in_progress', 'pending') })], [toolUse('slow', 'slow_step', {})], [text('never')]])
  try {
    await send(s, 'u', 'go')
    await waitFor(() => latch.started)
    s.ctx.loop.interrupt(s.main.id)
    latch.go()
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.step('s1')?.status, 'completed')
    assert.equal(s.step('s2')?.status, 'pending')
    assert.equal(s.step('s2')?.reason, 'Stopped before it finished')
    assert.doesNotMatch(s.step('s3')?.reason ?? '', /Stopped/)
  } finally { s.cleanup() }
})
