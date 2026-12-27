import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { botPartition } from '@boathouse/protocol'
import { botRequestBlocked, isBlockedIp } from '../shared/netGuard'
import { BotShim, fromCdpCookie, quadRect, toCdpCookie, type ActEvent, type BotWc, type PageLog, type ShimHost } from './botRelayShim'

const sessions = new Map<string, object>()
const sess = (id: string) => sessions.get(id) ?? sessions.set(id, { id }).get(id)!
let nextId = 10
type FakeWc = BotWc & { sent: [string, object | undefined][]; attached: number; dead: boolean }
function wc(session: unknown): FakeWc {
  const w: FakeWc = {
    id: nextId++, session, sent: [], attached: 0, dead: false,
    isDestroyed: (): boolean => w.dead, getURL: (): string => 'http://fixture.test/', getTitle: (): string => 'Fixture', setBackgroundThrottling() {},
    debugger: { isAttached: (): boolean => w.attached > 0, attach() { w.attached++ }, async sendCommand(m: string, p?: object) { w.sent.push([m, p]); return { ran: m } } },
  }
  return w
}
function mk(opts: { openIn?: (agent: string) => unknown } = {}) {
  const opened: FakeWc[] = [], closed: unknown[] = [], urls: string[] = [], cookies: unknown[] = [], acts: ActEvent[] = []
  const host: ShimHost = {
    sessionOf: sess,
    async openTab(agent, url) { urls.push(url); const w = wc(opts.openIn ? opts.openIn(agent) : sess(agent)); opened.push(w); return w },
    closeTab: (_a, w) => closed.push(w), reveal() {}, act: (_a, _w, a) => void acts.push(a),
    async checkUrl(u) { if (/169\.254|10\.0|127\.0|localhost/.test(u)) throw new Error('Blocked') },
    cookies: { all: async () => [], set: async (_a, c) => void cookies.push(c) },
  }
  return { shim: new BotShim(host), opened, closed, urls, cookies, acts }
}
const A = 'agentA', B = 'agentB'

test('create, list, attach and send: a tab per createTarget, sessions map to one tab, commands reach that webContents only', async () => {
  const t = mk()
  const { targetId } = await t.shim.handle({ agentId: A, method: 'Target.createTarget', params: { url: 'http://fixture.test/' } }) as { targetId: string }
  assert.equal(targetId, `t${t.opened[0]!.id}`)
  const l = await t.shim.handle({ agentId: A, method: 'Target.getTargets' }) as { targetInfos: { targetId: string; type: string; url: string }[] }
  assert.deepEqual(l.targetInfos.map((x) => [x.targetId, x.type, x.url]), [[targetId, 'page', 'http://fixture.test/']])
  const { sessionId } = await t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId, flatten: true } }) as { sessionId: string }
  assert.equal(t.opened[0]!.attached, 1)
  assert.ok(t.opened[0]!.sent.some(([m]) => m === 'Emulation.setFocusEmulationEnabled'), 'a tab in the background still believes it has focus')
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Runtime.evaluate', sessionId, params: { expression: '1' } }), { ran: 'Runtime.evaluate' })
  assert.deepEqual(t.opened[0]!.sent.at(-1), ['Runtime.evaluate', { expression: '1' }])
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Target.activateTarget', params: { targetId } }), {}, 'activate never moves the owner')
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Page.bringToFront', sessionId }), {})
  assert.ok(!t.opened[0]!.sent.some(([m]) => m === 'Page.bringToFront'))
  await t.shim.handle({ agentId: A, method: 'Target.closeTarget', params: { targetId } })
  assert.deepEqual(t.closed, [t.opened[0]])
  assert.deepEqual((await t.shim.handle({ agentId: A, method: 'Target.getTargets' }) as { targetInfos: unknown[] }).targetInfos, [])
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Runtime.evaluate', sessionId }), /No such/)
})

test('method allowlist: anything not carried is refused before it touches a page', async () => {
  const t = mk()
  const { targetId } = await t.shim.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
  const { sessionId } = await t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }
  const n = t.opened[0]!.sent.length
  for (const m of ['Browser.close', 'Network.getAllCookies', 'Fetch.enable', 'Page.printToPDF', 'Emulation.setUserAgentOverride', 'Target.setAutoAttach', 'Runtime.runIfWaitingForDebugger', 'Debugger.enable', 'Security.setIgnoreCertificateErrors', 'Page.setDownloadBehavior', 'Browser.setDownloadBehavior', 'Input.dispatchTouchEvent']) await assert.rejects(t.shim.handle({ agentId: A, method: m, sessionId }), /not available/, m)
  // a Bot must never answer its own site-permission prompt or fake its location (main/sitePermsMain.ts)
  for (const m of ['Browser.grantPermissions', 'Browser.setPermission', 'Browser.resetPermissions', 'Emulation.setGeolocationOverride', 'Page.setGeolocationOverride', 'Page.addScriptToEvaluateOnNewDocument', 'Target.exposeDevToolsProtocol']) await assert.rejects(t.shim.handle({ agentId: A, method: m, sessionId }), /not available/, m)
  assert.equal(t.opened[0]!.sent.length, n)
})

