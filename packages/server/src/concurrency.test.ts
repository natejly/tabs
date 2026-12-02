import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody } from '@boathouse/protocol'
import type { Block, Msg, TurnRequest } from './claude.js'
import type { StreamHandlers } from './claude.js'
import { kvGet } from './db.js'
import { recover } from './ctx.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

type Ctx = ReturnType<typeof makeCtx>['ctx']
type H = (req: TurnRequest, n: number) => Promise<Block[]> | Block[]

/** Message ids a request carries (`<msg id="..."/>` heads); the last one is the turn it answers. */
const idOf = (req: TurnRequest): string => {
  const ids: string[] = []
  for (const m of req.messages) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue
    for (const b of m.content) {
      const x = b.type === 'text' ? /^<msg id="(.+?)"\/>$/.exec(b.text) : null
      if (x) ids.push(x[1])
    }
  }
  return ids.at(-1) ?? (req.tools.length === 0 ? 'triage' : '')
}
const userText = (req: TurnRequest): string => JSON.stringify(req.messages.at(-1)!.content)

/** A model that answers per message id, so concurrent turns need no call-order script. Honors the abort signal while a handler waits. */
class Routed extends FakeClaude {
  seen = new Map<string, number>()
  constructor(public handlers: Record<string, H>) {
    super([])
  }
  override async stream(req: TurnRequest, h: StreamHandlers) {
    this.calls.push(req)
    const id = idOf(req)
    const n = this.seen.get(id) ?? 0
    this.seen.set(id, n + 1)
    const content = await (this.handlers[id] ?? (() => [text('?')]))(req, n)
    for (const b of content) if (b.type === 'text') (h.start('text'), h.delta('text', b.text))
    const stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
    return { id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, content, stop_reason } as never
  }
}
const gate = () => {
  let open!: () => void
  const p = new Promise<void>((r) => (open = r))
  return { p, open }
}
/** Wait for `g`, or throw when the request is aborted (a real client does the same). */
const hold = (g: Promise<void>, req: TurnRequest) =>
  Promise.race([g, new Promise<void>((_, rej) => (req.signal?.aborted ? rej(new Error('aborted')) : req.signal?.addEventListener('abort', () => rej(new Error('aborted')))))])

const send = (ctx: Ctx, agentId: string, id: string, msg: string, extra: { queue?: boolean; parallel?: boolean; now?: boolean; replyTo?: string } = {}) => ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, ...extra })
const bodies = (ctx: Ctx, id: string): EntryBody[] => ctx.tx.page(id).map((e: Entry) => e.body)
const replies = (ctx: Ctx, id: string) => bodies(ctx, id).flatMap((b) => (b.kind === 'assistant_text' && b.replyTo ? [{ text: b.text, replyTo: b.replyTo }] : []))
const roles = (ctx: Ctx, sid: string) => ctx.msgs.load(sid).map((m: Msg) => m.role)
const alternating = (r: string[]) => r.every((x, i) => x === (i % 2 ? 'assistant' : 'user'))
const withCtx = async (claude: FakeClaude, fn: (c: { ctx: Ctx; main: ReturnType<Ctx['agents']['ensureMain']> }) => Promise<void>, plugins?: Parameters<typeof makeCtx>[2]) => {
  const m = makeCtx(claude, undefined, plugins)
  try { await fn({ ctx: m.ctx, main: m.ctx.agents.ensureMain() }) } finally { m.cleanup() }
}
const started = (claude: Routed, id: string) => waitFor(() => (claude.seen.get(id) ?? 0) >= 1)

// ---- bursts: coalescing, corrections, quick vs long ----

test('burst: three rapid messages to an idle Bot start at once; the later two go into that turn, in order, each kept distinct', async () => {
  const g = gate()
  const claude = new Routed({ m1: (req, n) => (n === 0 ? hold(g.p, req).then(() => [text('ok')]) : [text('ok2')]) })
  await withCtx(claude, async ({ ctx, main }) => {
    await send(ctx, main.id, 'm1', 'first')
    await started(claude, 'm1')
    await send(ctx, main.id, 'm2', 'second')
    await send(ctx, main.id, 'm3', 'third')
    g.open()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    const last = userText(claude.calls[1])
    assert.ok(last.indexOf('second') > 0 && last.indexOf('second') < last.indexOf('third'))
    assert.equal(last.split('The user sent a new message while you were working').length - 1, 2) // each message framed on its own
  })
})

