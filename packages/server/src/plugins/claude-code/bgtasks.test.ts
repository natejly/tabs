import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { bgLevel, fgStarted, Gate, done, init, installFake, newRec, say, setup, taskDone, taskStarted, toolResult, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { buildEnv, closeIdle, ownerSend, startSession, stop, tick, timing } from './runner.js'
import { runningTasks } from './sdkmsgs.js'
import { stateOf } from './codenotify.js'
import { env as clock, sessions, type Rec } from './store.js'

/** A turn that ends while a background agent runs must not finish or close the session: the CLI answers each task notification with a follow-up turn of its own, and only that turn's result ends it. */
interface H { ctx: Ctx; fakes: ReturnType<typeof installFake>['fakes']; reports: ReturnType<typeof installFake>['reports']; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec }
function t(name: string, scripts: Step[][], fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root)
    const fake = installFake(scripts)
    const origLevel = mem.level, origNow = clock.now, grace = timing.bgGraceMs
    mem.level = () => 50
    clock.now = () => 1_000_000
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({ ctx, fakes: fake.fakes, reports: fake.reports, start: async (over = {}) => { const r = newRec(agentId, root, { origin: 'user', ...over }); await startSession(ctx, r); return r.id }, get: (id) => sessions(ctx).get(id)! })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = origLevel; clock.now = origNow; timing.bgGraceMs = grace
      cleanup()
    }
  })
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** The main thread launches a background agent and ends its turn; `after` is what the script does once the gate opens. */
const launch = (gate: Gate, after: Step[]): Step[] => [init(), toolUse('a1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p', run_in_background: true }), toolResult('a1', 'Async agent launched successfully'), ...taskStarted('t1', 'a1'), say('launched it'), done({ turns: 1 }), { wait: gate.promise }, ...after, { wait: new Gate().promise }]
const followUp: Step[] = [...taskDone('t1', 'a1'), say('the agent reported back'), done({ turns: 2 })]
const idleWithTask = (x: H, id: string) => waitFor(() => x.get(id).state === 'idle' && runningTasks(x.get(id)).length === 1)

const ga = new Gate()
t('a Bot-started session whose turn ends with a background task running stays open and unreported; it finishes once, after the follow-up turn', [launch(ga, followUp)], async (x) => {
  const id = await x.start({ origin: 'agent' })
  await idleWithTask(x, id)
  await sleep(150)
  assert.deepEqual([x.get(id).live, x.get(id).state], [true, 'idle'])
  assert.equal(x.reports.length, 0, 'no finished report while the task runs')
  assert.equal(x.fakes[0]!.closed, false)
  ga.open()
  await waitFor(() => !x.get(id).live)
  assert.equal(runningTasks(x.get(id)).length, 0)
  assert.deepEqual(x.reports.map((r) => r.what), ['finished and was closed; code message continues it'])
  assert.equal(x.fakes[0]!.closed, true)
})

const gb = new Gate()
t('an owner session: "finished its turn" is reported after the follow-up turn, not while a task runs; the owner is not notified as finished either', [launch(gb, followUp)], async (x) => {
  const id = await x.start()
  await idleWithTask(x, id)
  await sleep(150)
  assert.equal(x.reports.length, 0)
  assert.equal(stateOf(x.get(id)), undefined, 'codenotify: not a finish while tasks run')
  gb.open()
  await waitFor(() => x.reports.length === 1)
  assert.equal(x.reports[0]!.what, 'finished its turn')
  assert.equal(x.get(id).live, true)
  assert.equal(x.get(id).state, 'idle')
})

const gc = { a: new Gate(), b: new Gate() }
t('an owner message typed while the task runs is answered as its own turn, and the session is still not finished', [launch(gc.a, [say('answer to the owner'), done({ turns: 2 }), { wait: gc.b.promise }, ...taskDone('t1', 'a1'), say('the agent reported back'), done({ turns: 3 })])], async (x) => {
  const id = await x.start()
  await idleWithTask(x, id)
  const before = x.fakes[0]!.pushed.length
  await ownerSend(x.ctx, id, 'how is it going?', true)
  await waitFor(() => x.fakes[0]!.pushed.length === before + 1)
  assert.equal(x.fakes[0]!.pushed.at(-1)!.message.content, 'how is it going?')
  gc.a.open()
  await waitFor(() => x.get(id).turns >= 2 && x.get(id).state === 'idle' && x.get(id).lastText === 'answer to the owner')
  await sleep(100)
  assert.equal(x.reports.length, 0, 'the answer turn ended with the task still running')
  assert.equal(runningTasks(x.get(id)).length, 1)
  gc.b.open()
  await waitFor(() => x.reports.length === 1)
  assert.equal(x.reports[0]!.what, 'finished its turn')
})

t('the idle tick and closeIdle never close a session with running tasks', [launch(new Gate(), [])], async (x) => {
  const id = await x.start({ origin: 'agent' })
  await idleWithTask(x, id)
  tick(x.ctx)
  assert.equal(closeIdle(x.ctx, id), false)
  await sleep(50)
  assert.deepEqual([x.get(id).live, x.get(id).state, x.fakes[0]!.closed], [true, 'idle', false])
})

