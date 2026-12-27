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

test('task: "terminal" works for a Bot without the containers plugin (the implied computer alias is skipped); a typed unknown name still rejects', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.update(ctx.agents.ensureMain().id, { plugins: ctx.agents.ensureMain().plugins!.filter((p) => p !== 'computer') })
    assert.throws(() => resolveChildTools(ctx, agent, ['computer']), /Unknown tool\(s\): computer/) // not registered for this Bot
    const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: unknown }
    const granted: Array<string[] | undefined> = []
    loop.runConversation = async (o: { tools?: string[]; t: { mSessionId: string } }) => {
      granted.push(o.tools)
      ctx.msgs.append(o.t.mSessionId, { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'host_shell', input: {} }] }) // a worker with no tool call reads as a config error
      ctx.msgs.append(o.t.mSessionId, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'ok' }] })
      return 'child done'
    }
    loop.takeSources = () => []
    const c = () => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
    const task = taskTools.find((t) => t.name === 'task')!
    assert.equal(await task.run({ description: 'a', prompt: 'p', background: false, tools: ['terminal'] }, c()), 'child done')
    assert.ok(granted[0]!.includes('host_shell') && !granted[0]!.includes('computer'))
    const before = ctx.tasks.list(agent.id).length
    for (const tools of [['terminal', 'computer'], ['box_shell', 'computer'], ['terminal', 'gmail_typo']]) await assert.rejects(task.run({ description: 'a', prompt: 'p', background: false, tools }, c()), new RegExp(`Unknown tool\\(s\\): ${tools[1]}\\.`))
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

test('a task started on turn 2 of a chat that read untrusted content starts its child tainted (chat sources, never empty)', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: () => string[] }
    const seen: Array<string[] | undefined> = []
    loop.runConversation = async (o: { inheritSources?: string[] }) => (seen.push(o.inheritSources), 'child done')
    loop.takeSources = () => []
    const mk = (chat: string[]) => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, chatPrior: true, chat: new Set(chat), sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
    const task = taskTools.find((t) => t.name === 'task')!
    await task.run({ description: 'a', prompt: 'p', background: false }, mk(['gmail']))
    await task.run({ description: 'b', prompt: 'p', background: false }, mk([]))
    assert.deepEqual(seen[0], ['gmail'])
    assert.ok(seen[1]?.length, 'a non-empty list, or the child counts as clean')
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

import Anthropic from '@anthropic-ai/sdk'
import { text as txt, toolUse } from '../testutil.js'
import { guardTiming } from '../claude.js'

function fgTask(claude: FakeClaude, settings?: Record<string, unknown>) {
  const { ctx, cleanup } = makeCtx(claude)
  const agent = ctx.agents.ensureMain()
  if (settings) ctx.settings.put(settings as never, 'owner')
  const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal } as unknown as ToolCtx
  const run = () => taskTools.find((t) => t.name === 'task')!.run({ description: 'dig', prompt: 'do it', background: false }, c)
  return { ctx, agent, run, cleanup }
}

