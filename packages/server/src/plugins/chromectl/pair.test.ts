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

test('pair: enables every Bot on first pairing but never undoes a global off', async () => {
  const { ctx, pair } = mk()
  const main = ctx.agents.ensureMain()
  const other = ctx.agents.create({ name: 'Other' })
  ctx.agents.update(main.id, { plugins: (main.plugins ?? []).filter((p) => p !== 'chromectl') })
  ctx.agents.update(other.id, { plugins: (other.plugins ?? []).filter((p) => p !== 'chromectl') })
  ctx.settings.put({ disabledPlugins: ['chromectl'] })
  assert.equal(ctx.plugins.isOff('chromectl'), true)
  await pair()
  assert.equal(ctx.plugins.isOff('chromectl'), true)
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

test('pair: also returns a device token that authenticates /api chat routes as a device; the capture token does not', async () => {
  const { app, pair } = mk()
  const r = (await (await pair()).json()) as { token: string; deviceToken: string }
  const as = (t: string) => ({ authorization: `Bearer ${t}` })
  assert.equal((await app.request('/api/agents', { headers: as(r.deviceToken) })).status, 200)
  assert.equal((await app.request('/api/agents', { headers: as(r.token) })).status, 401)
  assert.deepEqual(((await (await app.request('/api/devices/me', { headers: as(r.deviceToken) })).json()) as { label: string }).label, 'Chrome side panel')
  // devices management stays home-only
  assert.equal((await app.request('/api/devices', { headers: as(r.deviceToken) })).status, 403)
  const list = (await (await app.request('/api/devices', { headers: H })).json()) as { label: string; revocable: boolean }[]
  assert.deepEqual(list.filter((d) => d.label === 'Chrome side panel').map((d) => d.revocable), [true])
})

test('pair: re-pairing replaces the Chrome device row and kills the old device token; Settings revoke works too', async () => {
  const { app, pair } = mk()
  const first = ((await (await pair()).json()) as { deviceToken: string }).deviceToken
  const second = ((await (await pair()).json()) as { deviceToken: string }).deviceToken
  const status = async (t: string) => (await app.request('/api/agents', { headers: { authorization: `Bearer ${t}` } })).status
  assert.equal(await status(first), 401)
  assert.equal(await status(second), 200)
  const list = (await (await app.request('/api/devices', { headers: H })).json()) as { id: string; label: string }[]
  assert.equal(list.filter((d) => d.label === 'Chrome side panel').length, 1)
  await app.request('/api/devices/chrome-extension', { method: 'DELETE', headers: H })
  assert.equal(await status(second), 401)
  const panel = async (): Promise<Response> => app.request('/api/chromectl/pair?panel=1', { method: 'POST', headers: { origin: ORIGIN } }, LOCAL)
  assert.equal((await panel()).status, 403) // the side panel's automatic re-pair must not undo the revoke
  const third = ((await (await pair()).json()) as { deviceToken: string }).deviceToken // an explicit full pair re-enables
  assert.equal(await status(third), 200)
  assert.equal((await panel()).status, 200)
})

test('pair: refused callers get no device token and mint no row; the audit log never holds a token', async () => {
  const { app, ctx, pair } = mk()
  const bad = await pair({ origin: 'https://evil.example' })
  assert.equal(bad.status, 403)
  assert.equal(((await (await app.request('/api/devices', { headers: H })).json()) as unknown[]).length, 0)
  const r = (await (await pair()).json()) as { token: string; deviceToken: string }
  const log = JSON.stringify(ctx.audit.list({ limit: 200 }))
  assert.ok(!log.includes(r.token) && !log.includes(r.deviceToken))
})

test('pair?panel=1: mints only the device; the control token is not rotated and Your Chrome stays as it was', async () => {
  const { app, ctx } = mk()
  const first = (await (await app.request('/api/chromectl/pair', { method: 'POST', headers: { origin: ORIGIN } }, LOCAL)).json()) as { token: string }
  ctx.settings.put({ disabledPlugins: ['chromectl'] })
  const r = await app.request('/api/chromectl/pair?panel=1', { method: 'POST', headers: { origin: ORIGIN } }, LOCAL)
  const body = (await r.json()) as { token?: string; deviceToken: string }
  assert.equal(body.token, undefined)
  assert.equal(verifyCaptureToken(ctx, first.token), true)
  assert.equal(ctx.plugins.isOff('chromectl'), true)
  assert.equal((await app.request('/api/agents', { headers: { authorization: `Bearer ${body.deviceToken}` } })).status, 200)
  assert.equal((await app.request('/api/chromectl/pair?panel=1', { method: 'POST', headers: {} }, LOCAL)).status, 403)
})

test('pair: two Chrome profiles (device ids) coexist; same id re-pair replaces only its own; bad id refused', async () => {
  const { app, ctx } = mk()
  const pairAs = (id: string) => app.request(`/api/chromectl/pair?device=${id}`, { method: 'POST', headers: { origin: ORIGIN } }, LOCAL)
  const A = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
  const B = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
  const a1 = (await (await pairAs(A)).json()) as { token: string; deviceToken: string }
  const b1 = (await (await pairAs(B)).json()) as { token: string; deviceToken: string }
  assert.equal(verifyCaptureToken(ctx, a1.token), true)
  assert.equal(verifyCaptureToken(ctx, b1.token), true)
  for (const t of [a1.deviceToken, b1.deviceToken]) assert.equal((await app.request('/api/agents', { headers: { authorization: `Bearer ${t}` } })).status, 200)
  const a2 = (await (await pairAs(A)).json()) as { token: string; deviceToken: string }
  assert.equal(verifyCaptureToken(ctx, a1.token), false)
  assert.equal(verifyCaptureToken(ctx, a2.token), true)
  assert.equal(verifyCaptureToken(ctx, b1.token), true)
  assert.equal((await app.request('/api/agents', { headers: { authorization: `Bearer ${b1.deviceToken}` } })).status, 200)
  assert.equal((await pairAs('../x')).status, 400)
})

test('pair: re-pairing does not give Your Chrome back to a Bot that removed it', async () => {
  const { ctx, pair } = mk()
  const bot = ctx.agents.create({ name: 'Opted out' })
  await pair() // first pairing enables for all
  assert.ok(ctx.plugins.idsFor(ctx.agents.get(bot.id)!).includes('chromectl'))
  ctx.agents.update(bot.id, { plugins: ['core'] })
  await pair()
  assert.ok(!ctx.agents.get(bot.id)!.plugins!.includes('chromectl'))
})
