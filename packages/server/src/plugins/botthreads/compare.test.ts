import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TurnRequest } from '../../claude.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import { estimate, keep, start, undo, view } from './compare.js'
import { store, view as threads } from './threads.js'

// Every call wants todo_write (a write); once a result is back it answers.
const script = () => Array.from({ length: 12 }, () => (req: TurnRequest) => (JSON.stringify(req.messages).includes('tool_result') ? [text('the answer')] : [toolUse(`t${Math.random()}`, 'todo_write', { todos: [{ content: 'x', status: 'pending' }] })]))
const setup = () => {
  const claude = new FakeClaude(script() as never)
  const m = makeCtx(claude)
  const a = m.ctx.agents.ensureMain()
  const b = m.ctx.agents.create({ name: 'Kite' })
  return { ...m, claude, a, b }
}
const settle = async (m: ReturnType<typeof setup>, ids: string[]) => { for (const id of ids) await m.ctx.loop.idle(id) }

test('send to two Bots: two threads share a compare id, both read-only, a write is refused', async () => {
  const m = setup()
  try {
    const v = await start(m.ctx, { prompt: 'summarise it', left: { agentId: m.a.id }, right: { agentId: m.b.id } })
    await settle(m, [m.a.id, m.b.id])
    assert.equal(v.panes.length, 2)
    const rows = [m.a.id, m.b.id].map((id) => store(m.ctx).list(id).find((t) => t.compare))
    assert.ok(rows[0] && rows[1] && rows[0].compare!.id === rows[1].compare!.id && rows[0].compare!.id === v.id)
    for (const req of m.claude.calls) { const offered = req.tools.map((t) => (t as { name: string }).name); assert.ok(!offered.includes('todo_write') && offered.includes('file_read'), offered.join()) }
    for (const t of rows) {
      const refused = m.ctx.tx.page(t!.agentId).map((e) => e.body).find((b) => b.kind === 'tool_call' && b.name === 'todo_write')
      assert.ok(refused && refused.kind === 'tool_call' && refused.status === 'error' && /read-only/.test(refused.output!), JSON.stringify(refused))
    }
    const done = view(m.ctx, v.id)
    assert.deepEqual(done.panes.map((p) => p.phase), ['ready', 'ready'])
    assert.ok(done.panes.every((p) => p.reply === 'the answer' && p.words === 2 && p.endedAt !== null))
    assert.equal(done.prompt, 'summarise it')
  } finally { m.cleanup() }
})

test('same Bot on two models: each thread runs on its own model at the same time', async () => {
  const m = setup()
  try {
    const v = await start(m.ctx, { prompt: 'hi', left: { agentId: m.a.id, model: 'anthropic:claude-haiku-4-5' }, right: { agentId: m.a.id, model: 'anthropic:claude-sonnet-4-6' } })
    await settle(m, [m.a.id])
    assert.deepEqual(v.panes.map((p) => p.model), ['anthropic:claude-haiku-4-5', 'anthropic:claude-sonnet-4-6'].map((x) => x))
    const bySession = new Map<string, Set<string>>()
    for (const r of m.claude.calls) bySession.set(r.sessionId ?? '', (bySession.get(r.sessionId ?? '') ?? new Set()).add(r.model))
    assert.equal(bySession.size, 2)
    for (const [sid, models] of bySession) { const p = v.panes.find((x) => x.threadId === sid)!; assert.deepEqual([...models], [p.model]) }
    await assert.rejects(start(m.ctx, { prompt: 'x', left: { agentId: m.a.id }, right: { agentId: m.a.id } }), /different/)
  } finally { m.cleanup() }
})

test('Keep archives and stops the other thread, lifts read-only on the kept one; Undo restores', async () => {
  const m = setup()
  try {
    const v = await start(m.ctx, { prompt: 'hi', left: { agentId: m.a.id }, right: { agentId: m.b.id } })
    await settle(m, [m.a.id, m.b.id])
    const [pa, pb] = v.panes
    const k = keep(m.ctx, v.id, pa!.threadId)
    assert.equal(k.keptThreadId, pa!.threadId)
    assert.equal(k.panes.find((p) => p.threadId === pb!.threadId)!.archived, true)
    assert.equal(k.panes.find((p) => p.threadId === pa!.threadId)!.archived, false)
    assert.equal(m.ctx.plugins.chatPolicy(m.a.id, pa!.threadId).readOnly, false)
    assert.equal(m.ctx.plugins.chatPolicy(m.b.id, pb!.threadId).readOnly, true)
    assert.ok(threads(m.ctx, m.ctx.agents.get(m.b.id)!).find((t) => t.id === pb!.threadId)!.archived)
    const u = undo(m.ctx, v.id)
    assert.equal(u.keptThreadId, null)
    assert.ok(u.panes.every((p) => !p.archived))
    assert.equal(m.ctx.plugins.chatPolicy(m.a.id, pa!.threadId).readOnly, true)
    assert.throws(() => keep(m.ctx, 'nope', pa!.threadId), (e: { status?: number }) => e.status === 404)
  } finally { m.cleanup() }
})

test('estimate doubles the cost and refuses two identical sides', () => {
  const m = setup()
  try {
    const e = estimate(m.ctx, { agentId: m.a.id }, { agentId: m.b.id })
    assert.equal(e.sides.length, 2)
    assert.ok(e.totalUsd === null || Math.abs(e.totalUsd - (e.sides[0]!.usd! + e.sides[1]!.usd!)) < 1e-9)
    assert.throws(() => estimate(m.ctx, { agentId: m.a.id }, { agentId: m.a.id }), /different/)
  } finally { m.cleanup() }
})
