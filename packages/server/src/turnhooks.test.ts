import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block } from './claude.js'
import { BlockStreams } from './loop.js'
import { FakeBox, FakeClaude, holdFirstCall, makeCtx, text, thinking, toolUse, waitFor } from './testutil.js'
import type { ToolDef, TurnState } from './tools/types.js'

/** The generic ToolDef hooks that let one tool be, or stand in for, the reply: `endsTurn` as a function, `quietAfter`, `takesBack`, and what a call may read of its turn (`batch`, `answered`). */

type Script = ConstructorParameters<typeof FakeClaude>[0]
const tool = (name: string, extra: Partial<ToolDef>): ToolDef => ({ name, description: name, required: [], properties: {}, readOnly: true, summary: () => 's', run: async () => 'done', ...extra })
async function run(script: Script, tools: ToolDef[], fn: (c: { claude: FakeClaude; ctx: ReturnType<typeof makeCtx>['ctx']; id: string; go(t?: string): Promise<void>; texts(): string[]; notices(): string[]; nudges(): string[] }) => Promise<void>): Promise<void> {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [{ id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: tools.map((t) => t.name), outbound: [], defaultEnabled: false, tools } as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    const bodies = () => ctx.tx.page(main.id).map((e) => e.body)
    await fn({
      claude, ctx, id: main.id,
      go: async (t = 'go') => { await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: t }); await ctx.loop.idle(main.id) },
      texts: () => bodies().flatMap((b) => (b.kind === 'assistant_text' && b.text.trim() ? [b.text] : [])),
      notices: () => bodies().flatMap((b) => (b.kind === 'notice' ? [b.text] : [])),
      nudges: () => ctx.trace.tail(200).filter((l) => l.includes('"nudge"')).map((l) => (JSON.parse(l) as { kind: string }).kind),
    })
  } finally { cleanup() }
}

test('endsTurn as a function: decided by the output of the call, and told when another call of the reply failed', async () => {
  const seen: [string, boolean][] = []
  const end = (out: string) => tool('acme_end', { run: async () => out, endsTurn: (o, failed) => { seen.push([o, failed]); return o === 'over' && !failed } })
  const boom = tool('acme_boom', { run: async () => { throw new Error('no') } })
  await run([[toolUse('t1', 'acme_end', {})], [text('more')]], [end('over')], async (c) => {
    await c.go()
    assert.equal(c.claude.calls.length, 1)
    assert.deepEqual(c.ctx.msgs.load(c.ctx.agents.get(c.id)!.currentSessionId).at(-1), { role: 'assistant', content: [{ type: 'text', text: '(done)' }] })
  })
  await run([[toolUse('t1', 'acme_end', {})], [text('more')]], [end('go on')], async (c) => { await c.go(); assert.deepEqual(c.texts(), ['more']) })
  await run([[toolUse('t1', 'acme_end', {}), toolUse('t2', 'acme_boom', {})], [text('that failed')]], [end('over'), boom], async (c) => { await c.go(); assert.deepEqual(c.texts(), ['that failed']) })
  assert.deepEqual(seen, [['over', false], ['go on', false], ['over', true]])
})

test('endsTurn as a function: a hook that throws, or words that announce work, let the turn go on; a plain `true` still ends it', async () => {
  const throwing = tool('acme_end', { endsTurn: () => { throw new Error('bug') } })
  await run([[toolUse('t1', 'acme_end', {})], [text('more')]], [throwing], async (c) => { await c.go(); assert.deepEqual(c.texts(), ['more']) })
  for (const [endsTurn, calls] of [[() => true, 2], [true, 1]] as const) await run([[text("I'll fix the header now."), toolUse('t1', 'acme_end', {})], [text('Fixed.')]], [tool('acme_end', { endsTurn })], async (c) => { await c.go(); assert.equal(c.claude.calls.length, calls) })
})

