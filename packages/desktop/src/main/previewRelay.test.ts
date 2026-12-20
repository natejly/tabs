import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { previewKey } from '@boathouse/protocol'
import { BotShim, type BotWc, type ShimHost } from './botRelayShim'
import { runInNewContext } from 'node:vm'
import { readFileSync } from 'node:fs'
import { BLINK_SETTINGS, agentOfPartition, agentPreviews, armIfAgent, AgentPreviews, appOrigins, boundedEval, cappedExpression, EVAL_CAP, guardAttach, isAppPort, navVerdict, previewPartition, proxyConfig, requestCancelled, type PreviewSes } from './previewGuard'
import { agentPartition } from '../shared/previewUrl'

// B3: preview tabs as a relay target class, the loopback-only request filter's decision, and evaluate's refusal in main.
const sessions = new Map<string, object>()
const sess = (id: string) => sessions.get(id) ?? sessions.set(id, { id }).get(id)!
let nextId = 500
type FakeWc = BotWc & { sent: [string, object | undefined][]; attached: number; dead: boolean; url: string }
function wc(session: unknown, url = 'about:blank'): FakeWc {
  const w: FakeWc = {
    id: nextId++, session, sent: [], attached: 0, dead: false, url,
    isDestroyed: (): boolean => w.dead, getURL: (): string => w.url, getTitle: (): string => 'Dev', setBackgroundThrottling() {},
    debugger: { isAttached: (): boolean => w.attached > 0, attach() { w.attached++ }, async sendCommand(m: string, p?: object) { w.sent.push([m, p]); return m === 'Runtime.evaluate' ? { result: { type: 'string', value: '3' } } : { ran: m } } },
  }
  return w
}
const A = 'agentA', B = 'agentB', APP = 'http://127.0.0.1:5100'
afterEach(() => agentPreviews.reset())

function mk(o: { previewIn?: (agent: string) => unknown; previewUrl?: string } = {}) {
  const previews: FakeWc[] = [], webs: FakeWc[] = [], closed: unknown[] = [], checked: string[] = []
  const host: ShimHost = {
    sessionOf: sess,
    previewSessionOf: (a) => sess(`agentpreview:${a}`),
    isAppUrl: (u) => isAppPort(u, [APP]),
    async openTab(agent) { const w = wc(sess(agent), 'https://example.com/'); webs.push(w); return w },
    async openPreview(agent, url) { const w = wc(o.previewIn ? o.previewIn(agent) : sess(`agentpreview:${agent}`), o.previewUrl ?? url); previews.push(w); return w },
    closeTab: (_a, w) => void closed.push(w), reveal() {},
    async checkUrl(u) { checked.push(u); if (/127\.0|localhost|\[::1\]/.test(u)) throw new Error('Blocked: private') },
    cookies: { all: async () => [], set: async () => {} },
  }
  const shim = new BotShim(host)
  const call = (agentId: string, method: string, params?: Record<string, unknown>, sessionId?: string) => shim.handle({ agentId, method, params, sessionId })
  const open = async (agent = A, url = 'http://localhost:3000/') => {
    const { targetId } = await call(agent, 'Boathouse.openPreview', { url }) as { targetId: string }
    const { sessionId } = await call(agent, 'Target.attachToTarget', { targetId }) as { sessionId: string }
    return { targetId, sessionId, send: (m: string, p?: Record<string, unknown>) => call(agent, m, p, sessionId) }
  }
  return { shim, call, open, previews, webs, closed, checked }
}

test('previewKey: each loopback spelling is its own key, so a grant for one never covers another service', () => {
  assert.equal(previewKey('http://localhost:3000/a'), 'localhost:3000')
  assert.equal(previewKey('http://127.0.0.1:3000/'), '127.0.0.1:3000')
  assert.equal(previewKey('http://[::1]:3000/'), '[::1]:3000')
  assert.equal(new Set(['http://localhost:3000/', 'http://127.0.0.1:3000/', 'http://[::1]:3000/'].map((u) => previewKey(u))).size, 3)
  for (const bad of ['http://localhost.evil.com:3000/', 'https://localhost.evil.com/', 'https://app.localhost.evil.com/', 'http://127.0.0.1@evil.com/', 'http://8.8.8.8/', 'http://user:p@localhost/']) assert.equal(previewKey(bad), null, bad)
})

