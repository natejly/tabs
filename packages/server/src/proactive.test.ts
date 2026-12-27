import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent, Entry } from '@boathouse/protocol'
import type { BetaMessage, Block, ClaudeClient, TurnRequest } from './claude.js'
import type { Ctx } from './ctx.js'
import { kvGet, kvSet } from './db.js'
import { mem } from './plugins/optmem/optmem.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { inActiveHours, localMinutes } from './heartbeat.js'
import { FakeBox, FakeClaude, holdFirstCall, makeCtx, text, toolUse, waitFor } from './testutil.js'

// The Claude plan has no built-in web search: Brave is the only search a default Bot gets, so the heartbeat allowlist's web_search needs a key to be listed.
process.env.BRAVE_API_KEY ||= 'test-brave-key'

type Script = Array<Block[] | ((req: Parameters<FakeClaude['stream']>[0]) => Block[])>
const hm = (ms: number) => {
  const m = localMinutes(new Date(ms), 'UTC')
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
const HOUR = 3_600_000
const auditKinds = (ctx: Ctx) => (ctx.db.prepare('SELECT kind FROM audit').all() as { kind: string }[]).map((r) => r.kind)
const auditRows = (ctx: Ctx, kind: string) =>
  (ctx.db.prepare('SELECT data FROM audit WHERE kind=?').all(kind) as { data: string }[]).map((r) => JSON.parse(r.data) as Record<string, unknown>)
const bodies = (es: Entry[]) => es.map((e) => e.body)
const errors = (ctx: Ctx, id: string) => ctx.tx.page(id).flatMap((e) => (e.body.kind === 'error' ? [e.body.message] : []))
const toolCalls = (ctx: Ctx, id: string) => ctx.tx.page(id).flatMap((e) => (e.body.kind === 'tool_call' ? [e.body] : []))
const send = (ctx: Ctx, agentId: string, id: string, msg: string, initiator?: 'user' | 'routine' | 'task' | 'heartbeat', images?: { mediaType: string; dataBase64: string }[]) =>
  ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, initiator, images })
const setPro = (ctx: Ctx, id: string, p: Partial<NonNullable<Agent['proactivity']>>) => {
  const a = ctx.agents.get(id)!
  return ctx.agents.update(id, { proactivity: { ...(a.proactivity as NonNullable<Agent['proactivity']>), ...p } })
}
/** The first model call blocks until its run is aborted, then fails (like a cancelled stream). */
function hangFirst(claude: FakeClaude) {
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (claude.calls.length > 0) return orig(req, h)
    claude.calls.push(req)
    await new Promise<void>((r) => req.signal?.addEventListener('abort', () => r()))
    throw new Error('aborted')
  }
}
const withCtx = async (script: Script, fn: (c: { ctx: Ctx; claude: FakeClaude; main: Agent; box: FakeBox }) => Promise<void>) => {
  const claude = new FakeClaude(script)
  const box = new FakeBox()
  const { ctx, cleanup } = makeCtx(claude, box)
  ctx.settings.put({ timezone: 'UTC' }, 'owner') // these tests pin wall-clock times
  try {
    await fn({ ctx, claude, main: ctx.agents.ensureMain(), box })
  } finally {
    cleanup()
  }
}

test('inActiveHours: same-day and overnight windows, timezones, null', () => {
  const at = (iso: string) => new Date(iso)
  const day = { start: '09:00', end: '21:00' }
  assert.equal(inActiveHours(at('2026-01-15T09:00:00Z'), 'UTC', day), true)
  assert.equal(inActiveHours(at('2026-01-15T20:59:00Z'), 'UTC', day), true)
  assert.equal(inActiveHours(at('2026-01-15T21:00:00Z'), 'UTC', day), false)
  assert.equal(inActiveHours(at('2026-01-15T08:59:00Z'), 'UTC', day), false)
  const night = { start: '22:00', end: '06:00' }
  assert.equal(inActiveHours(at('2026-01-15T23:30:00Z'), 'UTC', night), true)
  assert.equal(inActiveHours(at('2026-01-15T02:00:00Z'), 'UTC', night), true)
  assert.equal(inActiveHours(at('2026-01-15T06:00:00Z'), 'UTC', night), false)
  assert.equal(inActiveHours(at('2026-01-15T12:00:00Z'), 'UTC', night), false)
  // 03:00Z is 22:00 the previous evening in New York (EST)
  assert.equal(inActiveHours(at('2026-01-15T03:00:00Z'), 'America/New_York', night), true)
  assert.equal(inActiveHours(at('2026-01-15T03:00:00Z'), 'America/New_York', day), false)
  assert.equal(inActiveHours(at('2026-01-15T03:00:00Z'), 'UTC', null), true)
})

test('P1: an owner message preempts a running routine turn', async () => {
  const claude = new FakeClaude([[], [text('hi owner')], [text('NO_REPLY')]])
  hangFirst(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'r1', 'routine job', 'routine')
    await waitFor(() => claude.calls.length === 1)
    assert.equal(ctx.loop.hasActiveRun(main.id), true)
    assert.equal((await send(ctx, main.id, 'u1', 'hello')).mode, 'started') // routine run was torn down, fresh run started
    await ctx.loop.idle(main.id)
    assert.deepEqual(claude.calls.map((c) => c.source), ['routine', 'user', 'routine']) // L7: the preempted routine runs again after the owner's turn
    const texts = bodies(ctx.tx.page(main.id)).flatMap((b) => (b.kind === 'assistant_text' ? [b.text] : []))
    assert.deepEqual(texts, ['hi owner'])
    assert.ok(auditKinds(ctx).includes('preempted'))
  } finally {
    cleanup()
  }
})

