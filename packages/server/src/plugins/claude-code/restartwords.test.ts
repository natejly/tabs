import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { settings as recoverySettings } from '../recovery/mode.js'
import { Gate, done, init, installFake, newRec, say, setup, taskStarted, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { interrupt, liveRec, ownerSend, queuedCount, recoverAll, recoverQuick, resume, resumeNow, startSession, steer, stop, tick, timing } from './runner.js'
import { env as clock, events, sessions, type Rec } from './store.js'
import { keepStarting, startingOf } from './unsent.js'

/** A server restart: no word lost, no work done twice, and the worker and the owner are both told what was cut. */
interface H { ctx: Ctx; root: string; agentId: string; fakes: ReturnType<typeof installFake>['fakes']; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec }
function t(name: string, scripts: Step[][], fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root)
    const fake = installFake(scripts)
    const origLevel = mem.level, origNow = clock.now, saved = { ...timing }
    mem.level = () => 50
    timing.sealMs = -1
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({ ctx, root, agentId, fakes: fake.fakes, start: async (over = {}) => { const r = newRec(agentId, root, { origin: 'user', ...over }); await startSession(ctx, r); return r.id }, get: (id) => liveRec(ctx, id) ?? sessions(ctx).get(id)! })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = origLevel; clock.now = origNow; Object.assign(timing, saved)
      cleanup()
    }
  })
}
const hang = (): Step => ({ wait: new Gate().promise })
/** What the server finds at its next boot: the record as last saved, still marked live, its process gone. */
async function crash(x: H, id: string): Promise<void> {
  const saved = JSON.parse(JSON.stringify(sessions(x.ctx).get(id))) as Rec
  const evs = x.ctx.db.prepare('SELECT seq,data FROM claude_code_events WHERE session_id=?').all(id) as { seq: number; data: string }[]
  await stop(x.ctx, id)
  x.ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(id)
  for (const e of evs) x.ctx.db.prepare('INSERT INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)').run(id, e.seq, e.data)
  sessions(x.ctx).put(saved)
}
const texts = (x: H, i: number): string => (x.fakes[i]?.pushed ?? []).map((m) => String(m.message.content)).join('\n---\n')
const notes = (x: H, id: string): string[] => events(x.ctx, id, 0, 500).flatMap((e) => (e.kind === 'note' ? [e.text] : []))

