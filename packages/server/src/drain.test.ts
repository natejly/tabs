// BOATHOUSE_DRAIN_MS inside one process: running work ends on its own, nothing new starts, and what arrives meanwhile runs after the next start. startstop.test.ts does it with a real server and a signal.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import type { ClaudeClient } from './claude.js'
import { loadConfig } from './config.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { kvGet } from './db.js'
import { drain } from './drain.js'
import { Loop } from './loop.js'
import { createCrew } from './plugins/crew/store.js'
import { roomIdle, roomOf } from './plugins/crew/driver.js'
import { LIMITS } from './plugins/crew/room.js'
import { Cast } from './plugins/crew/testcast.js'
import { startJobs } from './plugins/jobs.js'
import { holdOf } from './plugins/routines/hold.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, holdFirstCall, text, toolUse, waitFor } from './testutil.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const made: string[] = []
process.on('exit', () => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) }) // not after(): a plugin may still write its status file into a closed one

/** One data folder that servers come and go on. */
function site(claude: ClaudeClient, plugins: PluginManifest[] = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-drain-'))
  made.push(root)
  const open: Ctx[] = []
  const up = async (): Promise<Ctx> => {
    const ctx = createCtx({ claude, cfg: loadConfig({}, root), plugins, slotDefaults: { retrieval: 'keyword' } as never })
    open.push(ctx)
    ctx.triggers.notifier = { push: async () => 'sent' }
    await recover(ctx)
    ctx.agents.update(ctx.agents.ensureMain().id, { autoMode: false })
    return ctx
  }
  const down = (ctx: Ctx) => { ctx.tasks.stop(); void ctx.plugins.stop(); ctx.scheduler.stop(); ctx.db.close(); open.splice(open.indexOf(ctx), 1) }
  return { up, down, end: () => { for (const c of [...open]) down(c) } }
}
const said = (c: FakeClaude, what: string) => c.calls.filter((r) => JSON.stringify(r.messages.at(-1)).includes(what)).length
const send = (ctx: Ctx, id: string, body: string, more = {}) => ctx.loop.sendPrompt({ agentId: ctx.agents.ensureMain().id, messageId: id, text: body, ...more })
const bubble = (ctx: Ctx, id: string) => ctx.tx.get(id)!.body as Extract<Entry['body'], { kind: 'user_message' }>

test('nothing running: done at once', async () => {
  const s = site(new FakeClaude([]))
  try {
    const ctx = await s.up()
    const t = Date.now()
    assert.equal(await drain(ctx, 60_000), true)
    assert.ok(Date.now() - t < 3000)
  } finally { s.end() }
})

test('a running turn finishes; what is sent meanwhile waits, says so, and runs once after the next start', async () => {
  const claude = new FakeClaude([[text('finished')], [text('later')], [text('later')], [text('later')]])
  const gate = holdFirstCall(claude)
  const s = site(claude)
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id, other = ctx.agents.create({ name: 'Other' }).id
    await send(ctx, 'a', 'LONG JOB')
    await waitFor(gate.started)
    const done = drain(ctx, 60_000)
    assert.deepEqual(await send(ctx, 'b', 'BEHIND IT', { queue: true }), { dispatched: true, mode: 'queued' })
    await send(ctx, 'c', 'BESIDE IT', { parallel: true }) // "send as new request": a turn of its own
    await ctx.loop.sendPrompt({ agentId: other, messageId: 'd', text: 'TO AN IDLE BOT' })
    assert.equal(await ctx.loop.heartbeat(other), false)
    assert.equal(ctx.agents.get(other)!.status, 'idle', 'nobody works on it')
    await sleep(300)
    assert.equal(claude.calls.length, 0, 'the first call is still held')
    gate.release()
    assert.equal(await done, true)
    assert.equal(claude.calls.length, 1)
    assert.ok(ctx.tx.page(main).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'finished'))
    for (const id of ['b', 'c', 'd']) assert.equal(bubble(ctx, id).queued, true, id)
    assert.match(kvGet(ctx.db, `queue:${main}`)!, /BEHIND IT.*BESIDE IT/)
    assert.match(kvGet(ctx.db, `queue:${other}`)!, /TO AN IDLE BOT/)
    s.down(ctx)

    const next = await s.up()
    await waitFor(() => said(claude, 'BEHIND IT') > 0 && said(claude, 'TO AN IDLE BOT') > 0)
    await next.loop.idle(main); await next.loop.idle(other)
    for (const what of ['LONG JOB', 'BEHIND IT', 'BESIDE IT', 'TO AN IDLE BOT']) assert.equal(said(claude, what), 1, what)
    for (const id of ['b', 'c', 'd']) assert.equal(!!bubble(next, id).queued, false, id)
  } finally { s.end() }
})