test('burst: a correction folds into the running turn: it steers, no extra turn starts', async () => {
  const g = gate()
  const claude = new Routed({ a: (req, n) => (n === 0 ? hold(g.p, req).then(() => [text('3pm?')]) : [text('Set for 3pm')]) })
  await withCtx(claude, async ({ ctx, main }) => {
    await send(ctx, main.id, 'a', 'book lunch at noon')
    await started(claude, 'a')
    assert.equal((await send(ctx, main.id, 'c', 'actually make it 3pm')).mode, 'steered')
    g.open()
    await ctx.loop.idle(main.id)
    assert.deepEqual([...claude.seen.keys()], ['a']) // only the original turn ever ran
    assert.match(userText(claude.calls.filter((c) => idOf(c) === 'a').at(-1)!), /actually make it 3pm/)
    const rs = replies(ctx, main.id)
    assert.ok(!rs.some((r) => r.replyTo === 'c')) // no canned auto-ack
    assert.equal(rs.at(-1)!.text, 'Set for 3pm')
    assert.equal(rs.at(-1)!.replyTo, 'a')
  })
})

test('burst: an explicit side request is answered right away while the main turn is still running, and told it may background long work', async () => {
  const g = gate()
  const claude = new Routed({ a: (req) => hold(g.p, req).then(() => [text('A done')]), l: () => [text('Underway')], q: () => [text('It is 3pm')] })
  await withCtx(claude, async ({ ctx, main }) => {
    await send(ctx, main.id, 'a', 'summarize my inbox')
    await started(claude, 'a')
    await send(ctx, main.id, 'l', 'research competitors in depth', { parallel: true })
    await send(ctx, main.id, 'q', 'what time is it', { parallel: true })
    await waitFor(() => replies(ctx, main.id).length === 2)
    assert.deepEqual(replies(ctx, main.id).map((r) => r.replyTo).sort(), ['l', 'q']) // answered while a is still held
    assert.match(userText(claude.calls.find((c) => idOf(c) === 'l')!), /task \{background: true\}/)
    g.open()
    await ctx.loop.idle(main.id)
    assert.equal(replies(ctx, main.id).length, 3)
  })
})

// ---- side turns ----
const sideRows = (ctx: Ctx) => (ctx.db.prepare("SELECT COUNT(*) n FROM messages WHERE session_id LIKE '%~p%'").get() as { n: number }).n

test('boot: side-session rows left by a crash are deleted and the chat is told; a new side turn never reuses them', async () => {
  await withCtx(new FakeClaude([]), async ({ ctx, main }) => {
    ctx.msgs.append(`${main.currentSessionId}~p1`, { role: 'user', content: 'old side ask' })
    ctx.msgs.append(`${main.currentSessionId}~p1`, { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'noop', input: {} }] as never })
    await recover(ctx)
    assert.equal(sideRows(ctx), 0)
    assert.ok(ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && /side request was interrupted/.test(e.body.text)))
  })
})

test('parallel: two replies with the right replyTo; the side exchange merges into main history only after the main turn ends', async () => {
  const g = gate()
  const claude = new Routed({ a: (req) => hold(g.p, req).then(() => [text('A done')]), b: () => [text('B done')] })
  await withCtx(claude, async ({ ctx, main }) => {
    const sid = main.currentSessionId
    assert.equal((await send(ctx, main.id, 'a', 'alpha task')).mode, 'started')
    await started(claude, 'a')
    assert.equal((await send(ctx, main.id, 'b', 'beta task', { parallel: true })).mode, 'started') // a side turn
    await waitFor(() => replies(ctx, main.id).some((r) => r.replyTo === 'b'))
    assert.notEqual(ctx.agents.get(main.id)!.status, 'idle')
    assert.notEqual(kvGet(ctx.db, `inflight:${main.id}`), '') // the side turn ended but the main turn's crash marker stays
    assert.deepEqual(roles(ctx, sid), ['user']) // main turn still executing: nothing merged yet
    const side = claude.calls.find((c) => idOf(c) === 'b')!
    assert.equal(side.messages.length, 1) // seeded with the history before the main turn: empty
    assert.match(userText(side), /<parallel>.*alpha task/)
    g.open()
    await ctx.loop.idle(main.id)
    assert.deepEqual(replies(ctx, main.id), [{ text: 'B done', replyTo: 'b' }, { text: 'A done', replyTo: 'a' }])
    const r = roles(ctx, sid)
    assert.deepEqual(r, ['user', 'assistant', 'user', 'assistant']) // alternating
    assert.ok(alternating(r))
    assert.match(JSON.stringify(ctx.msgs.load(sid)[3]), /B done/)
    assert.equal(sideRows(ctx), 0) // side session cleared
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')
  })
})

