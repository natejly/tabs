import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, done, init, installFake, newRec, say, setup, toolResult, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { goalOf } from './goal.js'
import { setGoal } from './routes.attach.js'
import { recoverSessions, resume, startSession, steer, stop } from './runner.js'
import { env as clock, events, sessions, type Rec } from './store.js'

/** A /goal reaches the engine exactly once as its own command: not as words, not twice (restart, resume, replay, double send), and shows once in the transcript. */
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
const pending = (x: H, k: number) => x.fakes[k]!.pushed
const goalMsgs = (x: H, k: number) => pending(x, k).filter((m) => goalOf(m))
const texts = (x: H, k: number) => pending(x, k).map((m) => (typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content)))
const rows = (x: H, id: string) => events(x.ctx, id, 0, 1000).flatMap((e) => (e.kind === 'note' ? [e.text] : []))

const g1 = new Gate()
t('a goal set during a turn waits for the turn end, goes out once as the marked /goal, and has no message bubble (only the Goal set note)', [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: g1.promise }, toolResult('t1', 'ok'), say('done'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  await setGoal(x.ctx, x.get(id), 'ship it')
  assert.equal(goalMsgs(x, 0).length, 0, 'never rides the running turn')
  assert.equal(x.get(id).held?.[0]?.goal?.text, 'ship it', 'held with its id, saved with the record')
  g1.open()
  await waitFor(() => goalMsgs(x, 0).length === 1)
  assert.equal(texts(x, 0).filter((t) => t.includes('/goal ship it')).length, 1)
  assert.equal(texts(x, 0).filter((t) => /Session goal/.test(t)).length, 0)
  assert.equal(rows(x, id).filter((t) => /ship it/.test(t)).length, 1, 'one marker in the transcript')
  assert.deepEqual(rows(x, id).filter((t) => /ship it/.test(t)), ['Goal set: ship it'])
  assert.deepEqual(x.queueEvents(id).filter((q) => q.state === 'sent').length, 0, 'no queued bubble to clear')
})

const ga = new Gate(), gb = new Gate()
t('a goal change held across a restart is still a goal after reload (JSON round trip) and is delivered once, even when the same id is queued again', [[init(), say('x'), { wait: new Gate().promise }], [init(), say('back'), done({ turns: 1 }), { wait: ga.promise }, done({ turns: 1 }), { wait: gb.promise }, done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).state === 'running' || x.get(id).state === 'idle')
  const saved = JSON.parse(JSON.stringify({ ...x.get(id), live: false, state: 'idle', held: [{ text: 'and also words', from: 'owner' }, { text: '/goal ship it', from: 'system', goal: { id: 'chg1', text: 'ship it' } }, { text: 'more words', from: 'owner' }] })) as Rec
  x.fakes[0]!.close()
  await stop(x.ctx, id)
  sessions(x.ctx).put(saved)
  await resume(x.ctx, id, 'Continue.', undefined, undefined, { from: 'owner' })
  await waitFor(() => texts(x, 1).some((t) => t.includes('and also words')))
  ga.open()
  await waitFor(() => goalMsgs(x, 1).length === 1)
  gb.open()
  await waitFor(() => texts(x, 1).some((t) => t.includes('more words')))
  const sent = texts(x, 1)
  assert.equal(sent.filter((t) => t.includes('/goal ship it')).length, 1)
  assert.ok(sent.every((t) => !(t.includes('/goal ship it') && t.includes('words'))), 'never joined into words')
  assert.ok(x.get(id).goalSent?.includes('chg1'))
  // the same change met again (a replay after another restart, a move or a re-adopt): not delivered again
  ;(x.get(id).held ??= []).push({ text: '/goal ship it', from: 'system', goal: { id: 'chg1', text: 'ship it' } })
  await setGoal(x.ctx, x.get(id), 'ship it', 'owner', 'chg1')
  await steer(x.ctx, id, '/goal ship it', 'next', undefined, undefined, { from: 'owner' }, { blocks: [], tail: '', refs: [], goal: { id: 'chg1', text: 'ship it' } })
  assert.equal(goalMsgs(x, 1).length, 1)
})

t('a goal on a closed session wakes it with the marked /goal as the first message: no pinned-goal prefix from an older goal, no bubble, claimed once the process answers', [[init(), say('hi'), done({ turns: 1 }), { wait: new Gate().promise }], [init(), say('ok'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).state === 'idle')
  x.fakes[0]!.close()
  await stop(x.ctx, id)
  const rec = x.get(id)
  rec.goal = { text: 'old pinned goal', native: false, setAt: 1 } // a handed-off session: the old goal is pinned as words
  sessions(x.ctx).put({ ...rec, live: false })
  await setGoal(x.ctx, x.get(id), 'new goal')
  const k = x.fakes.length - 1
  await waitFor(() => goalMsgs(x, k).length === 1)
  assert.equal(texts(x, k)[0], '/goal new goal', 'the engine\'s command alone: no [Session goal ...] in front of it')
  await waitFor(() => (x.get(id).goalSent?.length ?? 0) === 1)
  assert.equal(rows(x, id).filter((t) => /new goal/.test(t)).length, 1)
})

t('a goal set at idle on a live session is a bare /goal even while an older pinned goal exists; the same change sent twice (double Enter, retry) is delivered once', [[init(), say('hi'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).state === 'idle')
  x.get(id).goal = { text: 'old pinned goal', native: false, setAt: 1 }
  const n = pending(x, 0).length
  await Promise.all([setGoal(x.ctx, x.get(id), 'finish', 'owner', 'k1'), setGoal(x.ctx, x.get(id), 'finish', 'owner', 'k1')])
  await setGoal(x.ctx, x.get(id), 'finish', 'owner', 'k2') // a second key with the same words moments later: an old client's double send
  const fresh = texts(x, 0).slice(n)
  assert.deepEqual(fresh, ['/goal finish'])
})

const gn = new Gate()
t('a goal the engine holds natively (native true after setGoal) is never prepended to the turns after it', [[init(), say('a'), done({ turns: 1 }), { wait: gn.promise }, say('b'), done({ turns: 2 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'user' })
  await waitFor(() => x.get(id).state === 'idle')
  await setGoal(x.ctx, x.get(id), 'ship')
  assert.equal(x.get(id).goal?.native, true)
  gn.open()
  await waitFor(() => events(x.ctx, id, 0, 1000).filter((e) => e.kind === 'result').length >= 2)
  assert.deepEqual(texts(x, 0).filter((t) => /Session goal/.test(t)), [])
  assert.equal(texts(x, 0).filter((t) => t.includes('ship')).length, 1)
})
