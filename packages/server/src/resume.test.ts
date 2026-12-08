import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import { kvGet, kvSet } from './db.js'
import { loadCheckpoint, saveCheckpoint, stepsFrom } from './checkpoint.js'
import type { Ctx } from './ctx.js'
import { runOwnerTool, targetOf } from './toolpipeline.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import type { ToolDef } from './tools/types.js'

const send = (ctx: Ctx, agentId: string, id: string, msg: string) => ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, initiator: 'user' })
const bodies = (ctx: Ctx, id: string) => ctx.tx.page(id).map((e) => e.body)
const planOf = (ctx: Ctx, id: string) => bodies(ctx, id).find((b) => b.kind === 'plan')

const PLAN = {
  todos: [
    { content: 'run one', status: 'in_progress' },
    { content: 'run two', status: 'pending' },
  ],
}

test('plan: a repeated reversible call runs again and returns fresh output', async () => {
  const box = new FakeBox()
  const claude = new FakeClaude([
    [toolUse('p', 'todo_write', PLAN)],
    [toolUse('a', 'box_shell', { command: 'echo one' })],
    [toolUse('b', 'box_shell', { command: 'echo one' })],
    [text('done')],
  ])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u', 'do both')
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, ['echo one', 'echo one'])
    const calls = bodies(ctx, main.id).filter((b) => b.kind === 'tool_call')
    const second = calls.find((b) => b.kind === 'tool_call' && b.toolUseId === 'b')
    assert.ok(second && second.kind === 'tool_call' && second.status === 'done' && !/not run again/.test(second.output ?? ''))
  } finally { cleanup() }
})

function sendPlugin(run: ToolDef['run']): Parameters<Ctx['plugins']['register']>[0] {
  const tool: ToolDef = { name: 'send_it', description: 'Irreversible send', properties: {}, required: [], summary: () => 'send', irreversible: () => true, run }
  return { id: 'sendplug', name: 'Send', icon: 'x', version: '1', description: 'send', hot: ['send_it'], outbound: ['send_it'], defaultEnabled: false, tools: [tool] }
}

async function withSend(run: ToolDef['run'], script: ConstructorParameters<typeof FakeClaude>[0], body: (ctx: Ctx, agentId: string) => void | Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude(script))
  try {
    ctx.plugins.register(sendPlugin(run))
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'sendplug'] })
    await send(ctx, main.id, 'u', 'send it')
    let done = false
    void ctx.loop.idle(main.id).then(() => { done = true })
    const seen = new Set<string>()
    while (!done) { // an irreversible step stops for one approval each time
      for (const b of bodies(ctx, main.id)) if (b.kind === 'approval' && b.status === 'pending' && !seen.has(b.approvalId)) { seen.add(b.approvalId); ctx.approvals.resolve(b.approvalId, 'allow-once') }
      await new Promise((r) => setTimeout(r, 10))
    }
    await body(ctx, main.id)
  } finally { cleanup() }
}

test('plan: a repeated irreversible call runs once and is recorded in effects', async () => {
  let n = 0
  await withSend(async () => `sent ${++n}`, [
    [toolUse('p', 'todo_write', PLAN)],
    [toolUse('a', 'send_it', {})],
    [toolUse('b', 'send_it', {})],
    [text('done')],
  ], (ctx, id) => {
    assert.equal(n, 1)
    const second = bodies(ctx, id).find((b) => b.kind === 'tool_call' && b.toolUseId === 'b')
    assert.ok(second && second.kind === 'tool_call' && /not run again/.test(second.output ?? ''))
    assert.equal(loadCheckpoint(ctx.db, id)?.effects.length, 1)
  })
})

test('plan: a refusal while the owner holds the screen is not memoised', async () => {
  let n = 0
  await withSend(async () => (++n === 1 ? 'The owner is controlling the screen right now. Stop and wait.' : 'sent'), [
    [toolUse('p', 'todo_write', PLAN)],
    [toolUse('a', 'send_it', {})],
    [toolUse('b', 'send_it', {})],
    [text('done')],
  ], (ctx, id) => {
    assert.equal(n, 2)
    assert.deepEqual(loadCheckpoint(ctx.db, id)?.effects.map((e) => e.result), ['sent'])
  })
})

test('plan: a reversible call leaves effects empty', async () => {
  const box = new FakeBox()
  const { ctx, cleanup } = makeCtx(new FakeClaude([[toolUse('p', 'todo_write', PLAN)], [toolUse('a', 'box_shell', { command: 'echo one' })], [text('done')]]), box)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u', 'go')
    await ctx.loop.idle(main.id)
    assert.deepEqual(loadCheckpoint(ctx.db, main.id)?.effects, [])
  } finally { cleanup() }
})

