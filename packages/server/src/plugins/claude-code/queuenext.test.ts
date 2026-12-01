import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, done, init, installFake, newRec, say, setup, toolResult, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { queuedCount, recoverSessions, resume, sendHeldNow, startSession, steer, stop } from './runner.js'
import { env as clock, events, sessions, type Rec } from './store.js'

/** Held owner messages (priority `next`): delivered at the next main-thread step boundary, once, never lost. */
interface H { ctx: Ctx; agentId: string; fakes: ReturnType<typeof installFake>['fakes']; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec; queueEvents(id: string): { state: string; count: number; stopped?: true }[] }
function t(name: string, scripts: Step[][], fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root)
    const fake = installFake(scripts)
    const origLevel = mem.level, origNow = clock.now
    mem.level = () => 50
    clock.now = () => 1_000_000
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({
        ctx, agentId, fakes: fake.fakes,
        start: async (over = {}) => { const r = newRec(agentId, root, { origin: 'user', ...over }); await startSession(ctx, r); return r.id },
        get: (id) => sessions(ctx).get(id)!,
        queueEvents: (id) => events(ctx, id, 0, 1000).flatMap((e) => (e.kind === 'queue' ? [{ state: e.state, count: e.count, ...(e.stopped ? { stopped: true as const } : {}) }] : [])),
      })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore()
      mem.level = origLevel
      clock.now = origNow
      cleanup()
    }
  })
}
const inSub = (m: SDKMessage, parent: string): SDKMessage => ({ ...m, parent_tool_use_id: parent }) as unknown as SDKMessage // an event from inside a subagent
const pending = (x: H, k: number) => x.fakes[k]!.pushed
const bot = (x: H) => ({ from: 'bot' as const, botId: x.agentId })

