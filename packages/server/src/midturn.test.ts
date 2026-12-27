import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, Msg } from './claude.js'
import { kvGet, kvSet } from './db.js'
import { FakeBox, FakeClaude, holdFirstCall, makeCtx, text, toolUse, waitFor } from './testutil.js'

type Ctx = ReturnType<typeof makeCtx>['ctx']
const send = (ctx: Ctx, agentId: string, id: string, msg: string, extra: { queue?: boolean; now?: boolean; parallel?: boolean } = {}) => ctx.loop.sendPrompt({ agentId, messageId: id, text: msg, ...extra })
const flags = (ctx: Ctx, id: string) => { const b = ctx.tx.get(id)!.body; assert.equal(b.kind, 'user_message'); return b as Extract<typeof b, { kind: 'user_message' }> }
const blocksOf = (m: Msg): Block[] => (typeof m.content === 'string' ? [{ type: 'text', text: m.content } as Block] : (m.content as Block[]))
const HEAD = 'The user sent a new message while you were working'
const slowTool = (ms: number) => ({
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_slow'], outbound: [], defaultEnabled: false,
  tools: [{ name: 'acme_slow', description: 'slow', required: [], properties: {}, readOnly: true, summary: () => 's', run: () => new Promise<string>((res) => setTimeout(() => res('done'), ms)) }],
})
/** A model step that streams a few words, then hangs until its request is aborted (like a long generation being cut). */
function hangFirst(claude: FakeClaude): { aborted(): boolean; started(): boolean } {
  let aborted = false
  let started = false
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (started) return orig(req, h)
    started = true
    h.start('text'); h.delta('text', 'half a thou')
    await new Promise<void>((_, rej) => req.signal?.addEventListener('abort', () => { aborted = true; rej(new Error('aborted')) }))
    return orig(req, h)
  }
  return { aborted: () => aborted, started: () => started }
}

test('plain Enter mid-turn: no model cut, no triage call, read with the next tool result of the SAME turn, framed like Claude Code', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [slowTool(300) as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    let interrupts = 0
    ;(claude as { interrupt?: () => boolean }).interrupt = () => (interrupts++, true)
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    const t0 = Date.now()
    assert.equal((await send(ctx, main.id, 's1', 'also check B')).mode, 'steered')
    assert.ok(Date.now() - t0 < 50, 'the send returns at once (no batching wait)')
    assert.equal(flags(ctx, 's1').steering, true) // muted at once
    assert.equal(claude.calls.length, 1) // not read while the tool runs
    await ctx.loop.idle(main.id)
    assert.equal(interrupts, 0)
    assert.equal(claude.calls.length, 2) // one turn: the tool round carried it
    assert.ok(claude.calls.every((c) => c.tools.length > 0), 'no triage-style tool-less call')
    const last = blocksOf(claude.calls[1].messages.at(-1)!)
    assert.equal(last[0].type, 'tool_result')
    const texts = last.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text)
    assert.ok(texts.some((x) => x.startsWith(HEAD)))
    assert.ok(texts.includes('also check B'))
    assert.ok(texts.some((x) => /^Address the message above as you continue this turn/.test(x)))
    const b = flags(ctx, 's1')
    assert.ok(!b.steering && typeof b.deliveredSeq === 'number') // delivered when the model read it
  } finally { cleanup() }
})

test('several quick messages mid-turn all go in at the same boundary, in order, each framed on its own', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [slowTool(200) as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    for (const n of ['one', 'two', 'three']) await send(ctx, main.id, `s-${n}`, n)
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    const texts = blocksOf(claude.calls[1].messages.at(-1)!).filter((b) => b.type === 'text').map((b) => (b as { text: string }).text)
    assert.deepEqual(texts.filter((x) => x.startsWith(HEAD)), [1, 2, 3].map((i) => `${HEAD}: (${i} of 3)`))
    assert.deepEqual(texts.filter((x) => ['one', 'two', 'three'].includes(x)), ['one', 'two', 'three'])
  } finally { cleanup() }
})

