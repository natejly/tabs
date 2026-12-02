import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import WebSocket from 'ws'
import type { RelayReply, RelayRequest } from '@boathouse/protocol'
import { ensureToken } from '../../config.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import boathouseBrowser from './index.js'
import { backendOf, globalBackend, setOverride, setPreferredDevice } from './prefs.js'
import { relayOf, relayOpts, relayUpgrades } from './relay.js'
import * as B from './session.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })
relayOpts.graceMs = 150
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))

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
  relayOf(m.ctx).preferred = () => undefined
  /** A fake desktop app: a computer id, a name, and `who` in every answer so a test can see which one a call reached. */
  const dial = (device: string, name: string) => new Promise<{ ws: WebSocket; seen: RelayRequest[]; active(): void }>((res) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/boathouse-browser/relay`, [`bearer.${token}`, `device.${device}`])
    const seen: RelayRequest[] = []
    ws.on('message', (raw) => { const r = JSON.parse(String(raw)) as RelayRequest; seen.push(r); ws.send(JSON.stringify({ id: r.id, ok: true, result: { who: device } } satisfies RelayReply)) })
    ws.on('open', () => { ws.send(JSON.stringify({ ev: 'hello', name } satisfies RelayReply)); res({ ws, seen, active: () => ws.send(JSON.stringify({ ev: 'active' } satisfies RelayReply)) }) })
    ws.on('error', () => {})
  })
  return { ...m, bot, dial }
}

test('backend: a Bot override beats the global default', async () => {
  const t = await mk()
  assert.equal(globalBackend(t.ctx), 'auto')
  t.ctx.settings.put({ plugins: { 'boathouse-browser': { backend: 'app' } } } as never, 'owner')
  assert.equal(backendOf(t.ctx, t.bot.id), 'app')
  setOverride(t.ctx, t.bot.id, 'cloud')
  assert.equal(backendOf(t.ctx, t.bot.id), 'cloud')
  setOverride(t.ctx, t.bot.id, null)
  assert.equal(backendOf(t.ctx, t.bot.id), 'app', 'override removed: back to the default')
})

test('cloud mode runs on the server even with an app connected; app mode refuses without one; auto uses the app', async () => {
  const t = await mk()
  const b = B.browsersOf(t.ctx)
  const fake = (desktop: boolean) => ({ cdp: { send: async () => ({}), close() {} }, close() {}, onExit() {}, ...(desktop ? { desktop: true as const } : {}) })
  const keep = { l: B.launcher.launch, d: B.launcher.launchDesktop }
  const seen: string[] = []
  B.launcher.launch = async () => (seen.push('server'), fake(false))
  B.launcher.launchDesktop = () => (seen.push('app'), fake(true))
  cleanups.push(() => { B.launcher.launch = keep.l; B.launcher.launchDesktop = keep.d; b.closeAll() })
  const d = await t.dial('aaaaaaaa1', 'Mac') as { ws: WebSocket }
  await settle()
  setOverride(t.ctx, t.bot.id, 'cloud')
  assert.equal((await b.get(t.ctx, t.bot.id)).l.desktop, undefined, 'cloud: server Chromium although an app is connected')
  b.close(t.bot.id)
  setOverride(t.ctx, t.bot.id, 'auto')
  assert.equal((await b.get(t.ctx, t.bot.id)).l.desktop, true, 'auto: the app')
  b.close(t.bot.id)
  setOverride(t.ctx, t.bot.id, 'app')
  assert.equal((await b.get(t.ctx, t.bot.id)).l.desktop, true, 'app: the app')
  b.close(t.bot.id)
  d.ws.close()
  await settle(relayOpts.graceMs + 60)
  await assert.rejects(b.get(t.ctx, t.bot.id), /set to browse in the app/, 'app with no app connected says so')
  setOverride(t.ctx, t.bot.id, 'auto')
  assert.equal((await b.get(t.ctx, t.bot.id)).l.desktop, undefined, 'auto with no app: the server')
  assert.deepEqual(seen, ['server', 'app', 'app', 'server'])
})

test('no display: a Linux server launches headless even when the window is set to visible', async () => {
  assert.equal(B.hasDisplay({}, 'linux'), false)
  assert.equal(B.hasDisplay({ DISPLAY: ':0' }, 'linux'), true)
  assert.equal(B.hasDisplay({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux'), true)
  assert.equal(B.hasDisplay({}, 'darwin'), true)
  const t = await mk()
  const b = B.browsersOf(t.ctx)
  const keep = B.launcher.launch
  let visible: boolean | undefined
  B.launcher.launch = async (o) => { visible = o.visible; return { cdp: { send: async () => ({}), close() {} }, close() {}, onExit() {} } }
  const env = { d: process.env.DISPLAY, w: process.env.WAYLAND_DISPLAY }
  delete process.env.DISPLAY; delete process.env.WAYLAND_DISPLAY
  cleanups.push(() => { B.launcher.launch = keep; b.closeAll(); if (env.d) process.env.DISPLAY = env.d; if (env.w) process.env.WAYLAND_DISPLAY = env.w })
  setOverride(t.ctx, t.bot.id, 'cloud')
  await b.get(t.ctx, t.bot.id)
  assert.equal(visible, process.platform === 'linux' ? false : true)
})

test('relay: a new session goes to the computer used most recently, not the last one to connect', async () => {
  const t = await mk()
  const relay = relayOf(t.ctx)
  const mac = await t.dial('macmacmac1', 'Nate’s Mac')
  await settle(20)
  const desk = await t.dial('deskdesk1', 'Desktop PC') // connected last
  await settle(20)
  assert.deepEqual(relay.devices().map((d) => d.name).sort(), ['Desktop PC', 'Nate’s Mac'])
  assert.equal(relay.pick()!.device, 'deskdesk1', 'nothing used yet: the latest connection')
  await settle(20)
  mac.active() // the owner uses the Mac
  await settle(30)
  assert.equal(relay.pick()!.device, 'macmacmac1')
  assert.deepEqual(await relay.call(t.bot.id, 'Target.getTargets'), { who: 'macmacmac1' })
  mac.ws.close(); desk.ws.close()
})

test('relay: a chosen computer wins; a pinned session never moves; the same computer reconnecting replaces its old socket', async () => {
  const t = await mk()
  const relay = relayOf(t.ctx)
  const mac = await t.dial('macmacmac1', 'Mac')
  const desk = await t.dial('deskdesk1', 'PC')
  await settle(30)
  setPreferredDevice(t.ctx, { id: 'deskdesk1', name: 'PC' })
  relay.preferred = () => 'deskdesk1'
  mac.active(); await settle(30)
  assert.equal(relay.pin('bot-one'), 'deskdesk1', 'the choice beats recent use')
  relay.preferred = () => undefined
  mac.active(); await settle(30)
  assert.equal(relay.pin('bot-one'), 'deskdesk1', 'pinned: a later pick never moves a session')
  assert.deepEqual(await relay.call('bot-one', 'Target.getTargets'), { who: 'deskdesk1' })
  assert.equal(relay.pin('bot-two'), 'macmacmac1', 'a new session follows recent use')
  assert.deepEqual(await relay.call('bot-two', 'Target.getTargets'), { who: 'macmacmac1' })
  // the Mac's app restarts: same computer id, the old socket is replaced and the count stays two
  const again = await t.dial('macmacmac1', 'Mac')
  await settle(40)
  assert.equal(relay.devices().length, 2)
  assert.equal(mac.ws.readyState === WebSocket.CLOSED || mac.ws.readyState === WebSocket.CLOSING, true)
  again.ws.close(); desk.ws.close()
})

test('relay: the computer a session runs on drops: the session ends after the grace instead of moving to the other one', async () => {
  const t = await mk()
  const relay = relayOf(t.ctx)
  const mac = await t.dial('macmacmac1', 'Mac')
  await settle(30)
  relay.pin('bot-one')
  let ended = 0
  relay.onExit('bot-one', () => ended++)
  const desk = await t.dial('deskdesk1', 'PC')
  await settle(30)
  mac.ws.close()
  await settle(relayOpts.graceMs + 80)
  assert.equal(ended, 1)
  assert.equal(relay.connected(), true, 'the other computer is still there')
  assert.equal(relay.pin('bot-one'), 'deskdesk1', 'the next session picks again')
  desk.ws.close()
})
