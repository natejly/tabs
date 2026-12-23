import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Entry } from '@boathouse/protocol'
import { mem } from './plugins/optmem/optmem.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { createApp } from './http.js'
import { BlockStreams } from './loop.js'
import { loadCheckpoint, saveCheckpoint } from './checkpoint.js'
import { roomIdle } from './plugins/crew/driver.js'
import { createCrew } from './plugins/crew/store.js'
import { Cast } from './plugins/crew/testcast.js'
import { addMac, FakeBox, FakeClaude, makeCtx, redacted, text, thinking, toolUse, waitFor } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'

const send = (ctxLike: ReturnType<typeof makeCtx>['ctx'], agentId: string, id: string, msg: string, extra: { initiator?: 'task' } = {}) =>
  ctxLike.loop.sendPrompt({ agentId, messageId: id, text: msg, ...extra })
const kinds = (es: Entry[]) => es.map((e) => e.body.kind)

test('loop: memory_note tool round trip produces the expected entries and history', async () => {
  const claude = new FakeClaude([
    [text('Sure, saving that.'), toolUse('tu_1', 'memory_note', { text: 'Favorite color is green' })],
    [text('Saved! Green it is.')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const r = await send(ctx, main.id, 'm1', 'My favorite color is green, remember it')
    assert.deepEqual(r, { dispatched: true, mode: 'started' })
    await ctx.loop.idle(main.id)

    const entries = ctx.tx.page(main.id)
    assert.deepEqual(kinds(entries), ['user_message', 'assistant_text', 'tool_call', 'event_line', 'assistant_text'])
    assert.equal(entries[0].entryId, 'm1')
    const bodies = entries.map((e) => e.body)
    const a1 = bodies[1], tool = bodies[2], a2 = bodies[4]
    assert.deepEqual(a1, { kind: 'assistant_text', text: 'Sure, saving that.', streaming: false, replyTo: 'm1' })
    assert.equal(tool.kind === 'tool_call' && tool.name, 'memory_note')
    assert.equal(tool.kind === 'tool_call' && tool.status, 'done')
    assert.equal(tool.kind === 'tool_call' && tool.toolUseId, 'tu_1')
    assert.deepEqual(a2, { kind: 'assistant_text', text: 'Saved! Green it is.', streaming: false, replyTo: 'm1' })

    const mems = mem(ctx).list(main.id)
    assert.equal(mems.length, 1)
    assert.equal(mems[0].text, 'Favorite color is green')
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')

    // second request carries the append-only history: user, assistant(tool_use), user(tool_result)
    const second = claude.calls[1].messages
    assert.deepEqual(second.map((m) => m.role), ['user', 'assistant', 'user'])
    const result = (second[2].content as { type: string; tool_use_id: string; content: string }[])[0]
    assert.equal(result.type, 'tool_result')
    assert.equal(result.tool_use_id, 'tu_1')
    // volatile date context rides in the (persisted) user message, not the system prompt
    assert.match(JSON.stringify(second[0].content), /\[\w{3} \w{3} \d+ \d{4} \d+:\d{2} [AP]M/)
    assert.doesNotMatch(JSON.stringify(claude.calls[0].system), /\[\w{3} \w{3} \d+ \d{4} \d+:\d{2} [AP]M/)
    assert.equal(claude.calls[0].model, 'claude-cli:claude-opus-5-5') // Bot model '' -> settings.model
    // tools prefix is stable across rounds (prompt caching)
    assert.deepEqual(claude.calls[0].tools, claude.calls[1].tools)

    // idempotent per messageId; the retry reports the mode the first send got
    assert.equal((await send(ctx, main.id, 'm1', 'again')).mode, 'started')
    assert.equal(ctx.tx.page(main.id).length, 5)
  } finally {
    cleanup()
  }
})

test('loop: a thrown tool error is stored bare; only the model result carries the nudge', async () => {
  const claude = new FakeClaude([[toolUse('tu_e', 'memory_note', {})], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'm1', 'remember')
    await ctx.loop.idle(main.id)
    const tool = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'tool_call')
    assert.ok(tool && tool.kind === 'tool_call' && tool.status === 'error')
    const out = tool.output ?? ''
    assert.ok(out && !out.includes('\n'), out) // multi-line output makes the owner's failed-step footer fall back to the generic reason
    const sent = ((claude.calls[1].messages.at(-1)!.content as { content: string }[])[0]!).content
    assert.ok(sent.startsWith(out) && sent.length > out.length, sent) // the nudge still reaches the model
  } finally {
    cleanup()
  }
})

test('loop: gated box_shell is auto-reviewed, executed, and denied calls come back as errors', async () => {
  const box = new FakeBox()
  const claude = new FakeClaude(
    [
      [toolUse('t1', 'box_shell', { command: 'uname -a' })],
      [text('done')],
      [toolUse('t2', 'box_shell', { command: 'rmx everything' })],
      [text('ok, not doing that')],
    ],
    (r) => ({ verdict: JSON.parse(r.user).input.command.startsWith('rm') ? 'block' : 'allow', reason: 'test' }),
  )
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'm1', 'run uname')
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, ['uname -a'])
    let es = ctx.tx.page(main.id)
    assert.deepEqual(kinds(es).filter((k) => k !== 'widget'), ['user_message', 'tool_call', 'approval', 'assistant_text']) // the denied turn also gets a handoff card (handoff plugin); it has its own test
    const appr = es.find((e) => e.body.kind === 'approval')!.body
    assert.equal(appr.kind === 'approval' && appr.status, 'auto_approved')
    const tool = es.find((e) => e.body.kind === 'tool_call')!.body
    assert.equal(tool.kind === 'tool_call' && tool.status, 'done')
    assert.match(tool.kind === 'tool_call' ? (tool.output ?? '') : '', /ran: uname -a/)

    await send(ctx, main.id, 'm2', 'now delete everything')
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, ['uname -a']) // blocked: never ran
    es = ctx.tx.page(main.id)
    const denied = es.filter((e) => e.body.kind === 'tool_call').at(-1)!.body
    assert.equal(denied.kind === 'tool_call' && denied.status, 'denied')
    const lastResult = JSON.stringify(claude.calls[3].messages.at(-1))
    assert.match(lastResult, /is_error/)
  } finally {
    cleanup()
  }
})

test('loop: a box_shell card offers always-approve-in-chat despite the tool def carrying vault', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'git status' })], [text('done')]], () => ({ verdict: 'ask', reason: 'unsure' }))
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'm1', 'status?')
    const appr = () => ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'approval')
    await waitFor(() => !!appr())
    const a = appr()!
    assert.ok(a.kind === 'approval' && a.chatScope === 'box_shell: git status*')
    ctx.approvals.resolve((a as { approvalId: string }).approvalId, 'always-chat')
    await ctx.loop.idle(main.id)
  } finally {
    cleanup()
  }
})