test('partition assertion: a Bot can only reach tabs in its own session, by id, by session or by a tab that landed elsewhere', async () => {
  const t = mk()
  const a = await t.shim.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
  const sa = (await t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId: a.targetId } }) as { sessionId: string }).sessionId
  // Bot B names A's tab or session
  await assert.rejects(t.shim.handle({ agentId: B, method: 'Target.attachToTarget', params: { targetId: a.targetId } }), /No such tab/)
  await assert.rejects(t.shim.handle({ agentId: B, method: 'Runtime.evaluate', sessionId: sa, params: { expression: 'document.cookie' } }), /No such session/)
  await assert.rejects(t.shim.handle({ agentId: B, method: 'Target.closeTarget', params: { targetId: a.targetId } }), /No such tab/)
  assert.deepEqual((await t.shim.handle({ agentId: B, method: 'Target.getTargets' }) as { targetInfos: unknown[] }).targetInfos, [])
  assert.equal(t.opened[0]!.sent.filter(([m]) => m === 'Runtime.evaluate').length, 0)
  // a tab that opens in the owner's session (or anyone else's) is closed, never used
  const owner = mk({ openIn: () => ({ partition: 'persist:boathouse-web' }) })
  await assert.rejects(owner.shim.handle({ agentId: A, method: 'Target.createTarget' }), /wrong session/)
  assert.equal(owner.closed.length, 1)
  assert.deepEqual((await owner.shim.handle({ agentId: A, method: 'Target.getTargets' }) as { targetInfos: unknown[] }).targetInfos, [])
  // the session of a live tab swapped under the shim fails closed on the next command
  const w = t.opened[0]!
  ;(w as { session: unknown }).session = { id: 'someone else' }
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Runtime.evaluate', sessionId: sa }), /not this Bot/)
  for (const bad of ['', '../x', 'a/b', 'x'.repeat(65), 'a b']) await assert.rejects(t.shim.handle({ agentId: bad, method: 'Target.getTargets' }), /Bad Bot id/, bad)
  assert.equal(botPartition('abc_1-2'), 'persist:bot-abc_1-2')
  assert.throws(() => botPartition('../boathouse-web'))
})

test('navigation: the address is checked before a tab opens or a page navigates; about:blank is free', async () => {
  const t = mk()
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Target.createTarget', params: { url: 'http://169.254.169.254/' } }), /Blocked/)
  assert.deepEqual(t.urls, [])
  const { targetId } = await t.shim.handle({ agentId: A, method: 'Target.createTarget', params: { url: 'about:blank' } }) as { targetId: string }
  const { sessionId } = await t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Page.navigate', sessionId, params: { url: 'http://10.0.0.5/admin' } }), /Blocked/)
  assert.ok(!t.opened[0]!.sent.some(([m]) => m === 'Page.navigate'))
  await t.shim.handle({ agentId: A, method: 'Page.navigate', sessionId, params: { url: 'http://fixture.test/x' } })
  assert.ok(t.opened[0]!.sent.some(([m]) => m === 'Page.navigate'))
})

test('a detached debugger is re-attached before the next command; a destroyed tab is forgotten', async () => {
  const t = mk()
  const { targetId } = await t.shim.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
  const { sessionId } = await t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }
  t.opened[0]!.attached = 0
  await t.shim.handle({ agentId: A, method: 'Page.reload', sessionId })
  assert.equal(t.opened[0]!.attached, 1)
  t.opened[0]!.dead = true
  assert.deepEqual((await t.shim.handle({ agentId: A, method: 'Target.getTargets' }) as { targetInfos: unknown[] }).targetInfos, [])
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Page.reload', sessionId }), /No such/)
})

test('cookies: CDP shape both ways; the expire-now form removes', () => {
  const c = toCdpCookie({ name: 'sid', value: 'v', domain: '.example.com', path: '/', secure: true, httpOnly: true, session: false, expirationDate: 2e9, sameSite: 'lax' })
  assert.deepEqual([c.domain, c.expires, c.sameSite, c.session, c.httpOnly], ['.example.com', 2e9, 'Lax', false, true])
  assert.equal(toCdpCookie({ name: 'a', value: '', session: true }).expires, -1)
  const s = fromCdpCookie({ name: 'sid', value: 'v', domain: '.example.com', path: '/', secure: true, httpOnly: true, sameSite: 'Strict', expires: 2e9 })
  assert.ok(s && 'set' in s && s.set.url === 'https://example.com/' && s.set.domain === '.example.com' && s.set.sameSite === 'strict' && s.set.expirationDate === 2e9)
  assert.ok('remove' in fromCdpCookie({ name: 'sid', value: '', domain: 'example.com', path: '/', expires: 1 })!)
  assert.equal(fromCdpCookie({ name: 'x', value: '' }), null)
})

test('SSRF guard: private, loopback, metadata and local names are blocked; public names and the page\'s own documents are not', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '2002::1']) assert.equal(isBlockedIp(ip), true, ip)
  for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700::1111']) assert.equal(isBlockedIp(ip), false, ip)
  const pub = async () => ['93.184.216.34']
  for (const u of ['http://169.254.169.254/latest', 'http://127.0.0.1:4000/', 'http://[::1]/', 'http://localhost/', 'http://app.localhost/', 'http://printer.local/', 'file:///etc/passwd', 'ftp://x.com/', 'chrome://gpu', 'devtools://x', 'not a url']) assert.equal(await botRequestBlocked(u, pub), true, u)
  assert.equal(await botRequestBlocked('http://rebind.example/', async () => ['93.184.216.34', '10.0.0.9']), true, 'any private answer blocks')
  assert.equal(await botRequestBlocked('http://nx.example/', async () => { throw new Error('ENOTFOUND') }), true)
  for (const u of ['https://example.com/a', 'http://example.com/', 'about:blank', 'blob:https://example.com/1', 'data:text/html,hi', 'wss://example.com/ws']) assert.equal(await botRequestBlocked(u, pub), false, u)
})

