import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTools } from './task.js'

test('parseTools: box_shell (also via terminal) brings the box screen, task is never granted', () => {
  assert.ok(parseTools(['terminal'])!.includes('computer'))
  assert.deepEqual(parseTools(['box_shell', 'task']), ['box_shell', 'computer'])
  assert.deepEqual(parseTools(['box_shell', 'computer']), ['box_shell', 'computer'])
  assert.deepEqual(parseTools(['deliver']), ['deliver'])
  assert.equal(parseTools(undefined), undefined)
})

import { FakeClaude, makeCtx, waitFor } from '../testutil.js'
import { createApp } from '../http.js'
import { resolveChildTools } from '../snapshot.js'
import { taskTools } from './task.js'
import type { ToolCtx } from './types.js'

test('resolveChildTools: wildcard = default set, terminal expands, unknown names throw', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    assert.equal(resolveChildTools(ctx, a, undefined), undefined)
    assert.deepEqual(resolveChildTools(ctx, a, []), [])
    assert.equal(resolveChildTools(ctx, a, ['*']), undefined)
    assert.equal(resolveChildTools(ctx, a, ['ALL']), undefined)
    assert.ok(resolveChildTools(ctx, a, ['terminal'])!.includes('box_shell'))
    assert.throws(() => resolveChildTools(ctx, a, ['gmail_typo']), /Unknown tool\(s\): gmail_typo\. Available: /)
    assert.throws(() => resolveChildTools(ctx, a, ['task']), /Unknown tool\(s\)/)
  } finally { cleanup() }
})

test('task: an unknown tool name rejects before any task is created', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal } as unknown as ToolCtx
    const before = ctx.tasks.list(agent.id).length
    await assert.rejects(taskTools.find((t) => t.name === 'task')!.run({ description: 'a', prompt: 'p', background: false, tools: ['gmail_typo'] }, c), /Unknown tool\(s\): gmail_typo/)
    assert.equal(ctx.tasks.list(agent.id).length, before)
  } finally { cleanup() }
})

test('allowTools over HTTP: unknown names and wildcards are 400, real names and stored ones pass', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    const app = createApp(ctx, 'tok')
    const patch = (allowTools: string[]) => app.request(`/api/agents/${a.id}`, { method: 'PATCH', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ allowTools }) })
    for (const bad of [['gmail_typo'], ['*']]) {
      const r = await patch(bad)
      assert.equal(r.status, 400)
      assert.match(String(((await r.json()) as { error: string }).error), /Unknown tool\(s\)/)
    }
    assert.equal((await patch(['todo_write'])).status, 200)
  } finally { cleanup() }
})

test('a worker that read untrusted content taints the parent turn (foreground) and the wake (background)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: (s: string) => string[]; sendPrompt: unknown }
    loop.runConversation = async () => 'child done'
    loop.takeSources = (sid: string) => (sid.startsWith('sub:') ? ['gmail'] : [])
    const woke: Array<{ inheritSources?: string[] }> = []
    loop.sendPrompt = async (r: { inheritSources?: string[] }) => { woke.push(r); return {} }
    const mk = () => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx & { turn: { tainted: boolean; sources: Set<string> } }
    const task = taskTools.find((t) => t.name === 'task')!
    const fg = mk()
    await task.run({ description: 'a', prompt: 'p', background: false }, fg)
    assert.equal(fg.turn.tainted, true)
    assert.deepEqual([...fg.turn.sources], ['gmail'])
    await task.run({ description: 'b', prompt: 'p', background: true }, mk())
    await waitFor(() => woke.length > 0)
    assert.deepEqual(woke[0]!.inheritSources, ['gmail'])
  } finally { cleanup() }
})

// ---- config-error jobs are failed + retryable, never auto-retried ----
function retryRig(ctx: ReturnType<typeof makeCtx>['ctx'], o: { calls?: boolean; blockAll?: boolean } = {}) {
  const agent = ctx.agents.ensureMain()
  const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: unknown; sendPrompt: unknown }
  const sent: Array<{ text: string; initiator?: string; agentId: string }> = []
  loop.takeSources = () => []
  loop.sendPrompt = async (r: { text: string; initiator?: string; agentId: string }) => { sent.push(r); return {} }
  loop.runConversation = async (a: { t: { mSessionId: string } }) => {
    if (o.calls) {
      ctx.msgs.append(a.t.mSessionId, { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'todo_write', input: {} }] })
      ctx.msgs.append(a.t.mSessionId, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'ok' }] })
    }
    return 'child done'
  }
  if (o.blockAll) (ctx.plugins as unknown as { policy: unknown }).policy = () => 'block'
  const c = () => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
  const task = taskTools.find((t) => t.name === 'task')!
  const start = async (input: Record<string, unknown>) => { await task.run({ description: 'clean inbox', prompt: 'p', background: true, ...input }, c()); await waitFor(() => ctx.tasks.list(agent.id).every((x) => x.status !== 'running')); return ctx.tasks.list(agent.id)[0]! }
  return { agent, sent, start }
}

