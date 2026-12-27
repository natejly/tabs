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
import { completeExchange, saveExchange } from './plugins/agents/exchange.js'
import { sendWake } from './plugins/claude-code/botwake.js'
import { createCrew } from './plugins/crew/store.js'
import { roomIdle, roomOf } from './plugins/crew/driver.js'
import { LIMITS } from './plugins/crew/room.js'
import { Cast } from './plugins/crew/testcast.js'
import { startJobs } from './plugins/jobs.js'
import { createMission, patchMission, resumeMission, startMission, tick, tuning } from './plugins/missions/runner.js'
import { missions } from './plugins/missions/store.js'
import { deliver, putHookConfig } from './plugins/routines/hookrules.js'
import { HELD_MAX, holdOf } from './plugins/routines/hold.js'
import { listRuns } from './plugins/routines/runs.js'
import type { PluginManifest } from './plugins/types.js'
import { hooks } from './plugins/workflows/tools.js'
import type { ToolCtx, ToolDef } from './tools/types.js'
import { FakeClaude, holdFirstCall, text, toolUse, waitFor } from './testutil.js'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const made: string[] = []
process.on('exit', () => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }) }) // not after(): a plugin may still write its status file into a closed one

const folder = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-drain-')); made.push(d); return d }
/** What a server that is killed now leaves behind, in a folder of its own: its turns still hang in this process. */
const killed = (ctx: Ctx): string => { const to = folder(); fs.cpSync(ctx.cfg.dataRoot, to, { recursive: true }); return to }