test('https and *.localhost share the host:port grant, but a default port never borrows another scheme\'s grant', async () => {
  assert.equal(previewKey('https://localhost:3000/'), 'localhost:3000', 'the scheme is not part of the key')
  assert.equal(previewKey('http://app.localhost:3000/'), 'app.localhost:3000')
  assert.equal(previewKey('http://localhost/'), 'localhost', 'http default port 80')
  assert.equal(previewKey('https://localhost/'), 'localhost:443', 'https default port 443 is spelled out')
  const t = mk()
  await t.open(A, 'http://localhost:3000/')
  assert.equal(agentPreviews.allows(A, 'https://localhost:3000/x'), true)
  assert.equal(agentPreviews.allows(A, 'wss://localhost:3000/hmr'), true)
  for (const u of ['https://localhost:3001/', 'https://localhost/', 'https://127.0.0.1:3000/', 'https://app.localhost:3000/', 'https://localhost.evil.com:3000/', 'https://user:p@localhost:3000/', 'ftp://localhost:3000/']) assert.equal(agentPreviews.allows(A, u), false, u)
  agentPreviews.grant(A, previewKey('http://localhost/')!)
  assert.equal(agentPreviews.allows(A, 'https://localhost/'), false, 'a grant for port 80 does not cover port 443')
})

test('openPreview: a loopback address opens a tab in agentpreview:<agent>, lists as a preview, and grants that host:port for the run', async () => {
  const t = mk()
  const tab = await t.open()
  assert.equal(tab.targetId, `t${t.previews[0]!.id}`)
  const l = await t.call(A, 'Target.getTargets') as { targetInfos: { targetId: string; preview?: boolean }[] }
  assert.deepEqual(l.targetInfos.map((x) => [x.targetId, x.preview]), [[tab.targetId, true]])
  assert.equal(agentPreviews.granted(A, 'localhost:3000'), true)
  assert.equal(agentPreviews.granted(A, '127.0.0.1:3000'), false, 'another spelling is another grant')
  assert.equal(agentPreviews.granted(B, 'localhost:3000'), false, 'another Bot has no grant')
  assert.equal(agentPreviews.allows(A, 'http://localhost:3000/'), true)
  assert.deepEqual(t.checked, [], 'the public-address check is never what admits a preview')
})

test('openPreview refuses what is not a loopback dev server: public, credentials, look-alike hosts, a non-loopback IP, and the Tabs server itself', async () => {
  const t = mk()
  for (const u of ['https://example.com/', 'http://127.0.0.1@evil.com/', 'http://localhost.evil.com:3000/', 'http://8.8.8.8:3000/', 'http://0x08080808/', 'http://134744072/', 'https://localhost.evil.com:3000/', 'file:///etc/passwd', 'javascript:1', '']) await assert.rejects(t.call(A, 'Boathouse.openPreview', { url: u }), /Preview only opens|Tabs itself/, u)
  for (const u of ['http://127.0.0.1:5100/', 'http://localhost:5100/x', 'http://[::1]:5100/']) await assert.rejects(t.call(A, 'Boathouse.openPreview', { url: u }), /Tabs itself/, u)
  assert.equal(t.previews.length, 0)
  assert.equal(agentPreviews.allows(A, 'http://localhost:3000/'), false)
  assert.equal(agentPreviews.granted(A, 'localhost:5100'), false)
})

test('openPreview: a tab that came up in another session, or that is not on a loopback page, is closed and never used', async () => {
  const wrong = mk({ previewIn: () => sess('persist:boathouse-web') })
  await assert.rejects(wrong.call(A, 'Boathouse.openPreview', { url: 'http://localhost:3000/' }), /wrong session/)
  assert.equal(wrong.closed.length, 1)
  assert.deepEqual((await wrong.call(A, 'Target.getTargets') as { targetInfos: unknown[] }).targetInfos, [])
  const off = mk({ previewUrl: 'https://example.com/' })
  const tab = await off.open().catch((e: Error) => e)
  assert.match(String((tab as Error).message), /wrong session/, 'a preview showing a public page fails the check at open')
})