const g1 = { a: new Gate(), b: new Gate() }
t('a held owner message goes in when the last main-thread tool call answers, as a priority-now user message, and never again at the turn end', [[
  init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g1.a.promise }, toolResult('t1', 'ok'),
  { wait: g1.b.promise }, done({ turns: 1 }) /* the CLI's abort of the step our message cut */, say('answered'), done({ turns: 2 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  const before = pending(x, 0).length
  await steer(x.ctx, id, 'also add a comment line', 'next')
  assert.equal(queuedCount(x.ctx, id), 1)
  assert.equal(pending(x, 0).length, before, 'held while the tool runs')
  assert.equal(x.get(id).held?.[0]?.text, 'also add a comment line', 'saved with the record')
  g1.a.open() // the tool answers: nothing but the model is in flight
  await waitFor(() => pending(x, 0).length === before + 1)
  const m = pending(x, 0)[before]!
  assert.equal(m.message.content, 'also add a comment line')
  assert.equal(m.priority, 'now', 'a real user message that cuts only the model step, not a queued command')
  assert.equal(queuedCount(x.ctx, id), 0)
  assert.equal(x.get(id).held, undefined)
  assert.deepEqual(x.queueEvents(id), [{ state: 'sent', count: 1 }], 'the server says it was delivered')
  g1.b.open() // abort result, the answer, then the turn ends
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(pending(x, 0).length, before + 1, 'delivered once: nothing replays at the turn end')
  assert.deepEqual(x.queueEvents(id), [{ state: 'sent', count: 1 }])
})

const g2 = { a: new Gate(), b: new Gate(), c: new Gate() }
t('events from inside a subagent are not a boundary; the Agent call answering is', [[
  init(), toolUse('a1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p' }), { wait: g2.a.promise },
  inSub(toolUse('s1', 'Bash', { command: 'ls' }), 'a1'), inSub(toolResult('s1', 'files'), 'a1'),
  { wait: g2.b.promise }, toolResult('a1', 'report'), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Delegating')
  const before = pending(x, 0).length
  await steer(x.ctx, id, 'between steps', 'next')
  g2.a.open()
  await waitFor(() => events(x.ctx, id).some((e) => e.kind === 'tool_result' && e.toolUseId === 's1'))
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(pending(x, 0).length, before, "the subagent's own tool result is not a main-thread boundary")
  assert.equal(queuedCount(x.ctx, id), 1)
  g2.b.open()
  await waitFor(() => pending(x, 0).length === before + 1)
  assert.equal(pending(x, 0)[before]!.message.content, 'between steps')
})

const g3 = { a: new Gate(), b: new Gate() }
t('with two main-thread calls in flight the message waits for the second answer', [[
  init(), toolUse('t1', 'Bash', { command: 'a' }), toolUse('t2', 'Bash', { command: 'b' }), { wait: g3.a.promise }, toolResult('t1', 'one'),
  { wait: g3.b.promise }, toolResult('t2', 'two'), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running b')
  const before = pending(x, 0).length
  await steer(x.ctx, id, 'after both', 'next')
  g3.a.open()
  await waitFor(() => events(x.ctx, id).some((e) => e.kind === 'tool_result' && e.toolUseId === 't1'))
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(pending(x, 0).length, before)
  g3.b.open()
  await waitFor(() => pending(x, 0).length === before + 1)
})

const g4 = { a: new Gate(), b: new Gate() }
t("a Bot's held message keeps today's behaviour: it waits for the turn end, and the owner's piece goes alone at the boundary", [[
  init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g4.a.promise }, toolResult('t1', 'ok'),
  { wait: g4.b.promise }, done({ turns: 1 }), say('x'), done({ turns: 2 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  const before = pending(x, 0).length
  await steer(x.ctx, id, 'from the bot', 'next', undefined, undefined, bot(x))
  await steer(x.ctx, id, 'from the owner', 'next')
  g4.a.open()
  await waitFor(() => pending(x, 0).length === before + 1)
  assert.equal(pending(x, 0)[before]!.message.content, 'from the owner', 'no sender label, the Bot piece did not ride along')
  assert.equal(x.get(id).held?.length, 1)
  assert.equal(x.get(id).held![0]!.from, 'bot')
  g4.b.open()
  await waitFor(() => pending(x, 0).length === before + 2)
  assert.match(String(pending(x, 0)[before + 1]!.message.content), /^\[Bot [^\]]*\] from the bot$/, 'the turn end sends it, with its sender')
  assert.equal(pending(x, 0)[before + 1]!.priority, undefined)
})

const g5 = new Gate()
t('Send now delivers the held owner messages as a steer while one long call is still running', [[init(), toolUse('t1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p' }), { wait: g5.promise }, { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Delegating')
  const before = pending(x, 0).length
  await steer(x.ctx, id, 'one', 'next')
  await steer(x.ctx, id, 'two', 'next')
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(pending(x, 0).length, before, 'a single long call: nothing reaches the model by itself')
  assert.deepEqual(sendHeldNow(x.ctx, id), { sent: true })
  await waitFor(() => pending(x, 0).length === before + 1)
  const m = pending(x, 0)[before]!
  assert.equal(m.message.content, 'one\n\ntwo', 'one joined message')
  assert.equal(m.priority, 'now')
  assert.equal(queuedCount(x.ctx, id), 0)
  assert.deepEqual(x.queueEvents(id), [{ state: 'sent', count: 2 }])
  assert.deepEqual(sendHeldNow(x.ctx, id), { sent: false }, 'nothing left to send')
})

const g6 = new Gate()
t('a server restart keeps held messages on the record and says so; they go out after the resume', [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g6.promise }], [init(), say('back'), done(), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  await steer(x.ctx, id, 'kept across the restart', 'next')
  const saved = JSON.parse(JSON.stringify(x.get(id))) as Rec
  assert.equal(saved.held?.[0]?.text, 'kept across the restart', 'it is in the stored record, not only in memory')
  const first = x.fakes[0]!
  recoverSessions(x.ctx) // boot: the live flag is still set on the stored record
  assert.ok(events(x.ctx, id).some((e) => e.kind === 'note' && /1 queued message is kept and goes in when the session resumes/.test(e.text)))
  assert.equal(x.get(id).held?.length, 1)
  first.close()
  await stop(x.ctx, id) // the old in-memory session is gone (the test's stand-in for the dead process)
  sessions(x.ctx).put({ ...saved, live: false, state: 'idle', held: [{ text: 'kept across the restart', from: 'owner' }] }) // the record boot found
  await resume(x.ctx, id, 'Continue.', undefined, undefined, { from: 'owner' })
  await waitFor(() => pending(x, 1).some((m) => m.message.content === 'kept across the restart'))
  assert.equal(x.get(id).held, undefined)
  assert.deepEqual(x.queueEvents(id).slice(-1), [{ state: 'sent', count: 1 }])
})

t('a session that ends with owner messages still held marks them not delivered (send again); the owner\'s own Stop keeps today\'s rule', [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: new Gate().promise }], [init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: new Gate().promise }]], async (x) => {
  const a = await x.start({ origin: 'user' })
  await waitFor(() => x.get(a).step === 'Running sleep 9')
  await steer(x.ctx, a, 'lost one', 'next')
  await stop(x.ctx, a) // not the owner's Stop: a relay, a discard, the plugin going off
  assert.deepEqual(x.queueEvents(a), [{ state: 'dropped', count: 1 }])
  assert.ok(events(x.ctx, a).some((e) => e.kind === 'note' && /1 queued message not delivered/.test(e.text)))
  assert.equal(x.get(a).held, undefined)
  const b = await x.start({ origin: 'user' })
  await waitFor(() => x.get(b).step === 'Running sleep 9')
  await steer(x.ctx, b, 'lost two', 'next')
  await stop(x.ctx, b, true) // the owner pressed Stop
  assert.deepEqual(x.queueEvents(b), [{ state: 'dropped', count: 1, stopped: true }])
  assert.ok(events(x.ctx, b).some((e) => e.kind === 'note' && /1 queued message not delivered/.test(e.text)))
})

const g7 = new Gate()
t('a session that fails with held messages surfaces them instead of dropping them silently', [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g7.promise }, { end: true }], [init(), { end: true }], [init(), { end: true }], [init(), { end: true }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  await steer(x.ctx, id, 'will not arrive', 'next')
  g7.open() // the process dies; each restart keeps the held message with the record, the last failure ends it
  await waitFor(() => x.get(id).state === 'failed')
  assert.deepEqual(x.queueEvents(id), [{ state: 'dropped', count: 1 }])
  assert.ok(events(x.ctx, id).some((e) => e.kind === 'note' && /1 queued message not delivered/.test(e.text)))
})

