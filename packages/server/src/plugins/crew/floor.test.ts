import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import type { Agent, Crew, Entry } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { makeCtx, waitFor } from '../../testutil.js'
import { floorIdle } from './driver.js'
import { LIMITS, PAUSED_NOTICE } from './floor.js'
import { createCrew } from './store.js'
import { Cast } from './testcast.js'

const SAVED = { ...LIMITS }
afterEach(() => Object.assign(LIMITS, SAVED))
beforeEach(() => Object.assign(LIMITS, SAVED))

function setup(n = 3) {
  const cast = new Cast()
  const { ctx, cleanup } = makeCtx(cast)
  const names = ['Ann', 'Ben', 'Cy', 'Di'].slice(0, n)
  const bots = names.map((name) => ctx.agents.create({ name, instructions: `${name} handles ${name.toLowerCase()} things.\nMore.` }))
  const crew = createCrew(ctx, { name: 'Trip', memberIds: bots.map((b) => b.id) })
  const [a, b, c] = bots as [Agent, Agent, Agent]
  const owner = (text: string, id = `m${Math.random()}`, mentions?: { type: 'mention'; id: string; name: string }[]) =>
    ctx.loop.sendPrompt({ agentId: crew.id, messageId: id, text, ...(mentions ? { mentions } : {}) })
  const thread = (): Entry[] => ctx.tx.page(crew.id)
  const said = (): string[] => thread().flatMap((e) => (e.body.kind === 'assistant_text' ? [`${ctx.agents.get(e.authorAgentId!)!.name}: ${e.body.text}`] : []))
  const notices = (): string[] => thread().flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
  const idle = () => floorIdle(ctx, crew.id)
  return { cast, ctx, cleanup, bots, a, b, c, crew, owner, thread, said, notices, idle }
}
type S = ReturnType<typeof setup>

const run = (fn: (s: S) => Promise<void>, n = 3) => async () => { const s = setup(n); try { await fn(s) } finally { s.cleanup() } }
const pick = (...ids: string[]) => ids.map((id, i) => ({ id, confidence: 0.9 - i * 0.05 }))

test('forced: tagged Bots take the floor in mention order, with no router call before them', run(async ({ cast, a, b, c, owner, said, idle }) => {
  cast.say(b.id, { text: 'Ben here' }).say(a.id, { text: 'Ann here' })
  await owner('hey @Ben and @Ann please look', 'f1')
  await idle()
  assert.deepEqual(said().sort(), ['Ann: Ann here', 'Ben: Ben here'])
  assert.deepEqual(cast.calls.map((r) => r.agentId), [b.id, a.id]) // Ben was tagged first and started first
  assert.ok(cast.reviews.length <= 2) // only asked after a forced Bot has already spoken
  assert.ok(!cast.calls.some((r) => r.agentId === c.id))
}))

test('forced: an owner mention chip works without the name in the text; @everyone gives every member the floor once', run(async ({ cast, a, b, c, owner, said, idle }) => {
  cast.say(c.id, { text: 'Cy by chip' })
  await owner('over to you', 'f2', [{ type: 'mention', id: c.id, name: 'Cy' }])
  await idle()
  assert.deepEqual(said(), ['Cy: Cy by chip'])
  cast.say(a.id, { text: 'A1' }).say(b.id, { text: 'B1' }).say(c.id, { text: 'C1' })
  await owner('@everyone status?', 'f3')
  await idle()
  assert.deepEqual(said().slice(1).sort(), ['Ann: A1', 'Ben: B1', 'Cy: C1'])
  assert.equal(cast.calls.filter((r) => r.agentId === a.id).length, 2) // Ann is the lead: her second turn is the wrap-up
  assert.equal(cast.manager().length, 0) // @everyone skips the picker
}))

