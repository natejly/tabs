import { INVALID_ARGS } from './providers/wire.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { errorNudge, givesUp, untriedRoutes } from './feel.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse } from './testutil.js'

test('givesUp: give-up phrasing yes, approvals and normal answers no', () => {
  for (const t of ["I can't do that.", 'I cannot access it.', "I'm unable to open the file.", "I wasn't able to find it.", "I don't have access to that.", "You'll need to do this yourself."]) assert.equal(givesUp(t), true, t)
  for (const t of ["I can't wait to dig in.", "I can't do that without your approval.", 'Permission was denied, so I stopped.', 'The Mac declined it.', "I can't pick: A or B?", 'Here is the answer: 42.']) assert.equal(givesUp(t), false, t)
})

test('untriedRoutes: offered and not yet used groups only', () => {
  const r = untriedRoutes(['web_search', 'box_shell', 'host_run', 'memory_note'], new Set(['web_fetch']))
  assert.equal(r.length, 2)
  assert.match(r.join(), /box_\*/)
  assert.match(r.join(), /host_\*/)
  assert.deepEqual(untriedRoutes(['web_search'], new Set(['web_search'])), [])
  assert.deepEqual(untriedRoutes(['memory_note'], new Set()), [])
})

test('errorNudge: alternatives until the persistence limit, then stop and report', () => {
  const u = ['the web']
  assert.match(errorNudge('web_fetch', 'boom\nmore', 0, 'high', u), /Reason: boom more\. .*Try an alternative: the web/)
  assert.match(errorNudge('x', 'e', 3, 'high', u), /Try an alternative/)
  assert.match(errorNudge('x', 'e', 4, 'high', u), /Stop and tell the owner plainly which step failed.*not done/)
  assert.match(errorNudge('x', 'e', 0, 'high', u), /say which step failed and that it is not done/)
  assert.match(errorNudge('x', 'e', 1, 'low', u), /Stop and tell the owner/)
  assert.match(errorNudge('x', 'e', 0, 'low', u), /Try an alternative/)
  assert.match(errorNudge('x', 'e', 2, 'normal', u), /Stop and tell the owner/)
  assert.equal(errorNudge('x', 'e'.repeat(500), 0, 'high', []).includes('e'.repeat(201)), false)
})

test('errorNudge: failures count per tool; the run total stops at twice the limit', () => {
  assert.match(errorNudge('b', 'e', 0, 'low', [], 1), /Try a different approach/) // another tool failed once; this one is fresh
  assert.match(errorNudge('b', 'e', 0, 'low', [], 3), /Stop and tell the owner/) // 2x the low limit of 2, minus this call
  assert.match(errorNudge('b', 'e', 0, 'high', [], 8), /Try a different approach/)
  assert.match(errorNudge('b', 'e', 0, 'high', [], 9), /Stop and tell the owner/)
})

const giveUps = (n: number) => Array.from({ length: n }, () => [text("I can't do that.")])
const run = async (persistence: 'low' | 'high', script: ConstructorParameters<typeof FakeClaude>[0], box?: FakeBox) => {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    ctx.settings.put({ loop: { persistence } })
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'do it' })
    await ctx.loop.idle(main.id)
    return claude
  } finally { cleanup() }
}

test('give-up auto-continue: 2 extra rounds on high, 0 on low', async () => {
  const hi = await run('high', [...giveUps(2), [text('Still no.')]])
  assert.equal(hi.calls.length, 3)
  assert.match(JSON.stringify(hi.calls[2].messages), /Do not give up yet/)
  assert.equal((await run('low', [...giveUps(1)])).calls.length, 1)
  const capped = await run('high', giveUps(3))
  assert.equal(capped.calls.length, 3)
})

test('failure budget is per tool: a second tool failing once is not told to stop', async () => {
  const box = new FakeBox()
  box.readFile = async () => { throw new Error('no such file') }
  box.list = async () => { throw new Error('no such dir') }
  const claude = await run('low', [[toolUse('t1', 'box_read_file', { path: '/x' })], [toolUse('t2', 'box_read_file', { path: '/y' })], [toolUse('t3', 'box_list_directory', { path: '/z' })], [text('ok')]], box)
  const res = (i: number) => JSON.stringify(claude.calls[i].messages.at(-1))
  assert.match(res(1), /Try an alternative|Try a different approach/)
  assert.match(res(2), /Stop and tell the owner/)
  assert.match(res(3), /Reason: no such dir.*Try an alternative|Reason: no such dir.*Try a different approach/)
})

