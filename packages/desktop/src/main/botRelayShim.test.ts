import assert from 'node:assert/strict'
import { test } from 'node:test'
import { botPartition } from '@boathouse/protocol'
import { botRequestBlocked, isBlockedIp } from '../shared/netGuard'
import { BotShim, fromCdpCookie, quadRect, toCdpCookie, type ActEvent, type BotWc, type ShimHost } from './botRelayShim'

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