const g8 = new Gate()
t('a goal queued behind a turn is delivered with a queue event of its own, so the tab clears that bubble', [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g8.promise }, toolResult('t1', 'ok'), say('done'), done({ turns: 1 })], [init(), say('goal set'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  await steer(x.ctx, id, '/goal ship it', 'next', undefined, undefined, { from: 'owner' }, { goal: { text: 'ship it' } } as never)
  assert.ok(events(x.ctx, id).some((e) => e.kind === 'note' && /^Owner \(queued\): \/goal ship it/.test(e.text)), 'the tab shows it as a held owner row')
  assert.deepEqual(x.queueEvents(id), [])
  g8.open()
  await waitFor(() => x.queueEvents(id).length > 0)
  assert.deepEqual(x.queueEvents(id), [{ state: 'sent', count: 1 }])
})

t('a message sent to a live session between turns goes in at once: its note is not "(queued)", so the tab never mutes it', [[init(), say('first answer'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).state === 'idle')
  await steer(x.ctx, id, 'now do the second thing', 'next', undefined, undefined, { from: 'owner' }) // the tab's Enter (steer=false) sends 'next'
  assert.equal(queuedCount(x.ctx, id), 0, 'nothing is held')
  assert.equal(events(x.ctx, id, 0, 1000).some((e) => e.kind === 'note' && /\(queued\)/.test(e.text)), false, 'a delivered message is never logged as held')
  assert.ok(events(x.ctx, id, 0, 1000).some((e) => e.kind === 'note' && e.text === 'Owner: now do the second thing'))
})