test('plan: reversible steps skip approval; a delete still waits for one approval', async () => {
  const box = new FakeBox()
  const claude = new FakeClaude([
    [toolUse('p', 'todo_write', PLAN)],
    [toolUse('a', 'box_shell', { command: 'echo hi' })],
    [text('listed')],
  ])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'needs-approval' } })
    // Only the owner pressing Build opens a plan for gating; the model's own todo_write below keeps that approval.
    await runOwnerTool(ctx, { t: targetOf(ctx, { agentId: main.id, sessionId: main.currentSessionId }), plugin: 'core', tool: 'todo_write', input: PLAN })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u', text: 'list it', initiator: 'user', keepPlan: true })
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, ['echo hi'])
    assert.equal(bodies(ctx, main.id).some((b) => b.kind === 'approval'), false)
  } finally { cleanup() }

  const box2 = new FakeBox()
  const claude2 = new FakeClaude([
    [toolUse('p', 'todo_write', PLAN)],
    [toolUse('a', 'box_shell', { command: 'rm -rf /tmp/x' })],
    [text('removed')],
  ])
  const made = makeCtx(claude2, box2)
  try {
    const main = made.ctx.agents.ensureMain()
    made.ctx.agents.update(main.id, { approvalModes: { box_shell: 'needs-approval' } })
    const pending = send(made.ctx, main.id, 'u', 'wipe it')
    await waitFor(() => bodies(made.ctx, main.id).some((b) => b.kind === 'approval' && b.status === 'pending'))
    const ap = bodies(made.ctx, main.id).find((b) => b.kind === 'approval')
    assert.ok(ap && ap.kind === 'approval')
    assert.equal(made.ctx.approvals.resolve(ap.approvalId, 'allow-once'), true)
    await pending
    await made.ctx.loop.idle(main.id)
    assert.deepEqual(box2.commands, ['rm -rf /tmp/x'])
  } finally { made.cleanup() }
})

function flakyPlugin(run: ToolDef['run']): { plugin: Parameters<Ctx['plugins']['register']>[0]; tool: string } {
  const tool: ToolDef = { name: 'flaky_step', description: 'A step that may fail', properties: {}, required: [], summary: () => 'flaky', run }
  return {
    tool: tool.name,
    plugin: { id: 'flakyplug', name: 'Flaky', icon: 'x', version: '1', description: 'flaky', hot: ['flaky_step'], outbound: [], defaultEnabled: false, tools: [tool] },
  }
}

test('plan: a failed step is retried once, then downstream steps are failed', async () => {
  let n = 0
  const { plugin } = flakyPlugin(async () => {
    n++
    if (n < 2) throw new TypeError('fetch failed')
    return 'ok'
  })
  const claude = new FakeClaude([
    [toolUse('p', 'todo_write', PLAN)],
    [toolUse('f', 'flaky_step', {})],
    [text('recovered')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.plugins.register(plugin)
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'flakyplug'] })
    await send(ctx, main.id, 'u', 'try')
    await ctx.loop.idle(main.id)
    assert.equal(n, 2)
    const call = bodies(ctx, main.id).find((b) => b.kind === 'tool_call' && b.name === 'flaky_step')
    assert.ok(call && call.kind === 'tool_call' && call.status === 'done')
  } finally { cleanup() }

  let m = 0
  const again = flakyPlugin(async () => { m++; throw new Error('Upstream HTTP 503') })
  const claude2 = new FakeClaude([
    [toolUse('p', 'todo_write', { todos: [{ content: 'try flaky', status: 'in_progress' }, { content: 'then this', status: 'pending' }] })],
    [toolUse('f', 'flaky_step', {})],
    [text('stopped')],
  ])
  const made = makeCtx(claude2)
  try {
    made.ctx.plugins.register(again.plugin)
    const main = made.ctx.agents.ensureMain()
    made.ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'flakyplug'] })
    await send(made.ctx, main.id, 'u', 'try hard')
    await made.ctx.loop.idle(main.id)
    assert.equal(m, 2)
    const plan = planOf(made.ctx, main.id)
    assert.ok(plan && plan.kind === 'plan' && plan.todos[1].status === 'failed')
    const call = bodies(made.ctx, main.id).find((b) => b.kind === 'tool_call' && b.name === 'flaky_step')
    assert.ok(call && call.kind === 'tool_call' && /Steps that depend on this one were marked failed: then this/.test(call.output ?? ''))
  } finally { made.cleanup() }
})

test('plan: a deterministic tool error is not retried', async () => {
  let n = 0
  const { plugin } = flakyPlugin(async () => { n++; throw new Error('Google sign-in expired') })
  const claude = new FakeClaude([
    [toolUse('p', 'todo_write', { todos: [{ content: 'try flaky', status: 'in_progress' }, { content: 'then this', status: 'pending' }] })],
    [toolUse('f', 'flaky_step', {})],
    [text('stopped')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.plugins.register(plugin)
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'flakyplug'] })
    await send(ctx, main.id, 'u', 'try')
    await ctx.loop.idle(main.id)
    assert.equal(n, 1)
    const call = bodies(ctx, main.id).find((b) => b.kind === 'tool_call' && b.name === 'flaky_step')
    assert.ok(call && call.kind === 'tool_call' && /marked failed: then this/.test(call.output ?? '') && !/Retried once/.test(call.output ?? ''))
  } finally { cleanup() }
})

