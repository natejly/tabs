import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { controlFor, heldTabs } from './control.js'
import * as B from './session.js'
import { stepsFor } from './steps.js'
import { browserTool } from './tool.js'
import { control, disposeView, feedFor, viewing, viewState } from './view.js'
import { disposePeek, peekFor } from './peek.js'
import { stepText } from './browsing.js'
import boathouseBrowser from './index.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })
const settle = () => new Promise<void>((r) => setTimeout(r, 0))

function mk() {
  const m = makeCtx(new FakeClaude([]), undefined, [boathouseBrowser])
  cleanups.push(m.cleanup)
  const bot = m.ctx.agents.ensureMain()
  const calls: { method: string; params: Record<string, unknown>; sid?: string }[] = []
  let targets = [{ targetId: 'T1', type: 'page', title: 'Quote', url: 'https://millhall.example/venue' }]
  let emit: (e: { method: string; params?: Record<string, unknown>; sessionId?: string }) => void = () => {}
  const cdp = { close() {}, async send(method: string, params: Record<string, unknown> = {}, sid?: string) {
    calls.push({ method, params, sid })
    if (method === 'Target.getTargets') return { targetInfos: targets }
    if (method === 'Target.closeTarget') { targets = targets.filter((t) => t.targetId !== params.targetId); return { success: true } }
    if (method === 'Target.attachToTarget') return { sessionId: 'S1' }
    if (method === 'Page.getNavigationHistory') return { currentIndex: 1, entries: [{ id: 1 }, { id: 2 }] }
    return {}
  } }
  const l = { cdp, close() {}, onExit() {}, onEvent: (cb: typeof emit) => { emit = cb; return () => {} } }
  const s = { agentId: bot.id, l, cdp, lastUsed: 0, busy: 0, sids: new Map(), startedAt: 0 } as unknown as B.Session
  B.browsersOf(m.ctx).sessions.set(bot.id, s)
  const sent: unknown[] = []
  const ws = { bufferedAmount: 0, send: (j: string) => sent.push(JSON.parse(j)) }
  return { ...m, bot, calls, sent, ws, session: s, setTargets: (next: typeof targets) => { targets = next }, fire: (e: Parameters<typeof emit>[0]) => emit(e) }
}

test('state: allowlist chip comes from the owner site list; page strings are bounded', () => {
  const t = mk()
  t.ctx.settings.put({ trustedDomains: ['millhall.example'] }, 'owner')
  assert.equal(viewState(t.ctx, t.bot.id, { url: 'https://millhall.example/x' }).allowed, true)
  assert.equal(viewState(t.ctx, t.bot.id, { url: 'https://sub.millhall.example/x' }).allowed, false) // exact host, as the gate
  assert.equal(viewState(t.ctx, t.bot.id, { url: 'chrome://settings' }).allowed, false)
  assert.equal(viewState(t.ctx, t.bot.id, { title: 'x'.repeat(999) }).title.length, 200)
})

test('feed: screencast starts on the Bot tab, frames are forwarded and acked, state names canBack/canForward', async () => {
  const t = mk()
  const feed = feedFor(t.ctx, t.bot.id)
  feed.add(t.ws as never)
  await feed.tick()
  assert.ok(t.calls.some((c) => c.method === 'Page.startScreencast' && c.sid === 'S1'))
  t.fire({ method: 'Page.screencastFrame', sessionId: 'S1', params: { data: 'AAA', sessionId: 7, metadata: { deviceWidth: 1000, deviceHeight: 600 } } })
  assert.deepEqual(t.sent.find((m) => (m as { t: string }).t === 'frame'), { t: 'frame', data: 'AAA', w: 1000, h: 600 })
  assert.ok(t.calls.some((c) => c.method === 'Page.screencastFrameAck' && c.params.sessionId === 7))
  const st = t.sent.filter((m) => (m as { t: string }).t === 'state').at(-1) as { url: string; canBack: boolean; canForward: boolean; running: boolean }
  assert.deepEqual([st.running, st.url, st.canBack, st.canForward], [true, 'https://millhall.example/venue', true, false])
  feed.remove(t.ws as never)
  assert.ok(t.calls.some((c) => c.method === 'Page.stopScreencast'))
})

