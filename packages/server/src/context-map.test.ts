import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ContextBlock, ContextKind } from '@boathouse/protocol'
import { contextReport } from './context.js'
import { createApp } from './http.js'
import { NUDGE_AT, branch, compress } from './plugins/ctxtree/tree.js'
import { FakeClaude, makeCtx } from './testutil.js'

const KINDS: ContextKind[] = ['system', 'tools', 'memory', 'files', 'chat', 'results', 'summary']

test('contextReport: kinds, free = window - used, summary tiles, sources from before the last compaction', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ loop: { ctxtree: true } }, 'owner')
    const a = ctx.agents.ensureMain()
    const sid = a.currentSessionId
    ctx.msgs.append(sid, { role: 'user', content: 'x'.repeat(NUDGE_AT * 4) })
    ctx.msgs.append(sid, { role: 'assistant', content: [{ type: 'text', text: 'ok' }] })
    ctx.msgs.append(sid, { role: 'user', content: 'live question' })
    compress(ctx, sid, ['m00000-m00001'], 'We chose the north road')
    ctx.msgs.append(sid, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'r'.repeat(800) }] as never })
    ctx.usage.setLast(sid, 'claude-sonnet-4-5', { input: 2000, output: 1, cacheRead: 3000, cacheWrite: 0, serverTools: 0 })
    const r = await contextReport(ctx, a)
    assert.equal(r.used, 5000)
    assert.equal(r.free, r.window - r.used)
    for (const s of r.sources!) assert.ok(KINDS.includes(s.kind), s.kind)
    assert.ok(r.sources!.some((s) => s.kind === 'tools'))
    assert.ok(r.sources!.some((s) => s.kind === 'system'))
    assert.ok(r.sources!.some((s) => s.kind === 'results'))
    const summary = r.sources!.find((s) => s.kind === 'summary')
    assert.equal(summary?.blockId, 'b1')
    assert.ok(summary!.tokens < 100)
    const chat = r.sources!.filter((s) => s.kind === 'chat').reduce((n, s) => n + s.tokens, 0)
    assert.ok(chat < 500, 'folded turns are not still counted as chat')
    assert.equal(r.compaction!.turns, 1)
    assert.ok(r.compaction!.before > 10_000)
    assert.ok(r.compaction!.after < r.compaction!.before)
    assert.equal(r.compaction!.sources.reduce((n, s) => n + s.tokens, 0), r.compaction!.before)
    assert.ok(r.compaction!.sources.some((s) => s.kind === 'chat' && s.tokens > 10_000))
    const view = branch(ctx, sid, 'b1')
    assert.match(view!.summary, /north road/)
    assert.equal(view!.children.length, 0)
    const app = createApp(ctx, 'tok')
    const got = (await (await app.request(`/api/agents/${a.id}/context/blocks/b1`, { headers: { authorization: 'Bearer tok' } })).json()) as ContextBlock
    assert.equal(got.id, 'b1')
    assert.match(got.text, /x{20}/)
    const again = await contextReport(ctx, a)
    assert.equal(again.sources!.find((s) => s.blockId === 'b1')?.kind, 'summary')
  } finally { cleanup() }
})
