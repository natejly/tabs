import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ReviewRequest } from '../../claude.js'
import { makeCtx, waitFor } from '../../testutil.js'
import { runOwnerTool } from '../../toolpipeline.js'
import { exchanges } from '../agents/exchange.js'
import { botText, mentionsOtherBot, pickBot, routeNote, ROUTE_MIN } from './route.js'
import { Cast } from './testcast.js'

/** A scripted router: `pick` answers the main-router review (or throws). */
class RCast extends Cast {
  pick: unknown = { id: 'none', confidence: 1 }
  /** The router call hangs until its signal aborts. */
  hang = false
  async review(r: ReviewRequest): Promise<unknown> {
    this.reviews.push(r)
    if (this.hang) await new Promise((_, rej) => r.signal?.addEventListener('abort', () => rej(new Error('aborted')), { once: true }))
    if (this.pick instanceof Error) throw this.pick
    return this.pick
  }
}

function setup() {
  const cast = new RCast()
  const { ctx, cleanup } = makeCtx(cast)
  const main = ctx.agents.ensureMain()
  const budget = ctx.agents.create({ name: 'Budget', instructions: 'Tracks spending and invoices.' })
  const home = ctx.agents.create({ name: 'Home Budget', instructions: 'Household bills.' })
  const t = { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }
  const note = (text: string, o: { ms?: number; signal?: AbortSignal; voice?: boolean; session?: string } = {}) =>
    routeNote(ctx, main, { text, messageId: 'owner1', t: o.session ? { ...t, mSessionId: o.session } : t, signal: o.signal ?? new AbortController().signal, voice: !!o.voice, files: false }, o.ms)
  const audit = (kind: string) => ctx.audit.list({ kinds: [kind], limit: 20 }).reverse().map((e) => e.data)
  return { cast, ctx, cleanup, main, budget, home, note, audit }
}
const run = (fn: (s: ReturnType<typeof setup>) => Promise<void>) => async () => { const s = setup(); try { await fn(s); for (const a of s.ctx.agents.list()) await s.ctx.loop.idle(a.id) } finally { s.cleanup() } }

test('router: a confident pick delegates through message_bot (card, exchange, audit) and returns the answer to relay', run(async (s) => {
  s.cast.pick = { id: s.budget.id, confidence: 0.9 }
  s.cast.say(s.budget.id, { text: 'You spent 312 on groceries.' })
  const n = await s.note('how much did I spend on groceries?')
  assert.equal(n!.tell, true)
  assert.match(n!.text, /<routed>/)
  assert.match(n!.text, /Asked Budget:/)
  assert.match(n!.text, /312 on groceries/)
  const [x] = exchanges(s.ctx).list()
  assert.equal(x!.status, 'replied')
  assert.equal(x!.to, s.budget.id)
  assert.equal(s.ctx.tx.page(s.main.id).some((e) => e.entryId === x!.fromEntryId && e.body.kind === 'tool_call' && e.body.name === 'message_bot'), true)
  assert.ok(s.ctx.audit.list({ kinds: ['bot_message'] }).length)
  assert.deepEqual(s.audit('main_route').map((d) => [d.decision, d.to, d.confidence]), [['route', s.budget.id, 0.9]])
  assert.equal(s.audit('main_route_result')[0]!.result, 'replied')
  assert.doesNotMatch(JSON.stringify(s.ctx.audit.list({ kinds: ['main_route'] })), /groceries/) // the message text stays out of the audit
  // the review names the candidates and marks the owner's text as untrusted data
  assert.match(s.cast.reviews[0]!.user, /Budget — Tracks spending/)
  assert.equal(s.cast.reviews[0]!.source, 'main-router')
}))

test('router: low confidence, none, an error, an unknown id and no candidates all mean the main Bot answers', run(async (s) => {
  for (const pick of [{ id: s.budget.id, confidence: ROUTE_MIN - 0.01 }, { id: 'none', confidence: 1 }, new Error('down'), { id: 'ghost', confidence: 1 }, { id: s.budget.id }, null]) {
    s.cast.pick = pick
    assert.equal(await s.note('thanks!'), undefined)
  }
  assert.equal(exchanges(s.ctx).list().length, 0)
  assert.equal(s.audit('main_route').every((d) => d.decision === 'self'), true)
  s.ctx.agents.update(s.budget.id, { archived: true })
  s.ctx.agents.update(s.home.id, { archived: true })
  const before = s.cast.reviews.length
  assert.equal(await s.note('hello'), undefined)
  assert.equal(s.cast.reviews.length, before) // nobody to pick: no model call
}))