test('commands run on a preview tab only through its own Bot, and only while it is in agentpreview:<agent> on a loopback page', async () => {
  const t = mk()
  const a = await t.open(A)
  assert.deepEqual(await a.send('Page.getLayoutMetrics'), { ran: 'Page.getLayoutMetrics' })
  // another Bot, naming the tab or the session
  await assert.rejects(t.call(B, 'Target.attachToTarget', { targetId: a.targetId }), /No such tab/)
  await assert.rejects(t.call(B, 'Runtime.evaluate', { expression: '1' }, a.sessionId), /No such session/)
  await assert.rejects(t.call(B, 'Boathouse.evaluate', { targetId: a.targetId, expression: '1' }), /No such tab/)
  await assert.rejects(t.call(B, 'Boathouse.openPreview', { url: 'http://localhost:3000/', targetId: a.targetId }), /No such tab/)
  await assert.rejects(t.call(B, 'Boathouse.console', { targetId: a.targetId }), /No such tab/)
  // the page got somewhere that is not a preview address: every command fails
  t.previews[0]!.url = 'https://evil.example/'
  await assert.rejects(a.send('Page.getLayoutMetrics'), /not this Bot/)
  t.previews[0]!.url = 'http://127.0.0.1:3000/'
  await a.send('Page.getLayoutMetrics')
  // the tab moved to another session
  ;(t.previews[0]! as { session: unknown }).session = sess('persist:bot-agentA')
  await assert.rejects(a.send('Page.getLayoutMetrics'), /not this Bot/)
})

test('Page.navigate on a preview tab: only a granted loopback host:port; public, ungranted, other-spelling and the Tabs server are refused before any command', async () => {
  const t = mk()
  const a = await t.open(A, 'http://localhost:3000/')
  const n = t.previews[0]!.sent.length
  await a.send('Page.navigate', { url: 'http://localhost:3000/next' })
  assert.equal(t.previews[0]!.sent.length, n + 1)
  for (const u of ['https://example.com/', 'http://localhost:11434/', 'http://127.0.0.1:3000/', 'http://[::1]:3000/', 'http://localhost.evil.com:3000/', 'http://127.0.0.1@evil.com/', 'http://localhost:5100/', 'http://127.0.0.1:5100/']) await assert.rejects(a.send('Page.navigate', { url: u }), /approved|public|Blocked/, u)
  assert.equal(t.previews[0]!.sent.length, n + 1)
  // after the run ends the grant is gone: the tab keeps its own page, but a navigate needs a fresh preview_open
  await t.call(A, 'Boathouse.releaseAll')
  await assert.rejects(a.send('Page.navigate', { url: 'http://localhost:3000/again' }), /approved/)
  // a Bot web tab still refuses loopback (the public-address check)
  const { targetId } = await t.call(A, 'Target.createTarget', { url: 'https://example.com/' }) as { targetId: string }
  const { sessionId } = await t.call(A, 'Target.attachToTarget', { targetId }) as { sessionId: string }
  await assert.rejects(t.call(A, 'Page.navigate', { url: 'http://localhost:3000/' }, sessionId), /Blocked/)
  await assert.rejects(t.call(A, 'Target.createTarget', { url: 'http://127.0.0.1:3000/' }), /Blocked/, 'a loopback address never opens as a web tab')
})