const ge = new Gate()
t('the process dying while it waits on tasks settles them and fails the session as before (never stuck open)', [launch(ge, [{ end: true }])], async (x) => {
  const id = await x.start({ origin: 'agent' })
  await idleWithTask(x, id)
  ge.open()
  await waitFor(() => x.get(id).state === 'failed')
  assert.equal(x.get(id).live, false)
  assert.equal(runningTasks(x.get(id)).length, 0)
  assert.ok(x.reports.some((r) => r.what.startsWith('failed')))
})

const gg = new Gate()
t('tasks ended with no follow-up turn: the deferred finish runs after a short grace, once', [launch(gg, [...taskDone('t1', 'a1')])], async (x) => {
  timing.bgGraceMs = 40
  const id = await x.start({ origin: 'agent' })
  await idleWithTask(x, id)
  gg.open()
  await waitFor(() => !x.get(id).live)
  assert.deepEqual(x.reports.map((r) => r.what), ['finished and was closed; code message continues it'])
})

t('Stop ends a session that waits on tasks, and settles them', [launch(new Gate(), [])], async (x) => {
  const id = await x.start({ origin: 'agent' })
  await idleWithTask(x, id)
  await stop(x.ctx, id, true)
  assert.deepEqual([x.get(id).live, x.get(id).state, runningTasks(x.get(id)).length], [false, 'stopped', 0])
})

t('no session env carries CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, even when the server has it', [[init()], [init()]], async (x) => {
  const saved = process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS
  process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = '1'
  try {
    await x.start({ origin: 'user' })
    await x.start({ origin: 'agent' })
    for (const f of x.fakes) assert.equal((f.options.env as Record<string, string | undefined>).CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, undefined)
    assert.equal(buildEnv(x.ctx).CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, undefined)
  } finally { if (saved === undefined) delete process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS; else process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = saved }
})

t('a foreground subagent task that never gets its notification does not hold a Bot session open; the session finishes and the task is settled', [[init(), toolUse('f1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p' }), bgLevel([]), fgStarted('tf', 'f1'), toolResult('f1', 'report'), say('done'), done({ turns: 1 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'agent' })
  await waitFor(() => !x.get(id).live)
  assert.equal(runningTasks(x.get(id)).length, 0)
  assert.deepEqual(x.reports.map((r) => r.what), ['finished and was closed; code message continues it'])
})

const gh = new Gate()
t('a background task in the level still holds the session open next to a finished foreground one', [[init(), toolUse('f1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p' }), fgStarted('tf', 'f1'), toolResult('f1', 'report'), toolUse('a1', 'Agent', { run_in_background: true }), toolResult('a1', 'launched'), ...taskStarted('t1', 'a1'), say('launched'), done({ turns: 1 }), { wait: gh.promise }, ...taskDone('t1', 'a1'), say('back'), done({ turns: 2 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start({ origin: 'agent' })
  await waitFor(() => x.get(id).state === 'idle' && x.get(id).turns === 1)
  await sleep(150)
  assert.equal(x.get(id).live, true)
  assert.equal(x.reports.length, 0)
  assert.deepEqual(runningTasks(x.get(id)).map((t) => t.id), ['t1'], 'the foreground task is settled, the background one runs')
  gh.open()
  await waitFor(() => !x.get(id).live)
  assert.equal(x.reports.length, 1)
})

const gi = new Gate()
t('a background subagent speaking between turns does not flip the idle session to running', [launch(gi, [{ ...say('sub talking'), parent_tool_use_id: 'a1' } as never])], async (x) => {
  const id = await x.start({ origin: 'agent' })
  await idleWithTask(x, id)
  gi.open()
  await waitFor(() => x.get(id).lastText === 'launched it' && x.fakes[0]!.pushed.length > 0)
  await sleep(150)
  assert.equal(x.get(id).state, 'idle')
  assert.equal(x.get(id).live, true)
})

/** A task its call waits for, as the CLI reports it; `parent` is the agent that made the call. */
const waited = (id: string, call: string, parent?: string): Step => ({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: call, description: id, task_type: 'local_bash', is_backgrounded: false, ...(parent ? { parent_task_id: parent } : {}), uuid: '00000000-0000-0000-0000-000000000000', session_id: 'sdk-1' }) as unknown as Step
const gw = new Gate()
t('work a call waited for is over with the turn even if nobody said so; what a background agent waits for goes on until that agent ends', [[init(), toolUse('a1', 'Agent', { run_in_background: true }), toolResult('a1', 'launched'), ...taskStarted('t1', 'a1'), waited('deep', 'sub-call', 't1'), waited('lost', 'gone-call'), waited('nested', 'nested-call', 'lost'), bgLevel(['t1']), say('launched'), done({ turns: 1 }), { wait: gw.promise }, ...taskDone('t1', 'a1'), say('back'), done({ turns: 2 }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle' && x.get(id).turns === 1)
  assert.deepEqual(runningTasks(x.get(id)).map((k) => k.id), ['t1', 'deep'])
  gw.open()
  await waitFor(() => x.get(id).state === 'idle' && x.get(id).turns === 3)
  assert.deepEqual(runningTasks(x.get(id)), [], 'nothing is left to hold back "finished"')
  assert.equal(stateOf(x.get(id))?.kind, 'finished')
})

t('a turn that ended in an error leaves nothing it waited for running', [[init(), ...taskStarted('t1', 'a1'), waited('lost', 'gone-call'), done({ turns: 1, subtype: 'error_max_turns', errors: ['too many turns'] }), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle' && x.get(id).turns === 1)
  assert.deepEqual(runningTasks(x.get(id)).map((k) => k.id), ['t1'])
})