test('manager: one call; unknown, duplicate and low-confidence picks are dropped; handoffs and replies carry the selected focus', run(async ({ cast, a, b, c, owner, said, thread, idle }) => {
  cast.route = () => [{ id: a.id, confidence: 0.3 }, { id: 'ghost', confidence: 0.99 }, { id: b.id, confidence: 0.8, focus: 'visa rules' }, { id: c.id, confidence: 0.7, focus: 'flight prices' }, { id: a.id, confidence: 0.65 }]
  cast.say(b.id, { text: 'B says' }).say(c.id, { text: 'C says' }).say(a.id, { text: 'A says' })
  await owner('who can help with the visa?', 'r2')
  await idle()
  assert.deepEqual(said().sort(), ['Ben: B says', 'Cy: C says'])
  assert.deepEqual(thread().flatMap((e) => e.body.kind === 'crew_event' && e.body.type === 'handoff' ? [`${e.body.botId}:${e.body.text}`] : []), [`${b.id}:visa rules`, `${c.id}:flight prices`])
  assert.equal(cast.manager().length, 1)
  assert.equal(cast.gate().length, 1) // only the second voice is checked
  assert.match(cast.manager()[0]!.user, /Ann — Ann handles ann things\./)
  const focus = thread().flatMap((e) => (e.body.kind === 'assistant_text' ? [[ctxName(e.authorAgentId), e.body.focus]] : []))
  assert.deepEqual(focus.sort(), [['Ben', 'visa rules'], ['Cy', 'flight prices']])
  function ctxName(id?: string) { return id === b.id ? 'Ben' : id === c.id ? 'Cy' : '?' }
}))

test('owner is never ignored: nobody picked or the picker fails, the lead (first member) answers; no re-pick after the reply', run(async ({ cast, a, owner, said, idle }) => {
  cast.route = () => []
  cast.say(a.id, { text: 'Hi there' })
  await owner('hello how is it going', 'g1')
  await idle()
  assert.deepEqual(said(), ['Ann: Hi there'])
  assert.equal(cast.manager().length, 1)
  cast.route = () => { throw new Error('down') }
  cast.say(a.id, { text: 'Still here' })
  await owner('and now?', 'g2')
  await idle()
  assert.deepEqual(said(), ['Ann: Hi there', 'Ann: Still here'])
}))

test('one voice: the floor is not re-picked after a reply', run(async ({ cast, a, b, owner, said, idle }) => {
  cast.route = () => [{ id: a.id, confidence: 0.9 }]
  cast.say(a.id, { text: 'first' }).say(b.id, { text: 'never' })
  await owner('plan the trip', 'r3')
  await idle()
  assert.deepEqual(said(), ['Ann: first'])
  assert.equal(cast.reviews.length, 1)
}))

test('a Bot-to-Bot continuation with no tag ends the floor (nobody)', run(async ({ cast, a, b, owner, said, idle }) => {
  cast.route = () => [{ id: a.id, confidence: 0.9 }, { id: b.id, confidence: 0.2 }]
  cast.say(a.id, { text: 'answer' })
  await owner('q', 'r4')
  await idle()
  assert.deepEqual(said(), ['Ann: answer'])
}))

test('pass: a Bot that passes posts nothing; two passes in a row end the step without another pick', run(async ({ cast, a, b, ctx, owner, said, idle }) => {
  cast.route = () => pick(a.id, b.id)
  cast.say(a.id, { pass: true }).say(b.id, { pass: true })
  await owner('anyone?', 'p1')
  await idle()
  assert.deepEqual(said(), [])
  assert.equal(cast.reviews.length, 1)
  void ctx
}))

test('pass: a pass then a message keeps the conversation going (the pass counter resets)', run(async ({ cast, a, b, c, owner, said, idle }) => {
  let n = 0
  cast.route = () => (++n === 1 ? pick(a.id, b.id) : [])
  cast.say(a.id, { pass: true }).say(b.id, { text: 'B has it' })
  await owner('q', 'p2')
  await idle()
  assert.deepEqual(said(), ['Ben: B has it'])
  void c
}))

test('parallel thinking, serial posting: two picked Bots run at once and post in finish order', run(async ({ cast, a, b, owner, said, idle }) => {
  let n = 0
  cast.route = () => (++n === 1 ? pick(a.id, b.id) : [])
  cast.say(a.id, { text: 'slow one', delay: 80, waitFor: 2 }).say(b.id, { text: 'fast one', delay: 10, waitFor: 2 })
  await owner('both of you', 'pp1')
  await idle()
  assert.deepEqual(said(), ['Ben: fast one', 'Ann: slow one'])
  assert.equal(cast.maxActive, 2)
}))