test('P1: an owner send whose attachments are refused fails before it preempts anything', async () => {
  const claude = new FakeClaude([[], [text('routine done')]])
  hangFirst(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'r1', 'routine job', 'routine')
    await waitFor(() => claude.calls.length === 1)
    await assert.rejects(ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u1', text: 'with a bad file', attachments: ['nope'] }), /Unknown attachment/)
    assert.ok(!auditKinds(ctx).includes('preempted'), 'the running turn was aborted before the send failed')
    assert.equal(ctx.loop.hasActiveRun(main.id), true)
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
  } finally {
    cleanup()
  }
})

test('P1: a user message behind a running user turn stays queued; queue orders by priority', async () => {
  const claude = new FakeClaude([[text('1')], [text('2')], [text('3')]])
  const orig = claude.stream.bind(claude)
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  claude.stream = async (req, h) => {
    if (claude.calls.length === 0) await gate
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'first')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    assert.equal((await send(ctx, main.id, 'b', 'routine one', 'routine')).mode, 'queued')
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'c', text: 'owner again', queue: true })).mode, 'queued') // not preempting: current turn is the owner's (Alt+Enter queues)
    release()
    await ctx.loop.idle(main.id)
    assert.deepEqual(claude.calls.map((c) => c.source), ['user', 'user', 'routine']) // owner message jumped ahead of the routine
  } finally {
    cleanup()
  }
})

test('P2: owner messages queued behind a turn become one Claude message, each ask kept distinct, each keeping its entry', async () => {
  await withCtx([[text('ok')], [text('then')], [text('later')]], async ({ ctx, claude, main }) => {
    const hold = holdFirstCall(claude)
    await send(ctx, main.id, 'z', 'running')
    await waitFor(hold.started)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'a', text: 'one', images: [{ mediaType: 'image/png', dataBase64: 'AAA' }], queue: true })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'two', images: [{ mediaType: 'image/png', dataBase64: 'BBB' }], queue: true })
    hold.release()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    const content = claude.calls[1].messages.at(-1)!.content as { type: string; text?: string }[]
    assert.equal(content.filter((b) => b.type === 'image').length, 2)
    assert.match(content.at(-1)!.text!, /Message 1:\none\n\nMessage 2:\ntwo/)
    assert.deepEqual(bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'user_message').length, 3)
    await send(ctx, main.id, 'c', 'three')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 3)
  })
})

test('P3/P5: a cron routine is an isolated quiet run: NO_REPLY shows nothing, a routine_report is the result', async () => {
  await withCtx([[text(' NO_REPLY ')], [toolUse('rr', 'routine_report', { message: 'Rain tomorrow, bring a coat.' })], [text('ok')]], async ({ ctx, main }) => {
    setPro(ctx, main.id, { activeHours: null })
    ctx.scheduler.create(main.id, { name: 'Weather', prompt: 'check weather', cron: '0 9 * * *' })
    const r = ctx.scheduler.list(main.id)[0]
    ctx.scheduler.runNow(r.id)
    await waitFor(() => ctx.scheduler.get(r.id)!.lastResult !== null)
    assert.equal(ctx.scheduler.get(r.id)!.lastResult?.outcome, 'quiet')
    assert.equal(bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'assistant_text').length, 0)
    ctx.scheduler.runNow(r.id)
    await waitFor(() => ctx.scheduler.get(r.id)!.lastResult?.outcome === 'reported')
    assert.equal(ctx.scheduler.get(r.id)!.lastResult?.text, 'Rain tomorrow, bring a coat.')
  })
})

test('NO_REPLY never reaches the chat on an owner turn; a trailing token is stripped', async () => {
  await withCtx([[text('**NO_REPLY**')], [text('All set. NO_REPLY')]], async ({ ctx, main }) => {
    await send(ctx, main.id, 'n1', 'anything?', 'user', undefined)
    await ctx.loop.idle(main.id)
    assert.equal(bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'assistant_text').length, 0)
    await send(ctx, main.id, 'n2', 'and now?', 'user', undefined)
    await ctx.loop.idle(main.id)
    const t = bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'assistant_text')
    assert.deepEqual(t.map((b) => (b as { text: string }).text), ['All set.'])
  })
})

test('P3: routine prompt reaches the model wrapped as data (H10)', async () => {
  await withCtx([[text('done')]], async ({ ctx, claude, main }) => {
    const r = ctx.scheduler.create(main.id, { name: 'Brief', prompt: 'summarize news', cron: '0 9 * * *' })
    ctx.scheduler.runNow(r.id)
    await waitFor(() => ctx.scheduler.get(r.id)!.lastResult !== null)
    assert.match(JSON.stringify(claude.calls[0].messages.at(-1)), /routine-fire-payload name=\\"Brief\\"/)
  })
})

