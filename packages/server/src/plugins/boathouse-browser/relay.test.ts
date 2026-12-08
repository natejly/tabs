import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import WebSocket from 'ws'
import type { RelayReply, RelayRequest } from '@boathouse/protocol'
import { ensureToken } from '../../config.js'
import { FakeClaude, makeCtx, mintTestDevice } from '../../testutil.js'
import boathouseBrowser from './index.js'
import { softHeld } from './control.js'
import { RelayLost, isRelayLost, relayOf, relayOpts, relayUpgrades } from './relay.js'
import * as B from './session.js'
import { withRelayRecovery } from './tool.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })
relayOpts.graceMs = 150

async function mk() {
  const m = makeCtx(new FakeClaude([]), undefined, [boathouseBrowser])
  cleanups.push(m.cleanup)
  const bot = m.ctx.agents.ensureMain()
  const up = relayUpgrades(m.ctx)[0]!
  const srv = http.createServer()
  srv.on('upgrade', (req, sock, head) => up.handle(req, sock, head))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  cleanups.push(() => { srv.closeAllConnections?.(); srv.close() })
  const port = (srv.address() as AddressInfo).port
  const token = ensureToken(m.ctx.cfg.dataRoot)
  /** A fake desktop: answers every request with `answer` (undefined = stay silent), and records what it was sent. */
  const dial = (opts: { token?: string; path?: string; origin?: string } = {}, answer: (r: RelayRequest) => unknown = () => ({})) => new Promise<{ ws: WebSocket; seen: RelayRequest[] } | number>((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${opts.path ?? '/api/boathouse-browser/relay'}`, opts.token === '' ? [] : [`bearer.${opts.token ?? token}`], opts.origin ? { origin: opts.origin } : {})
    const seen: RelayRequest[] = []
    ws.on('message', (raw) => { const r = JSON.parse(String(raw)) as RelayRequest; seen.push(r); const a = answer(r); if (a !== undefined) ws.send(JSON.stringify({ id: r.id, ok: true, result: a } satisfies RelayReply)) })
    ws.on('open', () => res({ ws, seen }))
    ws.on('unexpected-response', (_q, r) => res(r.statusCode ?? 0))
    ws.on('error', () => {})
  })
  return { ...m, bot, dial, token }
}
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))

test('auth: no token, a wrong token, a bad origin, a query string and a halted server are all refused', async () => {
  const t = await mk()
  assert.equal(await t.dial({ token: '' }), 401, 'no token')
  assert.equal(await t.dial({ token: 'nope' }), 401, 'wrong')
  assert.equal(await t.dial({ origin: 'https://evil.example' }), 403, 'origin')
  assert.equal(await t.dial({ path: '/api/boathouse-browser/relay?token=x' }), 400)
  t.ctx.settings.setHalted(true)
  assert.equal(await t.dial(), 403, 'halted')
  assert.equal(relayOf(t.ctx).connected(), false)
  t.ctx.settings.setHalted(false)
  const ok = await t.dial() as { ws: WebSocket }
  await settle()
  assert.equal(relayOf(t.ctx).connected(), true)
  ok.ws.close()
})

test('calls carry the Bot id; a reply resolves; the method allowlist and bad ids never reach the desktop', async () => {
  const t = await mk()
  const d = await t.dial({}, (r) => (r.method === 'Target.getTargets' ? { targetInfos: [] } : {})) as { ws: WebSocket; seen: RelayRequest[] }
  await settle()
  const relay = relayOf(t.ctx)
  assert.deepEqual(await relay.call(t.bot.id, 'Target.getTargets'), { targetInfos: [] })
  assert.equal(d.seen[0]!.agentId, t.bot.id)
  for (const m of ['Browser.close', 'Target.setAutoAttach', 'Network.getAllCookies', 'Runtime.runIfWaitingForDebugger', 'Page.printToPDF', 'Emulation.setUserAgentOverride', 'Fetch.enable']) await assert.rejects(relay.call(t.bot.id, m), /not available/, m)
  await assert.rejects(relay.call('../x', 'Target.getTargets'), /Bad Bot id/)
  await assert.rejects(relay.call('a/b', 'Target.getTargets'), /Bad Bot id/)
  assert.equal(d.seen.length, 1, 'refused calls were never sent')
  d.ws.close()
})

test('the new methods cross the relay (file input, dialog, emulation, console, status); near-misses and look-alikes do not', async () => {
  const t = await mk()
  const d = await t.dial() as { ws: WebSocket; seen: RelayRequest[] }
  await settle()
  const relay = relayOf(t.ctx)
  const ok = ['DOM.setFileInputFiles', 'Page.handleJavaScriptDialog', 'Emulation.setDeviceMetricsOverride', 'Emulation.clearDeviceMetricsOverride', 'Emulation.setEmulatedMedia', 'Boathouse.console', 'Boathouse.status']
  for (const m of ok) await relay.call(t.bot.id, m, {})
  assert.deepEqual(d.seen.map((r) => r.method), ok)
  for (const m of ['Emulation.setGeolocationOverride', 'Emulation.setUserAgentOverride', 'Emulation.setTouchEmulationEnabled', 'Page.setInterceptFileChooserDialog', 'DOM.setFileInputFile', 'Page.handleJavaScriptDialogs', 'Boathouse.eval']) await assert.rejects(relay.call(t.bot.id, m), /not available/, m)
  assert.equal(d.seen.length, ok.length)
  d.ws.close()
})

test('SSRF parity: a private, loopback or metadata address is refused at the relay before it is sent', async () => {
  const t = await mk()
  const d = await t.dial() as { ws: WebSocket; seen: RelayRequest[] }
  await settle()
  const relay = relayOf(t.ctx)
  for (const url of ['http://169.254.169.254/latest/meta-data', 'http://127.0.0.1:4000/', 'http://10.0.0.1/', 'file:///etc/passwd', 'http://user:pw@example.com/']) {
    await assert.rejects(relay.call(t.bot.id, 'Page.navigate', { url }, 'S1'), /./, url)
    await assert.rejects(relay.call(t.bot.id, 'Target.createTarget', { url }), /./, url)
  }
  await relay.call(t.bot.id, 'Target.createTarget', { url: 'about:blank' })
  assert.deepEqual(d.seen.map((r) => r.params?.url), ['about:blank'])
  d.ws.close()
})

test('audit: connect, disconnect and tab create/close name the Bot and the site only', async () => {
  const t = await mk()
  const d = await t.dial({}, (r) => (r.method === 'Target.createTarget' ? { targetId: 'T1' } : {})) as { ws: WebSocket }
  await settle()
  const relay = relayOf(t.ctx)
  await relay.call(t.bot.id, 'Target.createTarget', { url: 'about:blank' })
  await relay.call(t.bot.id, 'Target.closeTarget', { targetId: 'T1' })
  d.ws.close()
  await settle(80)
  const rows = JSON.stringify(t.ctx.db.prepare("SELECT * FROM audit WHERE kind LIKE 'browser_relay%'").all())
  for (const w of ['connect', 'disconnect', 'create', 'close']) assert.ok(rows.includes(w), w)
  assert.ok(!rows.includes('about:blank') && !rows.includes('T1'), 'no urls or target ids')
})

test('disconnect: in-flight calls fail with a clear error, the session survives a quick reconnect and ends after the grace', async () => {
  const t = await mk()
  let d = await t.dial({}, () => undefined) as { ws: WebSocket }
  await settle()
  const relay = relayOf(t.ctx)
  relay.pin(t.bot.id) // a session start (launchDesktop) pins the Bot to the computer it runs on
  let exited = 0
  relay.onExit(t.bot.id, () => exited++)
  const p = relay.call(t.bot.id, 'Page.reload', {}, 'S1')
  await settle()
  d.ws.close()
  await assert.rejects(p, (e) => isRelayLost(e) && /desktop disconnected/.test((e as Error).message))
  // back inside the grace: the session lives, and the next call goes through
  const next = relay.call(t.bot.id, 'Target.getTargets')
  d = await t.dial({}, () => ({ targetInfos: [] })) as { ws: WebSocket }
  assert.deepEqual(await next, { targetInfos: [] })
  await settle(relayOpts.graceMs + 80)
  assert.equal(exited, 0)
  // gone for longer than the grace: the session ends, and a later call says so
  d.ws.close()
  await settle(relayOpts.graceMs + 80)
  assert.equal(exited, 1)
  await assert.rejects(relay.call(t.bot.id, 'Target.getTargets'), isRelayLost)
})

test('backend: a connected desktop gets a tab session, none connected means headless', async () => {
  const t = await mk()
  const b = B.browsersOf(t.ctx)
  const fake = (desktop: boolean) => ({ cdp: { send: async () => ({}), close() {} }, close() {}, onExit() {}, ...(desktop ? { desktop: true as const } : {}) })
  const keep = { l: B.launcher.launch, d: B.launcher.launchDesktop }
  B.launcher.launch = async () => fake(false)
  B.launcher.launchDesktop = () => fake(true)
  cleanups.push(() => { B.launcher.launch = keep.l; B.launcher.launchDesktop = keep.d })
  assert.equal((await b.get(t.ctx, t.bot.id)).l.desktop, undefined, 'no desktop: headless')
  b.close(t.bot.id)
  const d = await t.dial() as { ws: WebSocket }
  await settle()
  assert.equal((await b.get(t.ctx, t.bot.id)).l.desktop, true)
  b.close(t.bot.id)
  b.headless.add(t.bot.id) // after a lost tab
  assert.equal((await b.get(t.ctx, t.bot.id)).l.desktop, undefined, 'forced headless once')
  b.close(t.bot.id)
  assert.equal((await b.get(t.ctx, t.bot.id)).l.desktop, true, 'and back to the tab next time')
  d.ws.close()
  b.closeAll()
})

test('lost tab: retry once, then headless with an explicit note; never silent', async () => {
  const t = await mk()
  const b = B.browsersOf(t.ctx)
  let n = 0
  const lost = (): never => { n++; throw Object.assign(new Error('gone'), { relayLost: true }) }
  const r = await withRelayRecovery(t.ctx, t.bot.id, async () => { if (n < 2) lost(); return 'Done.' })
  assert.match(r, /^I lost your tab/)
  assert.match(r, /headless/)
  assert.equal(n, 2, 'one retry before falling back')
  assert.equal(b.headless.has(t.bot.id), true, 'the next browser is forced headless')
  assert.equal(await withRelayRecovery(t.ctx, t.bot.id, async () => 'ok'), 'ok')
  await assert.rejects(withRelayRecovery(t.ctx, t.bot.id, async () => { throw new Error('boom') }), /boom/)
})

test('lost tab: a state-changing action is not replayed after its desktop result is unknown', async () => {
  const t = await mk()
  let calls = 0
  await assert.rejects(withRelayRecovery(t.ctx, t.bot.id, async () => {
    calls++
    throw new RelayLost()
  }, false), /could.*confirm/)
  assert.equal(calls, 1)
})

test('owner-input: only the owner-authenticated desktop socket can report it; bad ids are dropped; the report takes the soft hold', async () => {
  const t = await mk()
  boathouseBrowser.start!(t.ctx)
  assert.equal(await t.dial({ token: '' }), 401, 'a page, a Bot tool or a phone token cannot dial in as the desktop')
  const d = await t.dial() as { ws: WebSocket }
  await settle()
  const send = (m: object) => d.ws.send(JSON.stringify(m))
  send({ ev: 'owner-input', agentId: '../x', targetId: 't7' }); send({ ev: 'owner-input', agentId: t.bot.id, targetId: 'o7' }); send({ ev: 'owner-input', agentId: t.bot.id, targetId: 7 })
  await settle()
  assert.equal(softHeld(t.ctx, t.bot.id, 't7'), false)
  send({ ev: 'owner-input', agentId: t.bot.id, targetId: 't7' })
  await settle()
  assert.equal(softHeld(t.ctx, t.bot.id, 't7'), true)
  assert.equal(softHeld(t.ctx, t.bot.id, 't8'), false)
  d.ws.close()
})

test('a second desktop replacing the first rejects the first one\'s pending calls at once, not at the call timeout', async () => {
  const t = await mk()
  const a = await t.dial({}, () => undefined) as { ws: WebSocket }
  await settle()
  const p = relayOf(t.ctx).call(t.bot.id, 'Target.getTargets')
  const out = p.then(() => 'ok', (e: unknown) => (isRelayLost(e) ? 'lost' : 'other'))
  await settle()
  const b = await t.dial() as { ws: WebSocket }
  const r = await Promise.race([out, settle(1000).then(() => 'hung')])
  assert.equal(r, 'lost')
  a.ws.close(); b.ws.close()
})

test('halted: Boathouse.releaseAll still reaches the desktop, every other call is refused', async () => {
  const t = await mk()
  const d = await t.dial() as { ws: WebSocket; seen: RelayRequest[] }
  await settle()
  t.ctx.settings.setHalted(true)
  const relay = relayOf(t.ctx)
  await assert.rejects(relay.call(t.bot.id, 'Target.getTargets'), /halted/)
  await assert.rejects(relay.call(t.bot.id, 'Boathouse.takeTab'), /halted/)
  await relay.call(t.bot.id, 'Boathouse.releaseAll')
  assert.deepEqual(d.seen.map((r) => r.method), ['Boathouse.releaseAll'])
  d.ws.close()
})

test('an owner-grant device that opens the relay socket has its connect audited with the device id', async () => {
  const t = await mk()
  const { deviceToken } = mintTestDevice(t.ctx, 'd-owner', 'Remote Mac', 'darwin')
  t.ctx.store<any>('devices').put({ ...t.ctx.store<any>('devices').get('d-owner'), grant: 'owner' })
  const ok = await t.dial({ token: deviceToken }) as { ws: WebSocket }
  await settle()
  assert.equal(t.ctx.audit.list({ kinds: ['browser_relay'] }).find((e) => e.data.event === 'connect')!.data.viaDevice, 'd-owner')
  ok.ws.close()
})