test('openPreview on an existing preview tab navigates it; naming a web tab or a missing one is refused', async () => {
  const t = mk()
  const a = await t.open(A, 'http://localhost:3000/')
  await t.call(A, 'Boathouse.releaseAll')
  await t.call(A, 'Boathouse.openPreview', { url: 'http://localhost:4000/', targetId: a.targetId })
  assert.deepEqual(t.previews[0]!.sent.at(-1), ['Page.navigate', { url: 'http://localhost:4000/' }])
  assert.equal(agentPreviews.allows(A, 'http://localhost:4000/x'), true)
  assert.equal(agentPreviews.allows(A, 'http://localhost:3000/x'), false, 'the old home is not kept once the tab moved')
  const web = await t.call(A, 'Target.createTarget', { url: 'https://example.com/' }) as { targetId: string }
  await assert.rejects(t.call(A, 'Boathouse.openPreview', { url: 'http://localhost:3000/', targetId: web.targetId }), /not a preview tab/)
  assert.equal(agentPreviews.granted(A, 'localhost:3000'), false, 'a refused call grants nothing')
  await assert.rejects(t.call(A, 'Boathouse.openPreview', { url: 'http://localhost:3000/', targetId: 't999' }), /No such tab/)
})

test('evaluate: runs on the Bot\'s own preview tab; refused in main on a Bot web tab and any other id', async () => {
  const t = mk()
  const a = await t.open(A)
  const r = await t.call(A, 'Boathouse.evaluate', { targetId: a.targetId, expression: '1+2' }) as { result: { value: string } }
  assert.equal(r.result.value, '3')
  assert.deepEqual(t.previews[0]!.sent.at(-1), ['Runtime.evaluate', { expression: cappedExpression('1+2'), returnByValue: true, awaitPromise: true, timeout: 5000 }], 'the page caps its own answer')
  const web = await t.call(A, 'Target.createTarget', { url: 'https://example.com/' }) as { targetId: string }
  await assert.rejects(t.call(A, 'Boathouse.evaluate', { targetId: web.targetId, expression: '1' }), /only available on a preview tab/)
  assert.equal(t.webs[0]!.sent.some(([m]) => m === 'Runtime.evaluate'), false)
  await assert.rejects(t.call(A, 'Boathouse.evaluate', { targetId: 't1', expression: '1' }), /No such tab/)
  await assert.rejects(t.call(A, 'Boathouse.evaluate', { targetId: a.targetId }), /needs an expression/)
})

test('a file never goes into a preview page', async () => {
  const t = mk()
  const a = await t.open(A)
  await assert.rejects(a.send('DOM.setFileInputFiles', { files: ['/tmp/x'], backendNodeId: 1 }), /cannot be put into a preview/)
})

test('closing a preview forgets its home address (the grant stays until the run ends)', async () => {
  const t = mk()
  const a = await t.open(A)
  await t.call(A, 'Target.closeTarget', { targetId: a.targetId })
  assert.equal(agentPreviews.allows(A, 'http://127.0.0.1:3000/'), false)
  assert.equal(t.closed.length, 1)
})

test('request filter decision: while a Bot has a preview open, only approved or home host:port goes out; nothing else does', () => {
  const p = new AgentPreviews()
  const url = 'http://localhost:3000/'
  p.addTab(A, 1, 'localhost:3000')
  for (const ok of ['http://localhost:3000/app.js', 'ws://localhost:3000/hmr', 'about:blank', 'data:image/png;base64,AAAA', 'blob:http://localhost:3000/abc', 'https://localhost:3000/', 'wss://localhost:3000/']) assert.equal(p.allows(A, ok), true, ok) // https and wss ride the same host:port grant (browser-agent-14)
  for (const no of ['https://evil.example/?d=SECRET', 'http://evil.example/x.png', 'http://localhost:11434/api/tags', 'http://127.0.0.1:3000/', 'http://[::1]:3000/', 'https://localhost/', 'https://foo.localhost:3000/', 'ftp://localhost:3000/', 'http://user:pw@localhost:3000/', 'http://localhost.evil.com:3000/', 'http://foo.localhost:3000/', 'http://127-0-0-1.nip.io:3000/', 'file:///etc/hosts', 'not a url', 'http://127.0.0.1:5100/api/state']) assert.equal(p.allows(A, no), false, no)
  p.grant(A, '127.0.0.1:8080')
  assert.equal(p.allows(A, 'http://127.0.0.1:8080/api'), true)
  p.endRun(A)
  assert.equal(p.allows(A, 'http://127.0.0.1:8080/api'), false, 'a grant ends with the run')
  assert.equal(p.allows(A, url), true, 'the tab keeps working on its own address')
  assert.equal(p.allows(B, url), false, 'another Bot\'s partition is judged on its own')
  p.dropTab(A, 1)
  assert.equal(p.allows(A, url), false)
})