test('parallel: the Bot stays busy until the last side turn ends; with no main turn the exchange is appended at once', async () => {
  const ga = gate()
  const gb = gate()
  const claude = new Routed({ a: (req) => hold(ga.p, req).then(() => [text('A done')]), b: (req) => hold(gb.p, req).then(() => [text('B done')]) })
  await withCtx(claude, async ({ ctx, main }) => {
    const sid = main.currentSessionId
    await send(ctx, main.id, 'a', 'alpha task')
    await started(claude, 'a')
    await send(ctx, main.id, 'b', 'beta task', { parallel: true })
    await started(claude, 'b')
    ga.open()
    await waitFor(() => !ctx.loop.hasActiveRun(main.id))
    assert.notEqual(ctx.agents.get(main.id)!.status, 'idle') // drain's finally must not idle the Bot under a running side turn
    assert.deepEqual(roles(ctx, sid), ['user', 'assistant']) // beta not merged yet
    gb.open()
    await ctx.loop.idle(main.id)
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')
    assert.ok(alternating(roles(ctx, sid)))
    assert.equal(roles(ctx, sid).length, 4)
  })
})

test('parallel: past 3 live owner turns the message is queued behind the main turn', async () => {
  const g = gate()
  const slow: H = (req) => hold(g.p, req).then(() => [text('done')])
  const claude = new Routed({ a: slow, b: slow, c: slow, d: () => [text('D done')] })
  await withCtx(claude, async ({ ctx, main }) => {
    await send(ctx, main.id, 'a', 'one')
    await started(claude, 'a')
    await send(ctx, main.id, 'b', 'two', { parallel: true })
    await send(ctx, main.id, 'c', 'three', { parallel: true })
    await started(claude, 'c')
    assert.equal((await send(ctx, main.id, 'd', 'four', { parallel: true })).mode, 'queued')
    assert.equal(claude.seen.get('d'), undefined)
    g.open()
    await ctx.loop.idle(main.id)
    assert.equal(replies(ctx, main.id).find((r) => r.replyTo === 'd')?.text, 'D done') // ran after the main turn
    assert.ok(alternating(roles(ctx, main.currentSessionId)))
    assert.equal(roles(ctx, main.currentSessionId).length, 8)
  })
})

// ---- stop ----

test('stop: one turn by message id leaves the other running to completion', async () => {
  const ga = gate()
  const gb = gate()
  const claude = new Routed({ a: (req) => hold(ga.p, req).then(() => [text('A done')]), b: (req) => hold(gb.p, req).then(() => [text('B done')]) })
  await withCtx(claude, async ({ ctx, main }) => {
    await send(ctx, main.id, 'a', 'alpha task')
    await started(claude, 'a')
    await send(ctx, main.id, 'b', 'beta task', { parallel: true })
    await started(claude, 'b')
    assert.equal(ctx.loop.interrupt(main.id, 'nope'), false)
    assert.equal(ctx.loop.interrupt(main.id, 'b'), true)
    await waitFor(() => sideRows(ctx) === 0)
    assert.equal(ctx.loop.hasActiveRun(main.id), true) // main untouched
    ga.open()
    await ctx.loop.idle(main.id)
    assert.deepEqual(replies(ctx, main.id), [{ text: 'A done', replyTo: 'a' }])
    assert.ok(alternating(roles(ctx, main.currentSessionId)))
    assert.match(JSON.stringify(ctx.msgs.load(main.currentSessionId).at(-1)), /\(no reply\)/)
  })
})