test('loop: messages sent during a run are queued and delivered after it', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const claude = new FakeClaude([
    () => [text('first')],
    () => [text('second')],
  ])
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (claude.calls.length === 0) await gate
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    assert.equal((await send(ctx, main.id, 'a', 'one')).mode, 'started')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'two', queue: true })).mode, 'queued')
    release()
    await ctx.loop.idle(main.id)
    assert.deepEqual(kinds(ctx.tx.page(main.id)), ['user_message', 'user_message', 'assistant_text', 'assistant_text'])
    assert.equal(claude.calls.length, 2)
  } finally {
    cleanup()
  }
})

test('loop: a queued owner message is flagged on its own entry until a turn takes it up; the running turn and its replies never clear it', async () => {
  let go1!: () => void, go2!: () => void
  const gate1 = new Promise<void>((r) => (go1 = r)), gate2 = new Promise<void>((r) => (go2 = r))
  const claude = new FakeClaude([() => [text('first')], () => [text('second')]])
  const orig = claude.stream.bind(claude)
  let entered = 0
  claude.stream = async (req, h) => {
    const n = entered++
    if (n === 0) await gate1
    if (n === 1) await gate2
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const q = (id: string) => (ctx.tx.get(id)!.body as { queued?: boolean }).queued
    await send(ctx, main.id, 'a', 'one')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'two', queue: true })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'c', text: 'three', queue: true })
    assert.deepEqual([q('a'), q('b'), q('c')], [undefined, true, true]) // only the queued ones, not the turn that is running
    go1()
    await waitFor(() => entered === 2) // b and c go in together as the second turn
    assert.deepEqual([q('a'), q('b'), q('c')], [undefined, false, false])
    const d = (id: string) => (ctx.tx.get(id)!.body as { deliveredSeq?: number }).deliveredSeq
    assert.ok(d('b') !== undefined && d('b')! >= ctx.tx.get('b')!.seq, 'release records where it landed') // the client orders by this, not updatedSeq

    go2()
    await ctx.loop.idle(main.id)
  } finally {
    cleanup()
  }
})

test('loop: a Stop that drops a queued message clears its queued flag and marks it unsent', async () => {
  const claude = new FakeClaude([() => [text('first')]])
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => { await new Promise<void>((r) => req.signal?.addEventListener('abort', () => r(), { once: true })); return orig(req, h) }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'one')
    await waitFor(() => ctx.agents.get(main.id)!.status === 'thinking')
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'two', queue: true })
    assert.equal((ctx.tx.get('b')!.body as { queued?: boolean }).queued, true)
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
    assert.deepEqual([(ctx.tx.get('b')!.body as { queued?: boolean }).queued, (ctx.tx.get('b')!.body as { unsent?: boolean }).unsent], [false, true])
  } finally {
    cleanup()
  }
})

test('loop: an owner turn is flagged on the Bot (not the entry); Stop by id ends just it, the queue runs, the flag clears; routine, hidden and Bot messages are never flagged', async () => {
  const claude = new FakeClaude([() => [text('first')], () => [text('second')], () => [text('routine')], () => [text('hidden')], () => [text('bot')]])
  const orig = claude.stream.bind(claude)
  let held = false
  claude.stream = async (req, h) => {
    if (!held && req.source === 'user') { held = true; await new Promise<void>((r) => req.signal?.addEventListener('abort', () => r(), { once: true })) } // the first owner call waits for Stop
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const flag = () => ctx.agents.get(main.id)!.answering
    await send(ctx, main.id, 'a', 'one')
    await waitFor(() => held)
    assert.deepEqual(flag(), ['a'])
    const seq = ctx.tx.get('a')!.updatedSeq
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'two', queue: true })).mode, 'queued')
    assert.equal(ctx.loop.interrupt(main.id, 'zzz'), false)
    assert.equal(ctx.loop.interrupt(main.id, 'a'), true)
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2) // the queued message still ran
    assert.equal(flag(), undefined)
    assert.equal(ctx.tx.get('a')!.updatedSeq, seq) // the message entry is never re-published
    let seen = false
    const off = ctx.hub.subscribe((ch, p) => { if (ch === 'agent' && (p as { answering?: string[] }).answering) seen = true })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'r', text: 'tick', initiator: 'routine' })
    await ctx.loop.idle(main.id)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'h', text: 'quiet', hidden: true })
    await ctx.loop.idle(main.id)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'x', text: 'from a bot', from: { agentId: 'other', name: 'Other', hop: 1 } as never })
    await ctx.loop.idle(main.id)
    off()
    assert.equal(seen, false)
    assert.equal(claude.calls.length, 5)
  } finally { cleanup() }
})

test('loop: a queued message can be sent into the running turn now, or kept as Not sent; a message no longer waiting says so', async () => {
  const claude = new FakeClaude([() => [text('first')], () => [text('after')]])
  const orig = claude.stream.bind(claude)
  let held = false, release = () => {}
  claude.stream = async (req, h) => {
    if (!held && req.source === 'user') { held = true; await new Promise<void>((r) => { release = r }) } // the first turn waits until the test lets it go
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'one')
    await waitFor(() => held)
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'two', queue: true })).mode, 'queued')
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'c', text: 'three', queue: true })).mode, 'queued')
    assert.equal((ctx.tx.get('b')!.body as { queued?: boolean }).queued, true)
    // Send now: out of the queue and a normal bubble at once, placed after the newest entry; a second press neither moves it nor sends it twice
    assert.equal(await ctx.loop.queued(main.id, 'b', 'now'), true)
    const b = ctx.tx.get('b')!.body as { queued?: boolean; steering?: boolean; deliveredSeq?: number }
    assert.equal(b.queued, false); assert.equal(b.steering, false)
    assert.equal(b.deliveredSeq, ctx.tx.get('c')!.seq) // after everything there when it was pressed
    assert.equal(await ctx.loop.queued(main.id, 'b', 'now'), true)
    assert.equal((ctx.tx.get('b')!.body as { deliveredSeq?: number }).deliveredSeq, b.deliveredSeq)
    // Don't send: stays in the chat as Not sent, never reaches the Bot
    assert.equal(await ctx.loop.queued(main.id, 'c', 'cancel'), true)
    assert.equal((ctx.tx.get('c')!.body as { unsent?: boolean }).unsent, true)
    assert.equal(await ctx.loop.queued(main.id, 'c', 'now'), false) // not waiting any more
    assert.equal(await ctx.loop.queued(main.id, 'zzz', 'cancel'), false)
    release()
    await ctx.loop.idle(main.id)
    const sent = JSON.stringify(claude.calls.map((c) => c.messages))
    assert.match(sent, /two/) // the steer reached the model
    assert.doesNotMatch(sent, /three/) // the cancelled one never did
  } finally { cleanup() }
})

