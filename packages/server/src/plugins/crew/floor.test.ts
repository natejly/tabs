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
  assert.equal(cast.calls.filter((r) => r.agentId === a.id).length, 1)
}))

test('router: nobody ends the thread; low-confidence and unknown picks are dropped; at most two speak', run(async ({ cast, a, b, c, owner, said, idle }) => {
  cast.route = () => []
  cast.say(a.id, { text: 'Welcome' })
  await owner('thanks all', 'r1')
  await idle()
  assert.deepEqual(said(), ['Ann: Welcome']) // the owner's message always gets one reply
  assert.equal(cast.reviews.length, 2) // the owner's pick, then the re-pick after Ann's reply (nobody)
  assert.match(cast.reviews[0]!.user, /Ann — Ann handles ann things\./) // the one-line role
  let first = true
  cast.route = () => { if (!first) return []; first = false; return [{ id: a.id, confidence: 0.3 }, { id: 'ghost', confidence: 0.99 }, { id: b.id, confidence: 0.8 }, { id: c.id, confidence: 0.7 }, { id: a.id, confidence: 0.65 }] }
  cast.say(b.id, { text: 'B says' }).say(c.id, { text: 'C says' }).say(a.id, { text: 'A says' })
  await owner('who can help with the visa?', 'r2')
  await idle()
  // 0.3 dropped, ghost dropped, top two of the rest are Ben and Cy
  assert.deepEqual(said().slice(1).sort(), ['Ben: B says', 'Cy: C says'])
}))

test('regression: an owner message the router scores nobody for still gets one reply; a Bot follow-up the router scores nobody for ends the floor', run(async ({ cast, a, b, owner, said, idle }) => {
  cast.route = () => []
  cast.say(a.id, { text: 'Hi there' })
  await owner('hello how is it going', 'g1')
  await idle()
  assert.deepEqual(said(), ['Ann: Hi there'])
  cast.route = () => [{ id: b.id, confidence: 0.3 }]
  cast.say(b.id, { text: 'Doing fine' })
  await owner('and you?', 'g2')
  await idle()
  assert.deepEqual(said(), ['Ann: Hi there', 'Ben: Doing fine'])
}))

test('router: after a message the floor is re-picked; the conversation ends when the router says nobody', run(async ({ cast, a, b, owner, said, idle }) => {
  let n = 0
  cast.route = () => (++n === 1 ? pick(a.id) : n === 2 ? pick(b.id) : [])
  cast.say(a.id, { text: 'first' }).say(b.id, { text: 'second' })
  await owner('plan the trip', 'r3')
  await idle()
  assert.deepEqual(said(), ['Ann: first', 'Ben: second'])
  assert.equal(cast.reviews.length, 3)
  assert.match(cast.reviews[2]!.user, /\[Ben\]: second/)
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

test('brake: at most 6 messages per Bot and 16 per owner message, then a quiet pause note', run(async ({ cast, a, b, c, owner, said, idle, notices }) => {
  cast.route = () => []
  // a ring of tags: A -> B -> C -> A ... would never end by itself; 8 steps each ensures enough to hit both caps
  const ring = (me: string, next: string) => Array.from({ length: 8 }, () => ({ text: `msg @${next}`, id: me }))
  cast.say(a.id, ...ring(a.id, 'Ben')).say(b.id, ...ring(b.id, 'Cy')).say(c.id, ...ring(c.id, 'Ann'))
  await owner('@Ann start', 'b1')
  await idle()
  assert.equal(said().length, 16)
  assert.ok(Math.max(...[a, b, c].map((x) => said().filter((l) => l.startsWith(`${x.name}:`)).length)) <= 6)
  assert.deepEqual(notices(), [PAUSED_NOTICE])
}))

test('brake: 6 per Bot with two Bots', run(async ({ cast, a, b, owner, said, idle, notices }) => {
  cast.route = () => []
  cast.say(a.id, ...Array.from({ length: 8 }, () => ({ text: 'ping @Ben' }))).say(b.id, ...Array.from({ length: 8 }, () => ({ text: 'pong @Ann' })))
  await owner('@Ann go', 'b2')
  await idle()
  assert.equal(said().length, 12)
  assert.deepEqual(notices(), [PAUSED_NOTICE])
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