test('done means idle twice in a row: work with a short gap in it is waited for', async () => {
  const s = site(new FakeClaude([]))
  try {
    const ctx = await s.up()
    const busy = [true, false, true, false, false]
    ctx.loop.working = () => busy.shift() ?? false
    assert.equal(await drain(ctx, 60_000), true)
    assert.deepEqual(busy, [])
  } finally { s.end() }
})

test('a message to the running turn still reaches it: the turn reads it and nothing is left for the next start', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'no_such_tool', {})], [text('read both')]])
  const gate = holdFirstCall(claude)
  const s = site(claude)
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id
    await send(ctx, 'a', 'FIRST WORDS')
    await waitFor(gate.started)
    const done = drain(ctx, 60_000)
    assert.deepEqual(await send(ctx, 'b', 'SECOND WORDS'), { dispatched: true, mode: 'steered' })
    gate.release()
    assert.equal(await done, true)
    assert.deepEqual([claude.calls.length, said(claude, 'SECOND WORDS')], [2, 1])
    assert.deepEqual([!!bubble(ctx, 'b').steering, !!bubble(ctx, 'b').queued, kvGet(ctx.db, `queue:${main}`)], [false, false, '[]'])
  } finally { gate.release(); s.end() }
})

test('an owner message does not cut a turn that is not the owner\'s: the turn ends once, and the message waits', async () => {
  const claude = new FakeClaude([[text('one')], [text('two')], [text('three')]])
  const gate = holdFirstCall(claude)
  const s = site(claude)
  try {
    const ctx = await s.up()
    await send(ctx, 't', 'WORKER RESULT', { initiator: 'task' })
    await waitFor(gate.started)
    const done = drain(ctx, 60_000)
    await send(ctx, 'o', 'OWNER WORDS')
    gate.release()
    assert.equal(await done, true)
    assert.deepEqual([said(claude, 'WORKER RESULT'), claude.calls.length], [1, 1])
    assert.ok(ctx.tx.page(ctx.agents.ensureMain().id).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'one'), 'the worker\'s result was answered')
    assert.equal(bubble(ctx, 'o').queued, true)
    assert.equal(ctx.audit.list().filter((e) => e.kind === 'preempted').length, 0)
    assert.deepEqual((JSON.parse(kvGet(ctx.db, `queue:${ctx.agents.ensureMain().id}`)!) as { messageId: string }[]).map((q) => q.messageId), ['o'], 'the worker\'s turn is not put back to run again')
  } finally { s.end() }
})