// Owner input vs the Bot's own on a preview tab: the same marks as on a Bot web tab (watch() is attached when the preview is registered).
test('a preview tab reports real owner input and never the Bot\'s own dispatches', async () => {
  type Ev = { type: string; x?: number; y?: number; key?: string }
  const reports: number[] = []
  let fire: (e: Ev) => void = () => {}
  let during: ((m: string, p: Record<string, unknown>) => void) | null = null
  let clock = 2_000_000
  const host: ShimHost = {
    sessionOf: sess, previewSessionOf: (a) => sess(`agentpreview:${a}`), closeTab() {}, reveal() {}, async checkUrl() {}, cookies: { all: async () => [], set: async () => {} },
    async openTab() { throw new Error('unused') },
    async openPreview(agent, url) { const w = wc(sess(`agentpreview:${agent}`), url); w.debugger.sendCommand = async (m: string, p?: object) => { during?.(m, (p ?? {}) as Record<string, unknown>); return {} }; return w },
    watchInput(_w, cb) { fire = cb; return () => {} },
    ownerInput: (_a, w) => void reports.push(w.id),
  }
  const shim = new BotShim(host); shim.now = () => clock
  const { targetId } = await shim.handle({ agentId: A, method: 'Boathouse.openPreview', params: { url: 'http://localhost:3000/' } }) as { targetId: string }
  const { sessionId } = await shim.handle({ agentId: A, method: 'Target.attachToTarget', params: { targetId } }) as { sessionId: string }
  const send = (m: string, p: Record<string, unknown>) => shim.handle({ agentId: A, method: m, sessionId, params: p })
  during = (m, p) => { if (m === 'Input.dispatchMouseEvent' && p.type === 'mousePressed') fire({ type: 'mouseDown', x: p.x as number, y: p.y as number }); if (m === 'Input.dispatchKeyEvent') fire({ type: p.type as string, key: (p.key ?? p.text) as string }) }
  for (let i = 0; i < 50; i++) {
    clock += 1
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 10 + i, y: 20, button: 'left', clickCount: 1 })
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', text: 'a' })
  }
  assert.deepEqual(reports, [], 'the Bot\'s own clicks and keys on a preview never count as the owner')
  during = null
  fire({ type: 'mouseDown', x: 400, y: 300 })
  assert.equal(reports.length, 1, 'a real owner click on the preview reports')
})

test('openPreview refuses Tabs\'s own port, the renderer dev server and the ports the server calls internal; nothing is granted', async () => {
  const t = mk()
  for (const port of [41234, 41235]) await assert.rejects(t.call(A, 'Boathouse.openPreview', { url: `http://127.0.0.1:${port}/`, internal: [5100, 41234, 41235] }), /Tabs itself/, String(port))
  assert.equal(agentPreviews.granted(A, '127.0.0.1:41234'), false)
  assert.equal(t.previews.length, 0)
  await t.call(A, 'Boathouse.openPreview', { url: 'http://127.0.0.1:41236/', internal: [5100, 41234] }) // not listed: an ordinary dev server
  assert.equal(t.previews.length, 1)
  // main's own list: the server's port (the relay is on it) and, in dev, the renderer's dev server
  const was = process.env['ELECTRON_RENDERER_URL']
  try {
    delete process.env['ELECTRON_RENDERER_URL']; assert.deepEqual(appOrigins(APP), [APP])
    process.env['ELECTRON_RENDERER_URL'] = 'http://localhost:5173'; assert.deepEqual(appOrigins(APP), [APP, 'http://localhost:5173'])
    assert.equal(isAppPort('http://127.0.0.1:5173/', appOrigins(APP)), true); assert.equal(isAppPort('http://127.0.0.1:5174/', appOrigins(APP)), false)
  } finally { if (was === undefined) delete process.env['ELECTRON_RENDERER_URL']; else process.env['ELECTRON_RENDERER_URL'] = was }
})