test('SSRF guard: yale.edu campus-private DNS is allowed; loopback, metadata, other hosts and IP literals stay blocked', async () => {
  const campus = async () => ['10.0.0.5']
  const meta = async () => ['169.254.169.254']
  const loop = async () => ['127.0.0.1']
  const mixedOk = async () => ['93.184.216.34', '10.0.0.9']
  const mixedBad = async () => ['10.0.0.9', '127.0.0.1']
  for (const u of ['https://yale.edu/', 'https://www.cs.yale.edu/notes.pdf', 'http://canvas.yale.edu/'])
    assert.equal(await botRequestBlocked(u, campus), false, u)
  assert.equal(await botRequestBlocked('https://www.cs.yale.edu/', mixedOk), false)
  assert.equal(await botRequestBlocked('https://www.cs.yale.edu/', loop), true)
  assert.equal(await botRequestBlocked('https://www.cs.yale.edu/', meta), true)
  assert.equal(await botRequestBlocked('https://www.cs.yale.edu/', mixedBad), true)
  assert.equal(await botRequestBlocked('https://www.cs.example.edu/', campus), true)
  assert.equal(await botRequestBlocked('https://notyale.edu/', campus), true)
  assert.equal(await botRequestBlocked('https://evilyale.edu/', campus), true)
  assert.equal(await botRequestBlocked('https://yale.edu.evil.com/', campus), true)
  assert.equal(await botRequestBlocked('http://10.0.0.5/notes.pdf', campus), true)
  assert.equal(await botRequestBlocked('http://192.168.1.1/', campus), true)
})

test('acts: a click reports the element box its quads resolved; a focus reports the field box; numbers only, and a failing lookup never blocks the command', async () => {
  const t = mk()
  const { targetId } = await t.shim.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
  const { sessionId } = await t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }
  const w = t.opened[0]!
  const answer = w.debugger.sendCommand
  w.debugger.sendCommand = async (m: string, p?: object) => { w.sent.push([m, p]); return m === 'DOM.getContentQuads' ? { quads: [[10, 20, 110, 20, 110, 60, 10, 60]] } : { ran: m } }
  await t.shim.handle({ agentId: A, method: 'DOM.getContentQuads', sessionId, params: { backendNodeId: 7 } })
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await t.shim.handle({ agentId: A, method: 'Input.dispatchMouseEvent', sessionId, params: { type, x: 60, y: 40 } })
  assert.deepEqual(t.acts, [{ kind: 'click', caption: 'Clicking', rect: { x: 10, y: 20, w: 100, h: 40 } }], 'one act per click, with the element box')
  await t.shim.handle({ agentId: A, method: 'DOM.focus', sessionId, params: { backendNodeId: 9 } })
  assert.deepEqual(t.acts.at(-1), { kind: 'type', caption: 'Typing', rect: { x: 10, y: 20, w: 100, h: 40 } })
  await t.shim.handle({ agentId: A, method: 'Input.dispatchMouseEvent', sessionId, params: { type: 'mousePressed', x: 500, y: 500 } }) // a click outside the box it resolved: a small ring on the point
  assert.deepEqual(t.acts.at(-1), { kind: 'click', caption: 'Clicking', rect: { x: 488, y: 488, w: 24, h: 24 } })
  w.debugger.sendCommand = async (m: string, p?: object) => { w.sent.push([m, p]); if (m === 'DOM.getContentQuads') throw new Error('gone'); return { ran: m } }
  const n = t.acts.length
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'DOM.focus', sessionId, params: { backendNodeId: 9 } }), { ran: 'DOM.focus' })
  assert.equal(t.acts.length, n)
  w.debugger.sendCommand = answer
  assert.equal(quadRect([1, 2]), null); assert.equal(quadRect([0, 0, NaN, 0, 1, 1, 0, 1]), null)
})

// ---- owner input vs the Bot's own (Electron's `input-event` reports both; the shim marks every Input.dispatch* it sends) ----
type Ev = { type: string; x?: number; y?: number; key?: string }
function mkWatch() {
  const reports: number[] = [], offs: number[] = []
  let fire: (e: Ev) => void = () => {}
  let clock = 1_000_000
  let during: ((m: string, p: Record<string, unknown>) => void) | null = null
  const host: ShimHost = {
    sessionOf: sess, closeTab() {}, reveal() {}, async checkUrl() {}, cookies: { all: async () => [], set: async () => {} },
    async openTab(agent) {
      const w = wc(sess(agent))
      // Chromium reports the event of a CDP dispatch while the command is pending, as it does for the owner's real input.
      w.debugger.sendCommand = async (m: string, p?: object) => { during?.(m, (p ?? {}) as Record<string, unknown>); return {} }
      return w
    },
    watchInput(w, cb) { fire = cb; return () => void offs.push(w.id) },
    ownerInput: (_a, w) => void reports.push(w.id),
  }
  const shim = new BotShim(host); shim.now = () => clock
  const open = async () => {
    const { targetId } = await shim.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
    const { sessionId } = await shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }
    return { targetId, sessionId, send: (method: string, params: Record<string, unknown>) => shim.handle({ agentId: A, method, sessionId, params }) }
  }
  return { shim, open, reports, offs, fire: (e: Ev) => fire(e), tick: (ms: number) => { clock += ms }, setDuring: (f: typeof during) => { during = f } }
}
// What Chromium reports for each CDP dispatch the tool makes (observed on Electron 45.3.4 with a real webview: e2e/pr/feat-browser-co-drive.spec.ts).
const eventOf = (m: string, p: Record<string, unknown>): Ev | null =>
  m === 'Input.dispatchMouseEvent' ? (p.type === 'mousePressed' ? { type: 'mouseDown', x: p.x as number, y: p.y as number } : p.type === 'mouseWheel' ? { type: 'mouseWheel' } : p.type === 'mouseReleased' ? { type: 'mouseUp', x: p.x as number, y: p.y as number } : { type: 'mouseMove', x: p.x as number, y: p.y as number })
    : m === 'Input.dispatchKeyEvent' ? { type: p.type as string, key: (p.key ?? p.text) as string } : null