test('a message to another chat of the Bot runs there after the start too, unless its sender starts that work again itself', async () => {
  const claude = new FakeClaude([[text('finished')], ...Array.from({ length: 6 }, () => [text('ok')])])
  const gate = holdFirstCall(claude)
  const threads = { id: 'threads', name: 'T', icon: 'x', version: '1.0.0', description: 't', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, ownsSession: (_c: Ctx, sid: string) => sid.startsWith('chat-') } as unknown as PluginManifest
  const s = site(claude, [threads])
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id
    const to = (sessionId: string, id: string, body: string, more = {}) => ctx.loop.sendPrompt({ agentId: main, messageId: id, text: body, sessionId, queue: true, ...more })
    await to('chat-1', 'a', 'LONG JOB')
    await waitFor(gate.started)
    await to('chat-1', 'b', 'BEHIND IT') // it waited before the stop
    const done = drain(ctx, 60_000)
    assert.deepEqual(await to('chat-1', 'c', 'MEANWHILE'), { dispatched: true, mode: 'queued' })
    assert.deepEqual(await to('chat-2', 'd', 'TO AN IDLE CHAT'), { dispatched: true, mode: 'started' })
    await to('chat-3', 'e', 'A STEP OF SOMETHING', { resends: true })
    gate.release()
    assert.equal(await done, true)
    assert.equal(claude.calls.length, 1)
    s.down(ctx)

    const next = await s.up()
    await waitFor(() => said(claude, 'MEANWHILE') > 0 && said(claude, 'TO AN IDLE CHAT') > 0)
    await next.loop.idle(main)
    assert.deepEqual(['LONG JOB', 'BEHIND IT', 'MEANWHILE', 'TO AN IDLE CHAT', 'A STEP OF SOMETHING'].map((what) => said(claude, what)), [1, 1, 1, 1, 0])
    for (const [id, chat] of [['b', 'chat-1'], ['c', 'chat-1'], ['d', 'chat-2']] as const) assert.deepEqual([!!bubble(next, id).queued, !!bubble(next, id).unsent, next.tx.page(main, undefined, 50, chat).at(-1)!.body.kind], [false, false, 'assistant_text'], id)
    assert.equal(bubble(next, 'e').unsent, true)
    s.down(next)
    const n = claude.calls.length
    await s.up()
    await sleep(200)
    assert.equal(claude.calls.length, n, 'and only once')
  } finally { gate.release(); s.end() }
})

test('Stop still works on a message that waits: it is not sent after the start', async () => {
  const claude = new FakeClaude([[text('x')]])
  const s = site(claude)
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id
    ctx.boot.quiet = true
    ctx.loop.holdResumes()
    await send(ctx, 'a', 'NEVER MIND')
    assert.equal(ctx.loop.interrupt(main), true)
    await waitFor(() => !ctx.loop.hasActiveRun(main))
    assert.equal(bubble(ctx, 'a').unsent, true)
    await send(ctx, 'b', 'THIS ONE') // the chat is free again at once
    assert.equal(bubble(ctx, 'b').queued, true)
    s.down(ctx)
    const next = await s.up()
    await waitFor(() => claude.calls.length > 0)
    await next.loop.idle(main)
    assert.deepEqual([said(claude, 'NEVER MIND'), said(claude, 'THIS ONE')], [0, 1])
  } finally { s.end() }
})

test('the time runs out: false, and the turn is picked up at the next start as after any stop', async () => {
  const claude = new FakeClaude([[text('late')], [text('again')]])
  const gate = holdFirstCall(claude)
  const s = site(claude)
  try {
    const ctx = await s.up()
    await send(ctx, 'a', 'TOO LONG')
    await waitFor(gate.started)
    const t = Date.now()
    assert.equal(await drain(ctx, 400), false)
    assert.ok(Date.now() - t >= 380 && Date.now() - t < 5000)
    assert.match(kvGet(ctx.db, `inflight:${ctx.agents.ensureMain().id}`)!, /session/)
  } finally { gate.release(); await sleep(50); s.end() }
})

test('a background worker is waited for, and its result is told after the next start', async () => {
  const claude = new FakeClaude([[text('told')], [text('told')]])
  const s = site(claude)
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id
    const { task } = ctx.tasks.start(main, 'subagent', 'look it up', undefined, { sessionId: ctx.agents.get(main)!.currentSessionId } as never)
    let over = false
    const done = drain(ctx, 60_000).then((r) => { over = true; return r })
    await sleep(500)
    assert.equal(over, false)
    ctx.tasks.finish(task.id, 'done', 'FOUND IT')
    assert.equal(await done, true)
    assert.equal(claude.calls.length, 0)
    s.down(ctx)
    await s.up()
    await waitFor(() => said(claude, 'FOUND IT') === 1)
  } finally { s.end() }
})