test('router: an @Bot override routes with no model call, even when concierge is off, and skips the Suggest card', run(async (s) => {
  s.cast.pick = new Error('must not be asked')
  s.ctx.settings.put({ crew: { concierge: 'off' } }, 'owner')
  s.cast.say(s.budget.id, { text: 'Done: 42.' })
  const n = await s.note('@budget total the invoices')
  assert.match(n!.text, /Asked Budget:/)
  assert.equal(s.cast.reviews.length, 0)
  assert.equal(s.audit('main_route')[0]!.decision, 'override')
  s.ctx.settings.put({ crew: { concierge: 'suggest' } }, 'owner')
  s.cast.say(s.home.id, { text: 'Rent is due.' })
  const h = await s.note('hey @Home Budget, what is due?') // multi-word name: the longest match wins over "Budget"
  assert.match(h!.text, /Asked Home Budget:/)
  assert.equal(s.ctx.tx.page(s.main.id).some((e) => e.body.kind === 'approval'), false)
}))

test('router: "@Bot thanks" to a Bot that has nothing to add needs no words from the main Bot either', run(async (s) => {
  s.cast.say(s.budget.id, { text: 'NO_REPLY' })
  const n = await s.note('@Budget thanks!')
  assert.match(n!.text, /Budget, who read it and had nothing to add/)
  assert.equal(n!.tell, undefined)
}))

test('router: concierge off without an @mention never routes', run(async (s) => {
  s.ctx.settings.put({ crew: { concierge: 'off' } }, 'owner')
  s.cast.pick = { id: s.budget.id, confidence: 1 }
  assert.equal(await s.note('how much did I spend?'), undefined)
  assert.equal(s.cast.reviews.length, 0)
  assert.equal(exchanges(s.ctx).list().length, 0)
  assert.equal(s.audit('main_route')[0]!.reason, 'concierge off')
}))

test('router: Suggest mode asks first; declining answers itself', run(async (s) => {
  s.ctx.settings.put({ crew: { concierge: 'suggest' } }, 'owner')
  s.cast.pick = { id: s.budget.id, confidence: 0.95 }
  const p = s.note('how much did I spend?')
  await waitFor(() => s.ctx.tx.page(s.main.id).some((e) => e.body.kind === 'approval'))
  const ap = s.ctx.tx.page(s.main.id).find((e) => e.body.kind === 'approval')!.body
  if (ap.kind !== 'approval') throw new Error('no card')
  assert.equal(ap.title, 'Ask Budget?')
  s.ctx.approvals.resolve(ap.approvalId, 'deny')
  const n = await p
  assert.match(n!.text, /did not answer/)
  assert.equal(exchanges(s.ctx).list().length, 0)
  assert.equal(s.audit('main_route_result')[0]!.result, 'declined')
}))

test('router: only owner-typed main-chat turns route; agent turns, side turns, voice and a paused Bot never do', run(async (s) => {
  s.cast.pick = { id: s.budget.id, confidence: 1 }
  // an agent-sourced turn goes through the real loop: the `notes` hook is skipped for it
  s.cast.say(s.main.id, { text: 'ok' })
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'a1', text: '@Budget please total', initiator: 'agent', from: { agentId: s.budget.id, name: 'Budget', hop: 1, exchangeId: 'x1' } })
  await s.ctx.loop.idle(s.main.id)
  assert.equal(s.cast.reviews.length, 0)
  assert.equal(exchanges(s.ctx).list().length, 0)
  assert.equal(s.audit('main_route').length, 0)
  // a side turn, voice and the owner's pause
  assert.equal(await s.note('@Budget total', { session: `${s.main.currentSessionId}~p1` }), undefined)
  assert.equal(await s.note('@Budget total', { voice: true }), undefined)
  s.ctx.agents.update(s.main.id, { pauseBotMessages: true })
  assert.equal(await s.note('@Budget total'), undefined)
  assert.equal(s.audit('main_route').at(-1)!.decision, 'skipped')
  assert.equal(exchanges(s.ctx).list().length, 0)
}))