test('a message sent while the turn writes its last reply runs right after it, in the same turn, with no extra wait', async () => {
  const claude = new FakeClaude([[text('first')], [text('second')]])
  const hold = holdFirstCall(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'hi')
    await waitFor(hold.started)
    await send(ctx, main.id, 's1', 'one more')
    const t0 = Date.now()
    hold.release()
    await waitFor(() => claude.calls.length === 2)
    assert.ok(Date.now() - t0 < 300)
    await ctx.loop.idle(main.id)
    assert.ok(!flags(ctx, 's1').steering && !flags(ctx, 's1').queued)
  } finally { cleanup() }
})

test('send now (⌘Enter): cuts the model step in flight with the loop\'s own abort when the client has no interrupt, keeps what streamed, delivers at once', async () => {
  const claude = new FakeClaude([[text('after the cut')]])
  const hang = hangFirst(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'write me an essay')
    await waitFor(hang.started)
    const t0 = Date.now()
    assert.equal((await send(ctx, main.id, 's1', 'stop, do X', { now: true })).mode, 'steered')
    await waitFor(() => claude.calls.length === 1)
    assert.ok(Date.now() - t0 < 500)
    assert.equal(hang.aborted(), true)
    await ctx.loop.idle(main.id)
    const roles = claude.calls[0].messages.map((m) => m.role)
    assert.deepEqual(roles, ['user', 'assistant', 'user']) // alternation holds across the cut
    assert.match(JSON.stringify(claude.calls[0].messages[1]), /cut this reply here/)
    assert.match(JSON.stringify(claude.calls[0].messages[2]), /stop, do X/)
    assert.ok(!flags(ctx, 's1').steering)
  } finally { cleanup() }
})

test('send now uses the client\'s own interrupt when it has one (and a plain message never does)', async () => {
  const claude = new FakeClaude([[text('first')], [text('second')], [text('third')]])
  const hold = holdFirstCall(claude)
  let interrupted = 0
  ;(claude as { interrupt?: () => boolean }).interrupt = () => (interrupted++, hold.release(), true)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await waitFor(hold.started)
    await send(ctx, main.id, 'p', 'plain one')
    assert.equal(interrupted, 0)
    await send(ctx, main.id, 'n', 'now one', { now: true })
    assert.equal(interrupted, 1)
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})

test('⌘Enter on an empty box: pushes what is queued now; idle does nothing', async () => {
  const claude = new FakeClaude([[text('after the cut')]])
  const hang = hangFirst(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    assert.equal(ctx.loop.sendNow(main.id), 0) // idle: nothing
    await send(ctx, main.id, 'a', 'long job')
    await waitFor(hang.started)
    assert.equal((await send(ctx, main.id, 'q', 'queued thing', { queue: true })).mode, 'queued')
    assert.equal(flags(ctx, 'q').queued, true)
    assert.equal(ctx.loop.sendNow(main.id), 1)
    const placed = flags(ctx, 'q') as { queued?: boolean; steering?: boolean; deliveredSeq?: number }
    assert.ok(!placed.queued && !placed.steering && typeof placed.deliveredSeq === 'number') // a normal bubble at once, not when the model reads it
    await waitFor(() => claude.calls.length === 1)
    assert.match(JSON.stringify(claude.calls[0].messages.at(-1)), /queued thing/)
    assert.equal(hang.aborted(), true)
    await ctx.loop.idle(main.id)
    const q = flags(ctx, 'q') as { queued?: boolean; steering?: boolean; deliveredSeq?: number }
    assert.ok(!q.queued && !q.steering)
    assert.equal(q.deliveredSeq, placed.deliveredSeq) // reading it did not move the bubble
    assert.equal(ctx.loop.sendNow(main.id), 0)
  } finally { cleanup() }
})

test('the owner\'s explicit "send as new request" starts a side turn; a plain message never does, whatever it says', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const claude = new FakeClaude([[text('A done')], [text('side')], [text('after steer')]])
  const orig = claude.stream.bind(claude)
  let held = false
  claude.stream = async (req, h) => {
    if (!held) { held = true; await gate }
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'summarize my inbox')
    await waitFor(() => held)
    assert.equal((await send(ctx, main.id, 'p', 'what time is it? unrelated question')).mode, 'steered') // plain: into the turn
    assert.equal((await send(ctx, main.id, 'n', 'a brand new thing', { parallel: true })).mode, 'started') // explicit: a side turn
    await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && e.body.replyTo === 'n'))
    release()
    await ctx.loop.idle(main.id)
    assert.ok(!claude.calls.some((c) => c.source === ('triage' as never)))
  } finally { cleanup() }
})

