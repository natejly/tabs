import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { OWNER_HOLD_MS } from '@boathouse/protocol'
import { controlFor, epochOf, ownerInput, softHeld, take } from './control.js'
import boathouseBrowser from './index.js'
import { relayOf } from './relay.js'
import { webFetchTool } from '../web/tools.js'
import * as B from './session.js'
import { ACTIONS, browserTool, prepareBrowser } from './tool.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })

const bot = 'bot1'
function setup() {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const ctx = m.ctx
  ctx.settings.put({ trustedDomains: ['allowed.example'] }, 'owner')
  const calls: { method: string; sid?: string }[] = []
  const cdp = {
    async send(method: string, params: any, sid?: string) {
      calls.push({ method, sid })
      switch (method) {
        case 'Target.getTargets': return { targetInfos: [
          { targetId: 'tA', type: 'page', url: 'https://bank.example/', title: 'A' },
          { targetId: 'tB', type: 'page', url: 'https://allowed.example/', title: 'B' }] }
        case 'Target.attachToTarget': return { sessionId: 'sid-' + params.targetId }
        case 'DOM.resolveNode': return { object: { objectId: 'o1' } }
        case 'Runtime.callFunctionOn': case 'Runtime.evaluate': return { result: { value: { text: 'Pay' } } }
        case 'DOM.getContentQuads': return { quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }
        default: return {}
      }
    },
  } as any
  const s: B.Session = {
    agentId: bot, l: { desktop: false, close() {}, onExit() {}, cdp } as any, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now(), current: 'tA',
    snap: { id: 'snapA', targetId: 'tA', epoch: 0, refs: new Map([['e1', { backend: 7, role: 'button', name: 'Pay' }]]) },
  }
  B.browsersOf(ctx).sessions.set(bot, s)
  return { ctx, calls }
}
const click = (tabId?: string) => ({ action: 'click', ...(tabId ? { tabId } : {}), snapshotId: 'snapA', ref: 'e1' })

test("a snapshot from tab A cannot be used to act through tab B's allowlist verdict", async () => {
  const { ctx } = setup()
  // Before the fix this resolved with _allowed: true (B's URL classified, A's element clicked).
  await assert.rejects(prepareBrowser({ ctx, t: { agent: { id: bot } }, turn: {} as any }, click('tB')), /another tab/)
})

test('the same snapshot on its own tab still resolves, classified by that tab\'s site', async () => {
  const { ctx } = setup()
  for (const tabId of ['tA', undefined]) {
    const r = await prepareBrowser({ ctx, t: { agent: { id: bot } }, turn: {} as any }, click(tabId))
    assert.equal(r._allowed, false)
    assert.equal(r._site, 'bank.example')
  }
})

test("an owner hold on tab A cannot be bypassed by naming tab B with A's snapshot", async () => {
  const { ctx, calls } = setup()
  take(ctx, bot, 'tA')
  const c = { ctx, t: { agent: { id: bot } }, turn: {} as any, signal: new AbortController().signal } as any
  const input = { ...(await prepareBrowser({ ctx, t: c.t, turn: c.turn }, click('tB')).catch(() => click('tB'))), _allowed: true }
  const out = await browserTool.run(input, c).catch((e: Error) => String(e))
  assert.doesNotMatch(String(out), /^Done/)
  assert.equal(calls.some((x) => x.method === 'Input.dispatchMouseEvent' && x.sid === 'sid-tA'), false)
})

const runner = (ctx: ReturnType<typeof setup>['ctx'], signal = new AbortController().signal) => {
  const c = { ctx, t: { agent: { id: bot } }, turn: {} as any, signal, attach() {} } as any
  return (input: Record<string, unknown>) => browserTool.run({ _allowed: true, ...input }, c).catch((e: Error) => `ERR ${e.message}`)
}

