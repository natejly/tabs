import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import type { Block, StreamHandlers, TurnRequest } from './claude.js'
import { ensure, view } from './plugins/botthreads/threads.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'

type Ctx = ReturnType<typeof makeCtx>['ctx']

/** Answers per message id (the last `<msg id>` head in the request); a handler may wait on a gate, and honors the abort signal. */
class Routed extends FakeClaude {
  seen = new Map<string, number>()
  constructor(public handlers: Record<string, (req: TurnRequest) => Promise<Block[]> | Block[]>) { super([]) }
  override async stream(req: TurnRequest, h: StreamHandlers) {
    this.calls.push(req)
    let id = ''
    for (const m of req.messages) for (const b of Array.isArray(m.content) ? m.content : []) { const x = b.type === 'text' ? /^<msg id="(.+?)"\/>$/.exec(b.text) : null; if (x) id = x[1] }
    this.seen.set(id, (this.seen.get(id) ?? 0) + 1)
    const content = await (this.handlers[id] ?? (() => [text('?')]))(req)
    for (const b of content) if (b.type === 'text') (h.start('text'), h.delta('text', b.text))
    return { id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, content, stop_reason: 'end_turn' } as never
  }
}
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => (open = r)); return { p, open } }
const hold = (g: Promise<void>, req: TurnRequest) => Promise.race([g, new Promise<void>((_, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted'))))])
const send = (ctx: Ctx, agentId: string, id: string, msg: string) => ctx.loop.sendPrompt({ agentId, messageId: id, text: msg })
const started = (c: Routed, id: string) => waitFor(() => (c.seen.get(id) ?? 0) >= 1)
const inChat = (ctx: Ctx, agentId: string, sid: string) => ctx.tx.page(agentId, undefined, 200, sid).flatMap((e: Entry) => (e.body.kind === 'assistant_text' || e.body.kind === 'user_message' ? [`${e.body.kind}:${e.body.text}`] : e.body.kind === 'notice' ? [`notice:${e.body.text}`] : []))
/** The plugin's hub subscription is not started in unit tests: give each chat its tab row by hand. */
const rows = new Set<string>()
const states = (ctx: Ctx, agentId: string) => (rows.forEach((sid) => ensure(ctx, ctx.agents.get(agentId)!, sid)), Object.fromEntries(view(ctx, ctx.agents.get(agentId)!).map((t) => [t.id, t.state])))
const run = async (claude: Routed, fn: (ctx: Ctx, id: string) => Promise<void>) => {
  rows.clear()
  const m = makeCtx(claude)
  try { await fn(m.ctx, m.ctx.agents.ensureMain().id) } finally { m.cleanup() }
}

test('a new thread runs at the same time as the old one: own transcript, no notice, no wait', async () => {
  const g = gate()
  const claude = new Routed({ a: (req) => hold(g.p, req).then(() => [text('A done')]), b: () => [text('B done')] })
  await run(claude, async (ctx, id) => {
    const A = ctx.agents.get(id)!.currentSessionId; rows.add(A)
    await send(ctx, id, 'a', 'alpha')
    await started(claude, 'a')
    const B = ctx.agents.switchTo(id, 'thread-b').currentSessionId // what New thread does
    const r = await send(ctx, id, 'b', 'beta')
    assert.equal(r.mode, 'started', 'not queued behind the other thread')
    await waitFor(() => inChat(ctx, id, B).includes('assistant_text:B done'))
    assert.deepEqual(inChat(ctx, id, B), ['user_message:beta', 'assistant_text:B done'], 'nothing from the other thread, no notice')
    assert.deepEqual(states(ctx, id), { [A]: 'working', [B]: 'idle' }, 'A is still running; B finished')
    g.open()
    await ctx.loop.idle(id)
    assert.deepEqual(inChat(ctx, id, A), ['user_message:alpha', 'assistant_text:A done'], 'A answered where it was asked, with no pointer notice in B')
    assert.deepEqual(inChat(ctx, id, B), ['user_message:beta', 'assistant_text:B done'])
    assert.equal(JSON.stringify(claude.calls.find((c) => JSON.stringify(c.messages).includes('beta'))!.messages).includes('alpha'), false, 'B\'s history never holds A')
  })
})

test('thread state: both running show working; the Bot stays busy until the last one ends', async () => {
  const ga = gate(), gb = gate()
  const claude = new Routed({ a: (req) => hold(ga.p, req).then(() => [text('A')]), b: (req) => hold(gb.p, req).then(() => [text('B')]) })
  await run(claude, async (ctx, id) => {
    const A = ctx.agents.get(id)!.currentSessionId; rows.add(A)
    await send(ctx, id, 'a', 'alpha'); await started(claude, 'a')
    const B = ctx.agents.switchTo(id, 'thread-b').currentSessionId; rows.add(B)
    await send(ctx, id, 'b', 'beta'); await started(claude, 'b')
    assert.deepEqual(states(ctx, id), { [A]: 'working', [B]: 'working' })
    gb.open()
    await waitFor(() => states(ctx, id)[B] === 'idle')
    assert.equal(states(ctx, id)[A], 'working')
    assert.notEqual(ctx.agents.get(id)!.status, 'idle', 'header/rail: a thread is still running')
    ga.open()
    await ctx.loop.idle(id)
    assert.equal(ctx.agents.get(id)!.status, 'idle')
  })
})

test('Stop on one thread stops only that thread; Stop all stops every thread', async () => {
  const ga = gate(), gb = gate()
  const claude = new Routed({ a: (req) => hold(ga.p, req).then(() => [text('A done')]), b: (req) => hold(gb.p, req).then(() => [text('B done')]) })
  await run(claude, async (ctx, id) => {
    const A = ctx.agents.get(id)!.currentSessionId; rows.add(A)
    await send(ctx, id, 'a', 'alpha'); await started(claude, 'a')
    const B = ctx.agents.switchTo(id, 'thread-b').currentSessionId; rows.add(B)
    await send(ctx, id, 'b', 'beta'); await started(claude, 'b')
    assert.equal(ctx.loop.interrupt(id, undefined, B), true)
    await waitFor(() => states(ctx, id)[B] === 'idle')
    assert.equal(states(ctx, id)[A], 'working', 'A was not stopped')
    ga.open()
    await ctx.loop.idle(id)
    assert.ok(inChat(ctx, id, A).includes('assistant_text:A done'), 'A finished normally')
    assert.ok(!inChat(ctx, id, B).includes('assistant_text:B done'))
  })
  const gc = gate(), gd = gate()
  const two = new Routed({ c: (req) => hold(gc.p, req).then(() => [text('C')]), d: (req) => hold(gd.p, req).then(() => [text('D')]) })
  await run(two, async (ctx, id) => {
    await send(ctx, id, 'c', 'one'); await started(two, 'c')
    ctx.agents.switchTo(id, 'thread-d')
    await send(ctx, id, 'd', 'two'); await started(two, 'd')
    assert.ok(ctx.loop.interruptAll() > 0)
    await ctx.loop.idle(id)
    assert.ok(!inChat(ctx, id, ctx.agents.get(id)!.currentSessionId).includes('assistant_text:D'))
    assert.equal(ctx.loop.hasActiveRun(id), false)
  })
})

test('a message queued in the old thread stays in the old thread while the new thread runs', async () => {
  const g = gate()
  const claude = new Routed({ a: (req) => hold(g.p, req).then(() => [text('A done')]), q: () => [text('Q done')], b: () => [text('B done')] })
  await run(claude, async (ctx, id) => {
    const A = ctx.agents.get(id)!.currentSessionId; rows.add(A)
    await send(ctx, id, 'a', 'alpha'); await started(claude, 'a')
    assert.equal((await ctx.loop.sendPrompt({ agentId: id, messageId: 'q', text: 'queued in A', queue: true })).mode, 'queued')
    const B = ctx.agents.switchTo(id, 'thread-b').currentSessionId; rows.add(B)
    await send(ctx, id, 'b', 'beta')
    await waitFor(() => inChat(ctx, id, B).includes('assistant_text:B done'))
    assert.equal(claude.seen.get('q') ?? 0, 0, 'A\'s queue waits for A, not for B')
    g.open()
    await ctx.loop.idle(id)
    assert.ok(inChat(ctx, id, A).includes('assistant_text:Q done'))
    assert.deepEqual(inChat(ctx, id, B), ['user_message:beta', 'assistant_text:B done'])
  })
})

test('a card parked in one thread does not block the other, and Stop on the other leaves the card waiting', async () => {
  const plugin = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_ask'], outbound: [], defaultEnabled: false, capabilities: ['gate'],
    tools: [{ name: 'acme_ask', description: 'asks', required: [], properties: {}, summary: () => 's', run: async (_i: unknown, c: { ctx: any; t: unknown; signal: AbortSignal; toolUseId: string; toolEntryId: string; source: string }) => {
      const g = await c.ctx.gate.ask({ t: c.t, surface: 'outbound', toolName: 'acme_ask', toolUseId: c.toolUseId, toolEntryId: c.toolEntryId, input: { a: 1 }, summary: 's', detail: 'd', signal: c.signal, source: c.source, strict: true })
      return g.ok ? 'approved' : `declined: ${g.reason}`
    } }],
  }
  let n = 0
  const claude = new Routed({ a: () => (n++ === 0 ? [{ type: 'tool_use', id: 't1', name: 'acme_ask', input: {} } as never] : [text('A done')]), b: () => [text('B done')] })
  const m = makeCtx(claude, undefined, [plugin as never])
  const { ctx } = m
  try {
    const id = ctx.agents.ensureMain().id
    ctx.agents.update(id, { plugins: ['core', 'acme'] })
    const A = ctx.agents.get(id)!.currentSessionId
    await send(ctx, id, 'a', 'alpha')
    await waitFor(() => ctx.approvals.pending().length === 1)
    const B = ctx.agents.switchTo(id, 'thread-b').currentSessionId
    await send(ctx, id, 'b', 'beta')
    await waitFor(() => inChat(ctx, id, B).includes('assistant_text:B done'))
    assert.equal(ctx.approvals.pending().length, 1, 'A\'s card is still waiting, answered by its own id')
    ctx.loop.interrupt(id, undefined, B)
    assert.equal(ctx.approvals.pending().length, 1, 'Stop in B did not cancel A\'s card')
    ctx.approvals.resolve(ctx.approvals.pending()[0]!.approvalId, 'allow-once')
    await ctx.loop.idle(id)
    assert.ok(inChat(ctx, id, A).includes('assistant_text:A done'))
    assert.deepEqual(inChat(ctx, id, B), ['user_message:beta', 'assistant_text:B done'])
  } finally { m.cleanup() }
})