test('a Bot that tags a crewmate hands over the floor; tags are not echoed back to the author', run(async ({ cast, a, b, owner, said, idle }) => {
  cast.route = () => []
  cast.say(a.id, { text: 'I think @Ben knows' }).say(b.id, { text: 'Yes, @Ann is right and @Ben (me) too' })
  await owner('@Ann what about hotels?', 'h1')
  await idle()
  assert.deepEqual(said(), ['Ann: I think @Ben knows', 'Ben: Yes, @Ann is right and @Ben (me) too'])
  // Ben tagged Ann again: Ann answers once more only if she has a step; she passes by default
  assert.equal(cast.calls.filter((r) => r.agentId === a.id).length, 2)
}))

test('brake: One voice allows 3 Bot messages per owner message, then a quiet pause note', run(async ({ cast, a, b, c, owner, said, idle, notices }) => {
  LIMITS.hops = 99
  const ring = (me: string, next: string) => Array.from({ length: 8 }, () => ({ text: `msg @${next}`, id: me }))
  cast.say(a.id, ...ring(a.id, 'Ben')).say(b.id, ...ring(b.id, 'Cy')).say(c.id, ...ring(c.id, 'Ann'))
  await owner('@Ann start', 'b1')
  await idle()
  assert.equal(said().length, 3)
  assert.deepEqual(notices(), [PAUSED_NOTICE])
}))

test('brake: 2 messages per Bot', run(async ({ cast, a, b, owner, said, idle, notices }) => {
  LIMITS.hops = 99
  LIMITS.botMsgs = 10
  cast.say(a.id, ...Array.from({ length: 8 }, () => ({ text: 'ping @Ben' }))).say(b.id, ...Array.from({ length: 8 }, () => ({ text: 'pong @Ann' })))
  await owner('@Ann go', 'b2')
  await idle()
  assert.equal(said().length, 4)
  assert.deepEqual(notices(), [PAUSED_NOTICE])
}))

test('hops: a tag chain is followed two hand-overs deep and then quietly ends (no pause note)', run(async ({ cast, a, b, c, owner, said, idle, notices }) => {
  cast.say(a.id, { text: 'to @Ben' }).say(b.id, { text: 'to @Cy' }).say(c.id, { text: 'to @Ann' })
  await owner('@Ann start', 'hop1')
  await idle()
  assert.equal(said().length, 3)
  assert.deepEqual(notices(), [])
}))

test('brake: the cost cap stops the thread (Dev mode › Crew), and "continue" starts it again with a fresh budget', run(async ({ cast, ctx, a, owner, said, idle, notices }) => {
  ctx.settings.put({ crew: { costCapUsd: 0.01 } })
  cast.route = () => []
  cast.say(a.id, { text: 'long answer @Ben', usage: { input_tokens: 150_000, output_tokens: 20_000 } })
  await owner('@Ann write a lot', 'c1')
  await idle()
  assert.deepEqual(notices(), [PAUSED_NOTICE])
  assert.equal(said().length, 0) // the over-budget turn is dropped, not posted
  ctx.settings.put({ crew: { costCapUsd: 5 } })
  cast.say(a.id, { text: 'carrying on' })
  await owner('continue', 'c2', [{ type: 'mention', id: a.id, name: 'Ann' }])
  await idle()
  assert.deepEqual(said(), ['Ann: carrying on'])
}))

test('brake: the wall-clock limit', run(async ({ cast, a, owner, idle, notices, said }) => {
  LIMITS.ms = 60
  cast.say(a.id, { hang: true })
  await owner('@Ann take your time', 't1')
  await idle()
  assert.deepEqual(notices(), [PAUSED_NOTICE])
  assert.deepEqual(said(), [])
}))

test('Stop halts everything in flight with no pause note; the Bots stop thinking', run(async ({ cast, ctx, a, crew, owner, idle, notices, said }) => {
  cast.say(a.id, { hang: true })
  await owner('@Ann think hard', 's1')
  await waitFor(() => cast.active === 1)
  assert.equal(ctx.loop.interrupt(crew.id), true)
  await idle()
  assert.equal(cast.active, 0)
  assert.deepEqual([notices(), said()], [[], []])
  assert.equal(ctx.loop.interrupt(crew.id), false)
}))