test('A8: a worker that stops at its round limit hands back a stopped-at-the-limit result and a non-done task', async () => {
  const { ctx, agent, run, cleanup } = fgTask(new FakeClaude([
    [toolUse('a', 'memory_note', { text: 'one' })],
    [toolUse('b', 'memory_note', { text: 'two' })],
    [txt('I got this far.')],
  ]), { loop: { subagentMaxRounds: 2 } })
  try {
    const out = await run()
    assert.match(String(out), /^Stopped at the step limit before finishing\. What is done: /)
    assert.equal(ctx.tasks.list(agent.id)[0]!.status, 'failed')
    assert.match(ctx.tasks.list(agent.id)[0]!.result ?? '', /^Stopped at the step limit/)
    assert.doesNotMatch(String(out), /\[partial/)
  } finally { cleanup() }
})

test('A8: a worker that finishes normally is still done', async () => {
  const { ctx, agent, run, cleanup } = fgTask(new FakeClaude([[txt('All done.')]]), { loop: { subagentMaxRounds: 5 } })
  try {
    assert.equal(await run(), 'All done.')
    assert.equal(ctx.tasks.list(agent.id)[0]!.status, 'done')
  } finally { cleanup() }
})

test('A8: an overloaded worker gives the parent readable text, not provider JSON', async () => {
  const claude = new FakeClaude([])
  guardTiming.retryMs = 1; guardTiming.scale = 0.001
  claude.stream = async () => { throw Anthropic.APIError.generate(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'Overloaded', new Headers()) }
  const { ctx, agent, run, cleanup } = fgTask(claude)
  try {
    await assert.rejects(run(), (e: Error) => /overloaded/i.test(e.message) && !/\{"type":"error"|529/.test(e.message))
    assert.doesNotMatch(ctx.tasks.list(agent.id)[0]!.result ?? '', /\{"type":"error"|529/)
  } finally { cleanup() }
})

test('A8: a quiet non-worker run (heartbeat) that hits the round cap gets no [partial] prefix', async () => {
  const { ctx, agent, cleanup } = fgTask(new FakeClaude([
    [toolUse('a', 'memory_note', { text: 'one' })],
    [toolUse('b', 'memory_note', { text: 'two' })],
    [txt('Checked in.')],
  ]), { loop: { maxRounds: 2 } })
  try {
    const sid = 'hb:test'
    ctx.msgs.append(sid, { role: 'user', content: [{ type: 'text', text: 'check in' }] })
    const out = await ctx.loop.runConversation({ t: { agent, tAgentId: sid, tSessionId: sid, mSessionId: sid }, signal: new AbortController().signal, effort: 'low', quiet: true, source: 'heartbeat', tools: ['memory_note'] })
    assert.doesNotMatch(out, /partial/)
  } finally { cleanup() }
})

test('run_in_background: an over-long or non-compiling check.pattern is refused up front, quickly', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal } as unknown as ToolCtx
    const run = taskTools.find((t) => t.name === 'run_in_background')!
    const t0 = Date.now()
    for (const pattern of ['a'.repeat(300), '(']) assert.throws(() => run.run({ title: 't', instructions: 'i', check: { pattern } }, c), /not a valid regex/)
    assert.ok(Date.now() - t0 < 200, `took ${Date.now() - t0} ms`)
  } finally { cleanup() }
})

// ---- worker tier: a plain `task` worker defaults to the Bot provider's low tier ----
test('task worker model: low tier on the Bot provider by default; an explicit run_in_background tier and claude-cli keep the Bot model', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    let agent = ctx.agents.update(ctx.agents.ensureMain().id, { model: 'openai:gpt-6.1-sol' })
    const models: Array<string | undefined> = []
    const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: unknown; sendPrompt: unknown }
    loop.takeSources = () => []
    loop.sendPrompt = async () => ({})
    loop.runConversation = async (a: { model?: string }) => { models.push(a.model); return 'ok' }
    const c = () => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
    const task = taskTools.find((t) => t.name === 'task')!
    await task.run({ description: 'a', prompt: 'p', background: false }, c())
    assert.equal(models.at(-1), 'openai:gpt-6.1-terra') // OpenAI low tier is Terra (7090b132)
    await taskTools.find((t) => t.name === 'run_in_background')!.run({ title: 'a', instructions: 'p', job: 'code' }, c())
    await waitFor(() => models.length === 2)
    assert.equal(models.at(-1), 'openai:gpt-6.1-sol') // explicit job tier wins
    agent = ctx.agents.update(agent.id, { model: 'claude-cli:claude-sonnet-5-5' })
    await task.run({ description: 'a', prompt: 'p', background: false }, c())
    assert.equal(models.at(-1), 'claude-cli:claude-sonnet-5-5') // the Background model: Sonnet through the plan
  } finally { cleanup() }
})

import { planTools } from './plan.js'
import { loadCheckpoint, saveCheckpoint } from '../checkpoint.js'