test('loop: interrupt aborts the run and marks the pending tool cancelled', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'host_shell', { command: 'sleep 100' })]])
  const { ctx, cleanup } = makeCtx(claude)
  addMac(ctx)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go') // host_shell defaults to needs-approval -> waits
    await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'approval'))
    assert.equal(ctx.loop.interrupt(main.id), true)
    await ctx.loop.idle(main.id)
    const es = ctx.tx.page(main.id)
    const tool = es.find((e) => e.body.kind === 'tool_call')!.body
    assert.equal(tool.kind === 'tool_call' && tool.status, 'cancelled')
    const appr = es.find((e) => e.body.kind === 'approval')!.body
    assert.equal(appr.kind === 'approval' && appr.status, 'stopped')
    assert.equal(ctx.loop.interrupt(main.id), false)
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')
  } finally {
    cleanup()
  }
})

test('loop: the final assistant text carries cumulative turn stats (tokens, cost, tool calls)', async () => {
  const claude = new FakeClaude([
    [text('Looking.'), toolUse('tu_1', 'memory_note', { text: 'x' })],
    [text('Done.')],
  ])
  const stream = claude.stream.bind(claude)
  claude.stream = async (req, h) => ({ ...(await stream(req, h)), usage: { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }) as never
  const { ctx, cleanup } = makeCtx(claude)
  try {
    ctx.settings.put({ model: 'openai:gpt-6.1-sol' }, 'owner') // priced at $2 / $10 so usd stays 6 and under the daily cap
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'm1', 'go')
    await ctx.loop.idle(main.id)
    const texts = ctx.tx.page(main.id).flatMap((e) => (e.body.kind === 'assistant_text' ? [e.body] : []))
    assert.equal(texts.length, 2)
    const last = texts[1].turn!
    assert.equal(last.inputTokens, 2_000_000)
    assert.equal(last.outputTokens, 200_000)
    assert.equal(last.toolCalls, 1)
    assert.equal(last.priced, true)
    assert.equal(last.usd, 6)
    assert.equal(texts[0].turn!.toolCalls, 1)
  } finally { cleanup() }
})

test('loop: thinking text reaches the transcript; redacted/empty keeps a bare entry; blocks and signatures replay next turn', async () => {
  const claude = new FakeClaude([
    [thinking('Plan: check memory\nthen answer', 'sigA'), redacted(), thinking(''), text('Hi'), toolUse('tu_9', 'memory_note', { text: 'x' })],
    [text('done')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'm1', 'hello')
    await ctx.loop.idle(main.id)
    const bodies = ctx.tx.page(main.id).map((e) => e.body)
    const th = bodies.filter((b) => b.kind === 'thinking') as { summary: string; streaming: boolean }[]
    assert.deepEqual(th.map((b) => [b.summary, b.streaming]), [['Plan: check memory\nthen answer', false], ['', false], ['', false]])
    for (const b of th as { ms?: number }[]) assert.ok(typeof b.ms === 'number' && b.ms >= 0, 'a finished thinking block carries how long it took ("Thought for Ns")')
    const replay = JSON.stringify(claude.calls[1].messages[1].content)
    assert.match(replay, /"signature":"sigA"/)
    assert.match(replay, /redacted_thinking/)
  } finally {
    cleanup()
  }
})

test('no inline tool budget: work tools keep running past two rounds', async () => {
  const claude = new FakeClaude([
    [toolUse('a', 'box_shell', { command: 'echo 1' })],
    [toolUse('b', 'box_shell', { command: 'echo 2' })],
    [toolUse('c', 'box_shell', { command: 'echo 3' })],
    [text('done')],
  ])
  const box = new FakeBox()
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.deepEqual(box.commands, ['echo 1', 'echo 2', 'echo 3'])
    assert.equal((ctx.db.prepare("SELECT 1 FROM audit WHERE kind='inline_budget'").all() as unknown[]).length, 0)
  } finally {
    cleanup()
  }
})

test('delegation: a Bot without the agents plugin is not budgeted', async () => {
  const claude = new FakeClaude([1, 2, 3].map((i) => [toolUse(`t${i}`, 'box_shell', { command: `echo ${i}` })]).concat([[text('done')]]))
  const box = new FakeBox()
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: LEGACY_PLUGINS.filter((p) => p !== 'agents') })
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.equal(box.commands.length, 3)
  } finally {
    cleanup()
  }
})

test('loop: plan mode offers only read-only tools + ask_owner + submit_plan, refuses writes, and writes work again after Build', async () => {
  const claude = new FakeClaude([
    [toolUse('p1', 'todo_write', { todos: [{ content: 'x', status: 'pending' }] })],
    [text('ok, planning')],
    [toolUse('p2', 'todo_write', { todos: [{ content: 'x', status: 'pending' }] })],
    [text('built')],
  ])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { planMode: true })
    await send(ctx, main.id, 'pm1', 'plan it')
    await ctx.loop.idle(main.id)
    const offered = claude.calls[0].tools.map((t) => (t as { name: string }).name)
    assert.ok(offered.includes('file_read') && offered.includes('ask_owner') && offered.includes('submit_plan'), offered.join())
    for (const w of ['file_edit', 'box_shell', 'todo_write', 'memory_note', 'task']) assert.ok(!offered.includes(w), `${w} offered in plan mode`)
    assert.match(JSON.stringify(claude.calls[0].messages), /Plan mode is on/)
    const refused = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'tool_call' && b.name === 'todo_write')
    assert.ok(refused && refused.kind === 'tool_call' && refused.status === 'error')
    assert.ok(refused.output!.startsWith('Plan mode: read-only until the owner taps Build'), refused.output)

    ctx.agents.update(main.id, { planMode: false })
    await send(ctx, main.id, 'pm2', 'go')
    await ctx.loop.idle(main.id)
    const after = claude.calls[2].tools.map((t) => (t as { name: string }).name)
    assert.ok(after.includes('todo_write') && !after.includes('submit_plan'), after.join())
    const ok = ctx.tx.page(main.id).map((e) => e.body).filter((b) => b.kind === 'tool_call' && b.name === 'todo_write')
    assert.equal(ok.length, 2)
    assert.ok(ok[1]!.kind === 'tool_call' && ok[1]!.status !== 'error', JSON.stringify(ok[1]))
  } finally {
    cleanup()
  }
})

// ---- loop-turn-lifecycle audit batch ----

