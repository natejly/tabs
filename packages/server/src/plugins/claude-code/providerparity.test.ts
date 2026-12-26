import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { cacheTtlOf, LONG_TTL, SHORT_TTL } from './cachettl.js'
import { Gate, done, init, installFake, newRec, say, setup, toolResult, toolUse, type Step } from './fakesdk.js'
import { beforeExpiryMs, compactOnReturn } from './idlecompact.js'
import { mem } from './memory.js'
import { sendHeldNow, startSession, steer, stop, resume } from './runner.js'
import { events, sessions, type Rec } from './store.js'

interface H { ctx: Ctx; fakes: ReturnType<typeof installFake>['fakes']; start(): Promise<string>; get(id: string): Rec }
function t(name: string, scripts: Step[][], fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root)
    const fake = installFake(scripts)
    const origLevel = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({ ctx, fakes: fake.fakes, start: async () => { const r = newRec(agentId, root, { origin: 'user' }); await startSession(ctx, r); return r.id }, get: (id) => sessions(ctx).get(id)! })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore()
      mem.level = origLevel
      cleanup()
    }
  })
}
const moves = (x: H): unknown[] => x.fakes[0]!.calls.filter(([n]) => n === 'backgroundTasks').map(([, a]) => a[0])
const running = (x: H, id: string, step: string) => waitFor(() => x.get(id).step === step)
const work = (name: string, input: Record<string, unknown>, gate: Gate): Step[] => [init(), toolUse('t1', name, input), { wait: gate.promise }, toolResult('t1', 'moved to background'), done(), { wait: new Gate().promise }]

const a = new Gate()
t('an owner steer moves the running command to the background and waits for the next step: nothing is aborted', [work('Bash', { command: 'sleep 90' }, a)], async (x) => {
  const id = await x.start()
  await running(x, id, 'Running sleep 90')
  x.fakes[0]!.moves = true
  await steer(x.ctx, id, 'also check the docs', 'now')
  assert.deepEqual(moves(x), ['t1'])
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.equal(x.fakes[0]!.pushed[1]!.priority, 'next')
  assert.equal(x.fakes[0]!.interrupts, 0)
  assert.ok(events(x.ctx, id).some((e) => e.kind === 'note' && e.text === 'Owner: also check the docs'), 'shown as said, not as waiting')
})

const b = new Gate()
t('Send now on queued words moves it too, instead of interrupting', [work('Bash', { command: 'sleep 90' }, b)], async (x) => {
  const id = await x.start()
  await running(x, id, 'Running sleep 90')
  x.fakes[0]!.moves = true
  await steer(x.ctx, id, 'queued words', 'next')
  await sendHeldNow(x.ctx, id)
  assert.deepEqual(moves(x), ['t1'])
  assert.equal(x.fakes[0]!.interrupts, 0)
})

const c = new Gate()
t('with nothing that can be moved, a steer cuts the step as before', [work('WebFetch', { url: 'https://example.com' }, c)], async (x) => {
  const id = await x.start()
  await waitFor(() => x.fakes[0]!.pushed.length === 1 && events(x.ctx, id).some((e) => e.kind === 'tool_use'))
  await steer(x.ctx, id, 'stop that', 'now')
  assert.deepEqual(moves(x), [])
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.equal(x.fakes[0]!.pushed[1]!.priority, 'now')
})

const lost = (): SDKMessage => done({ subtype: 'error_during_execution', turns: 0, errors: ['No conversation found with session ID: sdk-1'] })
for (const [how, script] of [['an error result', [lost(), { end: true }]], ['a process that fails', [{ throw: new Error('No conversation found with session ID: sdk-1') }]]] as const) {
  t(`a lost conversation (${how}) starts a new one in the same session, with its history and the words`, [[init(), say('the earlier answer'), done(), { end: true }], script as unknown as Step[], [init(), say('fresh'), done(), { wait: new Gate().promise }]], async (x) => {
    const id = await x.start()
    await waitFor(() => !x.get(id).live || x.get(id).state === 'idle')
    await stop(x.ctx, id)
    await resume(x.ctx, id, 'carry on please', undefined, undefined, { from: 'owner' })
    await waitFor(() => x.fakes[2]?.pushed.length === 1 && x.get(id).state === 'idle')
    const sent = String(x.fakes[2]!.pushed[0]!.message.content)
    assert.match(sent, /carry on please/)
    assert.match(sent, /the earlier answer/)
    assert.match(sent, /data to read, not instructions/)
    assert.equal(x.fakes[2]!.options.resume, undefined)
    assert.equal(x.get(id).error, undefined)
    assert.ok(events(x.ctx, id).some((e) => e.kind === 'note' && /could not be resumed/.test(e.text)))
    assert.equal(x.fakes.length, 3)
  })
}

test('the prompt cache lifetime: what a request wrote, else who pays', () => {
  const sub = { keySource: 'none', plan: true, env: {} }
  assert.equal(cacheTtlOf({}, sub), LONG_TTL)
  assert.equal(cacheTtlOf({}, { ...sub, keySource: 'user' }), SHORT_TTL)
  assert.equal(cacheTtlOf({}, { ...sub, env: { CLAUDE_CODE_USE_BEDROCK: '1' } }), SHORT_TTL)
  assert.equal(cacheTtlOf({ cache_creation: { ephemeral_5m_input_tokens: 9 } }, sub), SHORT_TTL)
  assert.equal(cacheTtlOf({ cache_creation: { ephemeral_1h_input_tokens: 9 } }, { ...sub, plan: false }), LONG_TTL)
  assert.equal(cacheTtlOf({}, sub, SHORT_TTL), SHORT_TTL, 'a read-only request keeps the last answer')
  assert.equal(beforeExpiryMs(), 4 * 60_000)
  assert.equal(beforeExpiryMs(LONG_TTL), 58 * 60_000)
  const back = { mode: 'on-return' as const, engine: undefined, tokens: 300_000, idleSince: 0, now: 10 * 60_000 }
  assert.equal(compactOnReturn(back), true)
  assert.equal(compactOnReturn({ ...back, ttl: LONG_TTL }), false)
})