test('quietAfter: an empty reply right after it is not asked again; without it, after other output, or once the owner spoke, it is', async () => {
  const quiet = (out: string) => tool('acme_quiet', { run: async () => out, quietAfter: (o) => { if (o === 'bug') throw new Error('bug'); return o === 'all said' } })
  const script = (): Script => [[toolUse('t1', 'acme_quiet', {})], [text('')], [text('A reply.')]]
  await run(script(), [quiet('all said')], async (c) => { await c.go(); assert.deepEqual([c.claude.calls.length, c.nudges(), c.notices()], [2, [], []]) })
  for (const out of ['something is open', 'bug']) await run(script(), [quiet(out)], async (c) => { await c.go(); assert.deepEqual([c.nudges(), c.texts()], [['empty'], ['A reply.']], out) })
  await run(script(), [tool('acme_quiet', { run: () => new Promise((r) => setTimeout(() => r('all said'), 200)), quietAfter: () => true })], async (c) => {
    await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 'm1', text: 'go' })
    await waitFor(() => c.claude.calls.length === 1)
    await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: 'and B?' })
    await c.ctx.loop.idle(c.id)
    assert.deepEqual([c.nudges(), c.texts()], [['empty'], ['A reply.']])
  })
})
test('quietAfter: a reply that only announces work is still held to it', () => run([[toolUse('t1', 'acme_quiet', {})], [text("I'll create the file now.")], [text('Created it.')]], [tool('acme_quiet', { quietAfter: () => true })], async (c) => {
  await c.go()
  assert.deepEqual(c.nudges(), ['promise'])
}))

test('quietAfter: silence is not right once another call failed, after a nudge, or when the owner wrote as the reply was finished', async () => {
  const quiet = tool('acme_quiet', { quietAfter: () => true })
  await run([[toolUse('t1', 'acme_quiet', {}), toolUse('t2', 'acme_boom', {})], [text('')], [text('That failed.')]], [quiet, tool('acme_boom', { run: async () => { throw new Error('no') } })], async (c) => {
    await c.go()
    assert.deepEqual([c.nudges().includes('empty'), c.texts()], [true, ['That failed.']])
  })
  await run([[toolUse('t1', 'acme_quiet', {})], [text("I'll create the file now.")], [text('')], [text('Created it.')]], [quiet], async (c) => {
    await c.go()
    assert.deepEqual([c.nudges(), c.texts().at(-1)], [['promise', 'empty'], 'Created it.'])
  })
  await run([[toolUse('t1', 'acme_quiet', {})], [text('A is done.')], [text('')], [text('B is fine too.')]], [quiet], async (c) => {
    const orig = c.claude.stream.bind(c.claude)
    c.claude.stream = async (req, h) => { const m = await orig(req, h); if (c.claude.calls.length === 2) await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: 'and B?' }); return m }
    await c.go()
    assert.deepEqual([c.nudges(), c.texts()], [['empty'], ['A is done.', 'B is fine too.']])
  })
})

test('a turn that ends without new words hands on the last ones it showed, and its history says it is done; a plain `true` hands on none', async () => {
  const cases: [Partial<ToolDef>, Script, string][] = [
    [{ endsTurn: () => true }, [[text('All good.'), toolUse('t1', 'acme_end', {})]], 'All good.'],
    [{ endsTurn: () => true, takesBack: () => true }, [[text('Hi'), toolUse('t1', 'acme_end', {})]], ''],
    [{ quietAfter: () => true }, [[text('All good.'), toolUse('t1', 'acme_end', {})], [text('')]], 'All good.'],
    [{ quietAfter: () => true }, [[text('Let me check.'), toolUse('t1', 'acme_end', {})], [text('')]], ''],
    [{ endsTurn: true }, [[text('All good.'), toolUse('t1', 'acme_end', {})]], ''],
  ]
  for (const [i, [extra, script, want]] of cases.entries()) await run(script, [tool('acme_end', extra)], async (c) => {
    const heard: string[] = []
    c.ctx.plugins.get('acme')!.turnDone = (_c, e) => { heard.push(e.text) }
    await c.go()
    assert.deepEqual(heard, [want], `case ${i}`)
    assert.deepEqual(c.ctx.msgs.load(c.ctx.agents.get(c.id)!.currentSessionId).at(-1)!.content, [{ type: 'text', text: '(done)' }], `case ${i}`)
  })
})

test('takesBack: words are held while it says so, dropped with the call, shown without it; other tools and a cut-off reply drop nothing', async () => {
  const take = tool('acme_take', { takesBack: (t) => t.startsWith('Hi') && t.length < 20 })
  await run([[text('Hi there'), toolUse('t1', 'acme_take', {})], [text('Then this.')]], [take], async (c) => {
    await c.go()
    assert.deepEqual(c.texts(), ['Then this.'])
    assert.equal(c.ctx.tx.page(c.id).filter((e) => e.body.kind === 'assistant_text').length, 1, 'no empty bubble')
  })
  await run([[text('Hi there')]], [take], async (c) => { await c.go(); assert.deepEqual(c.texts(), ['Hi there']) })
  await run([[text('Hi there'), toolUse('t1', 'acme_other', {})], [text('Then this.')]], [take, tool('acme_other', {})], async (c) => { await c.go(); assert.deepEqual(c.texts(), ['Hi there', 'Then this.']) })
  await run([[text('Hi there, and a lot more than that'), toolUse('t1', 'acme_take', {})], [text('Then this.')]], [take], async (c) => { await c.go(); assert.deepEqual(c.texts(), ['Hi there, and a lot more than that', 'Then this.']) })
  await run([[text('Hi there'), toolUse('t1', 'acme_take', {})], [text('Then this.')]], [tool('acme_take', { takesBack: () => { throw new Error('bug') } })], async (c) => { await c.go(); assert.deepEqual(c.texts(), ['Hi there', 'Then this.']) })
  await run([[text('Hi there'), toolUse('t1', 'acme_take', {})], [text('Then this.')]], [take], async (c) => {
    const orig = c.claude.stream.bind(c.claude)
    c.claude.stream = async (req, h) => { const m = await orig(req, h); return c.claude.calls.length === 1 ? { ...m, stop_reason: 'max_tokens' } : m }
    await c.go()
    assert.deepEqual(c.texts(), ['Hi there', 'Then this.'])
  })
})