for (const [label, second] of [['empty content', []], ['thinking only', [thinking('hmm')]], ['whitespace text', [text('  ')]], ['NO_REPLY', [text('NO_REPLY')]]] as const) {
  test(`L2: an owner turn that ends with ${label} after a tool is nudged once, then says so`, async () => {
    const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], second as never, second as never])
    const { ctx, cleanup } = makeCtx(claude, new FakeBox())
    try {
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
      await send(ctx, main.id, 'a', 'list files')
      await ctx.loop.idle(main.id)
      assert.equal(claude.calls.length, 3)
      assert.match(JSON.stringify(claude.calls[2].messages.at(-1)), /Your reply was empty/)
      const notice = ctx.tx.page(main.id).find((e) => e.body.kind === 'notice')
      assert.ok(notice, 'a notice entry is posted when the nudge did not help')
      assert.equal(ctx.agents.get(main.id)!.status, 'idle')
    } finally { cleanup() }
  })
}

test('L2: the nudge works: a reply after it is posted and no notice appears', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [], [text('Listed it.')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'list files')
    await ctx.loop.idle(main.id)
    const es = ctx.tx.page(main.id)
    assert.ok(es.some((e) => e.body.kind === 'assistant_text' && e.body.text === 'Listed it.'))
    assert.ok(!es.some((e) => e.body.kind === 'notice'))
    // history stays valid: the empty reply is stored as text, never as an empty assistant message
    assert.ok(claude.calls[2].messages.every((m) => typeof m.content === 'string' || m.content.length > 0))
  } finally { cleanup() }
})

const ASK = { title: 'Which account?', confirm: { label: 'Send' } }
const nudged = (req: { messages: unknown[] }) => /Your reply was empty/.test(JSON.stringify(req.messages))

test('L2: a posted ask_owner card then an empty reply is correct: no nudge, no notice', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'ask_owner', ASK)], []])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'email bob')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    assert.ok(!claude.calls.some(nudged))
    const es = ctx.tx.page(main.id)
    assert.ok(!es.some((e) => e.body.kind === 'notice'))
    assert.ok(es.some((e) => e.body.kind === 'widget'))
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')
  } finally { cleanup() }
})

test('L2: ask_owner with invalid input (throws) then empty is still nudged', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'ask_owner', { title: 'x', options: [{ id: 'a', label: 'A' }] })], [], []])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    assert.ok(nudged(claude.calls.at(-1)!), 'the empty reply is nudged')
  } finally { cleanup() }
})

test('L2: ask_owner whose card could not be posted (No card was shown) then empty is still nudged', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'ask_owner', { title: 'x' })], [], []])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  const wt = ctx.plugins.get('core')!.widgets!['core.confirm']!
  const parse = wt.parse
  try {
    wt.parse = () => ({ title: 'x', label: 'Yes', pad: 'y'.repeat(20000) }) as never // real parsers clip fields under the 16 KB cap, so inflate the parsed card to hit widgetPoster's size guard
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    assert.ok(!ctx.tx.page(main.id).some((e) => e.body.kind === 'widget'), 'oversized card must not post')
    assert.match(JSON.stringify(claude.calls[1].messages), /No card was shown/)
    assert.ok(nudged(claude.calls.at(-1)!), 'the empty reply is nudged')
  } finally { wt.parse = parse; cleanup() }
})

test('L2: ask_owner in one round, another tool in a later round, then empty is nudged', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'ask_owner', ASK)], [toolUse('t2', 'box_shell', { command: 'ls' })], [], []])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    assert.ok(nudged(claude.calls.at(-1)!), 'the empty reply is nudged')
  } finally { cleanup() }
})

test('L2: an owner steer riding in with the ask_owner results means the reply is owed: nudged', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'ask_owner', ASK), toolUse('t2', 'box_shell', { command: 'ls' })], [], []])
  const box = new FakeBox()
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    const exec = box.exec.bind(box)
    box.exec = async (a: string, c: string) => { // the steer lands while the round's tools run
      if (c === 'ls') await ctx.loop.sendPrompt({ agentId: main.id, messageId: 's', text: 'no, actually use the work account' })
      return exec(a, c)
    }
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(claude.calls[1].messages), /work account/)
    assert.ok(nudged(claude.calls.at(-1)!), 'the empty reply is nudged')
  } finally { cleanup() }
})

test('L2: the owner answers while the model produces the empty reply after a card: the answer runs as its own turn, no nudge', async () => {
  const claude = new FakeClaude([
    [toolUse('t1', 'ask_owner', ASK)],
    () => { void ctx.loop.sendPrompt({ agentId: main.id, messageId: 'ans', text: 'use the work account' }); return [] },
    [text('Sent.')],
  ])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  const main = ctx.agents.ensureMain()
  try {
    await send(ctx, main.id, 'a', 'email bob')
    await waitFor(() => claude.calls.length >= 3 && ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'Sent.'))
    await ctx.loop.idle(main.id)
    assert.ok(/use the work account/.test(JSON.stringify(claude.calls[2].messages)), 'the answer reaches a later model request')
    assert.ok(!claude.calls.some(nudged), 'no empty-reply nudge in any request')
    assert.ok(ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'Sent.'), 'Sent. posted')
  } finally { cleanup() }
})

test('L2: NO_REPLY stays silent on a proactive (routine) turn', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('NO_REPLY')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { box_shell: 'always-allow' } })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'r', text: 'tick', initiator: 'routine', why: 'r' })
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
    assert.ok(!ctx.tx.page(main.id).some((e) => e.body.kind === 'notice'))
  } finally { cleanup() }
})

test('L3: crew member and host are idle once the floor finishes', async () => {
  const cast = new Cast()
  const { ctx, cleanup } = makeCtx(cast)
  try {
    const a = ctx.agents.create({ name: 'Ann', instructions: 'Ann things' })
    const b = ctx.agents.create({ name: 'Ben', instructions: 'Ben things' })
    const crew = createCrew(ctx, { name: 'Trip', memberIds: [a.id, b.id] })
    cast.say(a.id, { text: 'hello' })
    await ctx.loop.sendPrompt({ agentId: crew.id, messageId: 'm1', text: '@Ann hi' })
    await roomIdle(ctx, crew.id)
    await waitFor(() => ctx.agents.get(a.id)!.status === 'idle' && ctx.agents.get(b.id)!.status === 'idle', 100)
    assert.equal(ctx.agents.get(a.id)!.status, 'idle')
  } finally { cleanup() }
})