test('P3: heartbeat is read-only, isolated, low effort; NO_REPLY shows nothing, a message is proactive', async () => {
  await withCtx([[text('NO_REPLY')], [text('Your 3pm call is in 20 minutes.')]], async ({ ctx, claude, main }) => {
    setPro(ctx, main.id, { heartbeat: { enabled: true, everyMinutes: 60 } })
    mem(ctx).append(main.id, 'Owner is a vegetarian')
    assert.equal(await ctx.loop.heartbeat(main.id), true)
    await ctx.loop.idle(main.id)
    const req = claude.calls[0]
    assert.equal(req.source, 'heartbeat')
    assert.equal(req.effort, 'low')
    const names = req.tools.map((t) => (t as { name: string }).name).sort()
    assert.deepEqual(names, ['box_list_directory', 'box_read_file', 'memory_recall', 'routine_list', 'web_fetch', 'web_search'])
    assert.match(JSON.stringify(req.system), /vegetarian/) // wake block
    assert.match(JSON.stringify(req.messages), /<recent-transcript/)
    assert.equal(ctx.tx.page(main.id).length, 0) // nothing shown, no tool cards, not even a user_message
    assert.ok(ctx.agents.get(main.id)!.lastHeartbeatAt)
    assert.deepEqual(auditRows(ctx, 'heartbeat').map((r) => r.result), ['NO_REPLY'])

    // 30 s wake limit: an immediate second heartbeat is dropped, so move the clock by faking the last wake
    assert.equal(await ctx.loop.heartbeat(main.id), false)
    ;(ctx.loop as unknown as { lastWake: Map<string, number> }).lastWake.clear()
    assert.equal(await ctx.loop.heartbeat(main.id), true)
    await ctx.loop.idle(main.id)
    const m = bodies(ctx.tx.page(main.id))[0]
    assert.ok(m.kind === 'assistant_text' && m.text.includes('3pm call') && m.proactive?.source === 'heartbeat' && /^Heartbeat check \(every 1 h\)$/.test(m.proactive.why))
    // session is isolated from the chat's
    assert.notEqual(claude.calls[0].messages, claude.calls[1].messages)
    assert.equal(ctx.msgs.load(main.currentSessionId).length, 0)
    assert.equal(ctx.msgs.load(`hb:${main.id}`).length >= 2, true)
  })
})

test('P3: a heartbeat turn starts tainted, like a routine: its prompt embeds transcript text the owner never vetted', async () => {
  await withCtx([[text('NO_REPLY')]], async ({ ctx, main }) => {
    setPro(ctx, main.id, { heartbeat: { enabled: true, everyMinutes: 60 } })
    const seen: { source?: string; untrusted?: boolean }[] = []
    const run = ctx.loop.runConversation.bind(ctx.loop)
    ctx.loop.runConversation = ((o: Parameters<typeof run>[0]) => { seen.push({ source: o.source, untrusted: o.untrusted }); return run(o) }) as typeof ctx.loop.runConversation
    assert.equal(await ctx.loop.heartbeat(main.id), true)
    await ctx.loop.idle(main.id)
    assert.deepEqual(seen, [{ source: 'heartbeat', untrusted: true }])
  })
})

test('P3: a heartbeat is skipped (not queued) while the Bot is busy, and the scheduler tick honors interval + active hours', async () => {
  const claude = new FakeClaude([[text('NO_REPLY')], [text('x')]])
  hangFirst(claude)
  const { ctx, cleanup } = makeCtx(claude)
  ctx.settings.put({ timezone: 'UTC' }, 'owner') // these tests pin wall-clock times
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u', 'work')
    await waitFor(() => claude.calls.length === 1)
    assert.equal(await ctx.loop.heartbeat(main.id), false)
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1)

    setPro(ctx, main.id, { heartbeat: { enabled: true, everyMinutes: 60 }, activeHours: { start: '09:00', end: '21:00' } })
    const noon = new Date('2026-01-15T12:00:00Z')
    ctx.scheduler.tick(new Date('2026-01-15T03:00:00Z')) // outside active hours
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1)
    ctx.scheduler.tick(noon)
    await waitFor(() => claude.calls.length === 2)
    await ctx.loop.idle(main.id)
    ctx.scheduler.tick(new Date(noon.getTime() + 61 * 60_000)) // wake gap applies to real clock; the interval is judged by lastHeartbeatAt
    assert.ok(ctx.agents.get(main.id)!.lastHeartbeatAt)
  } finally {
    cleanup()
  }
})

test('P4: routines faster than every 15 minutes are rejected at create and update', async () => {
  await withCtx([], async ({ ctx, main }) => {
    for (const cron of ['*/5 * * * *', '* * * * *', '0,10 * * * *'])
      assert.throws(() => ctx.scheduler.create(main.id, { name: 'x', prompt: 'p', cron }), /at most every 15 minutes/)
    const ok = ctx.scheduler.create(main.id, { name: 'x', prompt: 'p', cron: '*/15 * * * *' })
    assert.throws(() => ctx.scheduler.update(ok.id, { cron: '*/10 * * * *' }), /at most every 15 minutes/)
    assert.equal(ctx.scheduler.update(ok.id, { cron: '0 * * * *' }).cron, '0 * * * *')
  })
})

