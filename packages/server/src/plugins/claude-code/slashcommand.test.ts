import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, done, init, installFake, newRec, say, setup, toolResult, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { startSession, steer, stop } from './runner.js'
import { routeSlash } from './slashroute.js'
import { env as clock, events, sessions, type Rec } from './store.js'

const known = ['mycmd', 'plugin:thing']

test('routing: idle x running against a known command, an unknown /word and path-like text', () => {
  for (const running of [false, true]) {
    const cmd = running ? 'hold' : 'run'
    assert.equal(routeSlash('/compact', known, running), cmd, 'a built-in')
    assert.equal(routeSlash('/compact keep the tests', known, running), cmd, 'with arguments')
    assert.equal(routeSlash('/mycmd arg', known, running), cmd, 'a custom command from the session list')
    assert.equal(routeSlash('/plugin:thing x', known, running), cmd, 'a plugin command')
    assert.equal(routeSlash('/nope', known, running), 'chat', 'unknown word')
    assert.equal(routeSlash('/home/x is the path', known, running), 'chat', 'a path')
    assert.equal(routeSlash('/usr/bin/env', known, running), 'chat')
    assert.equal(routeSlash('please run /compact', known, running), 'chat', 'only a leading command counts')
    assert.equal(routeSlash('/compact', known, running, true), 'chat', 'with attached files it cannot be a command')
  }
})

interface H { ctx: Ctx; fakes: ReturnType<typeof installFake>['fakes']; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec }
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
      await fn({ ctx, fakes: fake.fakes, start: async (over = {}) => { const r = newRec(agentId, root, { origin: 'user', ...over }); await startSession(ctx, r); return r.id }, get: (id) => sessions(ctx).get(id)! })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = origLevel; clock.now = origNow; cleanup()
    }
  })
}
const sent = (x: H) => x.fakes[0]!.pushed
const cmdRows = (x: H, id: string) => events(x.ctx, id, 0, 1000).filter((e) => e.kind === 'note' && e.cmd).map((e) => (e.kind === 'note' ? e.text : ''))

const gi = new Gate()
t('idle: a known command goes to the CLI whole and plain (no priority, no note in front, no bash tail), and its row is a command', [[
  init(), say('hi'), done({ turns: 1 }), { wait: gi.promise }, say('compacted'), done({ turns: 2 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({})
  await waitFor(() => x.get(id).state === 'idle')
  const before = sent(x).length
  gi.open()
  await steer(x.ctx, id, '/compact now', 'next')
  await waitFor(() => sent(x).length === before + 1)
  const m = sent(x)[before]!
  assert.equal(m.message.content, '/compact now')
  assert.equal(m.priority, undefined)
  assert.deepEqual(cmdRows(x, id), ['Owner: /compact now'])
})

const ga = new Gate(), gb = new Gate()
t('a turn running: a command is queued (a command row), never sent into the CLI mid-turn, and runs alone when the turn ends; chat after it waits behind it', [[
  init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: ga.promise }, toolResult('t1', 'ok'), { wait: gb.promise }, done({ turns: 1 }),
  say('ran the command'), done({ turns: 2 }), say('then chat'), done({ turns: 3 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({})
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  const before = sent(x).length
  await steer(x.ctx, id, '/compact', 'next')
  await steer(x.ctx, id, 'and then say hi', 'next')
  assert.equal(sent(x).length, before, 'neither reached the CLI mid-turn: the command is held, the chat behind it keeps its place')
  assert.equal(x.get(id).held?.length, 2)
  assert.equal(x.get(id).held![0]!.cmd, true)
  assert.deepEqual(cmdRows(x, id), ['Owner (queued): /compact'])
  ga.open() // a step boundary: the held command is not delivered as a steer
  await new Promise((r) => setTimeout(r, 150))
  assert.equal(sent(x).length, before, 'a step boundary never delivers a command')
  gb.open()
  await waitFor(() => sent(x).length === before + 2) // the command's turn, then the chat behind it
  assert.equal(sent(x)[before]!.message.content, '/compact', 'alone, plain, as typed')
  assert.equal(sent(x)[before]!.priority, undefined)
  assert.equal(sent(x)[before + 1]!.message.content, 'and then say hi')
})

const gc = new Gate()
t('a path and an unknown /word are chat, mid-turn and idle', [[
  init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gc.promise }, toolResult('t1', 'ok'), done({ turns: 1 }), { wait: new Gate().promise },
]], async (x) => {
  const id = await x.start({})
  await waitFor(() => x.get(id).step === 'Running sleep 9')
  const before = sent(x).length
  await steer(x.ctx, id, '/home/x is the path', 'next')
  await waitFor(() => sent(x).length === before + 1)
  assert.equal(sent(x)[before]!.priority, 'next', 'the ordinary chat route')
  assert.deepEqual(cmdRows(x, id), [])
  gc.open()
})