test('hold/release: input only reaches the page while the owner holds the browser; the Bot is blocked meanwhile', async () => {
  const t = mk()
  const feed = feedFor(t.ctx, t.bot.id)
  feed.add(t.ws as never)
  await feed.tick()
  const key = { t: 'key', type: 'down', key: 'a', vk: 65, mods: 0, text: 'a' } as const
  await feed.input(key)
  assert.ok(!t.calls.some((c) => c.method === 'Input.dispatchKeyEvent'), 'no input before take over')
  assert.equal(controlFor(t.ctx).blocksBot(t.bot.id), false)
  assert.equal(await control(t.ctx, t.bot.id, true), true)
  assert.equal(controlFor(t.ctx).blocksBot(t.bot.id), true)
  await feed.input(key)
  await feed.input({ t: 'text', text: 'hello' })
  assert.ok(t.calls.some((c) => c.method === 'Input.dispatchKeyEvent' && c.params.text === 'a'))
  assert.ok(t.calls.some((c) => c.method === 'Input.insertText' && c.params.text === 'hello'))
  await feed.input({ t: 'eval', code: 'x' } as never)
  assert.equal(await control(t.ctx, t.bot.id, false), false)
  const n = t.calls.length
  await feed.input(key)
  assert.equal(t.calls.length, n, 'dropped after hand back')
  assert.ok(controlFor(t.ctx).blocksBot(t.bot.id), 'grace period after hand back')
  feed.remove(t.ws as never)
})

test('takeover: closing its Browser tab hands the Bot back even if another viewer remains', async () => {
  const t = mk()
  const feed = feedFor(t.ctx, t.bot.id)
  const other = { bufferedAmount: 0, send() {} }
  feed.add(t.ws as never)
  feed.add(other as never)
  await control(t.ctx, t.bot.id, true)
  feed.remove(t.ws as never, true)
  assert.equal(controlFor(t.ctx).active(t.bot.id), false)
  assert.equal(viewing(t.ctx, t.bot.id), true)
  feed.remove(other as never)
  await settle()
})

test('takeover: a viewer that held two tabs hands both back when its socket closes', async () => {
  const t = mk()
  const feed = feedFor(t.ctx, t.bot.id)
  feed.add(t.ws as never)
  await control(t.ctx, t.bot.id, true, undefined, 'A')
  await control(t.ctx, t.bot.id, true, undefined, 'B')
  assert.deepEqual(heldTabs(t.ctx, t.bot.id).sort(), ['A', 'B'])
  feed.remove(t.ws as never, new Set(['A', 'B']))
  assert.deepEqual(heldTabs(t.ctx, t.bot.id), [], 'A must not stay held after the window that held it is gone')
  await settle()
})

test('owner navigation is held to the public-address guard and needs the hold', async () => {
  const t = mk()
  const feed = feedFor(t.ctx, t.bot.id)
  feed.add(t.ws as never)
  await feed.tick()
  await feed.input({ t: 'nav', op: 'reload' })
  assert.ok(!t.calls.some((c) => c.method === 'Page.reload'))
  await control(t.ctx, t.bot.id, true)
  await feed.input({ t: 'nav', op: 'go', url: 'http://169.254.169.254/latest' })
  assert.ok(!t.calls.some((c) => c.method === 'Page.navigate'))
  await feed.input({ t: 'nav', op: 'back' })
  assert.ok(t.calls.some((c) => c.method === 'Page.navigateToHistoryEntry' && c.params.entryId === 1))
  await control(t.ctx, t.bot.id, false)
  feed.remove(t.ws as never)
})

