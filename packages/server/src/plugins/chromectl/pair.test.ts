import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { verifyCaptureToken } from '../capture/index.js'
import { Broker, brokerFor, type Sock } from './broker.js'
import chromectl from './index.js'
import { EXTENSION_IDS } from './pair.js'

const H = { authorization: 'Bearer tok' }
const ORIGIN = `chrome-extension://${EXTENSION_IDS[0]}`
const LOCAL = { incoming: { socket: { remoteAddress: '127.0.0.1' } } }
const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const c of cleanups.splice(0)) await c() })

function mk() {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const app = createApp(m.ctx, 'tok')
  const pair = (headers: Record<string, string> = { origin: ORIGIN }, env: unknown = LOCAL) => app.request('/api/chromectl/pair', { method: 'POST', headers }, env)
  return { ...m, app, pair }
}
const tokenOf = async (r: Response) => ((await r.json()) as { token: string }).token

test('pair: loopback + the extension origin gets a token that works for capture and the socket hello', async () => {
  const { ctx, pair } = mk()
  const r = await pair()
  assert.equal(r.status, 200)
  const token = await tokenOf(r)
  assert.equal(verifyCaptureToken(ctx, token), true)
  const handlers: Record<string, (m: string) => void> = {}
  const ws: Sock = { send() {}, close() {}, on: (e, cb) => void (handlers[e] = cb) }
  const broker = new Broker(ctx)
  broker.attach(ws)
  handlers.message(JSON.stringify({ type: 'hello', token }))
  assert.equal(broker.connected, true)
})

test('pair: refuses wrong, missing and web origins, forwarded requests and non-loopback peers', async () => {
  const { ctx, pair } = mk()
  for (const headers of <Record<string, string>[]>[{ origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }, {}, { origin: 'https://evil.example' }, { origin: 'http://localhost:4000' }, { origin: ORIGIN + 'x' }, { origin: ORIGIN, 'x-forwarded-for': '1.2.3.4' }, { origin: ORIGIN, 'tailscale-user-login': 'a@b' }]) {
    assert.equal((await pair(headers)).status, 403, JSON.stringify(headers))
  }
  assert.equal((await pair({ origin: ORIGIN }, { incoming: { socket: { remoteAddress: '100.64.0.2' } } })).status, 403)
  assert.equal((await pair({ origin: ORIGIN }, {})).status, 403)
  assert.equal(verifyCaptureToken(ctx, 'x'), false)
})

test('pair: BOATHOUSE_EXTENSION_IDS adds Web Store IDs', async () => {
  const { pair } = mk()
  process.env.BOATHOUSE_EXTENSION_IDS = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb, cccccccccccccccccccccccccccccccc'
  try { assert.equal((await pair({ origin: 'chrome-extension://cccccccccccccccccccccccccccccccc' })).status, 200) } finally { delete process.env.BOATHOUSE_EXTENSION_IDS }
})

test('pair: capture token (Mac Quick Actions) survives pairing; re-pair replaces only the extension token; revoke clears both', async () => {
  const { app, ctx, pair } = mk()
  const mac = await tokenOf(await app.request('/api/capture/token', { method: 'POST', headers: H }))
  const first = await tokenOf(await pair())
  assert.equal(verifyCaptureToken(ctx, mac), true)
  const second = await tokenOf(await pair())
  assert.equal(verifyCaptureToken(ctx, first), false)
  assert.equal(verifyCaptureToken(ctx, second), true)
  assert.equal(verifyCaptureToken(ctx, mac), true)
  await app.request('/api/capture/token', { method: 'DELETE', headers: H })
  assert.equal(verifyCaptureToken(ctx, mac) || verifyCaptureToken(ctx, second), false)
})

test('pair: turns Your Chrome on globally and for every Bot', async () => {
  const { ctx, pair } = mk()
  const main = ctx.agents.ensureMain()
  const other = ctx.agents.create({ name: 'Other' })
  ctx.agents.update(main.id, { plugins: (main.plugins ?? []).filter((p) => p !== 'chromectl') })
  ctx.agents.update(other.id, { plugins: (other.plugins ?? []).filter((p) => p !== 'chromectl') })
  ctx.settings.put({ disabledPlugins: ['chromectl'] })
  assert.equal(ctx.plugins.isOff('chromectl'), true)
  await pair()
  assert.equal(ctx.plugins.isOff('chromectl'), false)
  assert.ok(ctx.plugins.idsFor(ctx.agents.get(main.id)!).includes('chromectl'))
  assert.ok(ctx.plugins.idsFor(ctx.agents.get(other.id)!).includes('chromectl'))
})

test('status: exposes extensionPaired and active (a command in the last 15 s)', async () => {
  const { app, ctx, pair } = mk()
  const status = async () => (await (await app.request('/api/chromectl/status', { headers: H })).json()) as any
  assert.equal((await status()).extensionPaired, false)
  const token = await tokenOf(await pair())
  assert.equal((await status()).extensionPaired, true)
  assert.equal((await status()).active, false)
  const handlers: Record<string, (m: string) => void> = {}
  const broker = brokerFor(ctx)
  broker.attach({ send() {}, close() {}, on: (e, cb) => void (handlers[e] = cb) })
  handlers.message(JSON.stringify({ type: 'hello', token }))
  assert.equal((await status()).connected, true)
  assert.equal((await status()).active, false)
  void broker.send('tabs_list').catch(() => {})
  assert.equal((await status()).active, true)
  broker.lastCommandAt = Date.now() - 16_000
  assert.equal((await status()).active, false)
})

test('default on: a new Bot has chromectl; migrate gives existing Bots the plugin once; a later removal sticks', () => {
  const { ctx } = mk()
  assert.ok(ctx.plugins.idsFor(ctx.agents.create({ name: 'New' })).includes('chromectl'))
  const old = ctx.agents.create({ name: 'Old' })
  ctx.agents.update(old.id, { plugins: ['core', 'memory'] })
  chromectl.migrate!(ctx)
  assert.ok(ctx.agents.get(old.id)!.plugins!.includes('chromectl'))
  ctx.agents.update(old.id, { plugins: ['core'] })
  chromectl.migrate!(ctx)
  assert.ok(!ctx.agents.get(old.id)!.plugins!.includes('chromectl'))
})