test('malformed arguments never run the tool; a failing call with a missing key gets the expected-shape hint', async () => {
  const box = new FakeBox()
  const claude = await run('high', [[toolUse('t1', 'box_read_file', { [INVALID_ARGS]: '{"path":"/x' })], [toolUse('t2', 'box_read_file', {})], [text('ok')]], box)
  assert.match(JSON.stringify(claude.calls[1].messages.at(-1)), /not valid JSON.*resend the call/)
  assert.match(JSON.stringify(claude.calls[2].messages.at(-1)), /Invalid input for box_read_file: missing required 'path'; expected \{path: string/)
})

test('error nudge reaches the model in the failed tool_result', async () => {
  const box = new FakeBox()
  box.readFile = async () => { throw new Error('no such file') }
  const claude = await run('high', [[toolUse('t1', 'box_read_file', { path: '/x' })], [text('ok')]], box)
  const res = JSON.stringify(claude.calls[1].messages.at(-1))
  assert.match(res, /Tool failed: box_read_file/)
  assert.match(res, /Reason: no such file/)
  assert.match(res, /Try an alternative/)
})

// ---- turn end: promise-without-action, open plan, round limit, trace ----

type Ev = Record<string, unknown>
const turn = async (script: ConstructorParameters<typeof FakeClaude>[0], o: { persistence?: 'low' | 'normal' | 'high'; maxRounds?: number; deny?: boolean } = {}) => {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  const events: Ev[] = []
  ctx.trace.event = (d) => void events.push(d)
  try {
    ctx.settings.put({ loop: { persistence: o.persistence ?? 'high', ...(o.maxRounds ? { maxRounds: o.maxRounds } : {}) } })
    const main = ctx.agents.ensureMain()
    if (o.deny) ctx.agents.update(main.id, { approvalModes: { box_shell: 'blocked' } })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'do it' })
    await ctx.loop.idle(main.id)
    const entries = ctx.tx.page(main.id, undefined, 200)
    return { claude, events, entries, history: JSON.stringify(ctx.msgs.load(ctx.agents.get(main.id)!.currentSessionId)) }
  } finally { cleanup() }
}
const promise = () => [text("I'll create the file now.")]
const kinds = (events: Ev[]) => events.filter((e) => e.type === 'nudge').map((e) => e.kind)
const ended = (events: Ev[]) => events.filter((e) => e.type === 'turn_end')

test('promise nudge: sent back at most twice on high, once on low, then the turn ends', async () => {
  const hi = await turn([promise(), promise(), promise(), [text('final')]])
  assert.equal(hi.claude.calls.length, 3)
  assert.match(JSON.stringify(hi.claude.calls[1].messages.at(-1)), /made no tool call/)
  assert.deepEqual(kinds(hi.events), ['promise', 'promise'])
  const lo = await turn([promise(), promise(), promise()], { persistence: 'low' })
  assert.equal(lo.claude.calls.length, 2)
  assert.deepEqual(kinds(lo.events), ['promise'])
})

test('promise nudge: not for waiting on the owner, a later commitment, or a plain answer', async () => {
  for (const t of ["Want me to send it? Let me know and I'll send it.", "I'll remind you tomorrow at 9.", 'Created hello.txt.']) {
    const r = await turn([[text(t)], promise()])
    assert.equal(r.claude.calls.length, 1, t)
    assert.deepEqual(kinds(r.events), [])
  }
})

test('promise nudge: never after a denial', async () => {
  const r = await turn([[toolUse('d1', 'box_shell', { command: 'echo 1' })], promise(), promise()], { deny: true })
  assert.equal(r.claude.calls.length, 2)
  assert.deepEqual(kinds(r.events), [])
})

test('promise nudge: never on the last round', async () => {
  const r = await turn([[toolUse('t1', 'memory_recall', { regex: 'a' })], promise()], { maxRounds: 2 })
  assert.equal(r.claude.calls.length, 2)
  assert.deepEqual(kinds(r.events), [])
})

test('promise nudge: applies to a quiet child run too', async () => {
  const claude = new FakeClaude([promise(), [text('did it')]])
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  try {
    const main = ctx.agents.ensureMain()
    ctx.msgs.append('sub:y', { role: 'user', content: 'job' })
    const out = await ctx.loop.runConversation({ t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'sub:y' }, signal: new AbortController().signal, child: true, quiet: true, source: 'task' })
    assert.equal(out, 'did it')
    assert.equal(claude.calls.length, 2)
  } finally { cleanup() }
})

const plan = (id: string, ...status: string[]) => [toolUse(id, 'todo_write', { todos: status.map((s, i) => ({ id: `s${i + 1}`, content: `step ${i + 1}`, status: s })) })]