test('owner input: a Bot click, key and scroll through the shim never reports as the owner, over many rapid sequences', async () => {
  const t = mkWatch(); const tab = await t.open()
  t.setDuring((m, p) => { const e = eventOf(m, p); if (e) t.fire(e); if (e?.type === 'mouseWheel') t.fire(e) /* Chromium reports two wheel events per dispatch */ })
  for (let i = 0; i < 300; i++) {
    t.tick(1) // far inside one report window: only a mis-attribution would show
    const x = 10 + (i % 97), y = 20 + (i % 53)
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    for (const k of ['a', 'Enter', 'Tab', 'ArrowDown']) { await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, text: k.length === 1 ? k : undefined }); await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k }) }
    await tab.send('Input.dispatchKeyEvent', { type: 'char', text: 'é' })
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 120 })
    await tab.send('Input.insertText', { text: 'hello' })
    for (const m of ['Runtime.evaluate', 'Page.captureScreenshot', 'DOM.focus', 'Accessibility.getFullAXTree', 'Page.reload']) await tab.send(m, {})
  }
  assert.deepEqual(t.reports, [])
})

test('owner input: a real click, key or wheel always reports, including one that lands while the Bot is mid-action', async () => {
  const t = mkWatch(); const tab = await t.open()
  const lands = (e: Ev, then: Promise<unknown>) => then.then(() => { assert.equal(t.reports.length, 1, JSON.stringify(e)); t.reports.length = 0; t.tick(600) })
  // Bot clicks at (50,20) while the owner clicks elsewhere
  t.setDuring((m, p) => { const e = eventOf(m, p); if (e) t.fire(e); if (m === 'Input.dispatchMouseEvent' && p.type === 'mousePressed') t.fire({ type: 'mouseDown', x: 300, y: 200 }) })
  await lands({ type: 'mouseDown' }, tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 50, y: 20 }))
  // Bot types 'a' while the owner presses 'b'
  t.setDuring((m, p) => { const e = eventOf(m, p); if (e) t.fire(e); if (m === 'Input.dispatchKeyEvent') t.fire({ type: 'keyDown', key: 'b' }) })
  await lands({ type: 'keyDown' }, tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: 'a' }))
  // Bot scrolls while the owner clicks, and Bot clicks while the owner scrolls
  t.setDuring((m, p) => { const e = eventOf(m, p); if (e) t.fire(e); t.fire({ type: 'mouseDown', x: 5, y: 5 }) })
  await lands({ type: 'mouseDown' }, tab.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 1, y: 1, deltaY: 100 }))
  t.setDuring((m, p) => { const e = eventOf(m, p); if (e) t.fire(e); t.fire({ type: 'mouseWheel' }) })
  await lands({ type: 'mouseWheel' }, tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 9, y: 9 }))
  // no Bot command at all
  t.setDuring(null)
  for (const e of [{ type: 'mouseDown', x: 1, y: 1 }, { type: 'keyDown', key: 'x' }, { type: 'rawKeyDown', key: 'x' }, { type: 'char', key: 'x' }, { type: 'mouseWheel' }]) { t.fire(e); assert.equal(t.reports.length, 1, e.type); t.reports.length = 0; t.tick(600) }
  // a Bot dispatch vouches only for a moment: the same click a beat after it is the owner's
  await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 50, y: 20 })
  t.fire({ type: 'mouseDown', x: 50, y: 20 }); assert.equal(t.reports.length, 0, 'inside the tail it is still the Bot\'s')
  t.tick(200)
  t.fire({ type: 'mouseDown', x: 50, y: 20 }); assert.equal(t.reports.length, 1, 'late event, mark expired'); t.reports.length = 0
})

test('owner input: moves, releases and key-ups do not count; reports are one per 500 ms per tab; the report is for that tab', async () => {
  const t = mkWatch(); const tab = await t.open()
  for (const e of [{ type: 'mouseMove', x: 1, y: 1 }, { type: 'mouseUp', x: 1, y: 1 }, { type: 'keyUp', key: 'a' }, { type: 'gestureScrollBegin' }, { type: 'gestureScrollUpdate' }, { type: 'touchStart' }]) t.fire(e)
  assert.deepEqual(t.reports, [])
  t.fire({ type: 'mouseDown', x: 1, y: 1 }); t.tick(100); t.fire({ type: 'keyDown', key: 'a' }); t.tick(399); t.fire({ type: 'mouseWheel' })
  assert.deepEqual(t.reports, [Number(tab.targetId.slice(1))], 'three events in under 500 ms: one report')
  t.tick(2); t.fire({ type: 'mouseWheel' })
  assert.equal(t.reports.length, 2)
})

test('owner input: a tab is watched only while the Bot works in it (created Bot tab, handed owner tab); closing or giving it back stops the watch', async () => {
  const t = mkWatch(); const tab = await t.open()
  await t.shim.handle({ agentId: A, method: 'Target.closeTarget', params: { targetId: tab.targetId } })
  assert.equal(t.offs.length, 1)
  // an owner tab: watched from the hand-over, unwatched on every way it ends
  const OWN = { name: 'owner' }
  const ow = { id: 900, session: OWN, isDestroyed: () => false, getURL: () => 'https://shop.example.com/', getTitle: () => 'T', debugger: { isAttached: () => true, attach() {}, detach() {}, async sendCommand() { return {} } } } as BotWc
  const offs: number[] = [], reports: number[] = []
  const shim = new BotShim({ sessionOf: sess, async openTab() { throw new Error('unused') }, closeTab() {}, reveal() {}, async checkUrl() {}, cookies: { all: async () => [], set: async () => {} }, ownerSession: () => OWN, ownerTabs: () => [ow], lockNav: () => () => {}, watchInput: (w) => { return () => void offs.push(w.id) }, ownerInput: (_a, w) => void reports.push(w.id) })
  await shim.handle({ agentId: A, method: 'Boathouse.takeTab', params: { ownerTab: 'o900', site: 'shop.example.com' } })
  assert.deepEqual(offs, [])
  await shim.handle({ agentId: A, method: 'Boathouse.giveTab', params: { targetId: 't900' } })
  assert.deepEqual(offs, [900])
  await shim.handle({ agentId: A, method: 'Boathouse.takeTab', params: { ownerTab: 'o900', site: 'shop.example.com' } })
  shim.revokeGuest(900, 'taken-back')
  assert.deepEqual(offs, [900, 900])
})