// What the page returns for `evaluate`: run the wrapped text in a real V8 context (the expression itself runs through the page's eval).
const page = (expr: string): Promise<unknown> => runInNewContext(cappedExpression(expr)) as Promise<unknown>
test('evaluate is capped in the page: 40 MB comes back as one short string; undefined, circular, BigInt, promises, statements and errors are handled', async () => {
  const big = await page("'x'.repeat(4e7)") as string
  assert.equal(typeof big, 'string'); assert.ok(big.length <= EVAL_CAP + 20, `${big.length}`); assert.ok(big.startsWith('xxxx') && big.endsWith('...[cut]'))
  const arr = await page("Array.from({length: 5e5}, (_, i) => ({ i, s: 'abc' }))") as string
  assert.ok(arr.length <= EVAL_CAP + 20 && arr.startsWith('[{"i":0'))
  assert.equal(await page('undefined'), 'undefined')
  assert.equal(await page('1 + 1'), '2')
  assert.equal(await page("'plain'"), 'plain')
  assert.equal(await page('const a = 40; a + 2'), '42', 'statements work (the page\'s own eval)')
  assert.equal(await page('Promise.resolve({ ok: true })'), '{"ok":true}')
  assert.equal(await page('(async () => { await null; return [1, 2] })()'), '[1,2]')
  assert.equal(await page('const o = { n: 1 }; o.self = o; o'), '{"n":1,"self":"[Circular]"}')
  assert.equal(await page('10n ** 20n'), '100000000000000000000', 'BigInt does not throw')
  assert.equal(await page('({ n: 5n })'), '{"n":"5"}')
  assert.equal(await page('(function f() {})'), 'function f() {}')
  await assert.rejects(page("throw new Error('boom')"), /boom/)
  await assert.rejects(page('Promise.reject(new Error("later"))'), /later/)
  await assert.rejects(page('nope.x'), /nope is not defined/)
  assert.ok(cappedExpression('x'.repeat(20_000)).length < 21_000, 'the text sent is the expression plus a fixed wrapper')
})

function fakeNet(log: string[], o: { failProxy?: boolean } = {}): PreviewSes {
  return { async setProxy(c) { await new Promise((r) => setTimeout(r, 2)); if (o.failProxy) throw new Error('no'); log.push(`proxy ${c.mode ?? `${c.proxyRules} | ${c.proxyBypassRules}`}`) } }
}
test('network layer: the partition is on a dead proxy with only the approved keys bypassed, and new grants and moved tabs reach the rules', async () => {
  const p = new AgentPreviews(), log: string[] = []
  p.net = () => fakeNet(log)
  p.addTab(A, -1, 'localhost:3000') // the placeholder an opening preview holds from before its webview exists
  await p.ready(A)
  assert.deepEqual(log, ['proxy http://127.0.0.1:9 | <-loopback>,localhost:3000'], 'loopback is NOT bypassed implicitly: <-loopback> first, then only the approved key')
  p.addTab(A, 7, 'localhost:3000'); p.dropTab(A, -1)
  p.grant(A, '127.0.0.1:8080'); await p.ready(A)
  assert.ok(/localhost:3000/.test(log.at(-1)!) && /127\.0\.0\.1:8080$|127\.0\.0\.1:8080,/.test(log.at(-1)!), log.at(-1))
  log.length = 0
  p.dropTab(A, 7); await p.ready(A)
  assert.ok(log.every((l) => /^proxy http:\/\/127\.0\.0\.1:9 \| <-loopback>,127\.0\.0\.1:8080$/.test(l)), `the proxy stays on with no tab: ${log}`)
  assert.equal(proxyConfig(['a:1']).proxyBypassRules, '<-loopback>,a:1')
})
test('network layer: if the proxy cannot be set, opening fails closed', async () => {
  const p = new AgentPreviews()
  p.net = () => fakeNet([], { failProxy: true })
  p.addTab(A, -1, 'localhost:3000')
  await assert.rejects(p.ready(A), /could not be locked to localhost/)
})