test('a new owner message halts what is in flight and starts over', run(async ({ cast, a, b, owner, idle, said }) => {
  cast.say(a.id, { hang: true }).say(b.id, { text: 'Ben answers the new one' })
  await owner('@Ann slow question', 'n1')
  await waitFor(() => cast.active === 1)
  await owner('@Ben never mind, you', 'n2')
  await idle()
  assert.deepEqual(said(), ['Ben: Ben answers the new one'])
}))

test('a Bot archived while it is answering does not post into the crew', run(async ({ cast, ctx, a, owner, idle, said }) => {
  cast.say(a.id, { text: 'This should not be posted', delay: 50 })
  await owner('@Ann answer this', 'gone1')
  await waitFor(() => cast.active === 1)
  ctx.agents.update(a.id, { archived: true })
  await idle()
  assert.deepEqual(said(), [])
}))

test('each Bot reads only what is new since its last turn, and the owner is not told twice', run(async ({ cast, a, b, owner, idle }) => {
  cast.say(a.id, { text: 'one' }, { text: 'two' })
  await owner('@Ann first', 'm1')
  await idle()
  await owner('@Ann second', 'm2')
  await idle()
  const last = JSON.stringify(cast.calls.filter((r) => r.agentId === a.id).at(-1)!.messages.at(-1))
  assert.match(last, /\[Owner\]: @Ann second/)
  assert.doesNotMatch(last, /first/)
  void b
}))

test('the crew thread is a shared thread: a provider switch keeps member history', run(async ({ cast, ctx, a, crew, owner, idle }) => {
  cast.say(a.id, { text: 'one' }, { text: 'two' })
  await owner('@Ann hi', 'x1')
  await idle()
  const sid = `${crew.threadSessionId}:${a.id}`
  const before = ctx.msgs.load(sid).length
  assert.ok(before >= 2)
  ctx.agents.update(a.id, { model: 'openai:gpt-5' })
  await owner('@Ann again', 'x2')
  await idle()
  const last = cast.calls.filter((r) => r.agentId === a.id).at(-1)!
  assert.equal(last.model, 'openai:gpt-5')
  assert.ok(last.messages.length > before, 'history is carried across providers')
  assert.match(JSON.stringify(last.messages.at(-1)), /again/)
  assert.doesNotMatch(JSON.stringify(last.messages.at(-1)), /@Ann hi/, 'the cursor did not reset: only the new turn is sent')
}))

test('the crew view feeds the thread transcript and floor routes', run(async ({ ctx, crew, idle }) => {
  const { createApp } = await import('../../http.js')
  const req = async (app: ReturnType<typeof createApp>, path: string, init?: RequestInit) => { const r = await app.request(path, init); return { status: r.status, json: () => r.json() } }
  const app = createApp(ctx, 'tok')
  const H = { authorization: 'Bearer tok' }
  const t = await req(app, `/api/agents/${crew.id}/transcript`, { headers: H })
  assert.equal(t.status, 200)
  assert.equal((await req(app, `/api/crews/${crew.id}/floor`, { headers: H }).then((r) => r.json())).running, false)
  assert.equal((await req(app, `/api/crews/${crew.id}/stop`, { method: 'POST', headers: H }).then((r) => r.json())).hadActiveRun, false)
  const sent = await req(app, '/api/sendPrompt', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ agentId: crew.id, messageId: 'http1', text: 'hello crew' }) })
  assert.equal(sent.status, 200)
  await idle() // the owner's message now always draws a reply; let the floor finish before cleanup
  const page = (await req(app, `/api/agents/${crew.id}/transcript`, { headers: H }).then((r) => r.json())) as { entries: Entry[] }
  assert.equal(page.entries.some((e) => e.body.kind === 'user_message' && e.body.text === 'hello crew'), true)
  assert.equal((await req(app, '/api/agents/nope/transcript', { headers: H })).status, 404)
}))

void ({} as Crew & Ctx)

const botMsg = (s: S, from: Agent, crewId: string, text: string, id: string) =>
  s.ctx.loop.sendPrompt({ agentId: crewId, messageId: id, text, initiator: 'agent', from: { agentId: from.id, name: from.name, hop: 1, exchangeId: `x-${id}` } })