test('todo_write from a worker never replaces the parent chat plan checkpoint', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    const parent = { sessionId: agent.currentSessionId, source: 'user' as const, todos: [{ id: 's1', content: 'parent step', status: 'in_progress' as const, dependsOn: [] }], effects: [] }
    saveCheckpoint(ctx.db, agent.id, parent)
    const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: 'sub:w1', mSessionId: 'sub:w1' }, turn: { quiet: true, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: true, signal: new AbortController().signal } as unknown as ToolCtx
    await planTools[0]!.run({ todos: [{ content: 'worker step', status: 'pending' }] }, c)
    assert.deepEqual(loadCheckpoint(ctx.db, agent.id), parent)
  } finally { cleanup() }
})

test('foreground task and ask_bot are exempt from the loop tool deadline; spawn_subagent is not', () => {
  const nd = (n: string) => taskTools.find((d) => d.name === n)!.noDeadline
  assert.equal(nd('task'), true)
  assert.equal(nd('ask_bot'), true)
  assert.equal(nd('spawn_subagent'), undefined)
})

// ---- optional model for a worker ----

import { routeJob } from '../routing.js'
import { setCliProvider } from '../providers/keys.js'

// The models a worker may be given are the ones the picker offers: with the Claude plan connected, its three (a worker's own default is the low tier, Sonnet, so ALPHA is Opus to stay distinct). (Custom endpoints used to stand in here.)
const ALPHA = 'claude-cli:claude-opus-5-5', BETA = 'claude-cli:claude-haiku-5-5'
const withModels = (_ctx: ReturnType<typeof makeCtx>['ctx']) => setCliProvider(async () => ({ enabled: true, state: 'signed_in' }))

function modelRig() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  withModels(ctx)
  const agent = ctx.agents.ensureMain()
  const seen: Array<string | undefined> = []
  const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: unknown; sendPrompt: unknown }
  loop.sendPrompt = async () => ({}) // the finish wake is not under test
  loop.runConversation = async (r: { model?: string; child?: boolean }) => { if (r.child) seen.push(r.model); return 'ok' } // finish wakes are not worker runs
  loop.takeSources = () => []
  const mk = () => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal }) as unknown as ToolCtx
  return { ctx, cleanup, agent, seen, mk, task: taskTools.find((t) => t.name === 'task')!, bg: taskTools.find((t) => t.name === 'run_in_background')! }
}

test('routeJob: explicit model > job tier; no model = unchanged', () => {
  const o = { job: 'research' as const, validated: true, botModel: 'anthropic:big', low: 'anthropic:small' }
  assert.deepEqual(routeJob({ ...o, model: ALPHA }), [{ tier: 'medium', model: ALPHA }])
  assert.deepEqual(routeJob(o).map((a) => a.tier), ['low', 'medium'])
})

test('task model: valid id is used, stored on the task and the Bot setting is untouched', async () => {
  const r = modelRig()
  try {
    const before = r.agent.model
    await r.task.run({ description: 'a', prompt: 'p', background: false, model: ALPHA }, r.mk())
    assert.deepEqual(r.seen, [ALPHA])
    assert.equal(r.ctx.tasks.list(r.agent.id).at(-1)!.model, ALPHA)
    assert.equal(r.ctx.agents.get(r.agent.id)!.model, before)
    await r.task.run({ description: 'b', prompt: 'p', background: false }, r.mk())
    assert.notEqual(r.seen[1], ALPHA) // omitted: today's default
  } finally { r.cleanup() }
})

test('task model: unknown or not-usable ids are a clear error before any task exists', async () => {
  const r = modelRig()
  try {
    const n = r.ctx.tasks.list(r.agent.id).length
    for (const model of ['nope-9', 'openai:gpt-6.1-sol']) { // second: a real id, but the ChatGPT login is not signed in here
      await assert.rejects(r.task.run({ description: 'a', prompt: 'p', background: false, model }, r.mk()), /not an enabled model\. Use one of: .*claude-cli:claude-opus-5-5/)
    }
    assert.equal(r.ctx.tasks.list(r.agent.id).length, n)
    assert.equal(r.seen.length, 0)
  } finally { r.cleanup() }
})