test('router: a Bot that may not message others is never picked, and its words never reach the router; @Bot still works', run(async (s) => {
  s.ctx.agents.update(s.budget.id, { pauseBotMessages: true })
  s.cast.pick = { id: s.budget.id, confidence: 1 }
  assert.equal(await s.note('how much am I spending on invoices?'), undefined) // words of the paused Bot only
  assert.equal(s.cast.reviews.length, 0)
  assert.equal(await s.note('are the household bills paid?'), undefined) // the other Bot's: the router is asked, about that one alone
  assert.equal(s.cast.reviews.length, 1)
  assert.match(s.cast.reviews[0]!.user, /Home Budget — Household bills/)
  assert.doesNotMatch(s.cast.reviews[0]!.user, /Tracks spending|: Budget —/)
  assert.deepEqual(s.audit('main_route').map((d) => [d.decision, d.reason]), [['self', 'no other Bot named'], ['self', 'no clear Bot']]) // an id that was not offered is no pick
  assert.equal(exchanges(s.ctx).list().length, 0)
  s.ctx.agents.update(s.home.id, { pauseBotMessages: true })
  assert.equal(await s.note('are the household bills paid?'), undefined)
  assert.equal(s.cast.reviews.length, 1)
  s.cast.say(s.budget.id, { text: 'Done: 42.' })
  assert.match((await s.note('@Budget total the invoices'))!.text, /Asked Budget:/)
  s.ctx.agents.update(s.budget.id, { pauseBotMessages: false })
  s.cast.say(s.budget.id, { text: 'You spent 312.' })
  assert.match((await s.note('how much am I spending on invoices?'))!.text, /312/)
}))

test('router: the work lands in the specialist\'s own chat as a persisted Delegated message plus a normal turn, and the Bot is unread', run(async (s) => {
  s.cast.pick = { id: s.budget.id, confidence: 1 }
  s.cast.say(s.budget.id, { text: 'Total is 42.' })
  const n = await s.note('total my invoices')
  assert.match(n!.text, /own chat/)
  const es = s.ctx.tx.page(s.budget.id)
  const um = es.find((e) => e.body.kind === 'user_message')!
  assert.equal(um.body.kind === 'user_message' && um.body.from?.delegated?.messageId, 'owner1')
  assert.equal(um.body.kind === 'user_message' && um.body.from?.agentId, s.main.id)
  assert.equal(es.some((e) => e.body.kind === 'assistant_text' && e.body.text === 'Total is 42.'), true)
  assert.equal(s.ctx.agents.get(s.budget.id)!.markedUnread, true)
  const [x] = exchanges(s.ctx).list()
  assert.equal(x!.status, 'replied')
  assert.equal(x!.toEntryId, um.entryId)
}))

test('router: a model-called message_bot cannot delegate: it returns at once and waits for nothing', run(async (s) => {
  s.cast.say(s.budget.id, { text: 'hang on', hang: true })
  const out = await runOwnerTool(s.ctx, { t: { agent: s.main, tAgentId: s.main.id, tSessionId: s.main.currentSessionId, mSessionId: s.main.currentSessionId }, plugin: 'agents', tool: 'message_bot', input: { to: s.budget.id, text: 'hi' } })
  assert.match(out, /^Delivered to Budget/)
  const um = s.ctx.tx.page(s.budget.id).find((e) => e.body.kind === 'user_message')!
  assert.equal(um.body.kind === 'user_message' && um.body.from?.delegated, undefined)
  s.ctx.loop.interrupt(s.budget.id)
}))

test('router: past the timeout the specialist keeps working in its chat and the main Bot is told; an owner stop cancels without a fallback', run(async (s) => {
  s.cast.pick = { id: s.budget.id, confidence: 1 }
  s.cast.say(s.budget.id, { hang: true })
  const n = await s.note('total my invoices', { ms: 300 })
  assert.match(n!.text, /<notice>.*Budget.*still working on it in Budget's own chat/)
  assert.equal(s.audit('main_route_result')[0]!.result, 'timeout')
  assert.notEqual(exchanges(s.ctx).list()[0]!.status, 'failed')
  assert.notEqual(s.ctx.agents.get(s.budget.id)!.status, 'idle') // its turn was not aborted
  s.ctx.loop.interrupt(s.budget.id)
  await s.ctx.loop.idle(s.budget.id)
  const ac = new AbortController()
  s.cast.say(s.budget.id, { hang: true })
  const p = s.note('total my invoices again', { signal: ac.signal })
  setTimeout(() => ac.abort(), 300)
  assert.equal(await p, undefined)
  s.ctx.loop.interrupt(s.budget.id)
}))

test('router: through the loop the main Bot receives the answer to relay in the message head', run(async (s) => {
  s.cast.pick = { id: s.budget.id, confidence: 0.9 }
  s.cast.say(s.budget.id, { text: 'You spent 312.' })
  s.cast.say(s.main.id, { text: 'Asked Budget: you spent 312.' })
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u1', text: 'what did I spend?' })
  await s.ctx.loop.idle(s.main.id)
  const main = s.cast.calls.filter((c) => c.agentId === s.main.id)
  assert.equal(main.length, 1)
  assert.match(JSON.stringify(main[0]!.messages), /done in Budget's own chat[\s\S]*You spent 312/)
  assert.equal(exchanges(s.ctx).list().length, 1)
}))

test('router: Stop while the router call hangs ends the turn at once, with no model call @quarantine', { skip: !process.env.QUARANTINE && 'quarantined' }, run(async (s) => {
  s.cast.hang = true
  s.ctx.settings.put({ crew: { concierge: 'auto' } } as never, 'owner')
  void s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'm1', text: 'please look at my invoices for last month' })
  await waitFor(() => s.cast.reviews.length > 0)
  const t0 = Date.now()
  s.ctx.loop.interrupt(s.main.id)
  await s.ctx.loop.idle(s.main.id)
  assert.ok(Date.now() - t0 < 300, `idle after ${Date.now() - t0} ms`)
  assert.equal(s.cast.calls.length, 0)
  assert.equal(s.audit('main_route_failed').length, 0) // a Stop is not a router failure
}))