test('owner input: a command a page keeps pending vouches for its mark for 2 s at most, so the owner\'s same key still registers', async () => {
  const t = mkWatch(); const tab = await t.open()
  t.setDuring(() => { throw new Error('unused') })
  const w = (t.shim as unknown as { watches: Map<unknown, unknown> }).watches
  assert.equal(w.size, 1)
  // a dispatch that never answers: the page blocks it
  const wcs = [...w.keys()][0] as FakeWc
  wcs.debugger.sendCommand = () => new Promise(() => {})
  void tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: 'a' })
  await new Promise((r) => setImmediate(r))
  t.fire({ type: 'keyDown', key: 'a' }); assert.equal(t.reports.length, 0, 'inside the cap it is the Bot\'s')
  t.tick(2001)
  t.fire({ type: 'keyDown', key: 'a' }); assert.equal(t.reports.length, 1, 'past the cap the owner counts')
})

test('owner input: a trailing report follows a rate-limited event, so the hold counts from the last input', async () => {
  const t = mkWatch(); await t.open()
  t.fire({ type: 'mouseDown', x: 1, y: 1 }); assert.equal(t.reports.length, 1)
  t.tick(100); t.fire({ type: 'keyDown', key: 'a' })
  assert.equal(t.reports.length, 1, 'not sent yet')
  await new Promise((r) => setTimeout(r, 550))
  assert.equal(t.reports.length, 2, 'the last input is reported once the window ends')
  await new Promise((r) => setTimeout(r, 550))
  assert.equal(t.reports.length, 2, 'and only once')
})

test('owner input: hover, drag, select and shifted or shortcut keys from the Bot never report as the owner', async () => {
  const t = mkWatch(); const tab = await t.open()
  t.setDuring((m, p) => { const e = eventOf(m, p); if (e) t.fire(e) })
  for (let i = 0; i < 200; i++) {
    t.tick(1)
    const x = 10 + (i % 90), y = 20 + (i % 50)
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }) // hover
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }) // drag: move, press, steps, release
    await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, buttons: 1, button: 'left', clickCount: 1 })
    for (let k = 1; k <= 5; k++) await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 20 * k, y: y + 10 * k, buttons: 1 })
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 100, y: y + 50, buttons: 0, button: 'left', clickCount: 1 })
    for (const p of [{ type: 'keyDown', key: 'A', text: 'A', modifiers: 8 }, { type: 'rawKeyDown', key: 'a', modifiers: 2, commands: ['selectAll'] }, { type: 'keyDown', key: '!', text: '!', modifiers: 8 }]) { await tab.send('Input.dispatchKeyEvent', p); await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: p.key }) }
    for (const m of ['Runtime.callFunctionOn', 'DOM.resolveNode']) await tab.send(m, {}) // select
  }
  assert.deepEqual(t.reports, [])
})

type Pw = BotWc & { sent: [string, object | undefined][]; emit(method: string, params?: Record<string, unknown>): void; loading: boolean }
function logTab() {
  const logs: { cb: (e: PageLog) => void; off: number } = { cb: () => {}, off: 0 }
  const w = {
    id: 77, session: sess(A), loading: false, sent: [] as [string, object | undefined][], isDestroyed: () => false, getURL: () => 'http://fixture.test/', getTitle: () => 'F', isLoading: () => w.loading,
    debugger: { isAttached: () => true, attach() {}, async sendCommand(m: string, p?: object) { w.sent.push([m, p]); return {} }, on(_e: 'message', cb: (e: unknown, m: string, p?: Record<string, unknown>) => void) { w.emit = (m, p) => cb({}, m, p) } },
    emit() {},
  } as unknown as Pw
  const shim = new BotShim({ sessionOf: sess, async openTab() { return w }, closeTab() {}, reveal() {}, async checkUrl() {}, cookies: { all: async () => [], set: async () => {} }, uploadsDir: (a) => path.join(UP, a), downloadsDir: (a) => path.join(UP, 'dl', a), watchPage: (_w, cb) => { logs.cb = cb; return () => { logs.off++ } } })
  return { shim, w, logs }
}
const UP = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-uploads-'))
const mkTab = async (t: ReturnType<typeof logTab>) => {
  const { targetId } = await t.shim.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
  const { sessionId } = await t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }
  return { targetId, sessionId, send: (method: string, params: Record<string, unknown> = {}) => t.shim.handle({ agentId: A, method, sessionId, params }) }
}