test('steps are plain words and page-derived text stays one bounded line', () => {
  const t = mk()
  const done = stepsFor(t.ctx).begin(t.bot.id, stepText('click', { _target: 'Send\n<b>request</b>'.repeat(20) }))
  done('done')
  const s = viewState(t.ctx, t.bot.id).steps
  assert.equal(s.length, 1)
  assert.ok(!/[<>\n]/.test(s[0]!.text) && s[0]!.text.length < 80)
  assert.ok(boathouseBrowser.untrusted?.includes('boathouse_browser'), 'page reads stay tainted')
})

test('peek: read-only watcher gets frames, is not a viewer, never holds or touches the Bot', async () => {
  const t = mk()
  const before = B.browsersOf(t.ctx).sessions.get(t.bot.id)!.lastUsed
  const p = peekFor(t.ctx, t.bot.id)
  p.socks.add(t.ws as never)
  await p.tick()
  assert.ok(t.sent.some((m) => (m as { t: string }).t === 'frame') || t.calls.some((c) => c.method === 'Page.captureScreenshot'))
  assert.equal(viewing(t.ctx, t.bot.id), false)
  assert.equal(controlFor(t.ctx).active(t.bot.id), false)
  assert.equal(B.browsersOf(t.ctx).sessions.get(t.bot.id)!.lastUsed, before)
  assert.ok(!t.calls.some((c) => c.method.startsWith('Input.') || c.method === 'Page.bringToFront' || c.method === 'Page.startScreencast'))
  p.socks.clear()
})

test('delete: view and peek disposal clears their Bot-specific watchers', async () => {
  const t = mk()
  const view = feedFor(t.ctx, t.bot.id), peek = peekFor(t.ctx, t.bot.id)
  view.add(t.ws as never); peek.add(t.ws as never)
  disposeView(t.ctx, t.bot.id)
  disposePeek(t.ctx, t.bot.id)
  assert.equal(viewing(t.ctx, t.bot.id), false)
  assert.notEqual(feedFor(t.ctx, t.bot.id), view)
  assert.notEqual(peekFor(t.ctx, t.bot.id), peek)
  await settle()
})

test('tab_close: closing a background tab keeps the current Bot tab selected', async () => {
  const t = mk()
  t.setTargets([
    { targetId: 'T3', type: 'page', title: 'First', url: 'https://millhall.example/first' },
    { targetId: 'T2', type: 'page', title: 'Current', url: 'https://millhall.example/current' },
    { targetId: 'T1', type: 'page', title: 'Close', url: 'https://millhall.example/close' },
  ])
  t.session.current = 'T2'
  t.session.snap = { id: 's1', targetId: 'T2', epoch: 1, refs: new Map() }
  await browserTool.run({ action: 'tab_close', tabId: 'T1' }, {
    ctx: t.ctx, t: { agent: t.bot }, signal: new AbortController().signal, source: 'user', isChild: false, turn: { quiet: true, source: 'user' },
  } as never)
  assert.equal(t.session.current, 'T2')
  assert.equal(t.session.snap?.targetId, 'T2')
})

test('sec-2-07: a watching phone socket is closed on the next tick once its right to watch is gone', async () => {
  const t = mk()
  const feed = feedFor(t.ctx, t.bot.id)
  let allowed = true
  const closed: number[] = []
  const phone = { bufferedAmount: 0, send() {}, close: (code: number) => closed.push(code) }
  feed.add(phone as never, () => allowed)
  feed.add(t.ws as never) // an owner socket has no guard
  await feed.tick()
  assert.deepEqual(closed, [])
  allowed = false // "Let a paired phone watch Bot browsers" turned off (or the device revoked)
  await feed.tick()
  assert.deepEqual(closed, [4403])
  await feed.tick()
  assert.deepEqual(closed, [4403], 'closed once')
  feed.remove(phone as never); feed.remove(t.ws as never)
  await settle()
})
