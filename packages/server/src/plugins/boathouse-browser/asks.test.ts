import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { askLine, asksOf } from './asks.js'
import { blocks, holds, take } from './control.js'
import tabsBrowser from './index.js'
import * as B from './session.js'
import { browserTool } from './tool.js'
import { viewState } from './view.js'

const cleanups: (() => void)[] = []
after(() => cleanups.forEach((f) => f()))

function setup() {
  const m = makeCtx(new FakeClaude([]), undefined, [tabsBrowser])
  cleanups.push(m.cleanup)
  const ctx = m.ctx
  const app = createApp(ctx, 'tok')
  const bot = ctx.agents.create({ name: 'Bot' })
  const cdp = { async send(method: string, params: any) {
    if (method === 'Target.getTargets') return { targetInfos: [{ targetId: 'tA', type: 'page', url: 'https://example.com/check', title: 'Check' }] }
    if (method === 'Target.attachToTarget') return { sessionId: `sid-${params.targetId}` }
    if (method === 'Runtime.evaluate') return { result: { value: 'complete' } }
    return {}
  } } as any
  const s: B.Session = { agentId: bot.id, l: { desktop: true, close() {}, onExit() {}, cdp } as any, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now(), current: 'tA' }
  B.browsersOf(ctx).sessions.set(bot.id, s)
  const turn = {} as any
  const call = (input: Record<string, unknown>, t = turn) => browserTool.run(input, { ctx, t: { agent: { id: bot.id, name: 'Bot' } }, turn: t, signal: new AbortController().signal, attach() {} } as any) as Promise<string>
  const handoff = (reason = 'captcha', t = turn) => call({ action: 'handoff', reason }, t)
  const answer = async (ask: string, action: string) => (await (await app.request(`/api/boathouse-browser/${bot.id}/ask`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ ask, action }) })).json() as { ok: boolean }).ok
  const waiting = async () => { await waitFor(() => asksOf(ctx, bot.id).length === 1); return asksOf(ctx, bot.id)[0]! }
  const card = () => ctx.inbox.get(`boathouse-browser-handoff:${bot.id}`)
  return { ctx, bot, turn, call, handoff, answer, waiting, card }
}

test('the line says what is needed and where', () => {
  assert.equal(askLine('login', 'github.com'), 'Sign in to github.com')
  assert.equal(askLine('captcha', 'x.com', 'ignored'), 'Answer the bot check on x.com')
  assert.equal(askLine('other', 'x.com', 'Pick a delivery time.'), 'Pick a delivery time (x.com)')
  assert.equal(askLine('other', 'x.com'), 'Help with a step on x.com')
})

test('a waiting handoff is in the page state and on the card; Skip tells the Bot and it is not asked again this turn', async () => {
  const t = setup()
  const run = t.handoff()
  const ask = await t.waiting()
  assert.deepEqual([ask.tab, ask.line], ['tA', 'Answer the bot check on example.com'])
  assert.deepEqual(viewState(t.ctx, t.bot.id).asks, [ask])
  assert.equal(t.card()!.title, 'Needs you: Answer the bot check on example.com')
  assert.equal(await t.answer(ask.id, 'skip'), true)
  assert.match(await run, /^The owner skipped this: Answer the bot check on example\.com\. Do not ask/)
  assert.equal(asksOf(t.ctx, t.bot.id).length, 0)
  assert.equal(t.card(), undefined)
  assert.equal(await t.answer(ask.id, 'skip'), false, 'a second press does nothing')
  assert.match(await t.handoff(), /^The owner skipped this/, 'same need, same turn: no card')
  assert.equal(t.card(), undefined)
  const next = t.handoff('captcha', {} as any)
  const again = await t.waiting()
  assert.equal(await t.answer(ask.id, 'skip'), false, 'an old card cannot answer a new ask')
  assert.equal(await t.answer(again.id, 'done'), true)
  assert.match(await next, /^The owner handed the browser back\. Their note: I'm done\./)
})

test('a start closes the cards of requests nobody waits behind any more', () => {
  const t = setup()
  for (const id of [`boathouse-browser-handoff:${t.bot.id}`, `boathouse-browser-login:${t.bot.id}:github.com`])
    t.ctx.inbox.publish({ id, pluginId: tabsBrowser.id, agentId: t.bot.id, kind: 'question', title: 'Needs you', summary: '', href: '', actionable: true, actions: [{ id: 'done', label: "I'm done" }] })
  assert.equal(t.ctx.inbox.open(t.bot.id).length, 2)
  t.ctx.inbox.reconcile()
  assert.equal(t.ctx.inbox.open(t.bot.id).length, 0)
})

test('Skip after Take over frees the tab at once', async () => {
  const t = setup()
  const run = t.handoff('login')
  const ask = await t.waiting()
  take(t.ctx, t.bot.id, ask.tab)
  assert.equal(await t.answer(ask.id, 'skip'), true)
  assert.match(await run, /^The owner skipped this/)
  assert.equal(holds(t.ctx, t.bot.id, ask.tab), false)
  assert.equal(blocks(t.ctx, t.bot.id, ask.tab), false, 'no hand-back grace')
  assert.match(await t.call({ action: 'request_login', site: 'example.com' }), /^The owner skipped this: sign-in on example\.com/, 'nor a login card for the same site')
})

test('"I\'m done" after Take over hands the tab back once; a second press or a late one does nothing', async () => {
  const t = setup()
  const run = t.handoff()
  const ask = await t.waiting()
  take(t.ctx, t.bot.id, ask.tab)
  assert.equal(await t.answer(ask.id, 'done'), true)
  assert.match(await run, /^The owner handed the browser back/)
  assert.equal(blocks(t.ctx, t.bot.id, ask.tab), false)
  take(t.ctx, t.bot.id, ask.tab) // the owner takes the page again for themselves
  assert.equal(await t.answer(ask.id, 'done'), false)
  assert.equal(await t.answer(ask.id, 'skip'), false)
  assert.equal(holds(t.ctx, t.bot.id, ask.tab), true, 'a stale press leaves that hold alone')
})

test('the Skip button on the notice card does the same', async () => {
  const t = setup()
  const run = t.handoff()
  await t.waiting()
  await tabsBrowser.inbox!.act!(t.ctx, t.card()!, { id: 'skip', label: 'Skip' })
  assert.match(await run, /^The owner skipped this/)
})