test('plan: an interrupted run resumes at the first unfinished step', async () => {
  const claude = new FakeClaude([
    [toolUse('p', 'todo_write', { todos: [{ id: 'a', content: 'first', status: 'completed', dependsOn: [], result: 'done' }, { id: 'b', content: 'second', status: 'in_progress', dependsOn: ['a'] }] })],
    [text('unused')],
    [text('picked up second')],
  ])
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (claude.calls.length === 1) {
      claude.calls.push(req)
      await new Promise<void>((r) => req.signal?.addEventListener('abort', () => r()))
      throw new Error('aborted')
    }
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u', 'plan it')
    await waitFor(() => claude.calls.length === 2)
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
    assert.equal(ctx.loop.hasActiveRun(main.id), false)
    ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' }) // default 'ask' holds the turn
    kvSet(ctx.db, `inflight:${main.id}`, JSON.stringify({ session: main.currentSessionId, source: 'user' })) // a crash leaves its marker (a Stop does not)
    ctx.loop.resume()
    await ctx.loop.idle(main.id)
    const last = JSON.stringify(claude.calls.at(-1)!.messages)
    assert.match(last, /<resume>/)
    assert.match(last, /Next: b second/)
  } finally { cleanup() }
})

test('plan: a restart resumes the in-flight turn without repeating a finished step', async () => {
  const box = new FakeBox()
  const claude = new FakeClaude([[text('picked up')]])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    const s = main.currentSessionId
    ctx.msgs.append(s, { role: 'user', content: 'run two things' })
    ctx.msgs.append(s, { role: 'assistant', content: [toolUse('tx1', 'box_shell', { command: 'echo one' })] as never })
    ctx.tx.add(main.id, s, { kind: 'tool_call', toolUseId: 'tx1', name: 'box_shell', input: { command: 'echo one' }, status: 'done', output: 'RESULT1', startedAt: 1, endedAt: 2 })
    saveCheckpoint(ctx.db, main.id, {
      sessionId: s, source: 'user',
      todos: stepsFrom([
        { id: 'a', content: 'first', status: 'completed', result: 'RESULT1', dependsOn: [] },
        { id: 'b', content: 'second', status: 'in_progress', dependsOn: ['a'] },
      ]),
      effects: [],
    })
    kvSet(ctx.db, `inflight:${main.id}`, JSON.stringify({ session: s, source: 'user', step: 'b' }))
    ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' }) // default 'ask' holds the turn
    ctx.loop.resume()
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, [])
    const msg = JSON.stringify(claude.calls[0].messages)
    assert.match(msg, /RESULT1/)
    assert.match(msg, /Next: b second/)
    assert.match(msg, /not run again|Do not repeat/)
    assert.equal(kvGet(ctx.db, `inflight:${main.id}`), '')
  } finally { cleanup() }
})

test('memory: a stated preference is saved once and shown in a later chat', async () => {
  const claude = new FakeClaude([[text('ok')], [text('ok')], [text('ok')]], (r) => (
    r.source === 'memory-capture' && /oat milk/i.test(r.user) ? { facts: ['I prefer oat milk.'] } : { verdict: 'allow', reason: 'looks fine' }
  ))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u1', 'I prefer oat milk.')
    await ctx.loop.idle(main.id)
    await send(ctx, main.id, 'u2', 'I prefer oat milk.')
    await ctx.loop.idle(main.id)
    const sys = (i: number) => JSON.stringify(claude.calls[i].system)
    assert.equal(sys(0).includes('oat milk'), false)
    // A fact captured at turn end reaches the next turn's wake (the pin is only reused at the same memory version).
    assert.match(sys(1), /oat milk/)
    const lines = () => ctx.slots.get('memory', { agent: ctx.agents.get(main.id) as Agent }).list({ scope: 'owner' })
    assert.equal((await lines()).filter((l) => /oat milk/i.test(l.text)).length, 1)
    ctx.agents.fresh(main.id)
    await send(ctx, main.id, 'u3', 'what do I drink?')
    await ctx.loop.idle(main.id)
    assert.match(sys(2), /oat milk/)
    assert.equal((await lines()).filter((l) => /oat milk/i.test(l.text)).length, 1)
  } finally { cleanup() }
})

test('boot: a resumed turn waits for holdResumes() to open, so it never reaches a model client that plugins have not registered yet', async () => {
  const claude = new FakeClaude([[text('picked up')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const s = main.currentSessionId
    ctx.msgs.append(s, { role: 'user', content: 'resume me' })
    kvSet(ctx.db, `inflight:${main.id}`, JSON.stringify({ session: s, source: 'user' }))
    ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' })
    const open = ctx.loop.holdResumes()
    ctx.loop.resume()
    assert.equal(ctx.loop.hasActiveRun(main.id), true) // registered at once: nothing can replace its Run
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(claude.calls.length, 0)
    open()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1)
  } finally { cleanup() }
})