test('partitions: an agent preview never shares a name with an owner Preview, whatever the Bot id; the owner path is unchanged by an agent preview being open', () => {
  for (const id of ['x', 'agent-x', 'agentpreview-x', 'preview-x', 'shared', 'agentpreview_x', 'a'.repeat(64)]) {
    assert.notEqual(agentPartition(id), `preview-${id}`); assert.equal(agentOfPartition(agentPartition(id)), id)
    assert.equal(agentOfPartition(`preview-${id}`), undefined, 'an owner partition is never an agent one')
    assert.equal(previewPartition(`preview-${id}`), `preview-${id}`)
    assert.equal(guardAttach({}, { src: 'http://localhost:3000/', partition: agentPartition(id) }), true)
  }
  // no id can make an owner name look like the agent prefix: owner names always start `preview-` and carry no colon
  assert.equal(agentOfPartition('preview-agentpreview:x'), undefined); assert.equal(previewPartition('preview-agentpreview:x'), 'preview-shared')
  assert.equal(agentOfPartition('persist:agentpreview:x'), undefined)
  // an agent preview is open and approved for localhost:3000
  agentPreviews.grant(A, 'localhost:3000'); agentPreviews.addTab(A, 1, 'localhost:3000')
  const apps = [APP]
  // the owner's Preview (agent undefined): external navigation still goes to the default browser, requests are not filtered beyond the Boathouse server, the Bot's grants do not apply
  assert.equal(navVerdict(undefined, 'https://example.com/'), 'external')
  assert.equal(navVerdict(undefined, 'http://localhost:9999/'), 'allow')
  assert.equal(requestCancelled(undefined, 'https://example.com/x.png', apps), false)
  assert.equal(requestCancelled(undefined, 'http://localhost:11434/', apps), false)
  assert.equal(requestCancelled(undefined, `${APP}/api/x`, apps), true, 'the Tabs server stays refused, as before')
  // the owner's Preview never loads the server through another loopback spelling of its port (APP is localhost:<port>)
  const port = new URL(APP).port
  for (const h of ['localhost', '127.0.0.1', '[::1]', '2130706433', '0x7f.1', '0.0.0.0', 'x.localhost']) assert.equal(requestCancelled(undefined, `http://${h}:${port}/pair`, apps), true, h)
  assert.equal(requestCancelled(undefined, `http://127.0.0.1:${Number(port) + 1}/`, apps), false, 'another port is allowed as before')
  assert.equal(requestCancelled(undefined, `https://example.com:${port}/x`, apps), false, 'a remote host on that port too')
  // the agent's own session: cancelled, never handed to the default browser
  assert.equal(navVerdict(A, 'https://example.com/'), 'cancel'); assert.equal(navVerdict(A, 'http://localhost:3000/x'), 'allow')
  assert.equal(requestCancelled(A, 'https://example.com/x.png', apps), true); assert.equal(requestCancelled(A, 'http://localhost:3000/a.js', apps), false)
})

