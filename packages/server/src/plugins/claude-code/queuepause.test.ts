import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, done, init, installFake, newRec, say, setup, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { interrupt, queuedCount, recoverSessions, sendHeldNow, startSession, steer, stop, ownerSend, withdrawQueued } from './runner.js'
import { events, sessions, type Rec } from './store.js'

/** Stop and restart hold what is queued until the owner resumes it: never lost, never sent twice. */
interface H { ctx: Ctx; fakes: ReturnType<typeof installFake>['fakes']; start(): Promise<string>; get(id: string): Rec; agentId: string }
function t(name: string, scripts: Step[][], fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root)
    const fake = installFake(scripts)
    const origLevel = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({ ctx, agentId, fakes: fake.fakes, start: async () => { const r = newRec(agentId, root, { origin: 'user' }); await startSession(ctx, r); return r.id }, get: (id) => sessions(ctx).get(id)! })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore()
      mem.level = origLevel
      cleanup()
    }
  })
}
/** Every message the engine processes got, after the first brief. */
const sent = (x: H): string[] => x.fakes.flatMap((f, i) => f.pushed.slice(i === 0 ? 1 : 0).map((m) => String(m.message.content)))
const times = (x: H, word: string): number => sent(x).join('\n').split(word).length - 1
const busy = (gate: Gate): Step[] => [init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gate.promise }, done({ subtype: 'error_during_execution', turns: 0 }), say('next'), done(), { wait: new Gate().promise }]
const running = (x: H, id: string) => waitFor(() => x.get(id).step === 'Running sleep 9')
const stopped = async (x: H, id: string, gate: Gate): Promise<void> => { await interrupt(x.ctx, id); gate.open(); await waitFor(() => x.get(id).state === 'idle') }
/** What the server has after a crash: the record as last saved, still marked live, and no process. */
async function crash(x: H, id: string): Promise<void> {
  const saved = JSON.parse(JSON.stringify(x.get(id))) as Rec
  await stop(x.ctx, id)
  sessions(x.ctx).put({ ...saved, sdkSessionId: 'sdk-1' })
  recoverSessions(x.ctx)
}

const g1 = new Gate()
t('Stop takes the queued words back from the CLI and holds them; Resume sends them once, in order', [busy(g1)], async (x) => {
  const id = await x.start()
  await running(x, id)
  await steer(x.ctx, id, 'first queued', 'next')
  await steer(x.ctx, id, 'second queued', 'next')
  await waitFor(() => x.fakes[0]!.pushed.length === 3)
  await stopped(x, id, g1)
  assert.equal(x.get(id).queuePaused, true)
  assert.deepEqual(x.get(id).held?.map((m) => m.text), ['first queued', 'second queued'])
  assert.equal(x.get(id).cliQueue, undefined)
  assert.equal(queuedCount(x.ctx, id), 2)
  assert.equal(x.fakes[0]!.pushed.length, 3, 'nothing went out by itself')
  assert.equal((await sendHeldNow(x.ctx, id)).sent, true)
  await waitFor(() => x.fakes[0]!.pushed.length === 4)
  assert.equal(x.fakes[0]!.pushed[3]!.message.content, 'first queued\n\nsecond queued')
  assert.equal(x.get(id).queuePaused, undefined)
  assert.equal(x.get(id).held, undefined)
  assert.equal((await sendHeldNow(x.ctx, id)).sent, false, 'a second press sends nothing')
  assert.equal(events(x.ctx, id).some((e) => e.kind === 'queue' && e.state === 'dropped'), false)
})

const g2 = new Gate()
t('a new message resumes a paused queue and goes out behind it', [busy(g2)], async (x) => {
  const id = await x.start()
  await running(x, id)
  await steer(x.ctx, id, 'waiting one', 'next')
  await stopped(x, id, g2)
  const before = x.fakes[0]!.pushed.length
  await ownerSend(x.ctx, id, 'newer one', true)
  await waitFor(() => x.fakes[0]!.pushed.length === before + 1)
  assert.equal(x.fakes[0]!.pushed[before]!.message.content, 'waiting one\n\nnewer one')
  assert.equal(x.get(id).queuePaused, undefined)
})

const g3 = new Gate()
t('removing the last queued message ends the pause', [busy(g3)], async (x) => {
  const id = await x.start()
  await running(x, id)
  await steer(x.ctx, id, 'take me back', 'next')
  await stopped(x, id, g3)
  await withdrawQueued(x.ctx, id, x.get(id).held![0]!.seq!)
  assert.equal(x.get(id).queuePaused, undefined)
  assert.equal(x.get(id).held, undefined)
})

t('a restart brings back what the CLI held, paused; Resume reopens the session with it once', [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: new Gate().promise }], [init(), say('ok'), done(), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await running(x, id)
  await steer(x.ctx, id, 'survives restart', 'next')
  assert.equal(x.get(id).cliQueue?.[0]?.text, 'survives restart', 'it is in the stored record')
  await crash(x, id)
  assert.equal(x.get(id).queuePaused, true)
  assert.deepEqual(x.get(id).held?.map((m) => m.text), ['survives restart'])
  await sendHeldNow(x.ctx, id)
  await waitFor(() => x.fakes[1]?.pushed.length === 1)
  assert.match(String(x.fakes[1]!.pushed[0]!.message.content), /^survives restart\n\n<boathouse>\nYour last turn was cut short/, 'no "Continue." in front of it; what the restart cut rides behind')
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(x.get(id).held, undefined)
  assert.equal(x.get(id).queuePaused, undefined)
  assert.equal(x.fakes[1]!.pushed.length, 1)
})

t('a new message after a restart carries the paused queue in front of it', [[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: new Gate().promise }], [init(), say('ok'), done(), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await running(x, id)
  await steer(x.ctx, id, 'older words', 'next')
  await crash(x, id)
  await ownerSend(x.ctx, id, 'newer words', true)
  await waitFor(() => x.fakes[1]?.pushed.length === 1)
  assert.match(String(x.fakes[1]!.pushed[0]!.message.content), /^older words\n\nnewer words\n\n<boathouse>/)
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(x.get(id).held, undefined)
  assert.equal(times(x, 'older words'), 2, 'once to the dead process, once to the new one')
})