const BIG = { input_tokens: 150_000, output_tokens: 20_000 }

test('budget: a Bot-started floor pauses at the per-crew hourly cap, says so, and tells the Agent inbox; the owner is not capped by it', run(async (s) => {
  const { cast, ctx, a, owner, said, idle, notices } = s
  const outsider = ctx.agents.create({ name: 'Zed', instructions: 'Zed things' })
  const published: Record<string, unknown>[] = []
  ;(ctx as unknown as { inbox: unknown }).inbox = { publish: (p: Record<string, unknown>) => published.push(p) }
  ctx.settings.put({ crew: { botHourlyUsd: 0.01 } })
  cast.route = () => []
  cast.say(a.id, { text: 'long answer', usage: BIG })
  await botMsg(s, outsider, s.crew.id, '@Ann please write a lot', 'b1')
  await idle()
  assert.deepEqual(notices(), ['Crew paused (budget). Say continue.'])
  assert.equal(published.length, 1)
  assert.equal(published[0]!.crewId, s.crew.id)
  // still capped: the next Bot message pauses at once, nobody speaks
  cast.say(a.id, { text: 'should not run' })
  await botMsg(s, outsider, s.crew.id, '@Ann again', 'b2')
  await idle()
  assert.equal(said().length, 0)
  assert.equal(notices().length, 2)
  // the owner's own message keeps its per-message brake only
  await owner('@Ann carry on', 'b3')
  await idle()
  assert.deepEqual(said(), ['Ann: should not run'])
  assert.equal(notices().length, 2)
}))

test('budget: the global Bot-to-Bot cap spans crews', run(async (s) => {
  const { cast, ctx, a, idle } = s
  const outsider = ctx.agents.create({ name: 'Zed', instructions: 'Zed things' })
  const other = createCrew(ctx, { name: 'Other', memberIds: [s.b.id] })
  ctx.settings.put({ crew: { botHourlyUsd: 100, botGlobalHourlyUsd: 0.01 } })
  cast.route = () => []
  cast.say(a.id, { text: 'long answer', usage: BIG })
  await botMsg(s, outsider, s.crew.id, '@Ann write', 'g1')
  await idle()
  cast.say(s.b.id, { text: 'nope' })
  await botMsg(s, outsider, other.id, '@Ben hello', 'g2')
  await floorIdle(ctx, other.id)
  assert.equal(ctx.tx.page(other.id).some((e) => e.body.kind === 'assistant_text'), false)
  assert.ok(ctx.tx.page(other.id).some((e) => e.body.kind === 'notice' && /budget/.test(e.body.text)))
}))

// ---- floor manager: skips, styles, clarify, novelty, taint, migration ----
const entries = (s: S) => s.thread().map((e) => e.body)
const events = (s: S) => entries(s).flatMap((b) => (b.kind === 'crew_event' ? [`${b.type}:${b.text}`] : []))

test('skip: replying to a Bot message gives that Bot the floor with no picker call', run(async (s) => {
  const { cast, ctx, b, crew, owner, said, idle } = s
  const msg = ctx.tx.add(crew.id, crew.threadSessionId, { kind: 'assistant_text', text: 'earlier', streaming: false }, b.id)
  cast.say(b.id, { text: 'more on that' })
  await ctx.loop.sendPrompt({ agentId: crew.id, messageId: 'rp1', text: 'tell me more', replyTo: msg.entryId })
  await idle()
  assert.deepEqual(said(), ['Ben: earlier', 'Ben: more on that'])
  assert.equal(cast.reviews.length, 0)
  void owner
}))

test('skip: a crew with one Bot taking part never calls the picker', run(async (s) => {
  const { cast, ctx, a, b, c, crew, owner, said, idle } = s
  ctx.store<Crew>('crews').put({ ...crew, participation: { [b.id]: 'muted', [c.id]: 'muted' } })
  cast.say(a.id, { text: 'only me' })
  await owner('anyone?', 'o1')
  await idle()
  assert.deepEqual(said(), ['Ann: only me'])
  assert.equal(cast.reviews.length, 0)
}))