test('L4: the kill switch stops background workers of an idle Bot and running shell jobs', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const { task, signal } = ctx.tasks.start(main.id, 'subagent', 'long research')
    const job = ctx.tasks.start(main.id, 'shell', 'sleep 999', undefined, { watchPid: false })
    const coding = ctx.tasks.start(main.id, 'cli', 'coding', undefined, { handle: 'claude-code:x' })
    assert.ok(ctx.loop.interruptAll() >= 2)
    assert.equal(ctx.tasks.get(task.id)!.status, 'cancelled')
    assert.equal(signal.aborted, true)
    assert.equal(ctx.tasks.get(job.task.id)!.status, 'cancelled')
    assert.equal(job.signal.aborted, true)
    assert.equal(ctx.tasks.get(coding.task.id)!.status, 'running') // coding sessions belong to their plugin
  } finally { cleanup() }
})

test('L5: a slow turnEnd hook does not hold the Bot: idle at once, the next message starts a new turn', async () => {
  const claude = new FakeClaude([[text('Hello Nate, noted!')], [text('second')]])
  const orig = claude.review.bind(claude)
  claude.review = async (r) => { if (r.source === 'memory-capture') await new Promise((res) => setTimeout(res, 2500)); return orig(r) }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'My name is Nate and I live in Boston')
    await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && !e.body.streaming))
    await waitFor(() => ctx.agents.get(main.id)!.status === 'idle' && !ctx.loop.hasActiveRun(main.id), 1000)
    const r = await send(ctx, main.id, 'b', 'thanks')
    assert.equal(r.mode, 'started')
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2)
  } finally { cleanup() }
})

test('T2: Stop frees the turn within 500 ms even when the tool ignores the signal', async () => {
  const plugin = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_slow'], outbound: [], defaultEnabled: false,
    tools: [{ name: 'acme_slow', description: 'slow tool ignoring the abort signal', required: [], properties: {}, summary: () => 's', run: () => new Promise<string>((r) => setTimeout(() => r('late result'), 4000)) }],
  }
  const claude = new FakeClaude([[toolUse('t1', 'acme_slow', {})], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    await send(ctx, main.id, 'm', 'go')
    await waitFor(() => ctx.tx.page(main.id).some((e) => e.body.kind === 'tool_call'))
    const t0 = Date.now()
    ctx.loop.interrupt(main.id)
    await ctx.loop.idle(main.id)
    assert.ok(Date.now() - t0 < 500, `idle after ${Date.now() - t0} ms`)
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')
    const call = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'tool_call')
    assert.ok(call && call.kind === 'tool_call' && call.status === 'cancelled')
  } finally { cleanup() }
})

test('T2/L12: a tool past the deadline fails as a timeout and is not retried inside an open plan', async () => {
  let runs = 0
  const plugin = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_hang'], outbound: [], defaultEnabled: false,
    tools: [{ name: 'acme_hang', description: 'never answers', required: [], properties: {}, summary: () => 's', run: () => { runs++; return new Promise<string>(() => {}) } }],
  }
  const claude = new FakeClaude([
    [toolUse('p', 'todo_write', { todos: [{ content: 'one', status: 'in_progress' }] })],
    [toolUse('t1', 'acme_hang', {})],
    [text('it timed out')],
  ])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    ctx.loop.toolDeadlineMs = 100
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    assert.equal(runs, 1)
    const call = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'tool_call' && b.name === 'acme_hang')
    assert.ok(call && call.kind === 'tool_call' && call.status === 'error' && /timed out/.test(call.output ?? ''))
  } finally { cleanup() }
})

test('T2: a tool past the deadline gets its own abort signal and the timeout says it may have partly run', async () => {
  let landed = false
  const plugin = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_slow'], outbound: [], defaultEnabled: false,
    tools: [{ name: 'acme_slow', description: 'honours abort', required: [], properties: {}, summary: () => 's', run: (_i: unknown, c: { signal: AbortSignal }) => new Promise<string>((res) => {
      const tm = setTimeout(() => { landed = true; res('sent') }, 400)
      c.signal.addEventListener('abort', () => clearTimeout(tm), { once: true })
    }) }],
  }
  const claude = new FakeClaude([[toolUse('t1', 'acme_slow', {})], [text('it timed out')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    ctx.loop.toolDeadlineMs = 100
    await send(ctx, main.id, 'm', 'go')
    await ctx.loop.idle(main.id)
    await new Promise((r) => setTimeout(r, 600)) // past what would have been its finish
    assert.equal(landed, false, 'the side effect landed after the model was told it timed out')
    const call = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'tool_call' && b.name === 'acme_slow')
    assert.ok(call && call.kind === 'tool_call' && /timed out/.test(call.output ?? '') && /partly run; check before retrying/.test(call.output ?? ''), call && call.kind === 'tool_call' ? call.output : 'no call')
  } finally { cleanup() }
})

test('T2: a tool waiting on an owner card past the deadline is not aborted', async () => {
  const plugin = {
    id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: ['acme_ask'], outbound: [], defaultEnabled: false, capabilities: ['gate'],
    tools: [{ name: 'acme_ask', description: 'asks inside run', required: [], properties: {}, summary: () => 's', run: async (_i: unknown, c: { ctx: any; t: unknown; signal: AbortSignal; toolUseId: string; toolEntryId: string; source: string }) => {
      const g = await c.ctx.gate.ask({ t: c.t, surface: 'outbound', toolName: 'acme_ask', toolUseId: c.toolUseId, toolEntryId: c.toolEntryId, input: { a: 1 }, summary: 's', detail: 'd', signal: c.signal, source: c.source, strict: true })
      return g.ok ? 'approved' : `declined: ${g.reason}`
    } }],
  }
  const claude = new FakeClaude([[toolUse('t1', 'acme_ask', {})], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [plugin as never])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
    ctx.loop.toolDeadlineMs = 100
    await send(ctx, main.id, 'm', 'go')
    await waitFor(() => ctx.approvals.pending().length === 1)
    await new Promise((r) => setTimeout(r, 350)) // several deadlines while the owner is away
    assert.equal(ctx.approvals.pending().length, 1, 'the card was torn down at the deadline')
    ctx.approvals.resolve(ctx.approvals.pending()[0]!.approvalId, 'allow-once')
    await ctx.loop.idle(main.id)
    const call = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'tool_call' && b.name === 'acme_ask')
    assert.ok(call && call.kind === 'tool_call' && call.status !== 'error' && /approved/.test(call.output ?? ''), call && call.kind === 'tool_call' ? call.output : 'no call')
  } finally { cleanup() }
})