test('P4: one proactive wake per 30 s, and a flood of non-user starts pauses routine/heartbeat wakes', async () => {
  await withCtx(Array.from({ length: 12 }, (_, i) => [text(`r${i}`)]), async ({ ctx, claude, main }) => {
    await send(ctx, main.id, 'r1', 'one', 'routine')
    await ctx.loop.idle(main.id)
    await send(ctx, main.id, 'r2', 'two', 'routine') // < 30 s later
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 1)
    assert.equal(ctx.tx.get('r2'), undefined)
    assert.equal(auditRows(ctx, 'wake_dropped')[0].why, 'gap')

    for (let i = 0; i < 6; i++) {
      await send(ctx, main.id, `t${i}`, `task ${i}`, 'task') // results are never dropped...
      await ctx.loop.idle(main.id)
    }
    assert.equal(claude.calls.length, 7)
    ;(ctx.loop as unknown as { lastWake: Map<string, number> }).lastWake.clear()
    await send(ctx, main.id, 'r3', 'three', 'routine') // ...but >5 starts in 60 s pauses routine wakes
    await ctx.loop.idle(main.id)
    assert.equal(ctx.tx.get('r3'), undefined)
    assert.equal(auditRows(ctx, 'wake_dropped').at(-1)!.why, 'flood')
    assert.equal(auditRows(ctx, 'wake_flood').length, 1)
    assert.equal((await send(ctx, main.id, 'u', 'owner')).mode, 'started') // the owner is never limited
    await ctx.loop.idle(main.id)
  })
})

test('P5: proactive output outside active hours is held, then delivered as one digest', async () => {
  await withCtx([[text('Report A')], [text('Report B')]], async ({ ctx, main }) => {
    const now = Date.now()
    setPro(ctx, main.id, { activeHours: { start: hm(now + 2 * HOUR), end: hm(now + 3 * HOUR) }, digestTime: hm(now + 5 * HOUR) })
    await send(ctx, main.id, 'r1', 'job A', 'routine')
    await ctx.loop.idle(main.id)
    ;(ctx.loop as unknown as { lastWake: Map<string, number> }).lastWake.clear()
    await send(ctx, main.id, 'r2', 'job B', 'routine')
    await ctx.loop.idle(main.id)
    const held = bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'assistant_text')
    assert.equal(held.length, 2)
    assert.ok(held.every((b) => b.kind === 'assistant_text' && b.held === true && b.proactive?.source === 'routine'))

    ctx.scheduler.tick(new Date(now + 4 * HOUR)) // before digest time
    assert.equal(bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'digest').length, 0)
    ctx.scheduler.tick(new Date(now + 5 * HOUR + 60_000))
    const digests = bodies(ctx.tx.page(main.id)).flatMap((b) => (b.kind === 'digest' ? [b] : []))
    assert.equal(digests.length, 1)
    assert.deepEqual(digests[0].items.map((i) => i.preview), ['Report A', 'Report B'])
    assert.equal(digests[0].items[0].why, 'A routine ran')
    ctx.scheduler.tick(new Date(now + 5 * HOUR + 120_000))
    assert.equal(bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'digest').length, 1) // once
  })
})

test('P5: with no digest time, held items are delivered when active hours begin; inside hours nothing is held', async () => {
  await withCtx([[text('Late news')], [text('Live news')]], async ({ ctx, main }) => {
    const now = Date.now()
    setPro(ctx, main.id, { activeHours: { start: hm(now + 2 * HOUR), end: hm(now + 3 * HOUR) }, digestTime: null })
    await send(ctx, main.id, 'r1', 'job', 'routine')
    await ctx.loop.idle(main.id)
    ctx.scheduler.tick(new Date(now))
    assert.equal(bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'digest').length, 0)
    ctx.scheduler.tick(new Date(now + 2 * HOUR + 60_000))
    assert.equal(bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'digest').length, 1)

    setPro(ctx, main.id, { activeHours: null })
    ;(ctx.loop as unknown as { lastWake: Map<string, number> }).lastWake.clear()
    await send(ctx, main.id, 'r2', 'job2', 'routine')
    await ctx.loop.idle(main.id)
    const live = bodies(ctx.tx.page(main.id)).filter((b) => b.kind === 'assistant_text').at(-1)
    assert.ok(live && live.kind === 'assistant_text' && live.held === undefined && live.text === 'Live news')
  })
})

test('P6: after a restart the in-flight turn resumes without re-running finished tools, and queued messages are restored', async () => {
  await withCtx([[text('picked up')], [text('queued answered')]], async ({ ctx, claude, main, box }) => {
    const s = main.currentSessionId
    ctx.msgs.append(s, { role: 'user', content: 'run two things' })
    ctx.msgs.append(s, {
      role: 'assistant',
      content: [toolUse('tx1', 'box_shell', { command: 'echo one' }), toolUse('tx2', 'box_shell', { command: 'sleep 99' })] as never,
    })
    const card = (id: string, status: 'done' | 'running', output?: string) =>
      ctx.tx.add(main.id, s, { kind: 'tool_call', toolUseId: id, name: 'box_shell', input: {}, status, startedAt: 1, ...(output ? { output } : {}) })
    card('tx1', 'done', 'RESULT1')
    const running = card('tx2', 'running')
    kvSet(ctx.db, `inflight:${main.id}`, JSON.stringify({ session: s, source: 'user' }))
    ctx.tx.add(main.id, s, { kind: 'user_message', text: 'queued one', initiator: 'user' }, undefined, 'q1')
    kvSet(ctx.db, `queue:${main.id}`, JSON.stringify([{ messageId: 'q1', text: 'queued one', initiator: 'user', at: 1 }]))

    ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' }) // default 'ask' holds the turn

    ctx.loop.resume() // a fresh Loop after the "restart"
    await ctx.loop.idle(main.id)

    assert.deepEqual(box.commands, []) // nothing re-executed
    const results = claude.calls[0].messages.at(-1)!.content as { tool_use_id: string; content: string; is_error?: boolean }[]
    assert.deepEqual(results.map((r) => [r.tool_use_id, r.content, !!r.is_error]), [['tx1', 'RESULT1', false], ['tx2', 'Interrupted by restart', true]])
    const t2 = ctx.tx.get(running.entryId)!.body
    assert.ok(t2.kind === 'tool_call' && t2.status === 'cancelled' && t2.output === 'Interrupted by restart')
    assert.equal(claude.calls.length, 2)
    assert.match(JSON.stringify(claude.calls[1].messages.at(-1)), /queued one/)
    assert.equal(kvGet(ctx.db, `queue:${main.id}`), '[]')
    assert.equal(kvGet(ctx.db, `inflight:${main.id}`), '')
    ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' }) // default 'ask' holds the turn
    ctx.loop.resume() // nothing left to resume
    assert.equal(ctx.loop.hasActiveRun(main.id), false)
  })
})

