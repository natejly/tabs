import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, done, init, installFake, newRec, say, setup, toolResult, toolUse, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { startSession, steer, stop } from './runner.js'
import { env as clock, events, sessions } from './store.js'

/** Measurement harness, not an assertion suite: prints, for an owner message typed with Enter (priority `next`), when it reaches the CLI and when the CLI takes it into the model's turn (its echo, which clears the queued bubble). The fake models the real CLI: a `next` message rides the next main-thread tool result of the turn, else runs as the next turn. Real wall time; the fake CLI's own pacing is the `at()` offsets. */
const rows: string[] = []
const at = (ms: number, fn: () => void): void => void setTimeout(fn, ms)

async function run(name: string, boundary: string, steps: (t0: () => number) => { script: Step[]; go: () => void }, send: (x: { ctx: ReturnType<typeof makeCtx>['ctx']; id: string; t0: number; pushed: () => number }) => Promise<void>, ideal: string): Promise<void> {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root)
  let t0 = 0
  const { script, go } = steps(() => t0)
  const fake = installFake([script])
  const o = mem.level, on = clock.now
  mem.level = () => 50
  clock.now = () => 1_000_000
  try {
    const agentId = ctx.agents.ensureMain().id
    const r = newRec(agentId, root, { origin: 'user' })
    await startSession(ctx, r)
    await waitFor(() => !!sessions(ctx).get(r.id)?.step)
    const pushed = (): number => fake.fakes[0]!.pushed.length
    const base = pushed()
    t0 = performance.now()
    go()
    const seen: number[] = [], taken: number[] = []
    const iv = setInterval(() => {
      while (seen.length < pushed() - base) seen.push(Math.round(performance.now() - t0))
      const n = events(ctx, r.id, 0, 1000).filter((e) => e.kind === 'queue' && e.state === 'sent').reduce((a, e) => a + (e as { count: number }).count, 0)
      while (taken.length < n) taken.push(Math.round(performance.now() - t0)) // the CLI's echo: the model has it in a turn
    }, 5)
    await send({ ctx, id: r.id, t0, pushed })
    await new Promise((res) => setTimeout(res, 6500))
    clearInterval(iv)
    const f = (a: number[]): string => (a.length ? a.map((n) => `${n} ms`).join(', ') : 'never')
    rows.push(`| ${name} | ${boundary} | ${f(seen)} | ${f(taken)} | ${ideal} |`)
  } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    fake.restore(); mem.level = o; clock.now = on; cleanup()
  }
}
const send = (ms: number, text: string) => async (x: { ctx: ReturnType<typeof makeCtx>['ctx']; id: string }): Promise<void> => { await new Promise((r) => setTimeout(r, ms)); await steer(x.ctx, x.id, text, 'next') }

test('queue latency baseline', { timeout: 120_000 }, async () => {
  // a) two parallel main-thread calls: t1 answers at 300 ms, t2 at 3000 ms. A message at 100 ms.
  await run('a. parallel tool calls', 't1 answers 300 ms, t2 3000 ms', () => { const g1 = new Gate(), g2 = new Gate(); return { script: [init(), toolUse('t1', 'Bash', {}), toolUse('t2', 'Bash', {}), { wait: g1.promise }, toolResult('t1', 'a'), { wait: g2.promise }, toolResult('t2', 'b'), { wait: new Gate().promise }], go: () => { at(300, g1.open); at(3000, g2.open) } } }, send(100, 'hello'), 'first result at 300')
  // b) one long tool (3000 ms)
  await run('b. one long tool / subagent', 'tool answers 3000 ms', () => { const g = new Gate(); return { script: [init(), toolUse('t1', 'Agent', { subagent_type: 'x', description: 'd', prompt: 'p' }), { wait: g.promise }, toolResult('t1', 'a'), { wait: new Gate().promise }], go: () => at(3000, g.open) } }, send(100, 'hello'), 'tool answers at 3000')
  // d) a second message right after the first was delivered at the 500 ms boundary
  await run('d. 2nd message after a delivery', 'boundary 500 ms (msg 1), next boundary 2500 ms', () => { const g1 = new Gate(), g2 = new Gate(), g3 = new Gate(); return { script: [init(), toolUse('t1', 'Bash', {}), { wait: g1.promise }, toolResult('t1', 'a'), { wait: g2.promise }, done({ turns: 1 }), say('ok'), toolUse('t2', 'Bash', {}), { wait: g3.promise }, toolResult('t2', 'b'), { wait: new Gate().promise }], go: () => { at(500, g1.open); at(900, g2.open); at(2500, g3.open) } } }, async (x) => { await send(100, 'first')(x); await new Promise((r) => setTimeout(r, 600)); await steer(x.ctx, x.id, 'second', 'next') }, 'first at 500; second sent at ~700, next boundary 2500 (a tool_result at 1000 would be ideal)')
  // e) no tools: long text, turn ends at 3000 ms
  await run('e. no tool calls (long reply)', 'turn ends 3000 ms', () => { const g = new Gate(); return { script: [init(), say('thinking'), { wait: g.promise }, done({ turns: 1 }), { wait: new Gate().promise }], go: () => at(3000, g.open) } }, send(100, 'hello'), 'turn end at 3000 (no earlier boundary exists)')
  // h) message sent right after a boundary: tool answered at 300, next tool starts at 400 and runs to 3000
  await run('h. sent just after a boundary', 't1 answers 300 ms, t2 runs 400-3000 ms', () => { const g1 = new Gate(), g2 = new Gate(); return { script: [init(), toolUse('t1', 'Bash', {}), { wait: g1.promise }, toolResult('t1', 'a'), toolUse('t2', 'Bash', {}), { wait: g2.promise }, toolResult('t2', 'b'), { wait: new Gate().promise }], go: () => { at(300, g1.open); at(3000, g2.open) } } }, send(500, 'hello'), 'tool answers at 3000')
  console.log('\n| scenario | CLI timeline | message reaches the CLI | CLI takes it into a turn | earliest possible (ideal) |\n|---|---|---|---|---|\n' + rows.join('\n'))
})