test('A2: Build after submit_plan continues the same plan card with the checkpoint open', async () => {
  const box = new FakeBox()
  let cpAtBuild: ReturnType<typeof loadCheckpoint>
  let main!: { id: string }
  const claude = new FakeClaude([
    [toolUse('sp', 'submit_plan', { title: 'T', summary: 's', steps: ['one', 'two'] })],
    () => { cpAtBuild = loadCheckpoint(ctx.db, main.id); return [toolUse('x1', 'box_shell', { command: 'echo one' })] },
    [toolUse('t2', 'todo_write', { todos: [{ id: 's1', content: 'one', status: 'completed' }, { id: 's2', content: 'two', status: 'in_progress' }] })],
    [text('done')],
  ])
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { planMode: true })
    const app = createApp(ctx, 'tok')
    await send(ctx, main.id, 'u', 'plan it')
    await ctx.loop.idle(main.id)
    const w = ctx.tx.page(main.id).find((e) => e.body.kind === 'widget' && e.body.type === 'core.plan')!
    const r = await app.request(`/api/widgets/${w.entryId}/action`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'build' }) })
    assert.equal(r.status, 200)
    await ctx.loop.idle(main.id)
    assert.ok(cpAtBuild && cpAtBuild.todos.length === 2, 'the checkpoint is still open when the build turn starts')
    const plans = ctx.tx.page(main.id).filter((e) => e.body.kind === 'plan')
    assert.equal(plans.length, 1, 'one plan card, updated in place')
    assert.deepEqual((plans[0].body as { todos: { id?: string; status: string }[] }).todos.map((t) => [t.id, t.status]), [['s1', 'completed'], ['s2', 'in_progress']])
  } finally { cleanup() }
})

test('a routine run never sees or clobbers the chat\'s open plan checkpoint (friction #4 guard)', async () => {
  const claude = new FakeClaude([[text('NO_REPLY')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const cp = { sessionId: main.currentSessionId, source: 'user' as const, todos: [{ id: 's1', content: 'rebuild the deck', status: 'in_progress' as const, dependsOn: [] }], effects: [] }
    saveCheckpoint(ctx.db, main.id, cp)
    await ctx.loop.runIsolated({ agent: main, text: 'refresh the board', wrapAs: 'dash', why: 'r', routine: { id: 'r1', runId: 'x1' } })
    const sent = JSON.stringify(claude.calls[0].messages) + JSON.stringify(claude.calls[0].system)
    assert.doesNotMatch(sent, /rebuild the deck/)
    assert.deepEqual(loadCheckpoint(ctx.db, main.id)?.todos.map((t) => t.content), ['rebuild the deck'], 'the chat plan is untouched')
  } finally { cleanup() }
})

test('F1: interruptAll calls every plugin halt hook, sums its count and survives one that throws', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const orig = ctx.plugins.list.bind(ctx.plugins)
    ctx.plugins.list = (() => [...orig(), { id: 'a', halt: () => 2 }, { id: 'b', halt: () => { throw new Error('boom') } }, { id: 'c', halt: () => {} }, { id: 'd', halt: () => 3 }]) as never
    assert.equal(ctx.loop.interruptAll(), 5)
  } finally { cleanup() }
})

test('loop: an image sent to a model that cannot read images posts one notice per turn, none on a vision model or an unattended run', async () => {
  const png = [{ mediaType: 'image/png', dataBase64: 'AAAA' }]
  const run = async (model: string, initiator?: 'routine') => {
    const claude = new FakeClaude([[text('a'), toolUse('t1', 'memory_note', { text: 'x' })], [text('b'), toolUse('t2', 'memory_note', { text: 'y' })], [text('done')]])
    const { ctx, cleanup } = makeCtx(claude)
    try {
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { model })
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'i1', text: 'solve this', images: png, ...(initiator ? { initiator } : {}) })
      await ctx.loop.idle(main.id)
      assert.equal(claude.calls.length, 3)
      return ctx.tx.page(main.id).filter((e) => e.body.kind === 'notice' && /can't read images/.test((e.body as { text: string }).text)).length
    } finally { cleanup() }
  }
  assert.equal(await run('local:llama-v3p3-70b-instruct'), 1)
  assert.equal(await run('local:llama-v3p2-11b-vision-instruct'), 0)
  assert.equal(await run('openai:gpt-6.1-sol'), 0)
  assert.equal(await run('local:llama-v3p3-70b-instruct', 'routine'), 0)
})

// ---- loop-close hardening (friction 2026-11-07) ----
const withUsage = (claude: FakeClaude) => {
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => ({ ...(await orig(req, h)), usage: { input_tokens: 10, output_tokens: 5 } }) as never
  return claude
}
const open = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => ctx.tx.page(id).filter((e) => (e.body.kind === 'assistant_text' || e.body.kind === 'thinking') && e.body.streaming)

test('A: a SQLite failure in the post-reply bookkeeping logs and the finished reply still closes', async () => {
  const { ctx, cleanup } = makeCtx(withUsage(new FakeClaude([[text('All done.')]])))
  try {
    const main = ctx.agents.ensureMain()
    ctx.usage.setLast = () => { throw new Error('SQLITE_FULL') }
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    const es = ctx.tx.page(main.id)
    assert.deepEqual(open(ctx, main.id), [])
    assert.ok(es.some((e) => e.body.kind === 'assistant_text' && e.body.text === 'All done.' && !e.body.streaming))
    assert.ok(!es.some((e) => e.body.kind === 'error'))
    assert.equal(ctx.agents.get(main.id)!.status, 'idle')
  } finally { cleanup() }
})

test('the context bar records the model that answered: the fallback model when it took over', async () => {
  const claude = withUsage(new FakeClaude([[text('Done.')]]))
  const stream = claude.stream.bind(claude)
  claude.stream = async (req, h) => { req.answeredBy = 'anthropic:claude-sonnet-5-5'; return stream(req, h) }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    const row = ctx.db.prepare("SELECT value FROM settings WHERE key LIKE 'lastReq:%'").get() as { value: string } | undefined
    assert.ok(row, 'a last request was stored')
    assert.equal(JSON.parse(row!.value).model, 'anthropic:claude-sonnet-5-5')
  } finally { cleanup() }
})

test('B: when a turn ends, no streamed block is left open; a leak is closed and logged as an invariant', async () => {
  // finish() never ran for the streamed block (stubbed): the terminal sweep closes it and logs the alarm.
  const claude = new FakeClaude([[text('NO_REPLY')]])
  claude.stream = async (req, h) => { claude.calls.push(req); h.start('text'); h.delta('text', 'Hello there'); return { id: 'm', type: 'message', role: 'assistant', model: req.model, content: [text('NO_REPLY')], stop_reason: 'end_turn' } as never }
  const finish = BlockStreams.prototype.finish
  BlockStreams.prototype.finish = function () {}
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    assert.deepEqual(open(ctx, main.id), [])
    const rows = (ctx.db.prepare("SELECT data FROM audit WHERE kind='invariant'").all() as { data: string }[]).map((r) => JSON.parse(r.data))
    assert.ok(rows.length >= 1) // an owner turn is nudged once, so each round leaks
    assert.match(rows[0].what, /open/)
  } finally { BlockStreams.prototype.finish = finish; cleanup() }
})