test('a worker with zero tool calls and an empty effective tool list fails and is retryable', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const { start, sent } = retryRig(ctx, { blockAll: true })
    const t = await start({})
    assert.equal(t.status, 'failed')
    assert.equal(t.retryable, true)
    assert.deepEqual(t.retry, { tool: 'task', input: { description: 'clean inbox', prompt: 'p', background: true }, sources: [] })
    assert.match(t.result!, /Retry/)
    // the Bot is told about it, but nothing re-runs by itself
    await waitFor(() => sent.length > 0)
    assert.match(sent[0]!.text, /Do NOT start it again/)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(sent.length, 1)
    assert.equal(ctx.tasks.list(t.agentId).length, 1)
  } finally { cleanup() }
})

test('explicit tools: [] with zero tool calls is still done', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const { start } = retryRig(ctx, { blockAll: true })
    const t = await start({ tools: [] })
    assert.equal(t.status, 'done')
    assert.equal(t.retryable, undefined)
  } finally { cleanup() }
})

test('a worker that made tool calls ends done', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const { start } = retryRig(ctx, { calls: true, blockAll: true })
    const t = await start({})
    assert.equal(t.status, 'done')
    assert.equal(t.retryable, undefined)
  } finally { cleanup() }
})

test('Retry sends one owner prompt through the Bot, once, and only for a retryable failure', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const { start, sent, agent } = retryRig(ctx, { blockAll: true })
    const t = await start({})
    await waitFor(() => sent.length > 0)
    sent.length = 0
    const app = createApp(ctx, 'tok')
    const post = async () => ((await (await app.request(`/api/tasks/${t.id}/retry`, { method: 'POST', headers: { authorization: 'Bearer tok' } })).json()) as { retried: boolean }).retried
    assert.equal(await post(), true)
    assert.equal(sent.length, 1)
    assert.equal(sent[0]!.agentId, agent.id)
    assert.equal(sent[0]!.initiator, 'task')
    assert.match(sent[0]!.text, /Call task again with exactly this input[\s\S]*"clean inbox"/)
    assert.ok(ctx.tasks.get(t.id)!.retriedAt)
    assert.equal(await post(), false)
    assert.equal(sent.length, 1)
    // a done task is not retryable
    const done = ctx.tasks.start(agent.id, 'subagent', 'x').task
    ctx.tasks.finish(done.id, 'done', 'ok', false)
    assert.equal(ctx.tasks.retry(done.id), false)
    assert.equal(sent.length, 1)
  } finally { cleanup() }
})

test('task {worker, stop:true} cancels a running worker; an idle or unknown one is reported', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: unknown; sendPrompt: unknown }
    loop.takeSources = () => []
    loop.sendPrompt = async () => ({})
    loop.runConversation = (a: { signal: AbortSignal }) => new Promise<string>((res) => a.signal.addEventListener('abort', () => res('aborted'), { once: true }))
    const c = () => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
    const task = taskTools.find((t) => t.name === 'task')!
    await task.run({ description: 'browse', prompt: 'p', background: true }, c())
    const w = ctx.tasks.list(agent.id)[0]!
    assert.equal(w.status, 'running')
    assert.match(String(await task.run({ worker: w.id, stop: true }, c())), /Stopped worker .* \(1 run\(s\) cancelled\)/)
    assert.equal(ctx.tasks.list(agent.id)[0]!.status, 'cancelled')
    assert.match(String(await task.run({ worker: w.id, stop: true }, c())), /not running; nothing to stop/)
    await assert.rejects(task.run({ worker: 'nope', stop: true }, c()), /no worker "nope"/)
    assert.match(String(await task.run({ stop: true }, c())), /No workers are running/)
  } finally { cleanup() }
})

test('task {stop:true} without worker stops every running worker and drops queued follow-ups', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: unknown; sendPrompt: unknown }
    loop.takeSources = () => []
    loop.sendPrompt = async () => ({})
    let started = 0
    loop.runConversation = (a: { signal: AbortSignal }) => { started++; return new Promise<string>((res) => a.signal.addEventListener('abort', () => res('aborted'), { once: true })) }
    const c = () => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
    const task = taskTools.find((t) => t.name === 'task')!
    await task.run({ description: 'a', prompt: 'p', background: true }, c())
    await task.run({ description: 'b', prompt: 'p', background: true }, c())
    const [a] = ctx.tasks.list(agent.id)
    await task.run({ worker: a!.worker ?? a!.id, description: 'cancel all', prompt: 'cancel all work', background: true }, c()) // queued behind a
    assert.equal(started, 2)
    assert.match(String(await task.run({ stop: true }, c())), /Stopped 2 worker\(s\)/)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(started, 2) // the queued follow-up never started
    assert.ok(ctx.tasks.list(agent.id).every((x) => x.status === 'cancelled'))
  } finally { cleanup() }
})