test('routines: one that runs finishes; events that come in are kept and run together after the start; Run now says to wait', async () => {
  const s = site(new FakeClaude([]))
  const stub = (ctx: Ctx, seen: string[], hold?: Promise<void>) => { ctx.loop.runIsolated = (async (o: { text: string }) => { seen.push(o.text); await hold; return '' }) as never }
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id
    const make = (name: string, trigger: object, more = {}) => ctx.scheduler.create(main, { name, prompt: `do ${name}`, trigger, ...more } as never)
    const hook = make('Orders', { kind: 'webhook' }), cron = make('Nightly', { kind: 'cron', cron: '0 3 * * *' }), once = make('Once', { kind: 'once', at: Date.now() + 600_000 })
    const gated = make('Gated', { kind: 'cron', cron: '0 4 * * *' }, { gate: `touch ${path.join(ctx.cfg.dataRoot, 'gate-ran')}` })
    ctx.settings.put({ routineGateScripts: true }, 'owner')
    const seen: string[] = []
    let release!: () => void
    stub(ctx, seen, new Promise((r) => { release = r }))
    void ctx.triggers.fireRoutine(cron.id)
    await waitFor(() => seen.length === 1)
    void ctx.triggers.fireRoutine(hook.id, { label: 'webhook', text: 'order 1' })
    await waitFor(() => seen.length === 2)
    void ctx.triggers.fireRoutine(hook.id, { label: 'webhook', text: 'order 2' }) // behind the run

    const done = drain(ctx, 60_000)
    assert.ok(ctx.triggers.admit(hook.id, { label: 'webhook', text: 'order 3' }), 'its sender is told it was taken')
    assert.throws(() => ctx.scheduler.runNow(cron.id), (e: Error & { status?: number }) => e.status === 503 && /restarting/.test(e.message))
    await ctx.triggers.fireRoutine(gated.id)
    await ctx.triggers.fireRoutine(once.id)
    release()
    assert.equal(await done, true)
    await sleep(50)
    assert.equal(seen.length, 2)
    assert.equal(fs.existsSync(path.join(ctx.cfg.dataRoot, 'gate-ran')), false, 'its gate script waits too')
    assert.equal(ctx.scheduler.get(once.id)!.state, 'active')
    assert.deepEqual(holdOf(ctx, hook.id)!.events.map((e) => e.text), ['order 2', 'order 3'])
    s.down(ctx)

    const again: string[] = []
    const unstub = stubRuns(again)
    let next: Ctx
    try {
      next = await s.up()
      await waitFor(() => again.length >= 2)
      await sleep(300)
    } finally { unstub() }
    assert.equal(again.filter((t) => /order 2[\s\S]*order 3/.test(t)).length, 1)
    assert.equal(again.filter((t) => /order 1/.test(t)).length, 0)
    assert.equal(again.filter((t) => /do Gated/.test(t)).length, 1)
    assert.equal(holdOf(next, hook.id), undefined)
  } finally { s.end() }
})

test('a retry that waits its turn does not hold the stop up; it runs after the start', async () => {
  const s = site(new FakeClaude([]))
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id
    const r = ctx.scheduler.create(main, { name: 'Brief', prompt: 'brief', trigger: { kind: 'webhook' } } as never)
    ctx.triggers.retryMs = 60_000
    ctx.loop.runIsolated = (async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }) as never
    void ctx.triggers.fireRoutine(r.id, { label: 'webhook', text: 'order 9' })
    await waitFor(() => holdOf(ctx, r.id)?.resumeAt != null)
    assert.equal(ctx.triggers.busy(r.id), true)
    assert.equal(await drain(ctx, 30_000), true)
    assert.deepEqual(holdOf(ctx, r.id)!.events.map((e) => e.text), ['order 9'])
  } finally { s.end() }
})