test('soft hold: the Bot can read a tab the owner is using but every acting call is refused with one sentence; both work again after the owner is idle', async () => {
  const { ctx, calls } = setup()
  let now = 1_000; controlFor(ctx).now = () => now
  const run = runner(ctx)
  ownerInput(ctx, bot, 'tA')
  for (const a of ['read_page', 'find', 'get_text', 'screenshot', 'tabs_list']) {
    const out = String(await run({ action: a, query: 'x' }))
    assert.doesNotMatch(out, /owner is using/, a) // (the fake page cannot answer every read, so only the refusal is judged)
  }
  assert.ok(calls.some((x) => x.method === 'Accessibility.getFullAXTree'), 'read_page really read the tab')
  const before = calls.length
  const acts: Record<string, unknown>[] = [
    { action: 'click', snapshotId: 'snapA', ref: 'e1' }, { action: 'type', snapshotId: 'snapA', ref: 'e1', text: 'x' }, { action: 'key', keys: 'Enter' }, { action: 'scroll', direction: 'down' },
    { action: 'navigate', url: 'https://allowed.example/', _url: 'https://allowed.example/' }, { action: 'tab_close' }, { action: 'tab_close', tabId: 'tA' },
  ]
  for (const a of acts) {
    const out = String(await run(a))
    assert.match(out, /^The owner is using this tab right now, so nothing was done\. Wait a few seconds, then call read_page again/, String(a.action))
    assert.equal(out.split('\n').length, 1)
  }
  assert.equal(calls.slice(before).some((x) => /^(Input|Target\.closeTarget|Page\.navigate)/.test(x.method)), false, 'nothing reached the page')
  // another tab of the Bot is not held
  assert.doesNotMatch(String(await run({ action: 'scroll', direction: 'down', tabId: 'tB' })), /owner is using/)
  now += OWNER_HOLD_MS
  assert.doesNotMatch(String(await run({ action: 'scroll', direction: 'down' })), /owner is using/)
})

test('soft hold: a snapshot taken before the owner started using the tab, or during it, is stale after', async () => {
  const { ctx } = setup()
  let now = 1_000; controlFor(ctx).now = () => now
  const e0 = epochOf(ctx, bot, 'tA')
  ownerInput(ctx, bot, 'tA')
  assert.notEqual(epochOf(ctx, bot, 'tA'), e0)
  const during = epochOf(ctx, bot, 'tA')
  now += OWNER_HOLD_MS
  assert.notEqual(epochOf(ctx, bot, 'tA'), during)
})

test('soft hold: no action a Bot can call releases, shortens or extends it; Take over still blocks reads', async () => {
  const { ctx } = setup()
  let now = 1_000; controlFor(ctx).now = () => now
  const run = runner(ctx)
  ownerInput(ctx, bot, 'tA')
  now += 1_000
  const ac = new AbortController(); setTimeout(() => ac.abort(), 100) // handoff waits for the owner: let it be cancelled
  for (const action of ACTIONS) await (action === 'handoff' ? runner(ctx, ac.signal) : run)({ action, tabId: 'tA', url: 'https://allowed.example/', _url: 'https://allowed.example/', snapshotId: 'snapA', ref: 'e1', text: 'x', keys: 'Enter', direction: 'down', query: 'q', reason: 'other' })
  now += OWNER_HOLD_MS - 1_000 - 1
  assert.equal(softHeld(ctx, bot, 'tA'), true, 'still held just before the owner\'s own 4 s are up (nothing shortened it)')
  now += 1
  assert.equal(softHeld(ctx, bot, 'tA'), false, 'and not extended past them')
  take(ctx, bot, 'tA') // the explicit hold: reads are refused too
  for (const a of ['read_page', 'get_text', 'screenshot']) assert.match(String(await run({ action: a })), /^The owner is using the browser right now/, a)
})

test('read_page lists a password field by name only: Chromium masks its AX value, and a value that is not a string is never printed (e2e/pr/feat-browser-co-drive.spec.ts types a real password and reads it back)', () => {
  const nodes = [
    { role: { value: 'textbox' }, name: { value: 'Secret' }, value: { value: '\u2022\u2022\u2022\u2022' }, backendDOMNodeId: 1 },
    { role: { value: 'textbox' }, name: { value: 'Pin' }, value: { value: 1234 }, backendDOMNodeId: 2 },
  ] as any
  const els = B.elementsOf(nodes)
  assert.equal(els[0]!.value, '\u2022\u2022\u2022\u2022', 'what the page exposes is already the mask')
  assert.equal(els[1]!.value, undefined)
})

test('soft hold: tab_new at the tab cap never closes the tab the owner is using', async () => {
  const { ctx } = setup()
  controlFor(ctx).now = () => 1_000
  const s = B.browsersOf(ctx).sessions.get(bot)!
  const tabs = Array.from({ length: B.MAX_TABS }, (_, i) => ({ targetId: `x${i}`, type: 'page', url: `https://allowed.example/${i}`, title: `T${i}` }))
  const send = s.cdp.send.bind(s.cdp)
  const closed: string[] = []
  ;(s.cdp as any).send = async (m: string, p: any, sid?: string) => (m === 'Target.closeTarget' ? (closed.push(p.targetId), {}) : m === 'Target.getTargets' ? { targetInfos: tabs } : m === 'Target.createTarget' ? { targetId: 'new' } : send(m, p, sid))
  s.current = 'x5'
  s.touched = new Map(tabs.map((t, i) => [t.targetId, i])) // x0 is the least recently used
  ownerInput(ctx, bot, 'x0') // the owner is typing in it
  await runner(ctx)({ action: 'tab_new' })
  assert.equal(closed.length, 1)
  assert.equal(closed.at(-1), 'x1', 'x0 is the owner\'s tab: the next least recently used goes instead')
})