test('participation: a muted Bot is not picked or in the roster, but a tag still reaches it', run(async (s) => {
  const { cast, ctx, a, b, c, crew, owner, said, idle } = s
  ctx.store<Crew>('crews').put({ ...crew, participation: { [c.id]: 'muted' } })
  cast.route = () => [{ id: a.id, confidence: 0.9 }]
  cast.say(a.id, { text: 'A' }).say(c.id, { text: 'C tagged' })
  await owner('question', 'mu1')
  await idle()
  assert.doesNotMatch(cast.manager()[0]!.user, new RegExp(c.id))
  await owner('@Cy you too', 'mu2')
  await idle()
  assert.deepEqual(said(), ['Ann: A', 'Cy: C tagged'])
  void b
}))

test('lead: a muted lead hands the fallback answer to the next Bot taking part', run(async (s) => {
  const { cast, ctx, a, b, crew, owner, said, idle } = s
  ctx.store<Crew>('crews').put({ ...crew, leadId: a.id, participation: { [a.id]: 'muted' } })
  cast.route = () => []
  cast.say(b.id, { text: 'Ben covers' })
  await owner('thanks', 'ml1')
  await idle()
  assert.deepEqual(said(), ['Ben: Ben covers'])
}))

test('clarify: unsure with two candidates posts one card; a tap acts like an @mention and the card closes', run(async (s) => {
  const { cast, ctx, a, b, crew, owner, said, idle, thread } = s
  cast.route = () => [{ id: a.id, confidence: 0.41, focus: 'flights' }, { id: b.id, confidence: 0.38, focus: 'calendar' }]
  cast.clarify = true
  await owner('sort out the Lisbon thing', 'cl1')
  await idle()
  assert.deepEqual(said(), [])
  const card = thread().find((e) => e.body.kind === 'widget')!
  assert.equal(card.authorAgentId, a.id) // the lead asks
  const data = (card.body as { data: { options: { id: string }[] } }).data
  assert.deepEqual(data.options.map((o) => o.id), [a.id, b.id, 'everyone', 'never'])
  const { createApp } = await import('../../http.js')
  const app = createApp(ctx, 'tok')
  cast.say(b.id, { text: 'Ben took it' })
  const r = await app.request(`/api/widgets/${card.entryId}/action`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'pick', input: { option: b.id } }) })
  assert.equal(r.status, 200)
  await waitFor(() => said().length === 1)
  await idle()
  assert.deepEqual(said(), ['Ben: Ben took it'])
  assert.equal(cast.manager().length, 1) // the tap needed no picker call
  assert.equal((ctx.tx.get(card.entryId)!.body as { state: string }).state, 'done')
  void crew
}))

test('clarify: Never mind closes the card and nothing runs; a made-up option is refused', run(async (s) => {
  const { cast, ctx, a, b, owner, idle, thread, said } = s
  cast.route = () => [{ id: a.id, confidence: 0.4 }, { id: b.id, confidence: 0.3 }]
  cast.clarify = true
  await owner('hmm', 'cl2')
  await idle()
  const card = thread().find((e) => e.body.kind === 'widget')!
  const { createApp } = await import('../../http.js')
  const app = createApp(ctx, 'tok')
  const post = (option: string) => app.request(`/api/widgets/${card.entryId}/action`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'pick', input: { option } }) })
  assert.equal((await post('ghost')).status, 400)
  assert.equal((await post('never')).status, 200)
  await idle()
  assert.deepEqual(said(), [])
}))

test('style discuss: the opener answers, a new-point round follows (checked for novelty), then the lead sums up', run(async (s) => {
  const { cast, ctx, a, b, crew, owner, said, idle } = s
  ctx.store<Crew>('crews').put({ ...crew, style: 'discuss', discussRounds: 2 })
  let n = 0
  cast.route = () => (++n === 1 ? [{ id: b.id, confidence: 0.9, focus: 'hotel areas' }] : n === 2 ? [{ id: a.id, confidence: 0.8, focus: 'the price tradeoff' }] : [])
  cast.say(b.id, { text: 'opening view' }).say(a.id, { text: 'a new point' }, { text: 'Summary: we agree on X' })
  await owner('which hotel area?', 'd1')
  await idle()
  assert.deepEqual(said(), ['Ben: opening view', 'Ann: a new point', 'Ann: Summary: we agree on X'])
  assert.deepEqual(events(s).filter((e) => e.startsWith('handoff:')), ['handoff:hotel areas', 'handoff:the price tradeoff'])
  assert.equal(cast.manager().length, 2) // opener, then one re-pick for round 2 (round 2 is the last)
}))