test('evaluate result in main: only a string, cut to the cap; anything else is one short error; a CSP that forbids eval says so', () => {
  assert.deepEqual(boundedEval({ result: { type: 'string', value: 'ok' } }), { result: { type: 'string', value: 'ok' } })
  const big = boundedEval({ result: { type: 'string', value: 'x'.repeat(5_000_000) } })
  assert.ok(big.result && big.result.value.length <= EVAL_CAP + 20, `${big.result?.value.length}`)
  for (const evil of [{ result: { type: 'object', value: { a: 'x'.repeat(1e6) } } }, { result: { type: 'string', value: { a: 1 } } }, { result: { type: 'number', value: 1 } }, {}, null, 'str']) {
    const r = boundedEval(evil)
    assert.equal(r.result, undefined); assert.ok(r.exceptionDetails && r.exceptionDetails.text.length < 100, JSON.stringify(evil).slice(0, 60))
  }
  assert.ok(boundedEval({ exceptionDetails: { text: 'x'.repeat(1e6), exception: { description: { a: 1 } } } }).exceptionDetails!.text.length <= 1000)
  assert.match(boundedEval({ exceptionDetails: { text: 'Uncaught', exception: { description: "EvalError: Refused to evaluate a string as JavaScript because 'unsafe-eval' is not an allowed source" } } }).exceptionDetails!.text, /content security policy forbids eval/)
  assert.match(boundedEval({ exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: nope is not defined' } } }).exceptionDetails!.text, /nope is not defined/)
})

test('locking a preview session: an agentpreview: session is on the dead proxy at once with no keys, a later grant adds its key, an owner preview- session is never proxied', async () => {
  const log: string[] = [], bySes = new Map<string, string[]>()
  agentPreviews.net = (id) => ({ async setProxy(c) { (bySes.get(id) ?? bySes.set(id, []).get(id)!).push(`${c.proxyRules} | ${c.proxyBypassRules}`) } })
  assert.equal(armIfAgent('preview-agentA'), undefined, 'an owner partition is not an agent one')
  assert.equal(armIfAgent('preview-shared'), undefined)
  await agentPreviews.ready(A)
  assert.deepEqual([...bySes.keys()], [], 'nothing was proxied for the owner partitions')
  assert.equal(armIfAgent('agentpreview:agentA'), A) // no tab, no grant: the webview came from somewhere other than openPreview
  await agentPreviews.ready(A)
  assert.deepEqual(bySes.get(A), ['http://127.0.0.1:9 | <-loopback>'], 'dead proxy, empty key list')
  agentPreviews.grant(A, 'localhost:3000'); await agentPreviews.ready(A)
  assert.equal(bySes.get(A)!.at(-1), 'http://127.0.0.1:9 | <-loopback>,localhost:3000')
  agentPreviews.net = undefined; void log
})

const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8')
test('name lookups: dns-prefetch is off for every page before the app is ready; the preview webview keeps WebRTC on the proxy and every permission refused', () => {
  assert.equal(BLINK_SETTINGS, 'dnsPrefetchingEnabled=false')
  const preview = src('./preview.ts'), index = src('./index.ts')
  assert.match(preview, /app\.commandLine\.appendSwitch\('blink-settings', BLINK_SETTINGS\)/)
  assert.ok(index.indexOf('disableDnsPrefetch()') > 0 && index.indexOf('disableDnsPrefetch()') < index.indexOf('app.whenReady()'), 'a command-line switch only counts before ready')
  assert.match(preview, /setWebRTCIPHandlingPolicy\('disable_non_proxied_udp'\)/)
  assert.match(preview, /setPermissionRequestHandler\(\(_wc, _p, cb\) => cb\(false\)\)/)
})

test('point at on Bot pages: the pick path takes only the owner tab, a Bot web tab session or an agent Preview session (its own address rule), and only main/preview.ts marks a Preview session', () => {
  const web = src('./web.ts'), preview = src('./preview.ts')
  const fn = web.slice(web.indexOf('const pickGuest'), web.indexOf('export async function webPick('))
  assert.match(fn, /wc\.session === webSession\(\) \|\| isBotSession\(wc\.session\)\) && isWebUrl\(url\)/)
  assert.match(fn, /agentPreviewSessions\.has\(wc\.session\) && isPreviewOrigin\(url\)/)
  assert.ok(!/grant|handed|ownerTab|fetch\(|sendInputEvent|debugger/.test(fn), 'a pick reads for the owner: it asks the Bot for nothing and grants it nothing')
  assert.equal((web.match(/agentPreviewSessions\.add/g) ?? []).length, 0)
  assert.match(preview, /if \(bot\) \{ botOf\.set\(ses, bot\); agentPreviewSessions\.add\(ses\) \}/)
})