test('plan nudge: open steps of this turn\'s plan send the turn back once, listing their titles', async () => {
  const r = await turn([plan('p1', 'in_progress', 'pending'), [text('All finished.')], plan('p2', 'completed', 'completed'), [text('Done for real.')]])
  assert.equal(r.claude.calls.length, 4)
  assert.match(JSON.stringify(r.claude.calls[2].messages.at(-1)), /open steps: .{0,2}"?step 1.{0,3}; .{0,2}"?step 2/)
  assert.deepEqual(kinds(r.events), ['plan'])
  const again = await turn([plan('p1', 'pending'), [text('Finished.')], [text('Finished again.')]])
  assert.equal(again.claude.calls.length, 3) // bounded to one
})

test('plan nudge: a finished plan, or a reply that says why it stopped, is left alone', async () => {
  assert.equal((await turn([plan('p1', 'completed'), [text('Done.')]])).claude.calls.length, 2)
  assert.equal((await turn([plan('p1', 'pending'), [text('Step 1 is blocked: which account should I use?')]])).claude.calls.length, 2)
})

test('round limit: ends with a notice card and no error, history stays valid', async () => {
  const r = await turn(Array.from({ length: 5 }, (_, i) => [toolUse(`c${i}`, 'memory_recall', { regex: `n${i}` })]), { maxRounds: 3 })
  assert.equal(r.entries.some((e) => e.body.kind === 'error'), false)
  assert.equal(r.entries.some((e) => e.body.kind === 'notice' && /continue/.test(e.body.text)), true)
  assert.match(r.history, /Not run: out of tool rounds/)
  assert.equal(ended(r.events)[0]?.reason, 'round_limit')
})

test('trace: one turn_end per run with rounds, tool calls and nudges; nudge and step events carry turnId', async () => {
  const r = await turn([[toolUse('t1', 'memory_recall', { regex: 'a' })], promise(), [text('ok')]])
  const e = ended(r.events)
  assert.equal(e.length, 1)
  assert.deepEqual({ reason: e[0].reason, rounds: e[0].rounds, toolCalls: e[0].toolCalls, nudges: e[0].nudges }, { reason: 'text', rounds: 3, toolCalls: 1, nudges: 1 })
  const id = e[0].turnId
  assert.ok(id)
  assert.ok(r.events.filter((x) => ['step', 'tool', 'nudge'].includes(x.type as string)).every((x) => x.turnId === id))
  assert.equal(r.events.find((x) => x.type === 'nudge')?.round, 1)
})

test('trace: the done and give-up nudges are traced too', async () => {
  const r = await turn([[text("I can't do that.")], [text('Still no.')]])
  assert.deepEqual(kinds(r.events), ['giveup'])
})

// Cut-offs: a model reply that stopped at the output limit, or never finished, is not lost.
class CutClaude extends FakeClaude {
  n = 0
  constructor(script: ConstructorParameters<typeof FakeClaude>[0], private cut: number[] = [], private fail: Record<number, string> = {}) { super(script) }
  async stream(req: Parameters<FakeClaude['stream']>[0], h: Parameters<FakeClaude['stream']>[1]) {
    const i = this.n++
    if (this.fail[i]) { h.start('text'); h.delta('text', this.fail[i]); this.calls.push(req); throw new Error('upstream exploded') }
    const m = await super.stream(req, h)
    return this.cut.includes(i) ? { ...m, stop_reason: 'max_tokens' } as typeof m : m
  }
}
const cutTurn = async (claude: CutClaude) => {
  const { ctx, cleanup } = makeCtx(claude, new FakeBox())
  const events: Ev[] = []
  ctx.trace.event = (d) => void events.push(d)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'do it' })
    await ctx.loop.idle(main.id)
    return { events, entries: ctx.tx.page(main.id, undefined, 200), history: ctx.msgs.load(ctx.agents.get(main.id)!.currentSessionId), ctx, main }
  } finally { cleanup() }
}

test('cut-off text: kept and continued, traced as a cutoff nudge', async () => {
  const claude = new CutClaude([[text('first half')], [text(' second half')]], [0])
  const r = await cutTurn(claude)
  assert.equal(claude.calls.length, 2)
  assert.match(JSON.stringify(claude.calls[1].messages), /first half.*Continue exactly where it stopped/)
  assert.deepEqual(kinds(r.events), ['cutoff'])
  assert.equal(r.entries.some((e) => e.body.kind === 'error'), false)
  assert.deepEqual(r.entries.filter((e) => e.body.kind === 'assistant_text').map((e) => (e.body as { text: string }).text), ['first half', ' second half'])
})

test('cut-off: at most two continuations, then the max_tokens error card', async () => {
  const claude = new CutClaude(Array.from({ length: 5 }, () => [text('more')]), [0, 1, 2, 3, 4])
  const r = await cutTurn(claude)
  assert.equal(claude.calls.length, 3)
  assert.equal(r.entries.some((e) => e.body.kind === 'error' && e.body.code === 'max_tokens'), true)
  assert.equal(ended(r.events)[0]?.reason, 'max_tokens')
})