test('soft hold: owner input between the first check and the dispatch refuses the act, and nothing is dispatched', async () => {
  for (const act of [{ action: 'click', snapshotId: 'snapA', ref: 'e1' }, { action: 'type', snapshotId: 'snapA', ref: 'e1', text: 'x' }, { action: 'key', keys: 'Enter' }, { action: 'navigate', url: 'https://allowed.example/', _url: 'https://allowed.example/' }]) {
    const { ctx, calls } = setup()
    controlFor(ctx).now = () => 1_000
    const s = B.browsersOf(ctx).sessions.get(bot)!
    const send = s.cdp.send.bind(s.cdp)
    let hit = false
    ;(s.cdp as any).send = async (m: string, p: any, sid?: string) => { if (m === 'Target.getTargets' && !hit) { hit = true; ownerInput(ctx, bot, 'tA') } return send(m, p, sid) } // the owner starts typing during the relay round trips
    const out = String(await runner(ctx)(act))
    assert.match(out, /^The owner is using this tab right now/, String(act.action))
    assert.equal(calls.some((x) => /^(Input|Page\.navigate|DOM\.focus)/.test(x.method)), false, `${act.action} dispatched nothing`)
  }
})

test('soft hold: owner input keeps the Bot\'s browser from the idle sweep and the cap', async () => {
  const { ctx } = setup()
  boathouseBrowser.start!(ctx)
  const s = B.browsersOf(ctx).sessions.get(bot)!
  s.lastUsed = Date.now() - 3_600_000
  relayOf(ctx).onOwnerInput!(bot, 'tA')
  assert.ok(Date.now() - s.lastUsed < 1000, 'lastUsed is now')
  B.browsersOf(ctx).sweep(900_000, () => false)
  assert.equal(B.browsersOf(ctx).sessions.has(bot), true, 'the sweep left it')
  s.lastUsed = Date.now() - 3_600_000
  B.browsersOf(ctx).sweep(900_000, () => false)
  assert.equal(B.browsersOf(ctx).sessions.has(bot), false, 'control: without owner input it is swept')
})

test('soft hold: with no current tab, a call naming no tab is judged on the tab it falls back to (the first), not on nothing', async () => {
  const { ctx, calls } = setup()
  controlFor(ctx).now = () => 1_000
  const run = runner(ctx)
  assert.equal(await run({ action: 'tab_close' }), 'Closed the tab.') // the current tab is gone, so s.current is unset
  assert.equal(B.browsersOf(ctx).sessions.get(bot)!.current, undefined)
  ownerInput(ctx, bot, 'tA') // the owner types in the first remaining tab
  const before = calls.length
  for (const a of [{ action: 'key', keys: 'Enter' }, { action: 'scroll', direction: 'down' }, { action: 'navigate', url: 'https://allowed.example/', _url: 'https://allowed.example/' }]) {
    assert.match(String(await run(a)), /^The owner is using this tab right now/, a.action)
    B.browsersOf(ctx).sessions.get(bot)!.current = undefined
  }
  assert.equal(calls.slice(before).some((x) => /^(Input|Page\.navigate)/.test(x.method)), false, 'nothing reached the page')
  assert.doesNotMatch(String(await run({ action: 'read_page' })), /owner is using/)
})

test('Take over: with no current tab, acts and reads naming no tab are refused on the tab they fall back to', async () => {
  const { ctx, calls } = setup()
  const run = runner(ctx)
  await run({ action: 'tab_close' })
  take(ctx, bot, 'tA')
  const before = calls.length
  for (const a of [{ action: 'key', keys: 'Enter' }, { action: 'scroll', direction: 'down' }, { action: 'read_page' }, { action: 'get_text' }]) {
    B.browsersOf(ctx).sessions.get(bot)!.current = undefined
    assert.match(String(await run(a)), /^The owner is using the browser right now/, a.action)
  }
  assert.equal(calls.slice(before).some((x) => /^(Input|Page\.navigate|Accessibility)/.test(x.method)), false, 'nothing reached the page')
})

test('web search hint: search and plain reading go to web_search and web_fetch, a search page in the browser is the last resort', () => {
  assert.match(browserTool.description, /Not for searching.*web_search and web_fetch.*Only without web_search.*google\.com\/search\?q=.*get_text/s)
  assert.match(webFetchTool.description, /Not for search-engine result pages: use web_search/)
})