test('console: bounded to 200 entries of at most 400 characters, drained by Boathouse.console, per tab and per Bot, dropped with the tab', async () => {
  const t = logTab(); const tab = await mkTab(t)
  t.logs.cb({ kind: 'console', level: 'error', text: 'boom', src: 'http://fixture.test/app.js:3' })
  t.logs.cb({ kind: 'fail', text: 'GET http://fixture.test/api failed: net::ERR_CONNECTION_REFUSED' })
  t.logs.cb({ kind: 'console', level: 'log', text: 'x'.repeat(5000) })
  const first = await t.shim.handle({ agentId: A, method: 'Boathouse.console', params: { targetId: tab.targetId } }) as { entries: string[]; dropped: number }
  assert.deepEqual(first.entries.slice(0, 2), ['[error] boom (http://fixture.test/app.js:3)', '[network] GET http://fixture.test/api failed: net::ERR_CONNECTION_REFUSED'])
  assert.ok(first.entries[2]!.length <= 400 + 'x[log] '.length)
  assert.equal(first.dropped, 0)
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.console', params: { targetId: tab.targetId } }), { entries: [], dropped: 0 }, 'drained')
  for (let i = 0; i < 250; i++) t.logs.cb({ kind: 'console', level: 'log', text: `m${i}` })
  const many = await t.shim.handle({ agentId: A, method: 'Boathouse.console', params: { targetId: tab.targetId } }) as { entries: string[]; dropped: number }
  assert.equal(many.entries.length, 200); assert.equal(many.dropped, 50); assert.equal(many.entries.at(-1), '[log] m249')
  await assert.rejects(t.shim.handle({ agentId: 'agentB', method: 'Boathouse.console', params: { targetId: tab.targetId } }), /No such tab/)
  await t.shim.handle({ agentId: A, method: 'Target.closeTarget', params: { targetId: tab.targetId } })
  assert.equal(t.logs.off, 1, 'the watch ended with the tab')
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Boathouse.console', params: { targetId: tab.targetId } }), /No such tab/)
})

test('status and dialog: a pending JS dialog shows in Boathouse.status without asking the page; dialog answers only the open one, never accepts a leave-page prompt, and sends nothing else', async () => {
  const t = logTab(); const tab = await mkTab(t)
  assert.ok(t.w.sent.some(([m]) => m === 'Page.enable'), 'dialog events are on')
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.status', params: { targetId: tab.targetId } }), { loading: false })
  await assert.rejects(tab.send('Page.handleJavaScriptDialog', { accept: true }), /No dialog is open/)
  t.w.loading = true
  t.w.emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'Name?\n  now', defaultPrompt: 'x', url: 'http://secret/?token=1' })
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.status', params: { targetId: tab.targetId } }), { loading: true, dialog: { type: 'prompt', message: 'Name? now', defaultPrompt: 'x' } })
  const n = t.w.sent.length
  await tab.send('Page.handleJavaScriptDialog', { accept: true, promptText: 'Ada', extra: 'dropped', url: 'file:///etc/passwd' })
  assert.deepEqual(t.w.sent.at(-1), ['Page.handleJavaScriptDialog', { accept: true, promptText: 'Ada' }])
  assert.equal(t.w.sent.length, n + 1)
  t.w.emit('Page.javascriptDialogClosed')
  assert.equal(((await t.shim.handle({ agentId: A, method: 'Boathouse.status', params: { targetId: tab.targetId } })) as { dialog?: unknown }).dialog, undefined)
  // a leave-page prompt is the owner's to accept
  t.w.emit('Page.javascriptDialogOpening', { type: 'beforeunload', message: '' })
  const m = t.w.sent.length
  await assert.rejects(tab.send('Page.handleJavaScriptDialog', { accept: true }), /owner's to answer/)
  assert.equal(t.w.sent.length, m, 'nothing reached the page')
  await tab.send('Page.handleJavaScriptDialog', { accept: false })
  assert.deepEqual(t.w.sent.at(-1), ['Page.handleJavaScriptDialog', { accept: false }])
})

