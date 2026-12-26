import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, done, init, installFake, newRec, say, setup, toolResult, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { ownerSend, queuedCount, recoverSessions, resume, sendHeldNow, startSession, steer, stop, withdrawQueued } from './runner.js'
import { env as clock, events, sessions, type Rec } from './store.js'

/** Owner messages typed with Enter while a turn runs (priority `next`): handed to the CLI's own queue at once, taken into the same turn at its next tool result (or run as the next turn), echoed back so the tab's queued bubble clears, never lost. */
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
t("an owner 'next' message goes straight to the CLI's queue (priority next, own uuid), is echoed when the tool result carries it, and is not held or replayed", [[
  init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g1.a.promise }, toolResult('t1', 'ok'),
  say('answered both'), { wait: g1.b.promise }, done({ turns: 1 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  const before = pending(x, 0).length
  await steer(x.ctx, id, 'also add a comment line', 'next')
  await waitFor(() => pending(x, 0).length === before + 1) // no wait for the tool, no server hold
  const m = pending(x, 0)[before]!
  assert.equal(m.message.content, 'also add a comment line')
  assert.equal(m.priority, 'next', 'the CLI attaches it to the running turn: no abort')
  assert.ok(m.uuid, 'its echo is matched by this id')
  assert.equal(x.get(id).held, undefined, 'not held server-side')
  assert.equal(queuedCount(x.ctx, id), 1, 'still shown as queued until the CLI takes it')
  assert.deepEqual(x.queueEvents(id), [])
  assert.ok(events(x.ctx, id, 0, 1000).some((e) => e.kind === 'note' && e.text === 'Owner (queued): also add a comment line'))
  g1.a.open() // the tool answers: the CLI puts the message in the same round and echoes it back
  await waitFor(() => x.queueEvents(id).length === 1)
  assert.deepEqual(x.queueEvents(id), [{ state: 'sent', count: 1 }])
  assert.equal(queuedCount(x.ctx, id), 0)
  g1.b.open()
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(pending(x, 0).length, before + 1, 'delivered once: nothing replays at the turn end')
  assert.deepEqual(x.queueEvents(id), [{ state: 'sent', count: 1 }])
})

const g2 = { a: new Gate(), b: new Gate() }
t("a subagent's own tool result does not carry the message; the Agent call's answer does", [[
  init(), toolUse('a1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p' }), { wait: g2.a.promise },
  inSub(toolUse('s1', 'Bash', { command: 'ls' }), 'a1'), inSub(toolResult('s1', 'files'), 'a1'),
  { wait: g2.b.promise }, toolResult('a1', 'report'), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Delegating')
  await steer(x.ctx, id, 'between steps', 'next')
  g2.a.open()
  await waitFor(() => events(x.ctx, id).some((e) => e.kind === 'tool_result' && e.toolUseId === 's1'))
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(x.queueEvents(id), [], "the subagent's result is not the main thread's round")
  assert.equal(queuedCount(x.ctx, id), 1)
  g2.b.open()
  await waitFor(() => x.queueEvents(id).length === 1)
  assert.equal(queuedCount(x.ctx, id), 0)
})

const g3 = new Gate()
t('a turn that ends with the message still queued (no tool result to carry it): the session stays running, the CLI answers it as the next turn, no premature idle or finished report', [[
  init(), say('thinking'), { wait: g3.promise }, done({ turns: 1 }), say('answer to the queued message'), done({ turns: 2 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Thinking')
  await steer(x.ctx, id, 'after this', 'next')
  const states: string[] = []
  const iv = setInterval(() => states.push(x.get(id).state), 2)
  g3.open()
  await waitFor(() => x.queueEvents(id).length === 1)
  await waitFor(() => x.get(id).state === 'idle')
  clearInterval(iv)
  assert.equal(x.queueEvents(id)[0]!.state, 'sent')
  assert.ok(!states.includes('idle') || states.indexOf('idle') > states.length - 3, 'it did not go idle between the turn and the next one')
  assert.equal(pending(x, 0).filter((m) => m.priority === 'next').length, 1)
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
t("Send now with owner messages in the CLI's queue aborts the step (interrupt) and the CLI runs the queue, in order, as the next turn", [[init(), toolUse('t1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p' }), { wait: g5.promise }, done({ subtype: 'error_during_execution', turns: 0 }), say('answered one and two'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Delegating')
  await steer(x.ctx, id, 'one', 'next')
  await steer(x.ctx, id, 'two', 'next')
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(queuedCount(x.ctx, id), 2)
  assert.deepEqual(await sendHeldNow(x.ctx, id), { sent: true })
  assert.equal(x.fakes[0]!.interrupts, 1, 'the in-flight step is cut')
  assert.deepEqual(pending(x, 0).map((m) => m.priority).slice(1), ['next', 'next'], 'nothing new was pushed: the CLI already holds both')
  g5.open() // the CLI's abort result, then it runs its queue
  await waitFor(() => x.queueEvents(id).length === 2)
  assert.equal(queuedCount(x.ctx, id), 0)
  await waitFor(() => x.get(id).state === 'idle')
  assert.deepEqual(await sendHeldNow(x.ctx, id), { sent: false }, 'nothing left to send')
})

const g5b = new Gate()
t("Cmd+Enter with text while earlier words are in the CLI's queue: the text joins the queue after them and the step is cut, so the order sent holds", [[init(), toolUse('t1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p' }), { wait: g5b.promise }, done({ subtype: 'error_during_execution', turns: 0 }), say('ok'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Delegating')
  await steer(x.ctx, id, 'first', 'next')
  await steer(x.ctx, id, 'second', 'now')
  assert.equal(x.fakes[0]!.interrupts, 1)
  assert.deepEqual(pending(x, 0).slice(1).map((m) => [m.message.content, m.priority]), [['first', 'next'], ['second', 'next']])
  assert.ok(events(x.ctx, id, 0, 1000).some((e) => e.kind === 'note' && e.text === 'Owner: second'), 'the typed one is a plain row, not queued')
  g5b.open()
  await waitFor(() => x.get(id).state === 'idle')
  assert.deepEqual(x.queueEvents(id), [{ state: 'sent', count: 1 }], "only the first one's bubble was queued")
})

const g5c = new Gate()
t("Cmd+Enter with text and nothing queued keeps the priority-now steer", [[init(), toolUse('t1', 'Bash', { command: 'x' }), { wait: g5c.promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running x')
  await steer(x.ctx, id, 'now please', 'now')
  assert.equal(pending(x, 0).at(-1)!.priority, 'now')
  assert.equal(x.fakes[0]!.interrupts, 0)
})

const g6 = new Gate()
t('words typed before the CLI is up are held with the record (saved across a restart) and go out after the resume', [[{ wait: g6.promise }, init(), say('x'), { wait: new Gate().promise }], [init(), say('back'), done(), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await steer(x.ctx, id, 'kept across the restart', 'next') // the engine has not sent its init: nothing can take it
  const saved = JSON.parse(JSON.stringify(x.get(id))) as Rec
  assert.equal(saved.held?.[0]?.text, 'kept across the restart', 'it is in the stored record, not only in memory')
  const first = x.fakes[0]!
  recoverSessions(x.ctx) // boot: the live flag is still set on the stored record
  assert.ok(!events(x.ctx, id).some((e) => e.kind === 'note' && /queued message is kept/.test(e.text)), 'a restart is not chat')
  assert.ok(x.ctx.audit.list({ kinds: ['claude_code_status'], limit: 50 }).some((a) => /1 queued message is kept, paused until you resume/.test(JSON.stringify(a))))
  assert.equal(x.get(id).held?.length, 1)
  first.close()
  await stop(x.ctx, id) // the old in-memory session is gone (the test's stand-in for the dead process)
  sessions(x.ctx).put({ ...saved, live: false, state: 'idle', held: [{ text: 'kept across the restart', from: 'owner' }] }) // the record boot found
  await resume(x.ctx, id, 'Continue.', undefined, undefined, { from: 'owner' })
  await waitFor(() => pending(x, 1).some((m) => m.message.content === 'kept across the restart'))
  assert.equal(x.get(id).held, undefined)
  assert.deepEqual(x.queueEvents(id).slice(-1), [{ state: 'sent', count: 1 }])
})

t("a session that ends with owner messages still in the CLI's queue marks them not delivered (send again); the owner's own Stop says so too", [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: new Gate().promise }], [init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: new Gate().promise }]], async (x) => {
  const a = await x.start({ origin: 'user' })
  await waitFor(() => x.get(a).step === 'Running sleep 9')
  await steer(x.ctx, a, 'lost one', 'next')
  await stop(x.ctx, a) // not the owner's Stop: a relay, a discard, the plugin going off
  assert.deepEqual(x.queueEvents(a), [{ state: 'dropped', count: 1 }])
  const b = await x.start({ origin: 'user' })
  await waitFor(() => x.get(b).step === 'Running sleep 9')
  await steer(x.ctx, b, 'lost two', 'next')
  await stop(x.ctx, b, true) // the owner pressed Stop
  assert.deepEqual(x.queueEvents(b), [{ state: 'dropped', count: 1, stopped: true }])
})

const g7 = new Gate()
t("a crash with owner messages in the CLI's queue marks them not delivered: the queue died with the process", [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g7.promise }, { end: true }], [init(), { end: true }], [init(), { end: true }], [init(), { end: true }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  await steer(x.ctx, id, 'will not arrive', 'next')
  g7.open()
  await waitFor(() => x.get(id).state === 'failed')
  assert.deepEqual(x.queueEvents(id), [{ state: 'dropped', count: 1 }])
})

const g8 = new Gate()
t('a goal queued behind a turn is held with its id, shows no queued bubble (the Goal set note is its one marker), and is delivered once at the turn end', [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g8.promise }, toolResult('t1', 'ok'), say('done'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  await steer(x.ctx, id, '/goal ship it', 'next', undefined, undefined, { from: 'owner' }, { blocks: [], tail: '', refs: [], goal: { id: 'g1', text: 'ship it' } })
  assert.ok(!events(x.ctx, id).some((e) => e.kind === 'note' && /\/goal ship it/.test(e.text)), 'no bubble for the /goal message')
  assert.equal(queuedCount(x.ctx, id), 0, 'not counted as a queued message')
  g8.open()
  await waitFor(() => pending(x, 0).some((m) => m.message.content === '/goal ship it'))
  assert.equal(pending(x, 0).filter((m) => m.message.content === '/goal ship it').length, 1)
  assert.deepEqual(x.queueEvents(id), [])
})

t('a message sent to a live session between turns goes in at once: its note is not "(queued)", so the tab never mutes it', [[init(), say('first answer'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).state === 'idle')
  await steer(x.ctx, id, 'now do the second thing', 'next', undefined, undefined, { from: 'owner' }) // the tab's Enter (steer=false) sends 'next'
  assert.equal(queuedCount(x.ctx, id), 0, 'nothing is held')
  assert.equal(events(x.ctx, id, 0, 1000).some((e) => e.kind === 'note' && /\(queued\)/.test(e.text)), false, 'a delivered message is never logged as held')
  assert.ok(events(x.ctx, id, 0, 1000).some((e) => e.kind === 'note' && e.text === 'Owner: now do the second thing'))
})

const g9 = { a: new Gate(), b: new Gate() }
t('Edit/Remove a queued message withdraws it from the CLI queue (cancel_async_message); once the CLI took it the edit is refused as already sent', [[
  init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g9.a.promise }, toolResult('t1', 'ok'),
  say('answered'), { wait: g9.b.promise }, done({ turns: 1 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  await steer(x.ctx, id, 'first', 'next')
  await steer(x.ctx, id, 'second', 'next')
  const seqOf = (text: string) => events(x.ctx, id, 0, 1000).find((e) => e.kind === 'note' && e.text === `Owner (queued): ${text}`)!.seq
  assert.equal(queuedCount(x.ctx, id), 2)
  assert.deepEqual(await withdrawQueued(x.ctx, id, seqOf('second')), { text: 'second' }) // the CLI still held it
  assert.equal(queuedCount(x.ctx, id), 1)
  assert.ok(events(x.ctx, id, 0, 1000).some((e) => e.kind === 'queue' && e.state === 'withdrawn' && e.of === seqOf('second')))
  g9.a.open() // the tool answers: the CLI takes 'first' only; 'second' never reaches it
  await waitFor(() => x.queueEvents(id).some((e) => e.state === 'sent'))
  assert.equal(queuedCount(x.ctx, id), 0)
  await assert.rejects(withdrawQueued(x.ctx, id, seqOf('first')), /Already sent/) // the race: the edit arrives after delivery
  await assert.rejects(withdrawQueued(x.ctx, id, seqOf('second')), /Already sent/) // and a second withdraw finds nothing
  g9.b.open()
  await waitFor(() => x.get(id).state === 'idle')
})

const gq = { a: new Gate(), b: new Gate() }
t("the owner's Queue follow-up is held by the server past the step boundary, and goes when the turn ends", [[
  init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gq.a.promise }, toolResult('t1', 'ok'), say('first part'), { wait: gq.b.promise }, done({ turns: 1 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  const before = pending(x, 0).length
  assert.deepEqual(await ownerSend(x.ctx, id, 'after this turn', false, undefined, true), { queued: true })
  // Taken back, it says all that is needed to send it again as it was: its files, and that it waits for the turn's end.
  const refs = [{ id: 'f1', name: 'note.txt', kind: 'text' as const, mime: 'text/plain', size: 5 }]
  await ownerSend(x.ctx, id, 'read this file', false, { blocks: [], tail: '', refs }, true)
  const at = events(x.ctx, id, 0, 1000).find((e) => e.kind === 'note' && e.text.endsWith('read this file'))!.seq
  assert.deepEqual(await withdrawQueued(x.ctx, id, at), { text: 'read this file', hold: true, attachments: refs })
  gq.a.open()
  await waitFor(() => events(x.ctx, id, 0, 1000).some((e) => e.kind === 'text'))
  assert.equal(pending(x, 0).length, before, 'neither the CLI queue nor the step boundary took it')
  assert.equal(queuedCount(x.ctx, id), 1)
  gq.b.open()
  await waitFor(() => pending(x, 0).length === before + 1)
  assert.match(String(pending(x, 0)[before]!.message.content), /after this turn/)
  assert.equal(queuedCount(x.ctx, id), 0)
})