test('stop: the main turn by message id aborts only that turn; queued messages still run', async () => {
  const g = gate()
  const claude = new Routed({ a: (req) => hold(g.p, req).then(() => [text('A done')]), q: () => [text('Q done')] })
  await withCtx(claude, async ({ ctx, main }) => {
    await send(ctx, main.id, 'a', 'alpha task')
    await started(claude, 'a')
    await send(ctx, main.id, 'q', 'later', { queue: true })
    assert.equal(ctx.loop.interrupt(main.id, 'a'), true)
    await ctx.loop.idle(main.id)
    assert.deepEqual(replies(ctx, main.id), [{ text: 'Q done', replyTo: 'q' }])
  })
})

test('stop: Stop-all ends the main turn and every side turn', async () => {
  const g = gate()
  const claude = new Routed({ a: (req) => hold(g.p, req).then(() => [text('A')]), b: (req) => hold(g.p, req).then(() => [text('B')]) })
  await withCtx(claude, async ({ ctx, main }) => {
    await send(ctx, main.id, 'a', 'alpha task')
    await started(claude, 'a')
    await send(ctx, main.id, 'b', 'beta task', { parallel: true })
    await started(claude, 'b')
    assert.equal(ctx.loop.interrupt(main.id), true)
    await ctx.loop.idle(main.id)
    assert.deepEqual(replies(ctx, main.id), [])
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')
    assert.equal(ctx.loop.hasActiveRun(main.id), false)
  })
})

// ---- conflicting writes ----

function writer(events: string[]) {
  return {
    id: 'mcp:wr', name: 'Writer', icon: 'x', version: '1', description: 'writes', hot: ['wr_write'], outbound: [], defaultEnabled: false,
    tools: [{
      name: 'wr_write', description: 'write', properties: {}, required: [], write: true, summary: () => 'write',
      run: async (input: Record<string, unknown>) => { events.push(`s:${input.path}`); await new Promise((r) => setTimeout(r, 40)); events.push(`e:${input.path}`); return 'ok' },
    }],
  }
}
async function twoWriters(pa: string, pb: string): Promise<string[]> {
  const events: string[] = []
  const g = gate()
  const call = (p: string): H => (req, n) => (n === 0 ? hold(g.p, req).then(() => [toolUse(`t${p}`, 'wr_write', { path: p })]) : [text('done')])
  const claude = new Routed({ a: call(pa), b: call(pb) })
  await withCtx(claude, async ({ ctx, main }) => {
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:wr'], approvalModes: { writes: 'always-allow' } })
    await send(ctx, main.id, 'a', 'alpha task')
    await started(claude, 'a')
    await send(ctx, main.id, 'b', 'beta task', { parallel: true })
    await started(claude, 'b')
    g.open()
    await ctx.loop.idle(main.id)
  }, [writer(events) as never])
  return events
}

test('write lock: two turns writing the same resource serialize; different resources overlap', async () => {
  assert.deepEqual((await twoWriters('/x', '/x')).map((e) => e[0]), ['s', 'e', 's', 'e'])
  assert.deepEqual((await twoWriters('/x', '/y')).map((e) => e[0]), ['s', 's', 'e', 'e'])
})

test('stop: a write queued behind a lock never starts after Stop, and its card says it did not run', async () => {
  const events: string[] = []
  const g = gate()
  const plugin = writer(events)
  plugin.tools[0].run = async (input: Record<string, unknown>) => { events.push(`s:${input.n}`); await g.p; events.push(`e:${input.n}`); return 'ok' } // ignores the signal, like a signal-blind tool
  const claude = new Routed({ a: (_req, n) => (n === 0 ? [toolUse('t1', 'wr_write', { path: '/x', n: 1 }), toolUse('t2', 'wr_write', { path: '/x', n: 2 })] : [text('done')]) })
  await withCtx(claude, async ({ ctx, main }) => {
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:wr'], approvalModes: { writes: 'always-allow' } })
    await send(ctx, main.id, 'a', 'two writes')
    await waitFor(() => events.includes('s:1'))
    assert.equal(ctx.loop.interrupt(main.id), true)
    await ctx.loop.idle(main.id)
    await new Promise((r) => setTimeout(r, 30))
    g.open()
    await new Promise((r) => setTimeout(r, 30))
    assert.deepEqual(events.filter((e) => e[0] === 's'), ['s:1']) // the queued write never started
    const result = ctx.msgs.load(main.currentSessionId).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_result')
    const second = result.find((b) => (b as { tool_use_id: string }).tool_use_id === 't2')
    assert.match(JSON.stringify(second), /before the call started/)
  }, [plugin as never])
})