test('armed chip: Just <Bot> answers alone (no picker, its tags are ignored) and the chip is consumed', run(async (s) => {
  const { cast, ctx, a, b, crew, owner, said, idle } = s
  const { armFloor } = await import('./driver.js')
  armFloor(ctx, crew.id, { mode: 'just', botId: b.id })
  cast.say(b.id, { text: 'I answer, @Ann too?' }).say(a.id, { text: 'should not speak' })
  await owner('hello', 'ar1')
  await idle()
  assert.deepEqual(said(), ['Ben: I answer, @Ann too?'])
  assert.equal(cast.reviews.length, 0)
  assert.match(JSON.stringify(cast.calls.at(-1)!.messages.at(-1)), /do not tag crewmates/)
  armFloor(ctx, crew.id, null)
  void a
}))

test('everyone: members answer independently, then the lead sums up; muted Bots stay out', run(async (s) => {
  const { cast, ctx, a, b, c, crew, owner, said, idle } = s
  ctx.store<Crew>('crews').put({ ...crew, participation: { [c.id]: 'muted' } })
  cast.say(a.id, { text: 'A view' }, { text: 'Wrap: all good' }).say(b.id, { text: 'B view' })
  await owner('@everyone thoughts?', 'ev1')
  await idle()
  assert.deepEqual(said().sort(), ['Ann: A view', 'Ann: Wrap: all good', 'Ben: B view'])
  assert.ok(!cast.calls.some((r) => r.agentId === c.id))
  assert.equal(cast.reviews.length, 0)
}))

test('round-robin style: every member answers in order, then the lead sums up, with no picker call', run(async (s) => {
  const { cast, ctx, a, b, c, crew, owner, said, idle } = s
  ctx.store<Crew>('crews').put({ ...crew, style: 'round-robin' })
  cast.say(a.id, { text: 'one' }, { text: 'sum' }).say(b.id, { text: 'two' }).say(c.id, { text: 'three' })
  await owner('go around', 'rr1')
  await idle()
  assert.deepEqual(said(), ['Ann: one', 'Ben: two', 'Cy: three', 'Ann: sum'])
  assert.equal(cast.reviews.length, 0)
}))

test('novelty: a tagged follow-up that only agrees becomes a reaction, not a reply; a bare "agreed" costs no model call', run(async (s) => {
  const { cast, a, b, owner, said, idle } = s
  cast.say(a.id, { text: 'Flights are $548, @Ben ok?' }).say(b.id, { text: 'Agreed, sounds good.' })
  await owner('@Ann flights?', 'nv1')
  await idle()
  assert.deepEqual(said(), ['Ann: Flights are $548, @Ben ok?'])
  assert.deepEqual(events(s), ['agreed:Ben agreed'])
  assert.equal(cast.gate().length, 0)
}))

test('novelty: the check suppresses a paraphrased repeat; a failed check posts the reply', run(async (s) => {
  const { cast, a, b, owner, said, idle } = s
  cast.novelty = () => ({ novel: false, agreement: false, confidence: 0.9 })
  cast.say(a.id, { text: 'Cheapest is $548 on TAP, @Ben?' }).say(b.id, { text: 'Yes the TAP flight at 548 dollars is the cheapest one available.' })
  await owner('@Ann flights?', 'nv2')
  await idle()
  assert.equal(said().length, 1)
  assert.equal(cast.gate().length, 1)
  assert.deepEqual(events(s), ['passed:Ben passed'])
  cast.novelty = () => { throw new Error('down') }
  cast.say(a.id, { text: 'Hotel is $164, @Ben?' }).say(b.id, { text: 'The deposit is 30 percent and refundable.' })
  await owner('@Ann hotel?', 'nv3')
  await idle()
  assert.ok(said().includes('Ben: The deposit is 30 percent and refundable.'))
}))

