// A plugin's per-turn model (turnRoute -> turnModel) belongs to the turn that set it, not to the Bot: a concurrent chat of the same Bot must neither inherit it nor clear it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BetaMessage, StreamHandlers, TurnRequest } from './claude.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

const FAST = 'local:fast-turn'
const router: PluginManifest = ({ id: 'fastroute', name: 'fastroute', icon: 'terminal', version: '1.0.0', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false,
  turnRoute: (_c: unknown, t: { req: { text: string } }) => (t.req.text.startsWith('fast') ? { turnModel: FAST } : undefined) }) as unknown as PluginManifest

/** Answers per message text so concurrent turns need no call order; a handler may wait. */
class ByText extends FakeClaude {
  models: { text: string; model: string; n: number }[] = []
  seen = new Map<string, number>()
  constructor(public handlers: Record<string, (n: number, req: TurnRequest) => Promise<ReturnType<typeof text>[]> | ReturnType<typeof text>[]>) { super([]) }
  override async stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    this.calls.push(req)
    const ids = req.messages.flatMap((m) => (m.role === 'user' && Array.isArray(m.content) ? m.content.flatMap((b) => { const x = b.type === 'text' ? /^<msg id="(.+?)"\/>$/.exec(b.text) : null; return x ? [x[1]!] : [] }) : []))
    const id = ids.at(-1) ?? ''
    const n = this.seen.get(id) ?? 0
    this.seen.set(id, n + 1)
    this.models.push({ text: id, model: req.model, n })
    const content = await (this.handlers[id] ?? (() => [text('ok')]))(n, req)
    for (const b of content) if (b.type === 'text') (h.start('text'), h.delta('text', b.text))
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' } as unknown as BetaMessage
  }
}
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => (open = r)); return { p, open } }
const modelOf = (c: ByText, id: string, n = 0) => c.models.find((m) => m.text === id && m.n === n)?.model

test('a concurrent chat of the same Bot does not inherit another chat\'s fast turn model', async () => {
  const g = gate()
  const claude = new ByText({ fast1: () => g.p.then(() => [text('quick')]), slow1: () => [text('full')] })
  const { ctx, cleanup } = makeCtx(claude, undefined, [router])
  try {
    const main = ctx.agents.ensureMain()
    const own = ctx.settings.modelFor(main)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'fast1', text: 'fast hello' })
    await waitFor(() => (claude.seen.get('fast1') ?? 0) >= 1)
    ctx.agents.fresh(main.id) // a new chat of the same Bot, beside the running one
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'slow1', text: 'think hard' })
    await waitFor(() => (claude.seen.get('slow1') ?? 0) >= 1)
    assert.equal(modelOf(claude, 'fast1'), FAST)
    assert.equal(modelOf(claude, 'slow1'), own, 'the other chat runs on the Bot\'s own model')
    g.open()
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})

test('a concurrent chat finishing does not clear another chat\'s fast turn: its tool call is still handed to the Bot\'s own model', async () => {
  const g = gate()
  const claude = new ByText({
    fast1: (n) => (n === 0 ? g.p.then(() => [toolUse('t1', 'todo_write', { todos: [] })]) : [text('quick')]),
    slow1: () => [text('full')],
  })
  const { ctx, cleanup } = makeCtx(claude, undefined, [router])
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'fast1', text: 'fast hello' })
    await waitFor(() => (claude.seen.get('fast1') ?? 0) >= 1)
    const sid = ctx.agents.fresh(main.id).currentSessionId
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'slow1', text: 'think hard' })
    await waitFor(() => ctx.tx.page(main.id, undefined, 50, sid).some((e) => e.body.kind === 'assistant_text' && !e.body.streaming)) // the other chat's turn has ended
    g.open()
    await ctx.loop.idle(main.id)
    assert.equal(ctx.audit.list({ agentId: main.id, kinds: ['fastroute.escalated'] }).length, 1, 'the fast turn reached for a tool and was handed back')
    assert.equal(modelOf(claude, 'fast1', 1), ctx.settings.modelFor(main), 'the retry runs on the Bot\'s own model')
  } finally { cleanup() }
})