test('task model: a follow-up keeps the worker model, and may change it', async () => {
  const r = modelRig()
  try {
    await r.task.run({ description: 'a', prompt: 'p', background: false, model: ALPHA }, r.mk())
    const w = r.ctx.tasks.list(r.agent.id).at(-1)!.worker!
    await r.task.run({ description: 'a', prompt: 'more', worker: w, background: false }, r.mk())
    await r.task.run({ description: 'a', prompt: 'again', worker: w, background: false, model: BETA }, r.mk())
    await r.task.run({ description: 'a', prompt: 'last', worker: w, background: false }, r.mk())
    assert.deepEqual(r.seen, [ALPHA, ALPHA, BETA, BETA])
  } finally { r.cleanup() }
})

test('run_in_background model overrides the job tier; validated jobs make one attempt', async () => {
  const r = modelRig()
  try {
    await r.bg.run({ title: 't', instructions: 'i', job: 'research', model: BETA, check: { contains: ['zzz'] } }, r.mk())
    await waitFor(() => r.seen.length > 0 && r.ctx.tasks.list(r.agent.id).at(-1)!.status !== 'running')
    assert.deepEqual(r.seen, [BETA]) // check fails, but no stronger-tier retry replaces the owner's pick
    await r.bg.run({ title: 't2', instructions: 'i', job: 'research' }, r.mk())
    await waitFor(() => r.seen.length > 1)
    assert.notEqual(r.seen[1], BETA)
    await assert.rejects(r.bg.run({ title: 't3', instructions: 'i', model: 'nope-9' }, r.mk()), /not an enabled model/)
  } finally { r.cleanup() }
})

test('task via agent: model applies to the run only, never to the other Bot', async () => {
  const r = modelRig()
  try {
    const other = r.ctx.agents.list().find((a) => a.kind === 'bot' && a.id !== r.agent.id) ?? r.ctx.agents.create({ name: 'Other', instructions: 'x' } as never)
    const before = other.model
    await r.task.run({ description: 'a', prompt: 'p', background: false, agent: other.id, model: ALPHA }, r.mk()).catch((e) => { if (!/refus|paused|front|ask_bot/i.test(String(e))) throw e })
    if (r.seen.length) assert.equal(r.seen[0], ALPHA)
    assert.equal(r.ctx.agents.get(other.id)!.model, before)
  } finally { r.cleanup() }
})

test('a worker the turn waits for is marked foreground; a background one is not, and an owner message that leaves it running clears the mark', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agent = ctx.agents.ensureMain()
    let end!: () => void
    const held = new Promise<void>((r) => (end = r))
    const loop = ctx.loop as unknown as { runConversation: unknown; takeSources: unknown }
    loop.runConversation = async (o: { t: { mSessionId: string } }) => {
      await held
      ctx.msgs.append(o.t.mSessionId, { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'host_shell', input: {} }] })
      ctx.msgs.append(o.t.mSessionId, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'ok' }] })
      return 'done'
    }
    loop.takeSources = () => []
    const steer = new AbortController()
    const c = () => ({ ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal, steerSignal: steer.signal } as unknown as ToolCtx)
    const task = taskTools.find((t) => t.name === 'task')!
    const waited = task.run({ description: 'waited for', prompt: 'p', background: false }, c())
    await task.run({ description: 'left running', prompt: 'p', background: true }, c())
    const marks = () => Object.fromEntries(ctx.tasks.list(agent.id).map((t) => [t.title, t.foreground]))
    await waitFor(() => ctx.tasks.list(agent.id).length === 2)
    assert.deepEqual(marks(), { 'waited for': true, 'left running': undefined })
    steer.abort()
    assert.match(String(await waited), /keeps running in the background/)
    assert.deepEqual(marks(), { 'waited for': undefined, 'left running': undefined })
    end()
    await waitFor(() => ctx.tasks.list(agent.id).every((t) => t.status !== 'running'))
  } finally { cleanup() }
})