test('router prefilter: a message naming no other Bot or role word decides self with no model call @quarantine', { skip: !process.env.QUARANTINE && 'quarantined' }, run(async (s) => {
  s.ctx.agents.create({ name: 'School', instructions: 'Tracks homework and assignments.' })
  s.cast.pick = { id: s.budget.id, confidence: 1 }
  const t0 = Date.now()
  assert.equal(await s.note("what's the weather tomorrow"), undefined)
  assert.ok(Date.now() - t0 < 100)
  assert.equal(s.cast.reviews.length, 0)
  assert.deepEqual(s.audit('main_route').map((d) => [d.decision, d.reason]), [['self', 'no other Bot named']])
}))

test('router prefilter: naming a Bot calls the model', run(async (s) => {
  const school = s.ctx.agents.create({ name: 'School', instructions: 'Tracks homework and assignments.' })
  s.cast.pick = { id: school.id, confidence: 0.1 }
  await s.note('can the School bot check my calendar')
  assert.equal(s.cast.reviews.length, 1)
}))

test('router prefilter: a role keyword of another Bot calls the model', run(async (s) => {
  s.ctx.agents.create({ name: 'School', instructions: 'Tracks homework and assignments.' })
  await s.note('did I finish my assignments')
  assert.equal(s.cast.reviews.length, 1)
}))

test('router prefilter: with one other Bot an unrelated message still skips the model, a related one calls it', run(async (s) => {
  s.ctx.agents.update(s.home.id, { archived: true })
  await s.note('tell me a joke')
  assert.equal(s.cast.reviews.length, 0)
  await s.note('how much did I spend?')
  assert.equal(s.cast.reviews.length, 1)
}))

test('router prefilter: a 3-letter role word ("tax", "SQL") calls the model', run(async (s) => {
  s.ctx.agents.create({ name: 'Finance', role: 'handles tax questions and SQL', instructions: 'x' })
  await s.note('can you check my tax return')
  assert.equal(s.cast.reviews.length, 1)
}))

test('router prefilter: a word only in the instructions calls the model', run(async (s) => {
  s.ctx.agents.create({ name: 'Zed', role: 'helper', instructions: 'Keeps track of homework and exams.' })
  await s.note('homework due Friday')
  assert.equal(s.cast.reviews.length, 1)
}))

test('router prefilter: a word only in the capabilities calls the model', run(async (s) => {
  const z = s.ctx.agents.create({ name: 'Zed', role: 'helper', instructions: 'x' })
  const caps = s.ctx.plugins.activeFor(z).filter((p) => p.id !== 'core' && !p.partOfCore && !p.hidden && p.suggestable !== false && p.tools.length).map((p) => p.name)
  const word = caps.flatMap((n) => n.toLowerCase().match(/[a-z]{3,}/g) ?? []).find((w) => botText(s.ctx, z).includes(w))
  assert.ok(word, 'fixture Bot has a capability word')
  s.ctx.agents.update(s.budget.id, { archived: true }); s.ctx.agents.update(s.home.id, { archived: true })
  await s.note(`please ${word}`)
  assert.equal(s.cast.reviews.length, 1)
}))

test('router prefilter: thanks still skips the model', run(async (s) => {
  s.ctx.agents.create({ name: 'School', instructions: 'Tracks homework and assignments.' })
  await s.note('thanks!')
  assert.equal(s.cast.reviews.length, 0)
}))

test('router prefilter: keywords come from exactly the per-Bot text in the router prompt', run(async (s) => {
  await pickBot(s.ctx, [s.budget, s.home], 'hi')
  const prompt = s.cast.reviews[0].user
  for (const a of [s.budget, s.home]) assert.ok(prompt.includes(`- ${a.id}: ${botText(s.ctx, a)}`))
  assert.equal(mentionsOtherBot(s.ctx, 'invoices', [s.budget]), true)
}))