test('the new CDP methods run on a Bot tab', async () => {
  const t = logTab(); const tab = await mkTab(t)
  const f = path.join(UP, A, 'r1', 'a.txt'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x')
  for (const [m, p] of [['DOM.setFileInputFiles', { files: [f], backendNodeId: 1 }], ['Emulation.setDeviceMetricsOverride', {}], ['Emulation.clearDeviceMetricsOverride', {}], ['Emulation.setEmulatedMedia', {}]] as const) await tab.send(m, p)
  assert.deepEqual(t.w.sent.slice(-4).map(([m]) => m), ['DOM.setFileInputFiles', 'Emulation.setDeviceMetricsOverride', 'Emulation.clearDeviceMetricsOverride', 'Emulation.setEmulatedMedia'])
})

test('DOM.setFileInputFiles takes only files the browser staged for this Bot: no other path, no .., no link, no other Bot\'s copy', async () => {
  const t = logTab(); const tab = await mkTab(t)
  const mine = path.join(UP, A, 'r2', 'ok.txt'), theirs = path.join(UP, 'agentB', 'r2', 'no.txt')
  for (const f of [mine, theirs]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x') }
  fs.symlinkSync('/etc/hosts', path.join(UP, A, 'r2', 'link.txt'))
  const n = t.w.sent.length
  const bad: unknown[] = [['/etc/hosts'], [path.join(UP, A, '..', '..', '..', '..', '..', 'etc', 'hosts')], [path.join(UP, A, 'r2', '..', '..', 'agentB', 'r2', 'no.txt')], [theirs], [path.join(UP, A, 'r2', 'link.txt')], [path.join(UP, A, 'r2')], ['a.txt'], [mine, '/etc/hosts'], [path.join(UP, A, 'r2', 'missing.txt')], [], 'x', undefined, [7]]
  for (const files of bad) await assert.rejects(tab.send('DOM.setFileInputFiles', { files, backendNodeId: 1 }), /not one the browser staged/, JSON.stringify(files))
  assert.equal(t.w.sent.length, n, 'nothing reached the page')
  await tab.send('DOM.setFileInputFiles', { files: [mine], backendNodeId: 1 })
  assert.deepEqual(t.w.sent.at(-1), ['DOM.setFileInputFiles', { files: [fs.realpathSync(mine)], backendNodeId: 1 }])
  await tab.send('DOM.setFileInputFiles', { files: Array(15).fill(mine), backendNodeId: 1 }) // the file chooser of a streamed tab takes as many as the owner picks
  // a host that does not say where uploads live takes none
  const bare = new BotShim({ sessionOf: sess, async openTab() { return t.w }, closeTab() {}, reveal() {}, async checkUrl() {}, cookies: { all: async () => [], set: async () => {} } })
  const { targetId } = await bare.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
  const { sessionId } = await bare.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }
  await assert.rejects(bare.handle({ agentId: A, method: 'DOM.setFileInputFiles', sessionId, params: { files: [mine] } }), /not one the browser staged/)
})

test('DOM.setFileInputFiles also takes a file in this Bot\'s own downloads folder, never another Bot\'s', async () => {
  const t = logTab(); const tab = await mkTab(t)
  const mine = path.join(UP, 'dl', A, 'report.pdf'), theirs = path.join(UP, 'dl', 'agentB', 'no.pdf')
  for (const f of [mine, theirs]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x') }
  await assert.rejects(tab.send('DOM.setFileInputFiles', { files: [theirs], backendNodeId: 1 }), /not one the browser staged/)
  await tab.send('DOM.setFileInputFiles', { files: [mine], backendNodeId: 1 })
  assert.deepEqual(t.w.sent.at(-1), ['DOM.setFileInputFiles', { files: [fs.realpathSync(mine)], backendNodeId: 1 }])
})

test('a key event never carries a clipboard command, on any tab; selectAll, undo and redo pass', async () => {
  const t = logTab(); const tab = await mkTab(t)
  const n = t.w.sent.length
  for (const commands of [['paste'], ['copy'], ['cut'], ['selectAll', 'paste'], ['pasteAndMatchStyle'], 'paste', [1], [['paste']]]) await assert.rejects(tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'v', modifiers: 4, commands }), /never pastes, copies or cuts/, JSON.stringify(commands))
  assert.equal(t.w.sent.length, n)
  for (const commands of [['selectAll'], ['undo'], ['redo'], undefined]) await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', modifiers: 4, ...(commands ? { commands } : {}) })
  assert.equal(t.w.sent.length, n + 4)
  // A bare paste chord pastes on Linux and Windows without any command: it goes on with no key code. Copy keeps its own (the owner's live view sends it).
  for (const [p, vk] of [[{ key: 'v', modifiers: 2, windowsVirtualKeyCode: 86 }, 0], [{ key: 'Insert', modifiers: 8, windowsVirtualKeyCode: 45 }, 0], [{ key: 'c', modifiers: 2, windowsVirtualKeyCode: 67 }, 67], [{ key: 'v', modifiers: 0, windowsVirtualKeyCode: 86 }, 86]] as const) {
    await tab.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...p })
    assert.equal((t.w.sent.at(-1)![1] as { windowsVirtualKeyCode: number }).windowsVirtualKeyCode, vk, JSON.stringify(p))
  }
})

test('resize and appearance are undone when the owner takes the tab and when the run ends; only for tabs the Bot changed, only by its own Bot', async () => {
  const t = logTab(); const tab = await mkTab(t)
  const clears = () => t.w.sent.filter(([m]) => m === 'Emulation.clearDeviceMetricsOverride').length
  await t.shim.handle({ agentId: A, method: 'Boathouse.resetView', params: { targetId: tab.targetId } })
  assert.equal(clears(), 0, 'nothing was changed, nothing is sent')
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 0, mobile: false })
  await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await assert.rejects(t.shim.handle({ agentId: 'agentB', method: 'Boathouse.resetView', params: { targetId: tab.targetId } }), /No such tab/)
  await t.shim.handle({ agentId: A, method: 'Boathouse.resetView', params: { targetId: tab.targetId } })
  assert.equal(clears(), 1)
  assert.deepEqual(t.w.sent.at(-1), ['Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] }])
  await t.shim.handle({ agentId: A, method: 'Boathouse.resetView', params: { targetId: tab.targetId } })
  assert.equal(clears(), 1, 'once')
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 500, height: 400, deviceScaleFactor: 0, mobile: false })
  await t.shim.handle({ agentId: A, method: 'Boathouse.releaseAll' }) // the run ended
  assert.equal(clears(), 2)
})

test('releaseAll revokes the grants at once even when a tab never answers the view reset', async () => {
  const t = logTab(); const tab = await mkTab(t)
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 0, mobile: false })
  ;(t.w as any).debugger.sendCommand = () => new Promise(() => {}) // a hung renderer
  let revoked = false
  ;(t.shim as any).revokeAgent = () => { revoked = true; return 2 }
  const r = await Promise.race([t.shim.handle({ agentId: A, method: 'Boathouse.releaseAll' }), new Promise((res) => setTimeout(() => res('hung'), 1000))])
  assert.deepEqual(r, { released: 2 }); assert.equal(revoked, true)
})

test('relay redial: stops on 4000 (replaced by another desktop), otherwise backs off', async () => {
  const { relayRetryMs } = await import('./botRelayShim')
  assert.equal(relayRetryMs(4000, true, 0), null)
  assert.equal(relayRetryMs(1006, true, 3), 500)
  assert.equal(relayRetryMs(0, false, 9), 15_000)
})