test('cut-off tool_use: answered "not run", never executed', async () => {
  const claude = new CutClaude([[toolUse('c1', 'box_shell', { command: 'echo CUT' })], [text('ok, smaller')]], [0])
  const r = await cutTurn(claude)
  assert.equal(claude.calls.length, 2)
  assert.match(JSON.stringify(claude.calls[1].messages.at(-1)), /Not run: this call was cut off/)
  assert.equal(r.entries.some((e) => e.body.kind === 'tool_call'), false)
  assert.deepEqual(r.history.map((m) => m.role), ['user', 'assistant', 'user', 'assistant'])
})

test('stream failure after output: the shown text joins the history before the error card', async () => {
  const claude = new CutClaude([[text('unused')]], [], { 0: 'SHOWN-TEXT' })
  const r = await cutTurn(claude)
  assert.equal(r.entries.some((e) => e.body.kind === 'error'), true)
  assert.match(JSON.stringify(r.history), /SHOWN-TEXT.*connection error/)
  assert.deepEqual(r.history.map((m) => m.role), ['user', 'assistant'])
})

test('refusal stays terminal', async () => {
  const claude = new CutClaude([[text('no')]])
  const orig = claude.stream.bind(claude)
  claude.stream = async (req, h) => ({ ...(await orig(req, h)), stop_reason: 'refusal' }) as never
  const r = await cutTurn(claude)
  assert.equal(claude.calls.length, 1)
  assert.equal(ended(r.events)[0]?.reason, 'refusal')
})

// A nudged reply stays on screen until a real follow-up replaces it, so a failed retry can't erase it.
const shown = (r: Awaited<ReturnType<typeof cutTurn>>) => r.entries.filter((e) => e.body.kind === 'assistant_text').map((e) => (e.body as { text: string }).text)
const shell = (id: string) => [toolUse(id, 'box_shell', { command: 'echo 1' })]

test('give-up nudge: the reply stays when the retry throws', async () => {
  const r = await cutTurn(new CutClaude([[text("I can't do that.")], [text('unused')]], [], { 1: 'partial' }))
  assert.deepEqual(kinds(r.events), ['giveup'])
  assert.equal(shown(r)[0], "I can't do that.")
  assert.equal(r.entries.some((e) => e.body.kind === 'error'), true)
})

test('give-up nudge: both replies stay when the retry succeeds', async () => {
  const r = await cutTurn(new CutClaude([[text("I can't do that.")], [text('Found another way.')]]))
  assert.deepEqual(kinds(r.events), ['giveup'])
  assert.deepEqual(shown(r), ["I can't do that.", 'Found another way.'])
})

test('done nudge: the claim stays when the retry throws', async () => {
  const r = await cutTurn(new CutClaude([shell('t1'), [text('All set, merged.')], [text('unused')]], [], { 2: 'partial' }))
  assert.deepEqual(kinds(r.events), ['done'])
  assert.ok(shown(r).includes('All set, merged.'))
  assert.equal(r.entries.some((e) => e.body.kind === 'error'), true)
})

test('done nudge: a plain-text follow-up replaces the claim', async () => {
  const r = await cutTurn(new CutClaude([shell('t1'), [text('All set, merged.')], [text('I have not run the tests.')]]))
  assert.deepEqual(kinds(r.events), ['done'])
  assert.equal(shown(r).includes('All set, merged.'), false)
  assert.ok(shown(r).includes('I have not run the tests.'))
})

test('done nudge: a tool-call follow-up keeps the claim, a failure after it too', async () => {
  const r = await cutTurn(new CutClaude([shell('t1'), [text('All set, merged.')], shell('t2'), [text('unused')]], [], { 3: 'partial' }))
  assert.deepEqual(kinds(r.events), ['done'])
  assert.ok(shown(r).includes('All set, merged.'))
  assert.equal(r.entries.some((e) => e.body.kind === 'error'), true)
})

test('plan nudge: a one-line reply stays when the retry throws, and is blanked once a follow-up lands', async () => {
  const failed = await cutTurn(new CutClaude([plan('p1', 'pending'), [text('Finished.')], [text('unused')]], [], { 2: 'partial' }))
  assert.deepEqual(kinds(failed.events), ['plan'])
  assert.ok(shown(failed).includes('Finished.'))
  const ok = await cutTurn(new CutClaude([plan('p1', 'pending'), [text('Finished.')], [text('Finished again.')]]))
  assert.deepEqual(kinds(ok.events), ['plan'])
  assert.equal(shown(ok).includes('Finished.'), false)
  assert.ok(shown(ok).includes('Finished again.'))
})