test('B: streamed text followed by a final NO_REPLY closes as intended: no alarm, no blank row, what the owner saw stays', async () => {
  const claude = new FakeClaude([[text('NO_REPLY')]])
  claude.stream = async (req, h) => { claude.calls.push(req); h.start('text'); h.delta('text', 'Hello there'); return { id: 'm', type: 'message', role: 'assistant', model: req.model, content: [text('NO_REPLY')], stop_reason: 'end_turn' } as never }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    assert.deepEqual(open(ctx, main.id), [])
    assert.equal((ctx.db.prepare("SELECT 1 FROM audit WHERE kind='invariant'").all() as unknown[]).length, 0)
    const texts = ctx.tx.page(main.id).flatMap((e) => (e.body.kind === 'assistant_text' ? [e.body.text] : []))
    assert.ok(texts.every((t) => t.trim()), `blank row: ${JSON.stringify(texts)}`)
    assert.ok(texts.includes('Hello there'))
  } finally { cleanup() }
})

test('B: a clean turn logs no invariant', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([[text('fine')]]))
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'go')
    await ctx.loop.idle(main.id)
    assert.equal((ctx.db.prepare("SELECT 1 FROM audit WHERE kind='invariant'").all() as unknown[]).length, 0)
  } finally { cleanup() }
})

test('C: a message sent after New chat is not steered into the old chat\'s turn; it runs at once as its own turn and is answered once, in the new chat', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let began = 0
  const claude = new FakeClaude([(req) => [text(JSON.stringify(req.messages).includes('NEWCHATQUESTION') ? 'new answer' : 'old answer')], (req) => [text(JSON.stringify(req.messages).includes('NEWCHATQUESTION') ? 'new answer' : 'old answer')], [text('unexpected')]]) // the new chat's turn calls first while the old one waits on its gate
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (!began++) { began = 1; await gate }
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const oldSid = main.currentSessionId
    await send(ctx, main.id, 'a', 'old question')
    await waitFor(() => began === 1)
    const newSid = ctx.agents.fresh(main.id).currentSessionId
    assert.notEqual(newSid, oldSid)
    const r = await send(ctx, main.id, 'b', 'NEWCHATQUESTION')
    assert.equal(r.mode, 'started')
    await waitFor(() => ctx.tx.page(main.id, undefined, 200, newSid).some((e) => e.body.kind === 'assistant_text')) // while the old chat is still running
    release()
    await ctx.loop.idle(main.id)
    assert.equal(claude.calls.length, 2) // one call per message: b was delivered exactly once
    const inSession = (sid: string) => ctx.tx.page(main.id, undefined, 200, sid).flatMap((e) => (e.body.kind === 'assistant_text' || e.body.kind === 'user_message' ? [`${e.body.kind}:${e.body.text}`] : []))
    assert.deepEqual(inSession(oldSid), ['user_message:old question', 'assistant_text:old answer'])
    assert.deepEqual(inSession(newSid), ['user_message:NEWCHATQUESTION', 'assistant_text:new answer'])
    const sent = claude.calls.map((c) => JSON.stringify(c.messages))
    assert.equal(sent.find((x) => x.includes('old question'))!.includes('NEWCHATQUESTION'), false)
    assert.equal(sent.find((x) => x.includes('NEWCHATQUESTION'))!.includes('old question'), false)
  } finally { cleanup() }
})

test('C2: a message queued in the old chat (Alt+Enter) is answered in the old chat after New chat, and the new chat stays empty', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let began = 0
  const claude = new FakeClaude([[text('first answer')], [text('queued answer')], [text('new chat answer')]])
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (!began++) { began = 1; await gate }
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const oldSid = main.currentSessionId
    await send(ctx, main.id, 'a', 'first question')
    await waitFor(() => began === 1)
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'QUEUED-IN-OLD-CHAT', queue: true })).mode, 'queued')
    const newSid = ctx.agents.fresh(main.id).currentSessionId
    release()
    await ctx.loop.idle(main.id)
    const inSession = (sid: string) => ctx.tx.page(main.id, undefined, 200, sid).flatMap((e) => (e.body.kind === 'assistant_text' || e.body.kind === 'user_message' ? [`${e.body.kind}:${e.body.text}`] : []))
    assert.equal(inSession(oldSid).length, 4)
    assert.ok(inSession(oldSid).includes('assistant_text:queued answer'), 'the queued message is answered where it was asked')
    assert.deepEqual(inSession(newSid), [], 'nothing leaks into the new chat')
    assert.equal(JSON.stringify(ctx.msgs.load(newSid)).includes('QUEUED-IN-OLD-CHAT'), false)
    // and the new chat still works on its own
    await send(ctx, main.id, 'c', 'fresh question')
    await ctx.loop.idle(main.id)
    assert.deepEqual(inSession(newSid), ['user_message:fresh question', 'assistant_text:new chat answer'])
    assert.equal(JSON.stringify(claude.calls[2].messages).includes('QUEUED-IN-OLD-CHAT'), false)
  } finally { cleanup() }
})

const notices = (ctx: ReturnType<typeof makeCtx>['ctx'], id: string) => ctx.tx.page(id).filter((e) => e.body.kind === 'notice' && /without a reply/.test(e.body.text))
for (const [name, silent] of [['thinking only', [thinking('pondering')]], ['empty content', []]] as const) {
  test(`D: an owner turn that ends with no reply and no tool calls (${name}) is nudged once, then gets the notice`, async () => {
    const claude = new FakeClaude([[...silent], [...silent]])
    const { ctx, cleanup } = makeCtx(claude)
    try {
      const main = ctx.agents.ensureMain()
      await send(ctx, main.id, 'a', 'hello?')
      await ctx.loop.idle(main.id)
      assert.equal(claude.calls.length, 2)
      assert.equal(notices(ctx, main.id).length, 1)
    } finally { cleanup() }
  })
}

test('D: an owner turn whose nudged retry answers shows no notice; a task wake ending in NO_REPLY is not nudged', async () => {
  const claude = new FakeClaude([[], [text('Here I am.')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'hello?')
    await ctx.loop.idle(main.id)
    assert.equal(notices(ctx, main.id).length, 0)
    assert.ok(ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'Here I am.'))
  } finally { cleanup() }
  for (const out of [[text('NO_REPLY')], []]) {
    const c2 = new FakeClaude([out, [text('extra')]])
    const m = makeCtx(c2)
    try {
      const main = m.ctx.agents.ensureMain()
      await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'k', text: 'worker finished', initiator: 'task' })
      await m.ctx.loop.idle(main.id)
      assert.equal(c2.calls.length, 1)
      assert.equal(notices(m.ctx, main.id).length, 0)
    } finally { m.cleanup() }
  }
})