test('pass with agrees shows a reaction; a manager-picked Bot that passes sits out the next 3 owner messages unless tagged', run(async (s) => {
  const { cast, a, b, owner, said, idle } = s
  cast.route = () => [{ id: a.id, confidence: 0.9 }]
  cast.say(a.id, { pass: true })
  await owner('q1', 'pa1')
  await idle()
  assert.deepEqual(events(s).filter((e) => !e.startsWith('handoff:')), ['passed:Ann passed'])
  cast.route = (r) => { assert.doesNotMatch(r.user, new RegExp(`- ${a.id}:`)); return [{ id: b.id, confidence: 0.9 }] }
  cast.say(b.id, { text: 'B1' }, { text: 'B2' })
  await owner('q2', 'pa2')
  await idle()
  await owner('@Ann but you', 'pa3')
  await idle()
  assert.ok(cast.calls.some((r) => r.agentId === a.id))
  assert.ok(said().includes('Ben: B1'))
}))

test('taint: after untrusted content a Bot with outbound tools is not offered to the picker', run(async (s) => {
  const { cast, ctx, a, b, c, crew, idle } = s
  ctx.agents.update(a.id, { plugins: [] }); ctx.agents.update(b.id, { plugins: [] }); ctx.agents.update(c.id, { plugins: ["google"] })
  cast.route = () => [{ id: a.id, confidence: 0.9 }]
  cast.say(a.id, { text: 'fine' })
  const outsider = ctx.agents.create({ name: 'Zed', instructions: 'Zed' })
  await ctx.loop.sendPrompt({ agentId: crew.id, messageId: 'tt1', text: 'FYI page text', initiator: 'agent', inheritSources: ['web_fetch'], from: { agentId: outsider.id, name: 'Zed', hop: 1, exchangeId: 'x-tt1' } } as never)
  await idle()
  const u = cast.manager()[0]!.user
  assert.match(u, new RegExp(`- ${a.id}:`))
  assert.match(u, new RegExp(`- ${b.id}:`))
  assert.doesNotMatch(u, new RegExp(`- ${c.id}:`))
}))

test('migration: a crew from before the floor manager gets lead = first member, One voice, everyone taking part; a dangling lead is repaired', run(async (s) => {
  const { ctx, a, b, crew } = s
  const { backfillFloor } = await import('./migrate.js')
  const old = { ...crew } as Partial<Crew>
  delete old.leadId; delete old.style; delete old.discussRounds; delete old.participation
  ctx.store<Crew>('crews').put(old as Crew)
  backfillFloor(ctx)
  const got = ctx.store<Crew>('crews').get(crew.id)!
  assert.deepEqual([got.leadId, got.style, got.discussRounds, got.participation], [a.id, 'one-voice', 2, {}])
  ctx.store<Crew>('crews').put({ ...got, leadId: 'gone', style: 'discuss' })
  backfillFloor(ctx)
  assert.deepEqual([ctx.store<Crew>('crews').get(crew.id)!.leadId, ctx.store<Crew>('crews').get(crew.id)!.style], [a.id, 'discuss'])
  void b
}))

test('floor state carries next picks with focus and reason, then clears when the floor ends', run(async (s) => {
  const { cast, ctx, a, owner, idle, crew } = s
  const seen: { next?: { id: string; focus: string; reason: string }[]; how?: string }[] = []
  ctx.hub.subscribe?.(() => {}) // keep the hub warm in builds that need a subscriber
  const orig = ctx.hub.publish.bind(ctx.hub)
  ;(ctx.hub as { publish: unknown }).publish = (ch: string, d: never) => { if (ch === 'crewfloor') seen.push(d); return orig(ch as never, d) }
  cast.route = () => [{ id: a.id, confidence: 0.9, focus: 'flight prices', reason: 'Owns flights' }]
  cast.say(a.id, { text: 'ok' })
  await owner('flights?', 'fs1')
  await idle()
  const withNext = seen.find((x) => x.next?.length)!
  assert.deepEqual([withNext.next![0]!.focus, withNext.next![0]!.reason, withNext.how], ['flight prices', 'Owns flights', 'manager'])
  assert.equal(seen.at(-1)!.next, undefined)
  void crew
}))