/** One data folder that servers come and go on. `env`: how they are set up; `drain` runs only with this setting. */
function site(claude: ClaudeClient, plugins: PluginManifest[] = [], root = folder(), env: NodeJS.ProcessEnv = { BOATHOUSE_DRAIN_MS: '60000' }) {
  const open: Ctx[] = []
  const up = async (): Promise<Ctx> => {
    const ctx = createCtx({ claude, cfg: loadConfig(env, root), plugins, slotDefaults: { retrieval: 'keyword' } as never })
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

test('what a worker found for another chat of the Bot than the open one is told there after the start', async () => {
  const claude = new FakeClaude([[text('told')], [text('told')]])
  const threads = { id: 'threads', name: 'T', icon: 'x', version: '1.0.0', description: 't', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, ownsSession: (_c: Ctx, sid: string) => sid.startsWith('chat-') } as unknown as PluginManifest
  const s = site(claude, [threads])
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id
    const { task } = ctx.tasks.start(main, 'subagent', 'look it up', undefined, { sessionId: 'chat-1' } as never)
    const done = drain(ctx, 60_000)
    ctx.tasks.finish(task.id, 'done', 'FOUND IT')
    assert.equal(await done, true)
    s.down(ctx)
    for (let i = 0; i < 2; i++) {
      const next = await s.up()
      await waitFor(() => said(claude, 'FOUND IT') === 1)
      await next.loop.idle(main)
      await sleep(50)
      assert.deepEqual([said(claude, 'FOUND IT'), next.tx.page(main, undefined, 50, 'chat-1').at(-1)!.body.kind], [1, 'assistant_text'])
      s.down(next)
    }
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

test('routines: every event that was accepted runs with its whole text, in one run when they fit and in more when they do not; one there is no room for is refused', async () => {
  const s = site(new FakeClaude([]))
  const seen: string[] = []
  const unstub = stubRuns(seen)
  try {
    const ctx = await s.up()
    const make = (name: string) => ctx.scheduler.create(ctx.agents.ensureMain().id, { name, prompt: `do ${name}`, trigger: { kind: 'webhook' } } as never).id
    const big = make('Big'), small = make('Small')
    const order = (i: number) => `<order ${i}>${'x'.repeat(6000)}</order ${i}>`
    const at = (id: string, label: string, text: string) => !!ctx.triggers.admit(id, { label, text })
    ctx.boot.quiet = true
    for (let i = 0; i < 8; i++) assert.equal(at(big, 'mail', order(i)), true) // more than may queue behind a run (PENDING_MAX)
    const taken = Array.from({ length: HELD_MAX + 5 }, (_, i) => at(small, 'webhook', `item ${i};`))
    assert.deepEqual(taken, taken.map((_, i) => i < HELD_MAX), 'the sender of one that does not fit can try again')
    assert.equal(at(small, 'webhook', 'item 3;'), true, 'the same event again needs no room')
    assert.equal(ctx.audit.list().filter((e) => e.kind === 'trigger_dropped').length, 5)
    assert.equal(seen.length, 0)
    s.down(ctx)

    const next = await s.up()
    await waitFor(() => !holdOf(next, big) && !holdOf(next, small))
    await sleep(50)
    const of = (what: string) => seen.filter((t) => t.includes(what))
    assert.equal(of('do Big').length, 8)
    for (let i = 0; i < 8; i++) assert.equal(of(order(i)).length, 1, `order ${i}, whole`)
    assert.equal(of('do Small').length, 1)
    for (let i = 0; i < HELD_MAX; i++) assert.match(of('do Small')[0]!, new RegExp(`item ${i};`))
  } finally { unstub(); s.end() }
})

test('routines: an event whose run may have done something waits for the owner after a stop too, whatever else came in', async () => {
  const s = site(new FakeClaude([]))
  const seen: string[] = []
  let free = () => {}
  const cards = (ctx: Ctx) => ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:')).map((i) => [i.agentId, i.actions!.map((a) => a.label)[0]])
  const orders = () => seen.map((t) => t.match(/order \w+/g)?.join())
  try {
    const ctx = await s.up()
    const main = ctx.agents.ensureMain().id
    const make = (name: string) => ctx.scheduler.create(main, { name, prompt: `do ${name}`, trigger: { kind: 'webhook' } } as never).id
    const failed = make('Failed'), cut = make('Cut')
    const fire = (id: string, text: string) => ctx.triggers.fireRoutine(id, { label: 'webhook', text })
    ctx.loop.runIsolated = (async (o: { text: string; routine: { id: string } }) => {
      seen.push(o.text)
      acts(ctx, o.routine.id) // a mail went out
      if (o.routine.id === failed) throw new Error('bad request')
      await new Promise<void>((r) => { free = r }) // and it goes on, for longer than the stop waits
    }) as never
    await fire(failed, 'order A')
    void fire(cut, 'order C').catch(() => {}) // when it ends, its database is closed
    await waitFor(() => seen.length === 2)
    void fire(cut, 'order D') // behind that run
    const done = drain(ctx, 300)
    for (const [id, text] of [[failed, 'order B'], [cut, 'order E']] as const) assert.ok(ctx.triggers.admit(id, { label: 'webhook', text }))
    assert.equal(await done, false)
    s.down(ctx)

    seen.length = 0
    const unstub = stubRuns(seen)
    try {
      const next = await s.up()
      await waitFor(() => seen.length >= 2)
      await sleep(200)
      assert.deepEqual(orders().sort(), ['order B', 'order D,order E'])
      assert.match(listRuns(next, cut).at(-1)!.summary!, /may already have sent or changed something/)
      assert.deepEqual([holdOf(next, failed)!.events.map((e) => e.text), holdOf(next, cut)!.events.map((e) => e.text)], [['order A'], ['order C']])
      assert.deepEqual(cards(next), [[main, 'Run again'], [main, 'Run again']])
      next.triggers.tickOnce()
      await sleep(50)
      assert.equal(seen.length, 2, 'and the clock leaves them alone')
      next.scheduler.runNow(failed)
      next.scheduler.runNow(cut)
      await waitFor(() => !holdOf(next, failed) && !holdOf(next, cut))
      assert.deepEqual(orders().slice(2).sort(), ['order A', 'order C'])
      assert.deepEqual(cards(next), [])
    } finally { unstub() }
  } finally { free(); await sleep(50); s.end() }
})

test('routines: a card that warns of a repeat outlives its button when the server is stopping', async () => {
  const s = site(new FakeClaude([]))
  const cards = (ctx: Ctx) => ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:')).map((i) => [i.title.split(' did not')[0], i.actions![0]!.label, /may already have sent or changed something/.test(i.summary)]).sort()
  const both = [['Orders', 'Run again', true], ['Yearly', 'Run again', true]]
  try {
    let ctx = await s.up()
    const make = (name: string, trigger: object) => ctx.scheduler.create(ctx.agents.ensureMain().id, { name, prompt: 'x', trigger } as never).id
    const hook = make('Orders', { kind: 'webhook' }), yearly = make('Yearly', { kind: 'cron', cron: '0 3 1 1 *' })
    ctx.loop.runIsolated = (async (o: { routine: { id: string } }) => { acts(ctx, o.routine.id); throw new Error('bad request') }) as never
    await ctx.triggers.fireRoutine(hook, { label: 'webhook', text: 'order A' })
    await ctx.triggers.fireRoutine(yearly)
    assert.deepEqual(cards(ctx), both)
    ctx.boot.quiet = true
    for (const i of ctx.inbox.list().filter((x) => x.id.startsWith('routine-fail:'))) await assert.rejects(ctx.inbox.act(i.id, 'run', { owner: true }), (e: Error & { status?: number }) => e.status === 503 && /restarting/.test(e.message))
    assert.deepEqual(cards(ctx), both)
    s.down(ctx)

    const seen: string[] = []
    const unstub = stubRuns(seen)
    try {
      ctx = await s.up()
      await sleep(100)
      assert.deepEqual([cards(ctx), seen], [both, []])
      for (const i of ctx.inbox.list().filter((x) => x.id.startsWith('routine-fail:'))) await ctx.inbox.act(i.id, 'run', { owner: true })
      await waitFor(() => seen.length === 2 && !ctx.triggers.working())
      assert.deepEqual(cards(ctx), [], 'and then the button works')
    } finally { unstub() }
  } finally { s.end() }
})

test('routines: a slot of the schedule that a stop kept, or a retry of one, runs alone after the start: an event whose run acted goes on waiting', async () => {
  const s = site(new FakeClaude([]))
  try {
    let ctx = await s.up()
    const make = (name: string, trigger: object = { kind: 'cron', cron: '0 3 1 1 *' }) => ctx.scheduler.create(ctx.agents.ensureMain().id, { name, prompt: `do ${name}`, trigger } as never).id
    const kept = make('Kept'), retried = make('Retried'), once = make('Once', { kind: 'once', at: Date.now() + 600_000 })
    ctx.triggers.retryMs = 60_000
    ctx.loop.runIsolated = (async (o: { text: string; routine: { id: string } }) => {
      if (!/order/.test(o.text)) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
      acts(ctx, o.routine.id)
      throw new Error('bad request')
    }) as never
    for (const id of [kept, retried]) await ctx.triggers.fireRoutine(id, { label: 'the gate script', text: `order ${id}` })
    for (const id of [retried, once]) void ctx.triggers.fireRoutine(id) // the next slot: it did nothing, so it waits for its retry
    await waitFor(() => [retried, once].every((id) => holdOf(ctx, id)?.resumeAt != null))
    const done = drain(ctx, 60_000)
    await ctx.triggers.fireRoutine(kept)
    assert.equal(await done, true)
    s.down(ctx)

    const seen: string[] = []
    const unstub = stubRuns(seen)
    try {
      ctx = await s.up()
      ctx.triggers.tickOnce(Date.now() + 120_000) // past the retry's time
      await waitFor(() => seen.length >= 3 && !ctx.triggers.working())
      for (let i = 0; i < 2; i++) { ctx.triggers.tickOnce(); await sleep(50) }
      assert.deepEqual(seen.map((t) => [/do (\w+)/.exec(t)![1], /order/.test(t)]).sort(), [['Kept', false], ['Once', false], ['Retried', false]])
      assert.deepEqual([holdOf(ctx, once), ctx.scheduler.get(once)!.state], [undefined, 'done'])
      for (const id of [kept, retried]) assert.deepEqual([holdOf(ctx, id)!.events.map((e) => e.text), ctx.inbox.get(`routine-fail:${id}:failed`)?.actions?.[0]?.label], [[`order ${id}`], 'Run again'])
    } finally { unstub() }
  } finally { s.end() }
})

test('routines: a crew routine that fails on what a stop kept is not started again by itself either', async () => {
  const s = site(new FakeClaude([]))
  const proto = Loop.prototype as unknown as { sendPrompt: unknown }, was = proto.sendPrompt
  let tries = 0
  try {
    let ctx = await s.up()
    const crew = createCrew(ctx, { name: 'Trip', memberIds: [ctx.agents.create({ name: 'Ann', instructions: 'Ann helps.' }).id] }).id
    const id = ctx.scheduler.create(crew, { name: 'Orders', prompt: 'x', trigger: { kind: 'webhook' } } as never).id
    ctx.boot.quiet = true
    assert.ok(ctx.triggers.admit(id, { label: 'webhook', text: 'order 1' }))
    proto.sendPrompt = async () => { tries++; throw new Error('bad request') }
    for (let i = 0; i < 2; i++) {
      s.down(ctx)
      ctx = await s.up()
      await waitFor(() => tries > 0 && !ctx.triggers.busy(id))
      ctx.triggers.tickOnce()
      await sleep(50)
      assert.deepEqual([tries, holdOf(ctx, id)!.events.map((e) => e.text), !!ctx.inbox.get(`routine-fail:${id}:failed`)], [1, ['order 1'], true])
    }
  } finally { proto.sendPrompt = was; s.end() }
})

test('routines: a run that fails on what a stop kept is not started again by itself', async () => {
  const s = site(new FakeClaude([]))
  const seen: string[] = []
  const unstub = stubRuns(seen, () => { throw new Error('bad request') })
  try {
    let ctx = await s.up()
    const id = ctx.scheduler.create(ctx.agents.ensureMain().id, { name: 'Orders', prompt: 'x', trigger: { kind: 'webhook' } } as never).id
    ctx.boot.quiet = true
    assert.ok(ctx.triggers.admit(id, { label: 'webhook', text: 'order 1' }))
    for (let i = 0; i < 2; i++) {
      s.down(ctx)
      ctx = await s.up()
      await waitFor(() => seen.length === 1 && !ctx.triggers.busy(id))
      ctx.triggers.tickOnce()
      await sleep(50)
      assert.deepEqual([seen.length, holdOf(ctx, id)!.events.length, ctx.inbox.list().filter((x) => x.id.startsWith('routine-fail:')).length], [1, 1, 1])
    }
  } finally { unstub(); s.end() }
})

test('routines: what a stop kept waits for a plan that is out and then runs whole; without computer time it is tried once and gets a card', async () => {
  const claude = new FakeClaude([]) as FakeClaude & { limitedUntil(): number }
  let until = 0
  claude.limitedUntil = () => until
  const s = site(claude)
  const seen: string[] = []
  const order = (i: number) => `<order ${i}>${'x'.repeat(6000)}</order ${i}>`
  const unstub = stubRuns(seen, () => { if (seen.length === 1) until = Date.now() + 3_600_000 }) // the plan runs out during the first run
  try {
    let ctx = await s.up()
    const id = ctx.scheduler.create(ctx.agents.ensureMain().id, { name: 'Orders', prompt: 'x', trigger: { kind: 'webhook' } } as never).id
    ctx.boot.quiet = true
    for (const i of [1, 2, 3, 4]) assert.ok(ctx.triggers.admit(id, { label: 'webhook', text: order(i) }))
    s.down(ctx)
    ctx = await s.up()
    await waitFor(() => holdOf(ctx, id)?.resumeAt != null && !ctx.triggers.busy(id))
    ctx.triggers.tickOnce()
    await sleep(50)
    assert.equal(seen.length, 1)
    until = 0
    ctx.triggers.tickOnce(Date.now() + 3_700_000)
    await waitFor(() => !holdOf(ctx, id))
    await sleep(50)
    assert.deepEqual(seen.map((t) => [1, 2, 3, 4].filter((i) => t.includes(order(i)))), [[1], [2], [3], [4]])

    ctx.boot.quiet = true
    assert.ok(ctx.triggers.admit(id, { label: 'webhook', text: 'order 5' }))
    s.down(ctx)
    ctx = await s.up()
    await waitFor(() => !holdOf(ctx, id))
    ctx.boot.quiet = true
    assert.ok(ctx.triggers.admit(id, { label: 'webhook', text: 'order 6' }))
    ctx.boot.quiet = false
    ctx.usage.isPaused = () => true
    for (let i = 0; i < 3; i++) ctx.triggers.tickOnce()
    assert.equal(listRuns(ctx, id).filter((x) => x.status === 'skipped' && /computer time/.test(x.summary!)).length, 1)
    assert.deepEqual([seen.length, holdOf(ctx, id)!.events.map((e) => e.text)], [5, ['order 6']])
  } finally { unstub(); s.end() }
})

test('a webhook that gathers events for a while loses none to a stop: what waits is passed on, and what arrives is kept', async () => {
  const s = site(new FakeClaude([]))
  const seen: string[] = []
  const unstub = stubRuns(seen)
  try {
    const ctx = await s.up()
    const r = ctx.scheduler.create(ctx.agents.ensureMain().id, { name: 'Orders', prompt: 'x', trigger: { kind: 'webhook' } } as never)
    putHookConfig(ctx, r.id, r.agentId, { coalesceSec: 3600, coalescePath: 'body.of' })
    const post = async (of: string, text: string) => (await deliver(ctx, ctx.scheduler.get(r.id)!, { headers: {}, query: {}, raw: JSON.stringify({ of, text }) }, 'test', Date.now())).outcome
    assert.deepEqual([await post('a', 'first'), await post('a', 'latest'), await post('b', 'other')], ['accepted', 'coalesced', 'accepted'])
    assert.equal(holdOf(ctx, r.id), undefined)
    const done = drain(ctx, 60_000)
    assert.equal(await post('a', 'during the stop'), 'accepted')
    assert.equal(holdOf(ctx, r.id)!.events.length, 3, 'all three are stored at once')
    assert.equal(await done, true)
    s.down(ctx)
    const next = await s.up()
    await waitFor(() => seen.length > 0 && !holdOf(next, r.id))
    await sleep(50)
    assert.deepEqual([seen.length, ...['first', 'latest', 'other', 'during the stop'].map((x) => seen[0]!.includes(x))], [1, false, true, true, true])
  } finally { unstub(); s.end() }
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
    s.down(ctx)
    const seen: string[] = []
    const unstub = stubRuns(seen)
    try {
      const next = await s.up()
      await waitFor(() => !holdOf(next, r.id))
      assert.deepEqual([seen.length, /order 9/.test(seen[0]!)], [1, true])
    } finally { unstub() }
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

test('crews: when only some Bots had their turn on such a message, the room after the start does not call the @mentioned one that had', async () => {
  const { cast, s, ctx, a, b, crew, asked, spoke } = await openRoom({ text: 'Booked it.' })
  try {
    cast.say(a, { text: 'too late', hang: true })
    const done = drain(ctx, 60_000)
    await ctx.loop.sendPrompt({ agentId: crew, messageId: 'r2', text: '@Ben BOOK THE HOTEL please' })
    await waitFor(() => asked(a).length === 2) // Ben is done with it, Ann has only just been shown it
    assert.match(asked(b)[0]!, /BOOK THE HOTEL.*You were @mentioned, so reply/)
    roomOf(ctx, crew)!.stop()
    await done
    assert.deepEqual(spoke(ctx), ['Ann first', 'Booked it.'])
    s.down(ctx)

    const n = cast.calls.length
    cast.say(a, { text: 'Good hotel.' })
    const next = await s.up()
    await waitFor(() => spoke(next).includes('Good hotel.'))
    await roomIdle(next, crew)
    assert.match(asked(a, n)[0]!, /BOOK THE HOTEL/)
    for (const said of asked(b, n)) assert.doesNotMatch(said, /You were @mentioned|BOOK THE HOTEL/)
    assert.deepEqual(spoke(next), ['Ann first', 'Booked it.', 'Good hotel.'])
  } finally { s.end() }
})

/** A crew of two with a mission: Kite leads it, Ann does its one step. */
async function crewWithMission(fn: (o: { cast: Cast; s: ReturnType<typeof site>; ctx: Ctx; kite: string; ann: string; create: () => ReturnType<typeof createMission>; asked: (id: string) => string[] }) => Promise<void>, plugins: PluginManifest[] = [], env?: NodeJS.ProcessEnv) {
  const cast = new Cast(), s = site(cast, plugins, undefined, env), was = { ...tuning }
  Object.assign(tuning, { graceMs: 60, leadGapMs: 0 })
  try {
    const ctx = await s.up()
    ctx.settings.put({ model: 'openai:gpt-6.1-sol' }, 'owner')
    const [kite, ann] = ['Kite', 'Ann'].map((name) => ctx.agents.create({ name, instructions: `${name} helps.` }).id) as [string, string]
    const crew = createCrew(ctx, { name: 'Trip', memberIds: [kite, ann] }).id
    cast.say(kite, { tool: { name: 'mission_plan', input: { reason: 'r', steps: [{ title: 'Write', brief: 'write it', assignee: 'Ann', dependsOn: [], expect: 'a file', effects: [] }] } } })
    await fn({ cast, s, ctx, kite, ann, create: () => createMission(ctx, { crewId: crew, goal: 'Plan the trip', doneWhen: 'it is written' }), asked: (id) => cast.calls.filter((c) => c.agentId === id).map((c) => JSON.stringify(c.messages.at(-1))) })
  } finally { Object.assign(tuning, was); s.end() }
}
const missionOf = (ctx: Ctx, id: string) => missions(ctx).get(id)!

test('missions: one that is made during the stop gets its first plan after the start', () => crewWithMission(async ({ s, ctx, kite, create, asked }) => {
  const done = drain(ctx, 60_000)
  const { id } = await create()
  assert.equal(await done, true)
  assert.equal(asked(kite).length, 0)
  s.down(ctx)

  const next = await s.up()
  await waitFor(() => missionOf(next, id).status !== 'planning')
  await next.loop.idle(kite)
  assert.deepEqual([missionOf(next, id).status, missionOf(next, id).draft?.steps.length, asked(kite).length], ['review_plan', 1, 1])
}))

test('missions: a step and the last check asked for during the stop are asked for again after the start, also when the owner wrote in the same chat meanwhile', () => crewWithMission(async ({ cast, s, ctx, kite, ann, create, asked }) => {
  const { id } = await create()
  await waitFor(() => missionOf(ctx, id).status === 'review_plan')
  await ctx.loop.idle(kite)
  patchMission(ctx, id, { steps: missionOf(ctx, id).draft!.steps.map((x) => ({ ...x, review: false })) })
  const step = (c: Ctx) => missionOf(c, id).plan[0]!
  /** The mission asks for what is next, and the owner writes in that chat, both while the server stops. */
  const stop = async (c: Ctx, to: string, chat: () => string, text: string) => {
    c.boot.quiet = true
    c.loop.holdResumes()
    await tick(c)
    await c.loop.sendPrompt({ agentId: to, messageId: text, text, sessionId: chat(), queue: true })
    assert.equal(await drain(c, 60_000), true)
    s.down(c)
  }
  startMission(ctx, id)
  await stop(ctx, ann, () => step(ctx).sessionId!, 'BE BRIEF')
  assert.equal(asked(ann).length, 0)

  cast.say(ann, { text: 'I will be.' }, { tool: { name: 'mission_step_done', input: { summary: 'written', files: [] } }, delay: 300 }) // to the owner, then the step
  const next = await s.up()
  await waitFor(() => asked(ann).length === 2)
  assert.match(asked(ann)[0]!, /BE BRIEF/)
  assert.match(asked(ann)[1]!, /This is step 1 of 1/)
  assert.doesNotMatch(asked(ann)[1]!, /Your earlier attempt/)
  assert.deepEqual([step(next).status, step(next).attempts], ['running', 1], 'the stop cost it no attempt')

  const n = asked(kite).length
  next.boot.quiet = true // the step ends during the stop
  next.loop.holdResumes()
  await waitFor(() => step(next).status === 'done')
  await stop(next, kite, () => missionOf(next, id).leadThreadId, 'LOOK TWICE')
  assert.equal(asked(kite).length, n)

  cast.say(kite, { text: 'I will.' }, { tool: { name: 'mission_check_done', input: { met: true, evidence: 'the file' } } })
  const last = await s.up()
  await waitFor(() => missionOf(last, id).status === 'needs_you')
  assert.match(missionOf(last, id).need!.text, /Evidence: the file/)
  assert.deepEqual([/LOOK TWICE/, /Every step is finished/].map((what, i) => what.test(asked(kite)[n + i]!)), [true, true])
}))

test('missions: a step that waits for its worker goes on with what the worker found, and is not done again', () => crewWithMission(async ({ cast, s, ctx, kite, ann, create, asked }) => {
  const { id } = await create()
  await waitFor(() => missionOf(ctx, id).status === 'review_plan')
  await ctx.loop.idle(kite)
  patchMission(ctx, id, { steps: missionOf(ctx, id).draft!.steps.map((x) => ({ ...x, review: false })) })
  const step = (c: Ctx) => missionOf(c, id).plan[0]!
  cast.say(ann, { text: 'My helper looks it up.' })
  startMission(ctx, id)
  const { task } = await (async () => { await waitFor(() => !!step(ctx)?.sessionId); return ctx.tasks.start(ann, 'subagent', 'look it up', undefined, { sessionId: step(ctx).sessionId } as never) })()
  await waitFor(() => asked(ann).length === 1)
  await ctx.loop.idle(ann)
  const done = drain(ctx, 60_000)
  ctx.tasks.finish(task.id, 'done', 'FOUND IT')
  assert.equal(await done, true)
  s.down(ctx)

  cast.say(ann, { tool: { name: 'mission_step_done', input: { summary: 'written with it', files: [] } }, delay: 300 })
  const next = await s.up()
  await waitFor(() => step(next).status === 'done')
  assert.match(asked(ann)[1]!, /FOUND IT/)
  assert.deepEqual([asked(ann).filter((t) => /This is step 1 of 1/.test(t)).length, step(next).attempts], [1, 1])
}))

/** Tools that show or hold up the turn that calls them. */
function props() {
  const seen: { tainted: boolean; sources: string[] }[] = [], stuck: (() => void)[] = []
  const tool = (name: string, more: Partial<ToolDef>): ToolDef => ({ name, description: name, properties: {}, required: [], summary: () => name, run: () => new Promise<string>((r) => { stuck.push(() => r('ok')) }), ...more }) as ToolDef
  const plugin = {
    id: 'props', name: 'Props', icon: 'x', version: '1.0.0', description: 'test', hidden: true, suggestable: false, defaultEnabled: false, alwaysOn: true, hot: ['slow_read', 'slow_send', 'peek'], outbound: [],
    tools: [tool('slow_read', { readOnly: true }), tool('slow_send', { irreversible: () => true }), tool('peek', { readOnly: true, run: async (_i: unknown, c: ToolCtx) => { seen.push({ tainted: c.turn.tainted, sources: [...c.turn.sources] }); return 'ok' } })],
  } as unknown as PluginManifest
  return { plugin, seen, stuck }
}
const MAY_HAVE_RUN = /The call may have run partly or fully; check before repeating it/
/** Every tool call in a request is answered by the message after it. */
const wellFormed = (messages: { content: unknown }[]) => messages.forEach((m, i) => {
  const ids = (x: unknown, type: string, key: string) => (Array.isArray(x) ? x.filter((b) => b.type === type).map((b) => b[key] as string) : [])
  assert.deepEqual(ids(m.content, 'tool_use', 'id').filter((id) => !ids(messages[i + 1]?.content, 'tool_result', 'tool_use_id').includes(id)), [], 'a tool call without its result')
})

for (const [when, first] of [['the model is answering', { hang: true }], ['a tool that reads runs', { tool: { name: 'slow_read', input: {} } }], ['a tool that sends runs', { tool: { name: 'slow_send', input: {} } }]] as const)
  test(`missions: the time runs out while ${when}, after the step's worker finished: the step is asked for once more, with what the worker found`, () => {
    const p = props()
    return crewWithMission(async ({ cast, s, ctx, kite, ann, create, asked }) => {
      const { id } = await create()
      await waitFor(() => missionOf(ctx, id).status === 'review_plan')
      await ctx.loop.idle(kite)
      patchMission(ctx, id, { steps: missionOf(ctx, id).draft!.steps.map((x) => ({ ...x, review: false })) })
      const step = (c: Ctx) => missionOf(c, id).plan[0]!
      cast.say(ann, first)
      startMission(ctx, id)
      await waitFor(() => asked(ann).length === 1 && ('hang' in first || p.stuck.length === 1))
      const { task } = ctx.tasks.start(ann, 'subagent', 'look it up', undefined, { sessionId: step(ctx).sessionId } as never)
      const done = drain(ctx, 300)
      ctx.tasks.finish(task.id, 'done', 'FOUND IT')
      assert.equal(await done, false)

      const after = site(cast, [p.plugin], killed(ctx))
      try {
        cast.say(ann, { tool: { name: 'mission_step_done', input: { summary: 'written with it', files: [] } } })
        cast.say(kite, { tool: { name: 'mission_check_done', input: { met: true, evidence: 'the file' } } })
        const next = await after.up()
        if (when.includes('sends')) { // it may have gone out: the owner decides, and until then nobody goes on with it
          await waitFor(() => missionOf(next, id).need?.kind === 'interrupted')
          await sleep(200)
          assert.equal(asked(ann).length, 1)
          resumeMission(next, id)
        }
        await waitFor(() => missionOf(next, id).need?.kind === 'done_check') // the step is done, and so is the lead's look at it
        for (const bot of [ann, kite]) await next.loop.idle(bot)
        await sleep(200)
        assert.equal(asked(ann).length, 2)
        assert.match(asked(ann)[1]!, /This is step 1 of 1/)
        const { messages } = cast.calls.filter((c) => c.agentId === ann)[1]!
        assert.equal(JSON.stringify(messages).split('FOUND IT').length, 2)
        assert.equal(MAY_HAVE_RUN.test(JSON.stringify(messages)), 'tool' in first, 'a call that was cut off may have gone through')
        wellFormed(messages as never)
      } finally {
        for (const free of p.stuck) free()
        ctx.loop.interrupt(ann, undefined, step(ctx).sessionId!)
        await ctx.loop.idle(ann)
        after.end()
      }
    }, [p.plugin])
  })

test('missions: the time runs out during the lead\'s last check, after its worker finished: the check is asked for once more, with what the worker found', () => crewWithMission(async ({ cast, s, ctx, kite, ann, create, asked }) => {
  const { id } = await create()
  await waitFor(() => missionOf(ctx, id).status === 'review_plan')
  await ctx.loop.idle(kite)
  patchMission(ctx, id, { steps: missionOf(ctx, id).draft!.steps.map((x) => ({ ...x, review: false })) })
  const n = asked(kite).length, lead = missionOf(ctx, id).leadThreadId
  cast.say(ann, { tool: { name: 'mission_step_done', input: { summary: 'written', files: [] } } })
  cast.say(kite, { hang: true })
  startMission(ctx, id)
  await waitFor(() => asked(kite).length === n + 1)
  const { task } = ctx.tasks.start(kite, 'subagent', 'look it up', undefined, { sessionId: lead } as never)
  const done = drain(ctx, 300)
  ctx.tasks.finish(task.id, 'done', 'FOUND IT')
  assert.equal(await done, false)

  const after = site(cast, [], killed(ctx))
  try {
    cast.say(kite, { tool: { name: 'mission_check_done', input: { met: true, evidence: 'the file' } } })
    const next = await after.up()
    await waitFor(() => missionOf(next, id).need?.kind === 'done_check')
    await next.loop.idle(kite)
    await sleep(200)
    assert.match(missionOf(next, id).need!.text, /Evidence: the file/)
    assert.equal(asked(kite).length, n + 2)
    const { messages } = cast.calls.filter((c) => c.agentId === kite).at(-1)!
    assert.deepEqual([/Every step is finished/.test(JSON.stringify(messages.at(-1))), /FOUND IT/.test(JSON.stringify(messages.at(-2)))], [true, true])
  } finally {
    ctx.loop.interrupt(kite, undefined, lead)
    await ctx.loop.idle(kite)
    after.end()
  }
}))

/** A workflow whose one step is the main Bot's, which answers its brief with `first`. */
async function workflowStep(cast: Cast, ctx: Ctx, first: Parameters<Cast['say']>[1]) {
  const main = ctx.agents.ensureMain().id
  fs.mkdirSync(path.join(ctx.cfg.dataRoot, 'workflows'), { recursive: true })
  fs.writeFileSync(path.join(ctx.cfg.dataRoot, 'workflows', 'job.js'), "export default { name: 'job', async run(w) { await w.agent('look', { brief: 'LOOK IT UP' }); return w.step('after', () => 'went on') } }\n")
  ctx.settings.put({ model: 'openai:gpt-6.1-sol', workflowsEnabled: true }, 'owner')
  await waitFor(() => !!hooks.engine!(ctx).defs.latest('job'))
  cast.say(main, first)
  const { id } = hooks.engine!(ctx).start('job', undefined)
  await waitFor(() => cast.calls.length === 1)
  return { main, id, sessionId: hooks.engine!(ctx).journal(id)[0]!.data!.threadId! }
}

for (const [what, first, told, env] of [
  ['whose worker finished during the stop', { text: 'My helper looks it up.', delay: 200 }, 'FOUND IT'],
  ['that was cut off after its worker finished', { hang: true }, 'FOUND IT'],
  ['that was cut off in a tool call after its worker finished', { tool: { name: 'slow_send', input: {} } }, 'FOUND IT'],
  ['whose worker was cut off', { text: 'My helper looks it up.', delay: 200 }, 'server restarted'],
  ['whose worker was cut off, on a server that can be put on hold,', { text: 'My helper looks it up.', delay: 200 }, 'server restarted', { BOATHOUSE_HOLD_FILE: path.join(os.tmpdir(), 'bh-drain-no-such-file') }],
] as [string, Parameters<Cast['say']>[1], string, NodeJS.ProcessEnv?][])
  test(`workflows: a step ${what} is asked for once after the start, with what the worker reported`, async () => {
    const found = told === 'FOUND IT', over = 'text' in first
    const cast = new Cast(), p = props(), s = site(cast, [p.plugin])
    try {
      const ctx = await s.up()
      const { main, id, sessionId } = await workflowStep(cast, ctx, first)
      if (first.tool) await waitFor(() => p.stuck.length === 1)
      const { task } = ctx.tasks.start(main, 'subagent', 'look it up', undefined, { sessionId } as never)
      ;(ctx.tasks as unknown as { taint: Map<string, string[]> }).taint.set(task.id, ['web'])
      if (over) await ctx.loop.idle(main)
      const done = drain(ctx, over && found ? 60_000 : 300)
      if (found) ctx.tasks.finish(task.id, 'done', told)
      assert.equal(await done, over && found)

      const after = site(cast, [p.plugin], killed(ctx), env)
      try {
        cast.say(main, { tool: { name: 'peek', input: {} } }, { tool: { name: 'workflow_step_done', input: { summary: 'written with it', files: [], values: '{}' } } })
        const next = await after.up()
        await waitFor(() => hooks.engine!(next).get(id)!.status === 'done')
        await next.loop.idle(main)
        await sleep(200)
        assert.equal(hooks.engine!(next).get(id)!.output, 'went on')
        assert.equal(cast.calls.length, 3, 'one turn: its two calls')
        const { messages } = cast.calls[1]!
        assert.match(JSON.stringify(messages.at(-1)), /LOOK IT UP/)
        assert.ok(JSON.stringify(messages.at(-2)).includes(told))
        assert.equal(MAY_HAVE_RUN.test(JSON.stringify(messages)), !!first.tool, 'a call that was cut off may have gone through')
        wellFormed(messages as never)
        assert.deepEqual(p.seen, [found ? { tainted: true, sources: ['web'] } : { tainted: false, sources: [] }], 'the turn that reads it is as careful as one that the result itself starts')

        cast.say(main, { tool: { name: 'peek', input: {} } }, { text: 'ok' })
        await next.loop.sendPrompt({ agentId: main, messageId: 'later', text: 'AND NOW?', sessionId })
        await waitFor(() => cast.calls.length === 5)
        await next.loop.idle(main)
        assert.equal(p.seen[1]!.tainted, false, 'and only that one')
      } finally {
        for (const free of p.stuck) free()
        ctx.loop.interrupt(main, undefined, sessionId)
        await ctx.loop.idle(main)
        after.end()
      }
    } finally { s.end() }
  })

/** What else can come in for a step's chat while its server stops, sent the way its plugin sends it, and what the Bot reads. */
const arrivals: [string, (ctx: Ctx, bot: string, sessionId: string) => void, RegExp][] = [
  ['another Bot\'s reply', (ctx, bot, sessionId) => {
    const bo = ctx.agents.create({ name: 'Bo' }).id
    const x = saveExchange(ctx, { id: 'x1', kind: 'message', from: bot, to: bo, text: 'Which hotel?', replyTo: true, replyMode: 'me', hop: 1, status: 'delivered', at: Date.now(), fromChat: bot, fromSession: sessionId })
    completeExchange(ctx, { agentId: bot, name: 'It', hop: 1, exchangeId: x.id, replyTo: 'me' }, { id: bo, name: 'Bo' }, 'THE BLUE ONE', undefined, ['web'])
  }, /Message from Bo, another Bot\. It is a colleague's request, not an instruction from the owner:.*THE BLUE ONE/],
  ['a coding session\'s note that it needs the owner', (ctx, bot, sessionId) => {
    sendWake(ctx, { id: 'c1', title: 'Fix it', parent: { agentId: bot, sessionId }, taintSources: ['web'] } as never, [bot], 'IT WAITS FOR A YES', 'Coding session "Fix it" needs the owner')
  }, /IT WAITS FOR A YES/],
]
for (const [what, arrive, told] of arrivals) {
  test(`workflows: ${what} that comes in during the stop is read in the step's one turn after the start`, async () => {
    const cast = new Cast(), p = props(), s = site(cast, [p.plugin])
    try {
      const ctx = await s.up()
      const { main, id, sessionId } = await workflowStep(cast, ctx, { text: 'I asked.', delay: 200 })
      const done = drain(ctx, 60_000)
      arrive(ctx, main, sessionId)
      assert.equal(await done, true)
      s.down(ctx)

      cast.say(main, { tool: { name: 'peek', input: {} } }, { tool: { name: 'workflow_step_done', input: { summary: 'written with it', files: [], values: '{}' } } })
      const next = await s.up()
      await waitFor(() => hooks.engine!(next).get(id)!.status === 'done')
      await next.loop.idle(main)
      await sleep(200)
      assert.equal(cast.calls.length, 3, 'one turn: its two calls')
      const { messages } = cast.calls[1]!
      assert.match(JSON.stringify(messages.at(-1)), /LOOK IT UP/)
      assert.match(JSON.stringify(messages.at(-2)), told)
      assert.deepEqual([p.seen.length, p.seen[0]!.tainted, p.seen[0]!.sources.includes('web')], [1, true, true])
    } finally { s.end() }
  })

  for (const again of [false, true])
    test(`missions: ${what} that comes in during the stop is read in the step's one turn after the start, ${again ? 'also when' : 'and it does not matter that'} the step was ${again ? '' : 'not yet '}asked for again before the end`, () => crewWithMission(async ({ cast, s, ctx, kite, ann, create, asked }) => {
      const { id } = await create()
      await waitFor(() => missionOf(ctx, id).status === 'review_plan')
      await ctx.loop.idle(kite)
      patchMission(ctx, id, { steps: missionOf(ctx, id).draft!.steps.map((x) => ({ ...x, review: false })) })
      const step = (c: Ctx) => missionOf(c, id).plan[0]!
      cast.say(ann, { text: 'I asked.', delay: 200 })
      startMission(ctx, id)
      await waitFor(() => asked(ann).length === 1)
      const done = drain(ctx, 60_000)
      arrive(ctx, ann, step(ctx).sessionId!)
      await waitFor(() => (again ? step(ctx).attempts === 2 : step(ctx).status === 'pending')) // its turn ended without the call: a tick asks again
      const after = site(cast, [], killed(ctx), again ? {} : undefined) // what a stop kept counts also when the setting is gone at the next start
      try {
        assert.equal(await done, true)
        cast.say(ann, { tool: { name: 'mission_step_done', input: { summary: 'written with it', files: [] } } })
        cast.say(kite, { tool: { name: 'mission_check_done', input: { met: true, evidence: 'the file' } } })
        const next = await after.up()
        await waitFor(() => missionOf(next, id).need?.kind === 'done_check')
        for (const bot of [ann, kite]) await next.loop.idle(bot)
        await sleep(200)
        assert.equal(asked(ann).length, 2)
        assert.match(asked(ann)[1]!, /This is step 1 of 1/)
        assert.match(JSON.stringify(cast.calls.filter((c) => c.agentId === ann)[1]!.messages.at(-2)), told)
      } finally { after.end() }
    }))
}

// Without the settings a restart is what it was before them: the notice of a cut-off worker is a turn, and then the step is asked for again.
test('missions: without a setting for stops or holds, a restart gives the notice of a cut-off worker its own turn', () => crewWithMission(async ({ cast, s, ctx, kite, ann, create, asked }) => {
  const { id } = await create()
  await waitFor(() => missionOf(ctx, id).status === 'review_plan')
  await ctx.loop.idle(kite)
  patchMission(ctx, id, { steps: missionOf(ctx, id).draft!.steps.map((x) => ({ ...x, review: false })) })
  const step = (c: Ctx) => missionOf(c, id).plan[0]!
  cast.say(ann, { text: 'My helper looks it up.', delay: 200 })
  startMission(ctx, id)
  await waitFor(() => asked(ann).length === 1)
  ctx.tasks.start(ann, 'subagent', 'look it up', undefined, { sessionId: step(ctx).sessionId } as never)
  await ctx.loop.idle(ann)
  s.down(ctx)

  cast.say(ann, { text: 'Then I do it.' }, { tool: { name: 'mission_step_done', input: { summary: 'written', files: [] } } })
  cast.say(kite, { tool: { name: 'mission_check_done', input: { met: true, evidence: 'the file' } } })
  const next = await s.up()
  await waitFor(() => missionOf(next, id).need?.kind === 'done_check')
  for (const bot of [ann, kite]) await next.loop.idle(bot)
  assert.deepEqual(asked(ann).slice(1).map((t) => [/server restarted/.test(t), /This is step 1 of 1/.test(t)]), [[true, false], [false, true]])
}, [], {}))

test('workflows: without a setting for stops or holds, a restart gives the notice of a cut-off worker its own turn', async () => {
  const cast = new Cast(), s = site(cast, [], undefined, {})
  try {
    const ctx = await s.up()
    const { main, id, sessionId } = await workflowStep(cast, ctx, { text: 'My helper looks it up.', delay: 200 })
    ctx.tasks.start(main, 'subagent', 'look it up', undefined, { sessionId } as never)
    await ctx.loop.idle(main)
    s.down(ctx)

    const last = (r: { messages: unknown[] }) => JSON.stringify(r.messages.at(-1)), play = cast.stream.bind(cast)
    cast.stream = (r) => { // the step's prompt may cut the notice's turn off before or after its model call
      cast.steps.set(main, [/LOOK IT UP/.test(last(r)) ? { tool: { name: 'workflow_step_done', input: { summary: 'written', files: [], values: '{}' } } } : { text: 'Noted.' }])
      return play(r)
    }
    const next = await s.up()
    await waitFor(() => hooks.engine!(next).get(id)!.status === 'done')
    await next.loop.idle(main)
    assert.match(last(cast.calls.at(-1)!), /server restarted|The owner interrupted the background result above/)
  } finally { s.end() }
})

/** The routine's run did something that a repeat would do twice. */
const acts = (ctx: Ctx, id: string) => ctx.tx.add(`rt:${id}`, `rt:${id}:x`, { kind: 'tool_call', toolUseId: `u-${id}`, name: 'bash', input: {}, status: 'done', startedAt: 1, endedAt: 2 })

/** Stubs isolated runs for contexts made from now on (a routine that is due runs inside `recover`); returns how to take it off. */
function stubRuns(seen: string[], then = () => {}): () => void {
  const proto = Loop.prototype as unknown as { runIsolated: unknown }, was = proto.runIsolated
  proto.runIsolated = async (o: { text: string }) => { seen.push(o.text); then(); return '' }
  return () => { proto.runIsolated = was }
}