t('words the engine never answered go out with the continuation, once', [[init(), say('ready'), done(), hang()], [init(), say('on it'), done(), hang()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  await ownerSend(x.ctx, id, 'ship the blue one', false)
  assert.deepEqual(sessions(x.ctx).get(id)!.unread?.map((m) => m.text), ['ship the blue one'], 'stored before the engine answers')
  await crash(x, id)
  await recoverAll(x.ctx)
  await waitFor(() => x.fakes.length === 2)
  const said = texts(x, 1)
  assert.match(said, /The server restarted\. Continue where you left off/)
  assert.equal(said.split('ship the blue one').length - 1, 1)
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(x.get(id).unread, undefined, 'answered')
  assert.equal(x.get(id).held, undefined)
  assert.equal(x.get(id).queuePaused, undefined)
})

t('an answered message is not sent again', [[init(), say('ready'), done(), hang()], [init(), hang()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(x.get(id).unread, undefined)
  sessions(x.ctx).put({ ...x.get(id), state: 'running' })
  await crash(x, id)
  await recoverAll(x.ctx)
  await waitFor(() => x.fakes.length === 2)
  assert.doesNotMatch(texts(x, 1), /on its way when that happened/)
})

t('Ask me: nothing starts by itself; the unanswered words wait in the paused queue and the transcript says so', [[init(), say('ready'), done(), hang()], [init(), say('ok'), done(), hang()]], async (x) => {
  recoverySettings(x.ctx).put({ id: 'main', autoResume: 'ask' })
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  await ownerSend(x.ctx, id, 'also run the tests', false)
  await crash(x, id)
  await recoverAll(x.ctx)
  assert.equal(x.fakes.length, 1, 'no turn')
  assert.equal(x.get(id).queuePaused, true)
  assert.equal(queuedCount(x.ctx, id), 1)
  assert.ok(notes(x, id).includes('Interrupted by a restart: Resume continues it'))
  assert.equal(events(x.ctx, id, 0, 500).flatMap((e) => (e.kind === 'status' ? [e.state] : [])).at(-1), 'idle', 'the last status is not "running"')
  await ownerSend(x.ctx, id, 'and lint', false)
  await waitFor(() => x.fakes.length === 2)
  assert.match(texts(x, 1), /also run the tests\n\nand lint/)
  assert.match(texts(x, 1), /last turn was cut short because the Tabs server restarted/, 'the owner\'s own message tells the worker what was cut')
})

t('messages sent while a session was still starting survive a restart', [[]], async (x) => {
  const r = newRec(x.agentId, x.root, { origin: 'user', state: 'queued', live: false })
  sessions(x.ctx).put(r)
  keepStarting(x.ctx, r.id, [{ text: 'use tabs, not spaces', from: 'owner', seq: 4 }])
  recoverQuick(x.ctx)
  assert.deepEqual(x.get(r.id).held?.map((m) => m.text), ['use tabs, not spaces'])
  assert.equal(x.get(r.id).queuePaused, true)
  assert.deepEqual(startingOf(x.ctx, r.id), [])
  recoverQuick(x.ctx)
  assert.equal(x.get(r.id).held?.length, 1, 'once')
})

t('the start of a session stores what is sent meanwhile, and clears it once it is queued', [[init(), hang()]], async (x) => {
  const r = newRec(x.agentId, x.root, { origin: 'user' })
  const p = startSession(x.ctx, r)
  await steer(x.ctx, r.id, 'early words')
  assert.deepEqual(startingOf(x.ctx, r.id).map((m) => m.text), ['early words'])
  await p
  assert.deepEqual(startingOf(x.ctx, r.id), [])
  assert.deepEqual(x.get(r.id).held?.map((m) => m.text), ['early words'])
})

t('the continuation names the cut call and the lost background work, and closes the call in the transcript', [[init(), toolUse('ag', 'Agent', { description: 'review it' }), ...taskStarted('task-9', 'ag', 'review <it> all'), toolUse('b1', 'Bash', { command: 'npm publish' }), { type: 'system', subtype: 'task_started', task_id: 'fg-1', tool_use_id: 'b1', description: 'npm publish', task_type: 'local_bash', is_backgrounded: false, session_id: 'sdk-1', uuid: 'f1' } as never, hang()], [init(), hang()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).tasks?.length === 2)
  await crash(x, id)
  await recoverAll(x.ctx)
  await waitFor(() => x.fakes.length === 2)
  const said = texts(x, 1)
  assert.doesNotMatch(said, /fg-1/, 'the call it waited for is named once, not again as background work')
  assert.match(said, /check that it did not take effect/)
  assert.match(said, /- Bash: npm publish/)
  assert.match(said, /- subagent: review it all \(id task-9\)/, 'and a tag in a description cannot close the note')
  const end = events(x.ctx, id, 0, 500).find((e) => e.kind === 'tool_result' && e.toolUseId === 'b1')
  assert.equal(end?.kind === 'tool_result' && end.tail, 'Cut off by a restart')
  assert.ok(notes(x, id).includes('Interrupted by a restart: continuing where it left off'))
  await waitFor(() => x.get(id).cutOff === undefined)
})

const idleWith = (kind: string): Partial<Rec> => ({ state: 'idle', live: true, sdkSessionId: 'sdk-1', tasks: [{ id: 'w1', description: 'long job', status: 'running', kind, at: 1 }] })
t('an idle session waiting on a subagent is woken and told it was stopped', [[init(), hang()]], async (x) => {
  const r = newRec(x.agentId, x.root, { origin: 'user', ...idleWith('local_agent') })
  sessions(x.ctx).put(r)
  await recoverAll(x.ctx)
  await waitFor(() => x.fakes.length === 1)
  assert.match(texts(x, 0), /background work you were waiting for was stopped/)
  assert.match(texts(x, 0), /subagent: long job/)
  assert.doesNotMatch(texts(x, 0), /last turn was cut short/)
  assert.ok(notes(x, r.id).includes('Background work stopped by a restart: 1 task'))
})
t('Ask me: that session is not woken, but hears it with its next message; a lone shell never wakes one', [[init(), hang()]], async (x) => {
  recoverySettings(x.ctx).put({ id: 'main', autoResume: 'ask' })
  const a = newRec(x.agentId, x.root, { origin: 'user', ...idleWith('local_agent') })
  sessions(x.ctx).put(a)
  await recoverAll(x.ctx)
  recoverySettings(x.ctx).put({ id: 'main', autoResume: 'auto' })
  const b = newRec(x.agentId, x.root, { origin: 'user', ...idleWith('local_bash') })
  sessions(x.ctx).put(b)
  await recoverAll(x.ctx)
  assert.equal(x.fakes.length, 0)
  await ownerSend(x.ctx, a.id, 'how is it going', false)
  await waitFor(() => x.fakes.length === 1)
  assert.match(texts(x, 0), /how is it going[\s\S]*subagent: long job/)
})

const boom = new Gate()
t('a crash of the engine resends what it never answered and says what was cut', [[init(), say('ready'), done(), { wait: boom.promise }, { throw: new Error('boom') }], [init(), hang()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  await ownerSend(x.ctx, id, 'second task', false)
  boom.open()
  await waitFor(() => x.fakes.length === 2)
  assert.match(texts(x, 1), /You were interrupted[\s\S]*second task/)
  assert.match(texts(x, 1), /cut short because your process ended/)
  await waitFor(() => x.get(id).unread === undefined)
  assert.equal(x.get(id).held, undefined)
})

t('a start that is refused before its process exists keeps the owner\'s words for Resume', [[]], async (x) => {
  const r = newRec(x.agentId, x.root, { origin: 'user', state: 'idle', live: false, sdkSessionId: 'sdk-1', engine: 'grok' as never })
  sessions(x.ctx).put(r)
  await ownerSend(x.ctx, r.id, 'do not lose me', false)
  assert.equal(x.get(r.id).state, 'failed')
  assert.deepEqual(x.get(r.id).held?.map((m) => m.text), ['do not lose me'])
  assert.ok(notes(x, r.id).includes('Owner (queued): do not lose me'))
})

// ---- usage-limit waits ----
const LIMIT = 'Claude usage limit reached|'
const limited = (at: number, over: Partial<Rec> = {}): Partial<Rec> => ({ origin: 'user', state: 'waiting', live: true, sdkSessionId: 'sdk-1', limitWait: { at }, ...over })
t('a usage-limit wait is on the record, and a restart waits it out instead of resuming at once', [[init(), done({ subtype: 'error_during_execution', errors: [`${LIMIT}${Math.floor(Date.now() / 1000) + 3600}`] }), hang()], [init(), say('back'), done(), hang()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'waiting')
  const at = x.get(id).limitWait!.at
  assert.ok(at > Date.now() + 3000_000)
  await crash(x, id)
  await recoverAll(x.ctx)
  tick(x.ctx)
  assert.equal(x.fakes.length, 1, 'not resumed early')
  assert.equal(x.get(id).state, 'waiting')
  assert.match(x.get(id).step ?? '', /^Resumes at /)
  assert.equal(notes(x, id).some((n) => /^Interrupted by a restart/.test(n)), false, 'nothing was cut')
  clock.now = () => at + 1000
  tick(x.ctx)
  await waitFor(() => x.fakes.length === 2)
  assert.match(texts(x, 1), /Continue where you left off/)
  await waitFor(() => x.get(id).limitWait === undefined && x.get(id).state === 'idle')
  tick(x.ctx)
  assert.equal(x.fakes.length, 2, 'once')
})
t('a snoozed wait stays snoozed after a restart: at the reset time it only says so, and Resume now continues it', [[init(), hang()]], async (x) => {
  const r = newRec(x.agentId, x.root, limited(5000, { limitWait: { at: 5000, snooze: true } }))
  clock.now = () => 1000
  sessions(x.ctx).put(r)
  await recoverAll(x.ctx)
  clock.now = () => 6000
  tick(x.ctx); tick(x.ctx)
  assert.equal(x.fakes.length, 0)
  assert.equal(x.get(r.id).limitWait?.lifted, true)
  assert.match(x.get(r.id).notice?.text ?? '', /Usage limit lifted/)
  await resumeNow(x.ctx, r.id)
  assert.equal(x.fakes.length, 1)
  assert.equal(x.get(r.id).limitWait, undefined)
})
t('Stop and a new message both end a kept wait', [[init(), hang()]], async (x) => {
  const a = newRec(x.agentId, x.root, limited(9e12)), b = newRec(x.agentId, x.root, limited(9e12))
  sessions(x.ctx).put(a); sessions(x.ctx).put(b)
  await recoverAll(x.ctx)
  await stop(x.ctx, a.id, true)
  assert.equal(x.get(a.id).state, 'stopped')
  assert.equal(x.get(a.id).limitWait, undefined)
  await resume(x.ctx, b.id, 'now please', undefined, undefined, { from: 'owner' })
  assert.equal(x.get(b.id).limitWait, undefined)
  assert.equal(x.fakes.length, 1)
  await interrupt(x.ctx, b.id)
})