test('a popup a Bot tab opened becomes a tab of that Bot (listed, driven through its session, closable) and is announced once', async () => {
  const t = mk()
  const { targetId } = await t.shim.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
  const popup = wc(sess(A))
  const got = t.shim.adoptPopup(t.opened[0]!, popup)
  assert.deepEqual(got, { agentId: A, targetId: `t${popup.id}` })
  const l = await t.shim.handle({ agentId: A, method: 'Target.getTargets' }) as { targetInfos: { targetId: string }[] }
  assert.deepEqual(l.targetInfos.map((x) => x.targetId).sort(), [targetId, `t${popup.id}`].sort())
  const { sessionId } = await t.shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId: `t${popup.id}` } }) as { sessionId: string }
  await t.shim.handle({ agentId: A, method: 'Runtime.evaluate', sessionId, params: { expression: '1' } })
  assert.deepEqual(popup.sent.at(-1), ['Runtime.evaluate', { expression: '1' }])
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.notes' }), { notes: [], popups: [`t${popup.id}`] })
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.notes' }), { notes: [], popups: [] }, 'said once')
  await t.shim.handle({ agentId: A, method: 'Target.closeTarget', params: { targetId: `t${popup.id}` } })
  assert.ok(t.closed.includes(popup))
})

test('popup adoption refuses what is not a popup of one of the Bot\'s own web tabs', async () => {
  const t = mk()
  await t.shim.handle({ agentId: A, method: 'Target.createTarget' })
  const other = wc(sess(B)), stranger = wc(sess(A))
  assert.equal(t.shim.adoptPopup(stranger, wc(sess(A))), null, 'an opener the Bot does not have')
  assert.equal(t.shim.adoptPopup(t.opened[0]!, other), null, 'a popup that is not in the Bot\'s own session')
  const foreign = wc(sess('owner'))
  assert.equal(t.shim.adoptPopup(t.opened[0]!, foreign), null, 'nor one in the owner\'s session')
  assert.deepEqual((await t.shim.handle({ agentId: B, method: 'Boathouse.notes' }) as { popups: string[] }).popups, [])
  const mine = wc(sess(A))
  assert.ok(t.shim.adoptPopup(t.opened[0]!, mine))
  await assert.rejects(t.shim.handle({ agentId: B, method: 'Target.closeTarget', params: { targetId: `t${mine.id}` } }), /No such tab/, 'another Bot cannot reach it')
  mine.dead = true
  assert.deepEqual((await t.shim.handle({ agentId: A, method: 'Boathouse.notes' }) as { popups: string[] }).popups, [], 'a popup that closed is not announced')
})

test('Boathouse.notes drains what the host kept, for that Bot only', async () => {
  const kept: Record<string, string[]> = { [A]: ['Download: the owner declined to save "a.csv".'] }
  const w = wc(sess(A))
  const shim = new BotShim({ sessionOf: sess, openTab: async () => w, closeTab() {}, reveal() {}, checkUrl: async () => {}, cookies: { all: async () => [], set: async () => {} }, notesOf: (a) => kept[a]?.splice(0) ?? [] })
  assert.deepEqual(await shim.handle({ agentId: A, method: 'Boathouse.notes' }), { notes: ['Download: the owner declined to save "a.csv".'], popups: [] })
  assert.deepEqual(await shim.handle({ agentId: A, method: 'Boathouse.notes' }), { notes: [], popups: [] })
  assert.deepEqual(await shim.handle({ agentId: B, method: 'Boathouse.notes' }), { notes: [], popups: [] })
})

test('recStart and recStop run the recorder on the Bot\'s own tab only, and an error from it reaches the Bot', async () => {
  const calls: string[] = []
  const t = mk()
  const host = (t.shim as unknown as { host: ShimHost }).host
  host.recording = async (_a, _w, op) => { calls.push(op); return op === 'stop' ? { ok: true, path: '/x/r.mp4', bytes: 10, secs: 2 } : { ok: false, error: 'no video here' } }
  const { targetId } = await t.shim.handle({ agentId: A, method: 'Target.createTarget' }) as { targetId: string }
  await assert.rejects(t.shim.handle({ agentId: A, method: 'Boathouse.recStart', params: { targetId } }), /no video here/)
  assert.deepEqual(await t.shim.handle({ agentId: A, method: 'Boathouse.recStop', params: { targetId } }), { ok: true, path: '/x/r.mp4', bytes: 10, secs: 2 })
  assert.deepEqual(calls, ['start', 'stop'])
  await assert.rejects(t.shim.handle({ agentId: B, method: 'Boathouse.recStart', params: { targetId } }), /No such|not/i, 'another Bot cannot record this tab')
})

test('errors: failures and error logs since a point, read without draining the console', async () => {
  const t = logTab(); const tab = await mkTab(t)
  const ask = (since?: number) => t.shim.handle({ agentId: A, method: 'Boathouse.errors', params: { targetId: tab.targetId, ...(since === undefined ? {} : { since }) } }) as Promise<{ seq: number; entries: string[]; busy: boolean }>
  t.logs.cb({ kind: 'fail', text: 'GET http://fixture.test/old returned 404' })
  const at = (await ask()).seq
  assert.deepEqual((await ask(at)).entries, [])
  t.logs.cb({ kind: 'console', level: 'log', text: 'chatter' })
  t.logs.cb({ kind: 'fail', text: 'GET http://fixture.test/new returned 500' })
  assert.deepEqual(await ask(at), { seq: at + 2, entries: ['[network] GET http://fixture.test/new returned 500'], busy: false })
  assert.equal((await t.shim.handle({ agentId: A, method: 'Boathouse.console', params: { targetId: tab.targetId } }) as { entries: string[] }).entries.length, 3, 'nothing was drained')
  await assert.rejects(t.shim.handle({ agentId: 'agentB', method: 'Boathouse.errors', params: { targetId: tab.targetId } }), /No such tab/)
})