test('a reminder that an event sets off during the stop is delivered once after the start, and nothing of the event stays behind', async () => {
  const s = site(new FakeClaude([]))
  try {
    let ctx = await s.up()
    const r = ctx.scheduler.create(ctx.agents.ensureMain().id, { name: 'Door', prompt: 'door', reminder: 'Somebody is at the door', trigger: { kind: 'webhook' } } as never)
    ctx.boot.quiet = true
    assert.ok(ctx.triggers.admit(r.id, { label: 'webhook', text: 'ring' }), 'its sender is told it was taken')
    const told = () => ctx.tx.page(r.agentId).filter((e) => e.body.kind === 'assistant_text' && e.body.text === 'Somebody is at the door').length
    assert.equal(told(), 0)
    for (let i = 1; i <= 2; i++) {
      s.down(ctx)
      ctx = await s.up()
      await waitFor(() => told() > 0 && !ctx.triggers.busy(r.id))
      assert.deepEqual([told(), holdOf(ctx, r.id), ctx.inbox.list().filter((x) => x.id.startsWith('routine-fail:')).map((x) => x.summary)], [1, undefined, []], `start ${i}`)
    }
  } finally { s.end() }
})

test('plugin jobs skip their ticks', async () => {
  const s = site(new FakeClaude([]))
  let stop = () => {}
  try {
    const ctx = await s.up()
    let runs = 0
    stop = startJobs(ctx, [{ id: 'jobp', jobs: [{ id: 'tick', every: 10, run: async () => { runs++ } }] } as unknown as PluginManifest])
    await waitFor(() => runs > 0)
    ctx.boot.quiet = true
    const n = runs
    await sleep(80)
    assert.equal(runs, n)
  } finally { stop(); s.end() }
})

test('crews: an open room ends on its own; a message to a quiet one waits in its thread and opens one room after the start, unless "stop" follows it', async () => {
  const cast = new Cast()
  const s = site(cast)
  try {
    const ctx = await s.up()
    ctx.settings.put({ model: 'openai:gpt-6.1-sol' }, 'owner')
    const [a, b] = ['Ann', 'Ben'].map((name) => ctx.agents.create({ name, instructions: `${name} helps.` }))
    const crew = createCrew(ctx, { name: 'Trip', memberIds: [a!.id, b!.id] })
    const later = createCrew(ctx, { name: 'Later', memberIds: [b!.id] }), dropped = createCrew(ctx, { name: 'Dropped', memberIds: [b!.id] })
    const owner = (c: Ctx, id: string, body: string, to = crew.id) => c.loop.sendPrompt({ agentId: to, messageId: id, text: body })
    cast.say(a!.id, { text: 'Ann first', delay: 400 }).say(b!.id, { text: 'Ben too', delay: 200 })
    await owner(ctx, 'r1', 'thoughts?')
    await waitFor(() => cast.active > 0)
    const done = drain(ctx, 60_000)
    await owner(ctx, 'r2', 'AND THE HOTEL?', later.id)
    await owner(ctx, 'q1', 'NEVER MIND', dropped.id)
    await owner(ctx, 'q2', 'stop', dropped.id)
    assert.equal(ctx.tx.get('r2')!.body.kind, 'user_message', 'it is in the thread already')
    assert.equal(await done, true)
    const spoke = (c: Ctx, id = crew.id) => c.tx.page(id).flatMap((e) => (e.body.kind === 'assistant_text' ? [e.body.text] : []))
    assert.deepEqual(spoke(ctx), ['Ann first', 'Ben too'], 'both Bots of the open room answered')
    for (const c of [crew, later]) assert.equal(roomOf(ctx, c.id), undefined)
    s.down(ctx)

    const n = cast.calls.length
    assert.doesNotMatch(JSON.stringify(cast.calls.map((c) => c.messages)), /AND THE HOTEL|NEVER MIND/)
    cast.say(b!.id, { text: 'The hotel is booked' })
    const next = await s.up()
    await waitFor(() => spoke(next, later.id).includes('The hotel is booked'))
    await roomIdle(next, later.id)
    assert.match(JSON.stringify(cast.calls[n]!.messages), /AND THE HOTEL/)
    assert.deepEqual(spoke(next, dropped.id), [])
    s.down(next)
    const calls = cast.calls.length
    await s.up()
    await sleep(300)
    assert.equal(cast.calls.length, calls, 'and only once')
  } finally { s.end() }
})