test('E: a task wake preempted by the owner and re-run keeps ONE copy of its text in history, plus a short resume note', async () => {
  const claude = new FakeClaude([[], [text('hi')], [text('worker result noted')]])
  const orig = claude.stream.bind(claude)
  let hung = 0
  claude.stream = async (req, h) => {
    if (hung++ === 0) { claude.calls.push(req); return new Promise((_, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted')))) }
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'k1', 'WORKER-RESULT-XYZ', { initiator: 'task' })
    await waitFor(() => hung === 1)
    await send(ctx, main.id, 'u1', 'hello')
    await ctx.loop.idle(main.id)
    const last = JSON.stringify(claude.calls.at(-1)!.messages)
    assert.equal(claude.calls.at(-1)!.source, 'task')
    assert.equal(last.split('WORKER-RESULT-XYZ').length - 1, 1) // not appended twice
    assert.match(last, /interrupted/)
    assert.ok(ctx.tx.page(main.id).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'worker result noted'))
  } finally { cleanup() }
})

test('G: a full Stop that drops a queued worker result posts a notice saying where it is, and replays nothing', async () => {
  const claude = new FakeClaude([[], [text('replayed?')]])
  const orig = claude.stream.bind(claude)
  let hung = 0
  claude.stream = async (req, h) => {
    if (hung++ === 0) return new Promise((_, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted'))))
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u1', 'work on it')
    await waitFor(() => hung === 1)
    assert.equal((await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'k1', text: 'RESULT-A', initiator: 'task', why: 'Subagent "Scan" finished', hidden: true, plain: true })).mode, 'queued')
    assert.equal(ctx.loop.interrupt(main.id), true)
    await ctx.loop.idle(main.id)
    const ns = ctx.tx.page(main.id).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
    assert.equal(ns.length, 1)
    assert.match(ns[0], /Subagent "Scan" finished/)
    assert.match(ns[0], /Dev mode/, 'a subagent result is listed only in Dev mode, under Settings > Safety > Activity')
    assert.doesNotMatch(ns[0], /Coding tab/)
    assert.equal(claude.calls.length, 0) // the hung call never recorded, and nothing was replayed
  } finally { cleanup() }
})

test('G3: a full Stop that drops a queued owner message says so in that message\'s chat only, once, and replays nothing', async () => {
  const claude = new FakeClaude([[], [text('replayed?')]])
  const orig = claude.stream.bind(claude)
  let hung = 0
  claude.stream = async (req, h) => {
    if (hung++ === 0) return new Promise((_, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted'))))
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const oldSid = main.currentSessionId
    await send(ctx, main.id, 'u1', 'long job')
    await waitFor(() => hung === 1)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u2', text: 'queued in the old chat', queue: true })
    const newSid = ctx.agents.fresh(main.id).currentSessionId
    assert.equal(ctx.loop.interrupt(main.id), true)
    await ctx.loop.idle(main.id)
    const ns = (sid: string) => ctx.tx.page(main.id, undefined, 200, sid).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
    assert.equal(ns(oldSid).filter((t) => /was not sent/.test(t)).length, 1, 'the old chat\'s queued message')
    const u2 = ctx.tx.get('u2')!.body
    assert.ok(u2.kind === 'user_message' && u2.unsent === true, 'the bubble is marked Not sent')
    assert.deepEqual(ns(newSid).filter((t) => !/fresh conversation/.test(t)), [], 'nothing from the old chat in the new one')
    assert.equal(claude.calls.length, 0)
  } finally { cleanup() }
})

test('G4: an old chat\'s reply finishing after New chat leaves nothing in the current chat', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let began = 0
  const claude = new FakeClaude([[text('first answer')], [text('queued answer')]])
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => {
    if (!began++) { began = 1; await gate }
    return orig(req, h)
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'a', 'first question')
    await waitFor(() => began === 1)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'b', text: 'queued in the old chat', queue: true })
    const newSid = ctx.agents.fresh(main.id).currentSessionId
    release()
    await ctx.loop.idle(main.id)
    const ns = ctx.tx.page(main.id, undefined, 200, newSid).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
    assert.deepEqual(ns.filter((t) => !/fresh conversation/.test(t)), [], 'no pointer to the other thread')
  } finally { cleanup() }
})

test('G5: the Stop notice for a dropped job result names the place the owner can really look', async () => {
  const claude = new FakeClaude([[]])
  claude.stream = async (req) => new Promise((_, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted'))))
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await send(ctx, main.id, 'u1', 'work on it')
    await waitFor(() => claude.calls.length === 0 && (ctx.loop as unknown as { runs: Map<string, unknown> }).runs.has(main.currentSessionId))
    for (const [i, why] of ['Background job "Build" finished'].entries()) await ctx.loop.sendPrompt({ agentId: main.id, messageId: `k${i}`, text: 'R', initiator: 'task', why, hidden: true, plain: true })
    assert.equal(ctx.loop.interrupt(main.id), true)
    await ctx.loop.idle(main.id)
    const ns = ctx.tx.page(main.id).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
    assert.equal(ns.length, 1)
    assert.match(ns[0], /Dev mode.*Tasks/)
  } finally { cleanup() }
})

test('loop: a failed tool writes a redacted one-line reason to the trace, never a secret', async () => {
  const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwx'
  const boom: PluginManifest = {
    id: 'faketrace', name: 'Fake', icon: 'x', version: '1.0.0', description: 'f', hot: ['boom'], outbound: [], defaultEnabled: true,
    tools: [{ name: 'boom', description: 'd', properties: {}, required: [], readOnly: true, summary: () => 'boom', run: async () => { throw new Error(`upstream 401 Bearer abc123def456ghi789jkl012mno ${KEY}\nsecond line`) } }],
  }
  const claude = new FakeClaude([[toolUse('tu_s', 'boom', { note: 'INPUTBODY' })], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [boom])
  const rows: Record<string, unknown>[] = []
  ctx.trace.event = (r) => { rows.push(r) }
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'faketrace'] })
    await send(ctx, main.id, 'm1', 'go')
    await ctx.loop.idle(main.id)
    const row = rows.find((r) => r.type === 'tool' && r.name === 'boom')
    assert.equal(row?.status, 'error')
    const err = row!.error as string
    assert.match(err, /upstream 401/)
    assert.ok(!err.includes(KEY) && !err.includes('abc123def456') && !err.includes('\n') && !err.includes('second line') && err.length <= 200, err)
    assert.ok(!JSON.stringify(row).includes('INPUTBODY'))
  } finally {
    cleanup()
  }
})
