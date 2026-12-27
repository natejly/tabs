import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from './claude.js'
import { addMac, FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

type Ctx = ReturnType<typeof makeCtx>['ctx']
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const send = (ctx: Ctx, agentId: string, id: string, msg: string, extra: { queue?: boolean } = {}) => ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, ...extra })

/** A tool that runs `ms` and never honors a steer, like a long command or a subagent wait. */
const slowPlugin = (ms: number) => ({
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_slow'], outbound: [], defaultEnabled: false,
  tools: [{ name: 'acme_slow', description: 'slow', required: [], properties: {}, readOnly: true, summary: () => 's', run: () => new Promise<string>((res) => setTimeout(() => res('done'), ms)) }],
})

/** A FakeClaude that stamps each model call and what it carried, and can hold a call for `holdMs`. */
function timed(script: Array<Block[]>, hold: Record<number, number> = {}) {
  const claude = new FakeClaude(script)
  const stamps: { at: number; body: string }[] = []
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    const n = claude.calls.length
    stamps.push({ at: Date.now(), body: JSON.stringify(req.messages.at(-1)) })
    if (hold[n]) await sleep(hold[n]!)
    return orig(req, h)
  }
  return { claude, stamps }
}

/** The measurements: ms from send until the first model call that carried `marker`. */
const ROWS: { scenario: string; ms: number }[] = []
const seen = (stamps: { at: number; body: string }[], marker: string, from: number): number => {
  const s = stamps.find((x) => x.body.includes(marker))
  assert.ok(s, `no model call carried ${marker}`)
  return s.at - from
}
/** The allowance for a loaded machine (the old waits were 1.5 s and more). */
const SLACK_MS = 400
/** Records the row and holds it under `floor` (the wait the work itself forces: a tool or reply still running) plus that allowance. */
const note = (scenario: string, ms: number, floor = 0) => { ROWS.push({ scenario, ms }); console.log(`LATENCY ${scenario}: ${ms} ms`); assert.ok(ms <= floor + SLACK_MS, `${scenario}: ${ms} ms, floor ${floor} ms`) }
/** For a row that times a Bot's whole first turn. Its setup is most of the time, so a busy moment of the machine alone can pass the limit: up to three tries, each on a fresh context, and the best counts. A real slowdown is in every one of them. */
async function bestOf(scenario: string, once: () => Promise<number>): Promise<void> {
  const tries: number[] = []
  while (tries.length < 3 && !tries.some((ms) => ms <= SLACK_MS)) tries.push(await once())
  if (tries.length > 1) console.log(`LATENCY ${scenario}, every try: ${tries.join(', ')} ms`)
  note(scenario, Math.min(...tries))
}

test('latency: idle Bot, send to first model call', () => bestOf('idle', async () => {
  const { claude, stamps } = timed([[text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const t0 = Date.now()
    await send(ctx, main.id, 'a', 'MARK-IDLE')
    await ctx.loop.idle(main.id)
    return seen(stamps, 'MARK-IDLE', t0)
  } finally { cleanup() }
}))

test('latency: mid-tool, mid-stream, burst, card, long tool, restart', async () => {
  // mid-tool: the message waits only for the tool in flight (400 ms; sent 100 ms in)
  {
    const { claude, stamps } = timed([[toolUse('t1', 'acme_slow', {})], [text('ok')], [text('ok2')]])
    const { ctx, cleanup } = makeCtx(claude, undefined, [slowPlugin(400) as never])
    try {
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => stamps.length === 1)
      await sleep(100)
      const t0 = Date.now()
      await send(ctx, main.id, 'b', 'MARK-TOOL')
      await ctx.loop.idle(main.id)
      note('mid-tool (400 ms tool)', seen(stamps, 'MARK-TOOL', t0), 300)
    } finally { cleanup() }
  }
  // mid-stream, no tools: the message waits for the reply being written (500 ms stream; sent 100 ms in)
  {
    const { claude, stamps } = timed([[text('one')], [text('two')], [text('three')]], { 0: 500 })
    const { ctx, cleanup } = makeCtx(claude)
    try {
      const main = ctx.agents.ensureMain()
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => stamps.length === 1)
      await sleep(100)
      const t0 = Date.now()
      await send(ctx, main.id, 'b', 'MARK-STREAM')
      await ctx.loop.idle(main.id)
      note('mid-stream, no tools (500 ms reply)', seen(stamps, 'MARK-STREAM', t0), 400)
    } finally { cleanup() }
  }
  // burst of 3 mid-tool: every message in one model call
  {
    const { claude, stamps } = timed([[toolUse('t1', 'acme_slow', {})], [text('ok')], [text('ok2')]])
    const { ctx, cleanup } = makeCtx(claude, undefined, [slowPlugin(400) as never])
    try {
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => stamps.length === 1)
      await sleep(50)
      const t0 = Date.now()
      await send(ctx, main.id, 'b1', 'MARK-B1'); await send(ctx, main.id, 'b2', 'MARK-B2'); await send(ctx, main.id, 'b3', 'MARK-B3')
      await ctx.loop.idle(main.id)
      const body = stamps.find((s) => s.body.includes('MARK-B1'))?.body ?? ''
      assert.ok(body.includes('MARK-B2') && body.includes('MARK-B3'), 'all three in one call')
      note('burst of 3 mid-tool (all three delivered)', seen(stamps, 'MARK-B3', t0), 350)
    } finally { cleanup() }
  }
  // approval card open
  {
    const { claude, stamps } = timed([[toolUse('t1', 'host_shell', { command: 'rm x' })], [text('ok')], [text('ok2')]])
    const { ctx, cleanup } = makeCtx(claude)
    addMac(ctx)
    try {
      const main = ctx.agents.ensureMain()
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
      const t0 = Date.now()
      await send(ctx, main.id, 'b', 'MARK-CARD')
      await ctx.loop.idle(main.id)
      note('waiting on an approval card', seen(stamps, 'MARK-CARD', t0))
    } finally { cleanup() }
  }
  // long tool or subagent (1500 ms): inherent wait for the tool, not the loop
  {
    const { claude, stamps } = timed([[toolUse('t1', 'acme_slow', {})], [text('ok')], [text('ok2')]])
    const { ctx, cleanup } = makeCtx(claude, undefined, [slowPlugin(1500) as never])
    try {
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => stamps.length === 1)
      await sleep(100)
      const t0 = Date.now()
      await send(ctx, main.id, 'b', 'MARK-LONG')
      await ctx.loop.idle(main.id)
      note('waiting on a long tool (1500 ms; tool end is the floor)', seen(stamps, 'MARK-LONG', t0), 1400)
    } finally { cleanup() }
  }
  // restart with a persisted queued message
  const { kvSet } = await import('./db.js')
  await bestOf('after a restart, queued message', async () => {
    const { claude, stamps } = timed([[text('ok')]])
    const { ctx, cleanup } = makeCtx(claude)
    try {
      const main = ctx.agents.ensureMain()
      ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'MARK-RESTART', initiator: 'user', queued: true }, undefined, 'q1')
      kvSet(ctx.db, `queue:${main.id}`, JSON.stringify([{ messageId: 'q1', text: 'MARK-RESTART', initiator: 'user', at: Date.now(), held: true }]))
      const t0 = Date.now()
      ctx.loop.resume()
      await ctx.loop.idle(main.id)
      const b = ctx.tx.get('q1')!.body
      assert.ok(b.kind === 'user_message' && !b.queued && !b.steering)
      return seen(stamps, 'MARK-RESTART', t0)
    } finally { cleanup() }
  })
})