test('stop: a thread\'s Stop denies only its parked approval; Stop all denies the rest; the tools never run and no stored card can resume', async () => {
  const events: string[] = []
  const plugin = writer(events)
  const claude = new Routed({ a: (_r, n) => (n === 0 ? [toolUse('ta', 'wr_write', { path: '/a' })] : [text('done')]), b: (_r, n) => (n === 0 ? [toolUse('tb', 'wr_write', { path: '/b' })] : [text('done')]) })
  await withCtx(claude, async ({ ctx, main }) => {
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'mcp:wr'], approvalModes: { writes: 'needs-approval' } })
    const old = main.currentSessionId
    await send(ctx, main.id, 'a', 'write a')
    await waitFor(() => ctx.approvals.pending().length === 1)
    const fresh = ctx.agents.fresh(main.id)
    await send(ctx, main.id, 'b', 'write b')
    await waitFor(() => ctx.approvals.pending().length === 2)
    const status = (sid: string) => { const e = ctx.tx.page(main.id, undefined, 200, sid).find((x: Entry) => x.body.kind === 'approval'); return e?.body.kind === 'approval' ? e.body.status : undefined }
    const rows = () => (ctx.db.prepare("SELECT session, state FROM approval_resume").all() as { session: string; state: string }[])
    assert.equal(ctx.loop.interrupt(main.id, undefined, old), true)
    assert.equal(status(old), 'stopped')
    assert.equal(status(fresh.currentSessionId), 'pending', 'the other thread\'s card is untouched')
    assert.equal(ctx.approvals.pending().length, 1)
    assert.equal(rows().find((r) => r.session === old)?.state, 'closed')
    assert.equal(rows().find((r) => r.session === fresh.currentSessionId)?.state, 'pending')
    assert.equal(ctx.loop.interrupt(main.id), true)
    await ctx.loop.idle(main.id)
    assert.equal(status(fresh.currentSessionId), 'stopped')
    assert.deepEqual(ctx.approvals.pending(), [])
    assert.ok(rows().every((r) => r.state === 'closed'), 'nothing left to resume after a restart')
    const tools = [old, fresh.currentSessionId].flatMap((sid) => ctx.tx.page(main.id, undefined, 200, sid).filter((e: Entry) => e.body.kind === 'tool_call'))
    assert.ok(tools.every((e) => e.body.kind === 'tool_call' && e.body.status === 'cancelled'))
    await new Promise((r) => setTimeout(r, 80))
    assert.deepEqual(events, [], 'neither write ever started')
  }, [plugin as never])
})

test('new chat: its message runs at once beside the old chat\'s turn, with no notice anywhere; an old-chat queue still waits for the old turn', async () => {
  const g = gate()
  const claude = new Routed({ a: (req) => hold(g.p, req).then(() => [text('A done')]), q: () => [text('Q done')], b: () => [text('B done')], z: () => [text('Z done')] })
  await withCtx(claude, async ({ ctx, main }) => {
    const notes = (sid: string) => ctx.tx.page(main.id, undefined, 200, sid).filter((e: Entry) => e.body.kind === 'notice' && /waiting for a reply|previous conversation/.test(e.body.text))
    await send(ctx, main.id, 'a', 'alpha task')
    await started(claude, 'a')
    await send(ctx, main.id, 'q', 'same chat', { queue: true })
    const old = main.currentSessionId
    const fresh = ctx.agents.fresh(main.id)
    assert.equal((await send(ctx, main.id, 'b', 'new chat one')).mode, 'started')
    await started(claude, 'b')
    assert.equal(claude.seen.get('q') ?? 0, 0, 'the old chat\'s queue waits for the old turn')
    assert.equal(notes(fresh.currentSessionId).length, 0)
    g.open()
    await ctx.loop.idle(main.id)
    assert.equal(claude.seen.get('q'), 1)
    assert.equal(notes(old).length + notes(fresh.currentSessionId).length, 0)
    assert.ok(!JSON.stringify(ctx.msgs.load(fresh.currentSessionId)).includes('alpha'))
  })
})
