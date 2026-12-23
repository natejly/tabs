import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, Msg } from './claude.js'
import { ack } from './plugins/steerack/ack.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

// A message sent while a Bot works must leave the Queued state exactly once it is read (mid-turn or as the next turn), stay that way after a reload, and never be sent twice by Send now.
type Ctx = ReturnType<typeof makeCtx>['ctx']
const send = (ctx: Ctx, agentId: string, id: string, msg: string, extra: { queue?: boolean } = {}) => ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, ...extra })
const flags = (ctx: Ctx, id: string) => { const b = ctx.tx.get(id)!.body; assert.equal(b.kind, 'user_message'); return b as Extract<typeof b, { kind: 'user_message' }> }
const waiting = (ctx: Ctx, agentId: string) => ctx.tx.waitingMessages(agentId).map((e) => e.entryId)
const blocksOf = (m: Msg): Block[] => (typeof m.content === 'string' ? [{ type: 'text', text: m.content } as Block] : (m.content as Block[]))
const timesSeen = (claude: FakeClaude, words: string) => claude.calls.at(-1)!.messages.flatMap(blocksOf).filter((b) => b.type === 'text' && (b as { text: string }).text.includes(words)).length
const slowTool = (ms: number) => ({
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_slow'], outbound: [], defaultEnabled: false,
  tools: [{ name: 'acme_slow', description: 'slow', required: [], properties: {}, readOnly: true, summary: () => 's', run: () => new Promise<string>((res) => setTimeout(() => res('done'), ms)) }],
})
function setup(script: ConstructorParameters<typeof FakeClaude>[0], ms = 300) {
  const claude = new FakeClaude(script)
  const made = makeCtx(claude, new FakeBox(), [slowTool(ms) as never])
  const main = made.ctx.agents.ensureMain()
  made.ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
  return { claude, ...made, main }
}

test('mid-turn steer: read once, no longer waiting, and Send now afterwards is refused without a second send', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('on it')]])
  try {
    await send(ctx, main.id, 'a', 'find a seller')
    await waitFor(() => claude.calls.length === 1)
    assert.equal((await send(ctx, main.id, 's1', 'go lowball him')).mode, 'steered')
    assert.equal(flags(ctx, 's1').steering, true)
    await ctx.loop.idle(main.id)
    assert.equal(flags(ctx, 's1').steering, false)
    assert.equal(timesSeen(claude, 'go lowball him'), 1)
    assert.deepEqual(waiting(ctx, main.id), [])
    const calls = claude.calls.length
    assert.equal(await ctx.loop.queued(main.id, 's1', 'now'), false) // the route answers 409
    assert.equal(ctx.loop.isBusy(main.id), false)
    assert.equal(claude.calls.length, calls, 'nothing sent again')
    assert.equal(await ctx.loop.sendPrompt({ agentId: main.id, messageId: 's1', text: 'go lowball him' }).then(() => claude.calls.length), calls, 'a resend of the same id is deduped')
  } finally { cleanup() }
})

test('next-turn queued message: taken up by the next turn, no longer waiting, Send now refused', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('first done')], [text('second done')]])
  try {
    await send(ctx, main.id, 'a', 'first')
    await waitFor(() => claude.calls.length === 1)
    assert.equal((await send(ctx, main.id, 'q1', 'then this', { queue: true })).mode, 'queued')
    assert.equal(flags(ctx, 'q1').queued, true)
    await ctx.loop.idle(main.id)
    assert.equal(flags(ctx, 'q1').queued, false)
    assert.equal(typeof flags(ctx, 'q1').deliveredSeq, 'number')
    assert.equal(claude.calls.length, 3)
    assert.equal(timesSeen(claude, 'then this'), 1)
    assert.equal(await ctx.loop.queued(main.id, 'q1', 'now'), false)
    assert.equal(claude.calls.length, 3)
  } finally { cleanup() }
})

test('a steer acknowledgement is tagged ack (not an answer) and does not mark the steer read', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('done')]], 400)
  try {
    claude.reviewer = () => ({ ack: 'Got it, finding the seller on eBay.' })
    await send(ctx, main.id, 'a', 'shop on amazon')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 's1', 'look on ebay instead')
    await ack(ctx, { agentId: main.id, sessionId: main.currentSessionId, since: 0, messageId: 's1', text: 'look on ebay instead' })
    const a = ctx.tx.page(main.id).find((e) => e.body.kind === 'assistant_text' && e.body.text.startsWith('Got it'))
    assert.ok(a && a.body.kind === 'assistant_text' && a.body.ack === true && a.body.replyTo === 's1')
    assert.equal(flags(ctx, 's1').steering, true, 'still waiting: the model has not read it')
    await ctx.loop.idle(main.id)
    assert.equal(flags(ctx, 's1').steering, false)
  } finally { cleanup() }
})

test('reload: a consumed steer is not resurrected, and no turn replays it', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  try {
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 's1', 'and this')
    await ctx.loop.idle(main.id)
    const calls = claude.calls.length
    ctx.loop.resume()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, calls)
    const b = flags(ctx, 's1')
    assert.ok(!b.steering && !b.queued && !b.unsent)
  } finally { cleanup() }
})

test('a waiting flag no queue holds is settled when the run ends: read becomes a normal bubble, never read becomes Not sent', async () => {
  const { claude, ctx, cleanup, main } = setup([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  try {
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    // Simulate a path that dropped the flags' clearing: the running turn's own message (read: its row is in history) and an orphan nobody holds.
    ctx.tx.update('a', { steering: true })
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'orphan words', initiator: 'user', steering: true }, undefined, 'orph')
    await ctx.loop.idle(main.id)
    assert.ok(!flags(ctx, 'a').steering && !flags(ctx, 'a').unsent)
    assert.ok(!flags(ctx, 'orph').steering && flags(ctx, 'orph').unsent)
    assert.deepEqual(waiting(ctx, main.id), [])
  } finally { cleanup() }
})

test('Send now on a stale Queued bubble (nothing holds it) settles it and sends nothing', async () => {
  const { claude, ctx, cleanup, main } = setup([[text('hi')]])
  try {
    await send(ctx, main.id, 'a', 'hello')
    await ctx.loop.idle(main.id)
    ctx.tx.update('a', { steering: true }) // stale: read already
    const calls = claude.calls.length
    assert.equal(await ctx.loop.queued(main.id, 'a', 'now'), false)
    assert.equal(flags(ctx, 'a').steering, false)
    assert.ok(!flags(ctx, 'a').unsent)
    assert.equal(claude.calls.length, calls)
    assert.equal(ctx.loop.isBusy(main.id), false)
  } finally { cleanup() }
})