test('BlockStreams: held words are not "seen", open in order with what came after them, and are never left streaming', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const t = { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'm' }
    const make = () => new BlockStreams(ctx, t, false, undefined, undefined, undefined, (x) => x.length < 6)
    const kinds = () => ctx.tx.page(main.id).map((e) => e.body).flatMap((b) => (b.kind === 'assistant_text' ? [`text:${b.text}`] : b.kind === 'thinking' ? [`thinking:${b.summary}`] : []))
    const a = make()
    a.start('text'); a.delta('text', 'Hi')
    a.start('thinking'); a.delta('thinking', 'hm')
    assert.deepEqual([a.seen(), a.openCount(), kinds()], ['', 0, []])
    a.close(true) // Stop, or a failed call: what was held never shows
    assert.deepEqual(kinds(), [])
    a.start('text'); a.delta('text', 'Now long enough')
    assert.deepEqual([a.openCount(), kinds().map((k) => k.split(':')[0])], [3, ['text', 'thinking', 'text']])
    a.finish([text('Hi'), thinking('hm'), text('Now long enough')])
    assert.deepEqual([a.openCount(), kinds()], [0, ['text:Hi', 'thinking:hm', 'text:Now long enough']])
    const b = make()
    b.start('text'); b.delta('text', 'Shown words')
    assert.equal(b.seen(), 'Shown words')
    b.finish([text('Shown words')], () => true) // already in the chat when the call came: blanked
    assert.deepEqual([b.seen(), b.openCount(), kinds().at(-1)], ['', 0, 'text:'])
  } finally { cleanup() }
})

test('TurnState.batch: a call sees what runs beside it, a server-side call and an unknown tool too', async () => {
  let turn: TurnState | undefined, seen: unknown
  const look = tool('acme_look', { run: async (_i, c) => { turn = c.turn; seen = c.turn.batch!.map((b) => [b.id, b.name, !!b.def]); return 'ok' } })
  const server = [{ type: 'server_tool_use', id: 'w1', name: 'web_search', input: {} }, { type: 'web_search_tool_result', tool_use_id: 'w1', content: [] }, { type: 'server_tool_use', id: 'ts1', name: 'tool_search_tool_regex', input: {} }, { type: 'tool_search_tool_result', tool_use_id: 'ts1', content: { type: 'tool_search_tool_search_result', tool_references: [] } }] as unknown as Block[]
  await run([[...server, toolUse('t1', 'acme_look', {}), toolUse('t2', 'acme_nope', {})], [text('done')]], [look], async (c) => {
    await c.go()
    assert.deepEqual(seen, [['t1', 'acme_look', true], ['t2', 'acme_nope', false], ['w1', 'web_search', false]])
    assert.equal(turn!.answered, undefined)
  })
})

test('TurnState.answered: set when the owner writes after a finished reply, not after one that only announced work', async () => {
  for (const [first, want] of [['All 3 tests pass.', 1], ["I'll run the tests now.", undefined]] as const) {
    let turn: TurnState | undefined
    await run([[text(first)], [toolUse('t1', 'acme_look', {})], [text('ok')]], [tool('acme_look', { run: async (_i, c) => { turn = c.turn; return 'ok' } })], async (c) => {
      const hold = holdFirstCall(c.claude)
      await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 'm1', text: 'do the tests pass?' })
      await waitFor(hold.started)
      await c.ctx.loop.sendPrompt({ agentId: c.id, messageId: 's1', text: 'one more' })
      hold.release()
      await c.ctx.loop.idle(c.id)
      assert.deepEqual([turn!.read, turn!.answered], [['m1', 's1'], want], first)
    })
  }
})