test('bubble never sticks: a steer pending when the turn fails, or Stop lands, ends up delivered, or Not sent, never queued', async () => {
  // turn fails with a steer pending: the steer runs as the next turn
  {
    const claude = new FakeClaude([[text('unused')], [text('answers b')]])
    const orig = claude.stream.bind(claude)
    let n = 0
    claude.stream = async (req, h) => { if (n++ === 0) { await new Promise((r) => setTimeout(r, 30)); throw Object.assign(new Error('bad request'), { status: 400 }) } return orig(req, h) }
    const { ctx, cleanup } = makeCtx(claude)
    try {
      const main = ctx.agents.ensureMain()
      await send(ctx, main.id, 'a', 'go')
      await send(ctx, main.id, 'b', 'second ask')
      await ctx.loop.idle(main.id)
      const b = flags(ctx, 'b')
      assert.ok(!b.steering && !b.queued)
      assert.match(JSON.stringify(claude.calls.at(-1)!.messages), /second ask/)
    } finally { cleanup() }
  }
  // Stop with a steer pending: Not sent, never a stuck chip
  {
    const claude = new FakeClaude([[text('x')]])
    const hold = holdFirstCall(claude)
    const { ctx, cleanup } = makeCtx(claude)
    try {
      const main = ctx.agents.ensureMain()
      await send(ctx, main.id, 'a', 'go')
      await waitFor(hold.started)
      await send(ctx, main.id, 'b', 'second ask')
      ctx.loop.interrupt(main.id)
      hold.release()
      await ctx.loop.idle(main.id)
      const b = flags(ctx, 'b')
      assert.ok(!b.steering && !b.queued && b.unsent === true)
    } finally { cleanup() }
  }
})

test('after a restart a persisted queued or steering message runs at once and its bubble is a normal one', async () => {
  const claude = new FakeClaude([[text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'left behind', initiator: 'user', queued: true, steering: true }, undefined, 'q1')
    kvSet(ctx.db, `queue:${main.id}`, JSON.stringify([{ messageId: 'q1', text: 'left behind', initiator: 'user', at: Date.now(), held: true, steer: true }]))
    ctx.loop.resume()
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[0].messages.at(-1)), /left behind/)
    const b = flags(ctx, 'q1')
    assert.ok(!b.queued && !b.steering)
  } finally { cleanup() }
})

test('after a restart a waiting bubble no restored queue holds (another chat, or lost before it was saved) is Not sent, never left Queued', async () => {
  const claude = new FakeClaude([[text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const add = (id: string, extra: Record<string, unknown>) => ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: id, initiator: 'user', ...extra }, undefined, id)
    add('other', { queued: true }); add('lost', { steering: true }); add('kept', { queued: true })
    const at = Date.now()
    kvSet(ctx.db, `queue:${main.id}`, JSON.stringify([
      { messageId: 'other', text: 'other', initiator: 'user', at, held: true, sid: 'an-older-chat' }, // filtered out by resume: nothing will ever run it
      { messageId: 'kept', text: 'kept', initiator: 'user', at, held: true, sid: main.currentSessionId },
    ]))
    ctx.loop.resume()
    await ctx.loop.idle(main.id)
    for (const id of ['other', 'lost']) { const b = flags(ctx, id); assert.ok(!b.queued && !b.steering && b.unsent === true, id) }
    const k = flags(ctx, 'kept')
    assert.ok(!k.queued && !k.unsent) // the restored one still runs and reads as delivered
    assert.match(JSON.stringify(claude.calls[0].messages.at(-1)), /kept/)
  } finally { cleanup() }
})