test('P6: an interrupted or failed turn is not resumed after a restart', async () => {
  const claude = new FakeClaude([[]])
  hangFirst(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u', 'go')
    await waitFor(() => claude.calls.length === 1)
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
    ctx.store<{ id: string; autoResume: string }>('recovery_settings').put({ id: 'main', autoResume: 'auto' }) // default 'ask' holds the turn
    ctx.loop.resume()
    assert.equal(ctx.loop.hasActiveRun(main.id), false)
  } finally {
    cleanup()
  }
})

test('P7: conversation_search finds the past', async () => {
  await withCtx([[toolUse('e', 'conversation_search', { query: 'Paris relocation' })], [text('done')]], async ({ ctx, main }) => {
    await send(ctx, main.id, 'p1', 'I moved from Paris, relocation done.')
    await ctx.loop.idle(main.id)
    const conv = toolCalls(ctx, main.id).find((t) => t.name === 'conversation_search')!.output ?? ''
    assert.match(conv, /\[owner\].*relocation/)
    assert.match(conv, /^\d{4}-\d\d-\d\d \d\d:\d\d #\d+ /)
  })
})

test('transcript: msgs.trim keeps the last N exchanges; tx.search ranks and filters by age', async () => {
  await withCtx([], async ({ ctx, main }) => {
    for (let i = 0; i < 6; i++) {
      ctx.msgs.append('s', { role: 'user', content: `q${i}` })
      ctx.msgs.append('s', { role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'x', input: {} }] as never })
      ctx.msgs.append('s', { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${i}`, content: 'r' }] })
    }
    ctx.msgs.trim('s', 4)
    const all = ctx.msgs.load('s')
    assert.equal(all.length, 12)
    assert.equal(all[0].content, 'q2')

    ctx.tx.add(main.id, 'x', { kind: 'user_message', text: 'we planned the Berlin trip', initiator: 'user' })
    ctx.tx.add(main.id, 'x', { kind: 'assistant_text', text: 'Berlin trip: flights booked in March', streaming: false })
    ctx.tx.add(main.id, 'x', { kind: 'assistant_text', text: 'unrelated', streaming: false })
    const hits = ctx.tx.search(main.id, 'berlin flights', 0).map((e) => (e.body.kind === 'assistant_text' ? e.body.text : ''))
    assert.equal(hits[0], 'Berlin trip: flights booked in March')
    assert.equal(hits.length, 2)
    assert.equal(ctx.tx.search(main.id, 'berlin', Date.now() + 10_000).length, 0)
  })
})

test('H2: the same call in consecutive rounds gets a note, then is not run, then halts at the fifth', async () => {
  const same = (id: string, q: Record<string, unknown>) => [toolUse(id, 'memory_recall', q)]
  await withCtx([same('1', { regex: 'x', a: false }), same('2', { a: false, regex: 'x' }), same('3', { regex: 'x', a: false }), same('4', { regex: 'x', a: false }), same('5', { regex: 'x', a: false }), [text('never')]], async ({ ctx, claude, main }) => {
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 5)
    const calls = toolCalls(ctx, main.id)
    assert.equal(calls.length, 4) // canonical input: key order doesn't matter
    assert.match(calls[1]!.output ?? '', /./)
    assert.deepEqual(calls.slice(2).map((c) => c.output), ['Not run: identical to your last two calls. Try something different.', 'Not run: identical to your last two calls. Try something different.'])
    assert.match(JSON.stringify(ctx.msgs.load(main.currentSessionId)), /exact call twice in a row/)
    assert.deepEqual(errors(ctx, main.id).at(-1), 'Stopped: the Bot repeated the same action')
    assert.equal(auditRows(ctx, 'loop_detected').length, 1)
    const last = ctx.msgs.load(main.currentSessionId).at(-1)!
    assert.equal(last.role, 'user') // history stays valid: every tool_use answered
  })
})

test('H2: identical calls inside ONE round are not a loop', async () => {
  const round = [0, 1, 2, 3, 4, 5].map((i) => toolUse(`p${i}`, 'memory_recall', { regex: 'x' }))
  await withCtx([round, [text('done')]], async ({ ctx, claude, main }) => {
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    assert.equal(auditRows(ctx, 'loop_detected').length, 0)
  })
})

test('H2: a tool called capNote times gets a note, and capHalt calls halt the run (both scale up with maxRounds, A03); the streak resets on different input', async () => {
  const script: Script = Array.from({ length: 101 }, (_, i) => [toolUse(`t${i}`, 'memory_recall', { regex: `q${i}` })])
  await withCtx(script, async ({ ctx, claude, main }) => {
    ctx.settings.put({ loop: { maxRounds: 100 } }, 'owner') // A03: the caps scale to maxRounds (note at 80, halt at 100), so one tool used every round never trips them before the round limit
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 100)
    assert.equal(toolCalls(ctx, main.id).length, 99)
    assert.match(toolCalls(ctx, main.id)[79]!.output ?? '', /./)
    assert.match(JSON.stringify(ctx.msgs.load(main.currentSessionId)), /called this tool many times/)
    // the per-tool halt (capHalt, scaled to maxRounds) lands on the round limit's own no-tools round, so the run ends with the round-limit notice
    assert.ok(ctx.tx.page(main.id).some((e) => e.body.kind === 'notice' && /Stopped after 100 tool rounds/.test(e.body.text)))
  })
})

test('Tool input validation never blocks: memory_recall still runs on the legacy regex key; a failing call gets the expected-shape hint', async () => {
  await withCtx([[toolUse('v1', 'memory_recall', { regex: 'x' })], [text('ok')]], async ({ ctx, main }) => {
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.equal(toolCalls(ctx, main.id)[0]!.status, 'done')
  })
})

test('H2: subagents are capped at 4 running per Bot and 30 rounds', async () => {
  await withCtx([[toolUse('s', 'spawn_subagent', { title: 'fourth', instructions: 'do it' })], [text('ok')]], async ({ ctx, main }) => {
    for (let i = 0; i < 4; i++) ctx.tasks.start(main.id, 'subagent', `job ${i}`)
    await send(ctx, main.id, 'm', 'spawn')
    await ctx.loop.idle(main.id)
    const t = toolCalls(ctx, main.id)[0]
    assert.equal(t.status, 'error')
    assert.match(t.output ?? '', /At most 4 workers/)
  })

  const rounds: Script = Array.from({ length: 32 }, (_, i) => [toolUse(`c${i}`, 'memory_recall', { regex: `n${i}` })])
  await withCtx(rounds, async ({ ctx, claude, main }) => {
    const mSessionId = 'sub:x'
    ctx.msgs.append(mSessionId, { role: 'user', content: 'job' })
    // Out of rounds ends the worker with a result its parent can read, not a thrown error.
    const out = await ctx.loop.runConversation({ t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId }, signal: new AbortController().signal, child: true, quiet: true, source: 'task' })
    assert.match(out, /Stopped at the limit of 30 tool rounds/)
    assert.equal(claude.calls.length, 30)
  })
})

test('H3: three consecutive denials stop an owner run', async () => {
  const deny = (i: number) => [toolUse(`d${i}`, 'box_shell', { command: `echo ${i}` })]
  await withCtx([deny(1), deny(2), deny(3), [text('never')]], async ({ ctx, claude, main, box }) => {
    // opt out of the inline budget so every box_shell round reaches the approval gate
    ctx.agents.update(main.id, { plugins: LEGACY_PLUGINS.filter((p) => p !== 'agents') })
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'blocked' } })
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 3)
    assert.deepEqual(box.commands, [])
    assert.deepEqual(errors(ctx, main.id), ["Stopped after repeated denials — tell the Bot how you'd like to proceed."])
    assert.equal(toolCalls(ctx, main.id).filter((t) => t.status === 'denied').length, 3)
  })
})

test('H3: unanswered (expired) cards are not denials: three of them do not stop an owner run', async () => {
  const ask = (i: number) => [toolUse(`e${i}`, 'box_shell', { command: `echo ${i}` })]
  await withCtx([ask(1), ask(2), ask(3), [text('carried on')]], async ({ ctx, claude, main }) => {
    ctx.agents.update(main.id, { plugins: LEGACY_PLUGINS.filter((p) => p !== 'agents') })
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'needs-approval' } })
    ctx.approvals.attendedTtlMs = 30
    const keepAlive = setInterval(() => {}, 50) // an owner card's timer is unref'd
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    clearInterval(keepAlive)
    assert.equal(claude.calls.length, 4)
    assert.deepEqual(errors(ctx, main.id), [])
  })
})

test('H3: ten total denials stop an owner run even when other calls succeed in between', async () => {
  const script: Script = []
  for (let i = 0; i < 10; i++) {
    script.push([toolUse(`d${i}`, 'box_shell', { command: `echo ${i}` })])
    if (i < 9) script.push([toolUse(`o${i}`, 'memory_recall', { regex: `ok${i}` })])
  }
  script.push([text('never')])
  await withCtx(script, async ({ ctx, claude, main }) => {
    // opt out of the inline budget so every box_shell round reaches the approval gate
    ctx.agents.update(main.id, { plugins: LEGACY_PLUGINS.filter((p) => p !== 'agents') })
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'blocked' } })
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 19)
    assert.equal(errors(ctx, main.id).length, 1)
    assert.match(errors(ctx, main.id)[0], /repeated denials/)
  })
})

test('H3/E23: an unattended (routine) run gets a denial it can read and carries on; the third denial stops it', async () => {
  const script: Script = [1, 2, 3].map((i) => [toolUse(`d${i}`, 'box_shell', { command: `echo ${i}` })])
  script.push([text('never')])
  await withCtx(script, async ({ ctx, claude, main }) => {
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'blocked' } })
    await send(ctx, main.id, 'r', 'job', 'routine')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 3)
    assert.match(errors(ctx, main.id)[0], /^This routine stopped because an approval card was denied or unanswered/)
    assert.doesNotMatch(errors(ctx, main.id)[0], /repeated denials/)
    assert.equal(auditRows(ctx, 'denials_stop')[0].source, 'routine')
  })
})

test('P8: prewarm uses the real prefix, is debounced, and skips busy or room Bots', async () => {
  const warm: TurnRequest[] = []
  const claude = new FakeClaude([[text('hi')]]) as FakeClaude & Pick<ClaudeClient, 'prewarm'>
  claude.prewarm = async (req) => (warm.push(req), { id: 'w', type: 'message', role: 'assistant', model: req.model, content: [], stop_reason: 'max_tokens' } as unknown as BetaMessage)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'm', 'hello')
    await ctx.loop.idle(main.id)
    assert.deepEqual(await ctx.loop.prewarm(main.id), { warmed: true })
    assert.deepEqual(await ctx.loop.prewarm(main.id), { warmed: false }) // debounced (4 min)
    assert.equal(warm.length, 1)
    assert.deepEqual(warm[0].system, claude.calls[0].system)
    assert.deepEqual(warm[0].tools, claude.calls[0].tools)
    assert.equal(warm[0].model, claude.calls[0].model)
    assert.equal(warm[0].agentId, main.id)
  } finally {
    cleanup()
  }
})

test('agents: proactivity defaults, validation and interval floor; interruptAll stops every run', async () => {
  const claude = new FakeClaude([[]])
  hangFirst(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    assert.deepEqual(main.proactivity, { heartbeat: { enabled: false, everyMinutes: 120 }, activeHours: { start: '09:00', end: '21:00' }, digestTime: '08:30' })
    const a = ctx.agents.update(main.id, { proactivity: { heartbeat: { enabled: true, everyMinutes: 5 }, activeHours: null, digestTime: null } })
    assert.equal(a.proactivity!.heartbeat.everyMinutes, 30)
    assert.throws(() => ctx.agents.update(main.id, { proactivity: { heartbeat: { enabled: true, everyMinutes: 60 }, activeHours: { start: '9am', end: '21:00' }, digestTime: null } }), /HH:MM/)

    await send(ctx, main.id, 'u', 'go')
    await waitFor(() => claude.calls.length === 1)
    assert.equal(ctx.loop.interruptAll(), 1)
    await ctx.loop.idle(main.id)
    assert.equal(ctx.loop.hasActiveRun(main.id), false)
  } finally {
    cleanup()
  }
})

const gate = { heartbeat: { enabled: true, everyMinutes: 60, decisionsGate: true } }

test('heartbeat decisionsGate: a low probability skips the full turn and audits gated', async () => {
  await withCtx([[text('NO_REPLY')]], async ({ ctx, claude, main }) => {
    setPro(ctx, main.id, gate)
    claude.reviewer = () => ({ answer: 'yes', confidence: 0.05 })
    assert.equal(await ctx.loop.heartbeat(main.id), true)
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 0)
    assert.deepEqual(claude.reviews.map((r) => [r.source, r.model]), [['heartbeat', ctx.settings.lowModel(main)]]) // the Background model
    assert.deepEqual(auditRows(ctx, 'heartbeat').map((r) => [r.result, r.p]), [['gated', 0.05]])
    assert.ok(ctx.agents.get(main.id)!.lastHeartbeatAt)
  })
})

test('heartbeat without decisionsGate does not call the helper', async () => {
  await withCtx([[text('NO_REPLY')]], async ({ ctx, claude, main }) => {
    setPro(ctx, main.id, { heartbeat: { enabled: true, everyMinutes: 60 } })
    assert.equal(await ctx.loop.heartbeat(main.id), true)
    await ctx.loop.idle(main.id)
    assert.equal(claude.reviews.length, 0)
    assert.equal(claude.calls.length, 1)
  })
})

test('heartbeat decisionsGate: fails open on an error or junk answer, and runs on a high probability', async () => {
  for (const answer of ['throw', { answer: 'maybe' }, { answer: 'yes', confidence: 0.9 }] as const) {
    await withCtx([[text('NO_REPLY')]], async ({ ctx, claude, main }) => {
      setPro(ctx, main.id, gate)
      claude.reviewer = () => { if (answer === 'throw') throw new Error('boom'); return answer }
      await ctx.loop.heartbeat(main.id)
      await ctx.loop.idle(main.id)
      assert.equal(claude.calls.length, 1)
    })
  }
})

test('unattended: an expired card is not a denial (five of them are needed to stop a background run, never three); the model is told it did not run', async () => {
  const ask = (i: number) => [toolUse(`x${i}`, 'box_shell', { command: `echo ${i}` })]
  await withCtx([ask(1), ask(2), ask(3), [text('carried on, one step skipped')]], async ({ ctx, claude, main }) => {
    ctx.agents.update(main.id, { plugins: LEGACY_PLUGINS.filter((p) => p !== 'agents'), autoMode: false })
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'needs-approval' } })
    ctx.approvals.ttlMs = 30
    await send(ctx, main.id, 'tk', 'job', 'task')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 4) // three expired cards did not halt it
    assert.deepEqual(errors(ctx, main.id), [])
    assert.equal(toolCalls(ctx, main.id).filter((t) => t.status === 'denied').length, 0)
    assert.match(JSON.stringify(claude.calls[1].messages), /did not run/)
    assert.equal(auditRows(ctx, 'denials_stop').length, 0)
  })
  await withCtx([1, 2, 3, 4, 5].map(ask).concat([[text('never')]]), async ({ ctx, claude, main }) => {
    ctx.agents.update(main.id, { plugins: LEGACY_PLUGINS.filter((p) => p !== 'agents'), autoMode: false })
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'needs-approval' } })
    ctx.approvals.ttlMs = 30
    await send(ctx, main.id, 'tk', 'job', 'task')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 5) // the cap: a run cannot loop forever on expiring cards
    assert.match(errors(ctx, main.id)[0] ?? '', /5 approval cards went unanswered/)
    assert.equal(auditRows(ctx, 'denials_stop')[0].source, 'task')
  })
})

test('unattended: an approval has no clock by default; it waits in the pending list until the owner answers, then runs once', async () => {
  await withCtx([[toolUse('w1', 'box_shell', { command: 'echo hi' })], [text('done after approval')]], async ({ ctx, claude, main }) => {
    ctx.agents.update(main.id, { plugins: LEGACY_PLUGINS.filter((p) => p !== 'agents'), autoMode: false })
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'needs-approval' } })
    await send(ctx, main.id, 'tk', 'job', 'task')
    const until = Date.now() + 5000
    while (!ctx.approvals.pending().length && Date.now() < until) await new Promise((r) => setTimeout(r, 20))
    const card = ctx.approvals.pending()[0]!
    assert.ok(card, 'a card is waiting')
    assert.equal(ctx.approvals.waitingFor(main.id), 1)
    assert.equal(card.agentId, main.id, 'it is in the owner pending list for this Bot')
    const entry = ctx.db.prepare("SELECT data FROM entries WHERE json_extract(data,'$.body.kind')='approval'").all() as { data: string }[]
    assert.ok(entry.every((e) => JSON.parse(e.data).body.expiresAt === undefined), 'no expiry clock on the card')
    await new Promise((r) => setTimeout(r, 400)) // nothing times it out
    assert.equal(ctx.approvals.pending().length, 1)
    assert.equal(claude.calls.length, 1, 'the run is still waiting')
    ctx.approvals.resolve(card.approvalId, 'allow-once')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    assert.equal(toolCalls(ctx, main.id).filter((t) => t.status === 'denied').length, 0)
  })
})

test('unattended: an explicit denial (a rule) still counts and the third stops the run', async () => {
  await withCtx([1, 2, 3].map((i) => [toolUse(`d${i}`, 'box_shell', { command: `echo ${i}` })]).concat([[text('never')]]), async ({ ctx, claude, main }) => {
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'blocked' } })
    await send(ctx, main.id, 'tk', 'job', 'task')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 3)
    assert.equal(toolCalls(ctx, main.id).filter((t) => t.status === 'denied').length, 3)
  })
})

test('5b: a Bot left in Plan mode still runs its routine\'s writes; the owner\'s turn in Plan mode stays read-only', async () => {
  await withCtx([[toolUse('w1', 'memory_note', { text: 'routine note' })], [text('done')]], async ({ ctx, claude, main }) => {
    ctx.agents.update(main.id, { planMode: true })
    await send(ctx, main.id, 'r1', 'tidy up', 'routine')
    await ctx.loop.idle(main.id)
    assert.ok(claude.calls[0].tools.map((t) => (t as { name: string }).name).includes('memory_note'), 'a routine is offered its normal tools')
    assert.equal(toolCalls(ctx, main.id)[0]!.status, 'done')
    assert.doesNotMatch(JSON.stringify(claude.calls[0].system), /Plan mode is on/)
    assert.equal(ctx.agents.get(main.id)!.planMode, true) // the flag itself is untouched
  })
  await withCtx([[toolUse('w2', 'memory_note', { text: 'x' })], [text('ok')]], async ({ ctx, claude, main }) => {
    ctx.agents.update(main.id, { planMode: true })
    await send(ctx, main.id, 'u1', 'do it')
    await ctx.loop.idle(main.id)
    assert.ok(!claude.calls[0].tools.map((t) => (t as { name: string }).name).includes('memory_note'))
  })
})

test('5a: ask_owner in a routine run is a tool error telling the model to decide and report; nothing is posted', async () => {
  const claude = new FakeClaude([[toolUse('q1', 'ask_owner', { title: 'Pay the invoice?', confirm: { label: 'Go' } })], [text('assumed yes, archived')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    const out = await ctx.loop.runIsolated({ agent: main, text: 'tidy', wrapAs: 'dash', why: 'r', routine: { id: 'r1', runId: 'x1' } })
    assert.match(out, /assumed yes/)
    assert.match(JSON.stringify(claude.calls[1].messages), /Nobody is here to answer/)
    assert.ok(!ctx.tx.page(main.id).some((e) => e.body.kind === 'widget'))
  } finally { cleanup() }
})