/** A crew of two whose room is open: Ann is answering when the server is told to stop. */
async function openRoom(...ben: Parameters<Cast['say']>[1][]) {
  const cast = new Cast(), s = site(cast)
  const ctx = await s.up()
  ctx.settings.put({ model: 'openai:gpt-6.1-sol' }, 'owner')
  const [a, b] = ['Ann', 'Ben'].map((name) => ctx.agents.create({ name, instructions: `${name} helps.` }).id) as [string, string]
  const crew = createCrew(ctx, { name: 'Trip', memberIds: [a, b] }).id
  cast.say(a, { text: 'Ann first', delay: 400 }).say(b, ...ben)
  await ctx.loop.sendPrompt({ agentId: crew, messageId: 'r1', text: 'thoughts?' })
  await waitFor(() => cast.active > 0)
  /** What the model was told in the calls of one Bot, from call `n` on. */
  const asked = (id: string, n = 0) => cast.calls.slice(n).filter((c) => c.agentId === id).map((c) => JSON.stringify(c.messages.at(-1)))
  const spoke = (c: Ctx) => c.tx.page(crew).flatMap((e) => (e.body.kind === 'assistant_text' ? [e.body.text] : []))
  return { cast, s, ctx, a, b, crew, asked, spoke }
}

test('crews: the open room takes a message that arrives during the stop, with its @mention, and nobody is asked again after the start', async () => {
  const { cast, s, ctx, a, b, crew, asked, spoke } = await openRoom({ text: 'Booked it.' })
  const { botMsgs } = LIMITS
  try {
    LIMITS.botMsgs = 3 // the room ends on Ann's last words: Ben has not read those, and they are no reason to go on
    cast.say(a, { text: 'Good hotel.' })
    const done = drain(ctx, 60_000)
    await ctx.loop.sendPrompt({ agentId: crew, messageId: 'r2', text: '@Ben BOOK THE HOTEL please' })
    assert.equal(await done, true)
    assert.deepEqual(spoke(ctx), ['Ann first', 'Booked it.', 'Good hotel.'])
    s.down(ctx)

    const n = cast.calls.length
    cast.say(b, { text: 'Booked it again.' })
    const next = await s.up()
    await sleep(300)
    await roomIdle(next, crew)
    assert.deepEqual([cast.calls.length, spoke(next)], [n, ['Ann first', 'Booked it.', 'Good hotel.']])
    assert.equal(asked(b).length, 1)
    assert.match(asked(b)[0]!, /BOOK THE HOTEL.*You were @mentioned, so reply/, 'and he could not have passed')
  } finally { LIMITS.botMsgs = botMsgs; s.end() }
})

test('crews: a turn on such a message that the stop cuts off is not a turn on it: it is asked again after the start', async () => {
  const { cast, s, ctx, b, crew, asked, spoke } = await openRoom({ text: 'too late', hang: true })
  try {
    const done = drain(ctx, 60_000)
    await ctx.loop.sendPrompt({ agentId: crew, messageId: 'r2', text: 'AND THE HOTEL?' })
    await waitFor(() => asked(b).length === 1)
    assert.match(asked(b)[0]!, /AND THE HOTEL/)
    roomOf(ctx, crew)!.stop()
    await done
    s.down(ctx)

    const n = cast.calls.length
    cast.say(b, { text: 'The hotel is booked' })
    const next = await s.up()
    await waitFor(() => spoke(next).includes('The hotel is booked'))
    await roomIdle(next, crew)
    assert.match(asked(b, n)[0]!, /AND THE HOTEL/)
    assert.equal(asked(b, n).length, 1)
  } finally { s.end() }
})

/** Stubs isolated runs for contexts made from now on (a routine that is due runs inside `recover`); returns how to take it off. */
function stubRuns(seen: string[]): () => void {
  const proto = Loop.prototype as unknown as { runIsolated: unknown }, was = proto.runIsolated
  proto.runIsolated = async (o: { text: string }) => { seen.push(o.text); return '' }
  return () => { proto.runIsolated = was }
}