test('edit/remove a waiting message: withdrawn from the queue and the kv copy; refused ("already sent") once the model read it', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [slowTool(400) as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 's1', 'first words')
    await send(ctx, main.id, 's2', 'second words')
    await send(ctx, main.id, 's3', 'third words')
    const queued = () => (JSON.parse(kvGet(ctx.db, `queue:${main.id}`) ?? '[]') as { messageId: string }[]).map((q) => q.messageId)
    assert.deepEqual(queued(), ['s1', 's2', 's3'])
    assert.equal(await ctx.loop.queued(main.id, 's2', 'edit'), true) // withdrawn: its words go back to the composer
    assert.equal(flags(ctx, 's2').withdrawn, true)
    assert.equal(flags(ctx, 's2').steering, false)
    assert.equal(await ctx.loop.queued(main.id, 's2', 'edit'), false) // a second edit finds nothing waiting
    assert.equal(await ctx.loop.queued(main.id, 's3', 'remove'), true)
    assert.deepEqual(queued(), ['s1']) // the persisted queue reflects both
    await ctx.loop.idle(main.id)
    const texts = claude.calls[1].messages.flatMap((m) => blocksOf(m)).filter((b) => b.type === 'text').map((b) => (b as { text: string }).text)
    assert.ok(texts.includes('first words'))
    assert.ok(!texts.includes('second words') && !texts.includes('third words'), 'withdrawn words never reach the model')
    // The race: the edit arrives after delivery. Refused, and the delivered message is untouched.
    assert.equal(await ctx.loop.queued(main.id, 's1', 'edit'), false)
    assert.ok(!flags(ctx, 's1').withdrawn)
    assert.equal(typeof flags(ctx, 's1').deliveredSeq, 'number')
  } finally { cleanup() }
})

// ---- audit A03: steer / cancel / preempt ----
const endTool = (ms: number) => ({
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_end'], outbound: [], defaultEnabled: false,
  tools: [{ name: 'acme_end', description: 'ends', required: [], properties: {}, readOnly: true, endsTurn: true, summary: () => 's', run: () => new Promise<string>((res) => setTimeout(() => res('done'), ms)) }],
})
const steerFlag = (ctx: Ctx, sid: string) => (ctx.loop as unknown as { steerPending: Set<string> }).steerPending.has(sid)

test('A03 loop-turns-01: removing or cancelling the only waiting steer clears the steer flag; cancel also withdraws the approvals note', async () => {
  for (const action of ['remove', 'cancel'] as const) {
    const claude = new FakeClaude([[toolUse('t1', 'acme_slow', {})], [text('done')]])
    const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [slowTool(300) as never])
    try {
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
      await send(ctx, main.id, 'a', 'go')
      await waitFor(() => claude.calls.length === 1)
      await send(ctx, main.id, 's1', 'never mind')
      assert.equal(steerFlag(ctx, main.currentSessionId), true)
      assert.equal(await ctx.loop.queued(main.id, 's1', action), true)
      assert.equal(steerFlag(ctx, main.currentSessionId), false, action)
      const told = (ctx.approvals as unknown as { steersFor(a: string, s?: string): unknown[] }).steersFor(main.id, main.currentSessionId)
      assert.equal(told.length, 0, `${action}: the cancelled words are not left for the next approval card`)
      await ctx.loop.idle(main.id)
    } finally { cleanup() }
  }
})

test('A03 loop-turns-02: a steer taken at an endsTurn tool round gets one more model round', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'acme_end', {})], [text('answered the steer')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox(), [endTool(300) as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    await send(ctx, main.id, 'a', 'go')
    await waitFor(() => claude.calls.length === 1)
    await send(ctx, main.id, 's1', 'also cover B')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2, 'the steer is read by a second round')
    assert.match(JSON.stringify(claude.calls[1].messages.at(-1)), /also cover B/)
  } finally { cleanup() }
})

test('A03 loop-turns-14: a steer typed while a reply that trips a nudge is written is read before the nudge', async () => {
  const claude = new FakeClaude([[text('I will remove the old branch:')], [text('ok, kept it')]])
  const hold = holdFirstCall(claude)
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'clean up')
    await waitFor(() => hold.started())
    assert.equal((await send(ctx, main.id, 's1', 'wait, keep it')).mode, 'steered')
    hold.release()
    await ctx.loop.idle(main.id)
    const second = JSON.stringify(claude.calls[1].messages.at(-1))
    assert.match(second, /wait, keep it/)
    assert.doesNotMatch(second, /make the call now/)
  } finally { cleanup() }
})
