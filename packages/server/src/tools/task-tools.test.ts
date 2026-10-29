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
