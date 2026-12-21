import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { actAs, currentVia } from '../../actor.js'
import { WebSocket } from 'ws'
import { termRegister } from '../claude-code/term.js'
import { upgradeListener } from '../../upgrade.js'
import { Pairing } from './pairing.js'
import { log } from '../../log.js'
import { attachBind, listenExtra } from '../../bind.js'
import { trackSession } from '../../auth.js'

const TS = { 'tailscale-user-login': 'me@x.com' } // makes a loopback test request look like a tailnet peer (not loopback)
const NOT_LOOPBACK = { 'x-forwarded-for': '100.64.0.9' }

/** A real server so the loopback check sees a socket; `mint` starts a code with a body, `redeem` completes it. */
async function rig() {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const app = createApp(ctx, token)
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const mint = async (body: Record<string, unknown> = {}) => (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net', ...body }) })).json()) as { code: string; grant: string; secrets: boolean }
  const redeem = (code: string, extra: Record<string, unknown> = {}, id = 'm-mac') =>
    fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', ...TS }, body: JSON.stringify({ code, label: 'Mac', platform: 'darwin', machineId: id, ...extra }) })
  const pairAs = async (body: Record<string, unknown> = {}, id = 'm-mac') => {
    const { code } = await mint(body)
    const r = await redeem(code, {}, id)
    assert.equal(r.status, 200)
    const j = (await r.json()) as { deviceId: string; deviceToken: string; grant: string; secrets: boolean }
    return { ...j, h: { authorization: `Bearer ${j.deviceToken}`, 'content-type': 'application/json' } }
  }
  /** A device paired with an owner code minted by another owner-grant device's token. */
  const pairAs2 = async (minter: Record<string, string>, id: string) => {
    const m = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: minter, body: JSON.stringify({ phone: true, url: 'http://home.ts.net', grant: 'owner' }) })).json()) as { code: string }
    const r = await redeem(m.code, {}, id)
    assert.equal(r.status, 200)
    const j = (await r.json()) as { deviceId: string; deviceToken: string }
    return { ...j, h: { authorization: `Bearer ${j.deviceToken}`, 'content-type': 'application/json' } }
  }
  const call = (path: string, h: Record<string, string>, init: RequestInit = {}) => fetch(base + path, { ...init, headers: { ...h, ...(init.headers as object) } })
  const close = () => { server.close(); (server as unknown as Server).closeAllConnections(); cleanup() }
  /** The same app with a chosen socket address, for peers a loopback test server cannot be (a LAN host, a tailnet peer). */
  const fromPeer = (addr: string, path: string, init: { headers?: Record<string, string>; body?: unknown } = {}) =>
    app.fetch(new Request('http://x' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...init.headers }, body: JSON.stringify(init.body) }), { incoming: { socket: { remoteAddress: addr } } })
  return { ctx, base, owner, mint, redeem, pairAs, pairAs2, call, fromPeer, close, server }
}

// An owner-only route (ownerOnly middleware) and an ownerOrPhone route (404 past the guard, 403 at it).
const OWNER_ONLY = '/api/bind'
const OR_PHONE = '/api/claude-code/sessions/nope/attachments'

test('grants: a code minted without a grant behaves as before; the token is refused on owner-only routes', async () => {
  const r = await rig()
  try {
    const m = await r.mint()
    assert.deepEqual([m.grant, m.secrets], ['device', false])
    const d = await r.pairAs()
    assert.deepEqual([d.grant, d.secrets], ['device', false])
    assert.equal((await r.call(OWNER_ONLY, d.h)).status, 403)
    assert.equal((await r.call(OR_PHONE, d.h, { method: 'POST', body: 'x' })).status, 403)
    assert.equal((await r.call('/api/agents', d.h)).status, 200)
    assert.equal(r.ctx.bridge.secretsOn('m-mac'), false)
    assert.equal(((await (await r.call('/api/devices', r.owner)).json()) as any[]).find((x) => x.id === 'm-mac').grant, 'device')
  } finally { r.close() }
})

test('grants: an owner-grant code yields a token that passes owner-only and ownerOrPhone routes', async () => {
  const r = await rig()
  try {
    const m = await r.mint({ grant: 'owner' })
    assert.equal(m.grant, 'owner')
    const j = (await (await r.redeem(m.code)).json()) as { deviceToken: string; grant: string; secrets: boolean }
    assert.deepEqual([j.grant, j.secrets], ['owner', false])
    const h = { authorization: `Bearer ${j.deviceToken}`, 'content-type': 'application/json' }
    assert.equal((await r.call(OWNER_ONLY, h)).status, 200)
    assert.equal((await r.call(OR_PHONE, h, { method: 'POST', body: 'x' })).status, 404) // past the guard
    assert.equal(((await (await r.call('/api/devices/me', h)).json()) as { grant: string }).grant, 'owner')
    assert.equal(((await (await r.call('/api/devices', r.owner)).json()) as any[]).find((x) => x.id === 'm-mac').grant, 'owner')
    // a later default-grant code does not widen or narrow this device
    assert.equal((await r.mint()).grant, 'device')
  } finally { r.close() }
})

test('grants: /pair/complete ignores any grant or secrets the client sends', async () => {
  const r = await rig()
  try {
    const { code } = await r.mint() // device grant, no secrets
    const res = await r.redeem(code, { grant: 'owner', secrets: true, canUseSaved: true, owner: true })
    const j = (await res.json()) as { deviceToken: string; grant: string; secrets: boolean }
    assert.deepEqual([res.status, j.grant, j.secrets], [200, 'device', false])
    const h = { authorization: `Bearer ${j.deviceToken}` }
    assert.equal((await r.call(OWNER_ONLY, h)).status, 403)
    assert.equal(r.ctx.bridge.secretsOn('m-mac'), false)
    assert.equal(r.ctx.store<{ grant?: string }>('devices').get('m-mac')?.grant, undefined)
  } finally { r.close() }
})

test('grants: after revoke or expiry the owner-grant token is refused everywhere', async () => {
  const r = await rig()
  try {
    const a = await r.pairAs({ grant: 'owner' }, 'm-a')
    assert.equal((await r.call(OWNER_ONLY, a.h)).status, 200)
    assert.equal((await r.call('/api/devices/m-a', r.owner, { method: 'DELETE' })).status, 200)
    for (const p of [OWNER_ONLY, '/api/agents', '/api/devices/me', '/api/devices']) assert.equal((await r.call(p, a.h)).status, 401, p)

    const b = await r.pairAs({ grant: 'owner' }, 'm-b')
    const row = r.ctx.store<any>('devices').get('m-b')
    r.ctx.store<any>('devices').put({ ...row, expiresAt: Date.now() - 1 })
    for (const p of [OWNER_ONLY, '/api/agents', '/api/devices/me']) assert.equal((await r.call(p, b.h)).status, 401, p)

    // forgetting itself ends it too
    const c = await r.pairAs({ grant: 'owner' }, 'm-c')
    assert.equal((await r.call('/api/devices/me', c.h, { method: 'DELETE' })).status, 200)
    assert.equal((await r.call(OWNER_ONLY, c.h)).status, 401)
  } finally { r.close() }
})

test('grants: an owner-grant device still refreshes its token and keeps the grant', async () => {
  const r = await rig()
  try {
    const a = await r.pairAs({ grant: 'owner' })
    const res = await r.call('/api/devices/me/refresh', a.h, { method: 'POST' })
    assert.equal(res.status, 200)
    const { deviceToken } = (await res.json()) as { deviceToken: string }
    assert.notEqual(deviceToken, a.deviceToken)
    assert.equal((await r.call(OWNER_ONLY, { authorization: `Bearer ${deviceToken}` })).status, 200)
  } finally { r.close() }
})

test('grants: loopback-only routes stay loopback-only for an owner-grant device; the owner token directly still passes', async () => {
  const r = await rig()
  try {
    const a = await r.pairAs({ grant: 'owner' })
    const enroll = (h: Record<string, string>) => r.call('/api/vault/touchid/enroll', h, { method: 'POST', body: JSON.stringify({ key: 'x' }) })
    assert.equal((await enroll({ ...a.h, ...NOT_LOOPBACK })).status, 403)
    assert.equal((await enroll({ ...r.owner, ...NOT_LOOPBACK })).status, 403) // same connection rule as the owner token itself
    assert.notEqual((await enroll(r.owner)).status, 403) // direct loopback passes the connection check
  } finally { r.close() }
})

test('grants: a machine credential minted by an owner-grant device is not home, even over loopback', async () => {
  const r = await rig()
  try {
    const a = await r.pairAs({ grant: 'owner' }, 'via-tailnet')
    const b = await r.pairAs({ grant: 'owner' }, 'via-loopback')
    const mintCred = (h: Record<string, string>, id: string) => r.call('/api/uc/credential', h, { method: 'POST', body: JSON.stringify({ machineId: id, label: id }) })
    const credHome = (id: string) => r.ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'linux' }).home === true
    assert.equal((await mintCred({ ...a.h, ...TS }, 'via-tailnet')).status, 200)
    assert.equal((await mintCred(b.h, 'via-loopback')).status, 200) // the device token over a loopback connection
    assert.equal((await mintCred(r.owner, 'owner-direct')).status, 200)
    assert.equal(credHome('via-tailnet'), false)
    assert.equal(credHome('via-loopback'), false)
    assert.equal(credHome('owner-direct'), true) // the owner token over loopback is still how home is made
    // an owner-grant device mints only for its own machine id, the same rule a limited device has; the real owner may name any
    assert.equal((await mintCred(a.h, 'someone-else')).status, 403)
    assert.equal((await mintCred(a.h, 'via-tailnet')).status, 200)
    const lim = await r.pairAs({}, 'm-lim')
    assert.equal((await mintCred(lim.h, 'someone-else')).status, 403)
  } finally { r.close() }
})

test('grants: secrets at minting turn the machine flag on at redeem; without it it stays off; ios gets none', async () => {
  const r = await rig()
  try {
    const off = await r.pairAs({ grant: 'owner' }, 'm-off')
    assert.deepEqual([off.secrets, r.ctx.bridge.secretsOn('m-off')], [false, false])
    const on = await r.pairAs({ secrets: true }, 'm-on') // secrets without an owner grant is allowed: the two are separate
    assert.deepEqual([on.grant, on.secrets, r.ctx.bridge.secretsOn('m-on')], ['device', true, true])
    assert.equal(((await (await r.call('/api/devices', r.owner)).json()) as any[]).find((x) => x.id === 'm-on').secrets, true)
    // no machine id: nothing to attach the flag to
    const { code } = await r.mint({ secrets: true })
    const anon = await fetch(r.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', ...TS }, body: JSON.stringify({ code, label: 'Mac', platform: 'darwin' }) })
    assert.equal(((await anon.json()) as { secrets: boolean }).secrets, false)
    // a phone never receives secrets
    const ph = await r.mint({ secrets: true })
    const pj = (await (await fetch(r.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', ...TS }, body: JSON.stringify({ code: ph.code, label: 'P', platform: 'ios', machineId: 'p-1' }) })).json()) as { secrets: boolean }
    assert.deepEqual([pj.secrets, r.ctx.bridge.secretsOn('p-1')], [false, false])
    // a refused re-pair (already paired) must not flip the flag
    const again = await r.mint({ secrets: true })
    assert.equal((await r.redeem(again.code, {}, 'm-off')).status, 409)
    assert.equal(r.ctx.bridge.secretsOn('m-off'), false)
  } finally { r.close() }
})

test('grants: a code is single use, wrong tries and the rate limit still hold with the new fields', async () => {
  let t = 1000
  const p = new Pairing(() => t)
  let { code } = p.start('http://x', 'owner', true)
  assert.deepEqual(p.minted(), { grant: 'owner', secrets: true })
  assert.equal(p.complete(code), 'ok')
  assert.equal(p.complete(code), 'wrong')
  assert.equal(p.minted(), undefined)
  ;({ code } = p.start('http://x', 'owner', true))
  const bad = code === '000000' ? '111111' : '000000'
  for (let i = 0; i < 3; i++) assert.equal(p.complete(bad), 'wrong')
  assert.equal(p.complete(code), 'wrong') // that source is locked out, even with the right code
  assert.equal(p.complete(code, '2.2.2.2'), 'ok') // the code survives for others
  // a newer code replaces the old one, grant included
  p.start('http://x', 'owner', true)
  assert.deepEqual(p.start('http://x').grant, 'device')
  assert.deepEqual(p.minted(), { grant: 'device', secrets: false })
  for (let i = 0; i < 10; i++) assert.ok(p.allow('1.1.1.1'))
  assert.equal(p.allow('1.1.1.1'), false)

  // over HTTP: an owner code redeems once, then the same code is refused
  const r = await rig()
  try {
    const m = await r.mint({ grant: 'owner' })
    assert.equal((await r.redeem(m.code)).status, 200)
    assert.equal((await r.redeem(m.code, {}, 'm-two')).status, 400)
    // an invalid grant is rejected at minting, not coerced
    const bad = await fetch(r.base + '/api/devices/pair/start', { method: 'POST', headers: r.owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net', grant: 'root' }) })
    assert.equal(bad.status, 400)
    // a device cannot mint codes for itself (pair/start is owner-gated for limited devices)
    const lim = await r.pairAs({}, 'm-lim')
    assert.equal((await r.call('/api/devices/pair/start', lim.h, { method: 'POST', body: JSON.stringify({ phone: true, url: 'http://x.io', grant: 'owner' }) })).status, 403)
  } finally { r.close() }
})

test('grants: audit records minting, owner pairing and secrets, and acts through an owner-grant device carry its device id', async () => {
  const r = await rig()
  try {
    const a = await r.pairAs({ grant: 'owner', secrets: true }, 'm-aud')
    const rows = (kind: string) => r.ctx.audit.list({ kinds: [kind] })
    assert.deepEqual(rows('pair_code_minted')[0]!.data, { grant: 'owner', canUseSaved: true, expiresAt: (rows('pair_code_minted')[0]!.data as any).expiresAt })
    const paired = rows('device_paired')[0]!.data
    assert.deepEqual([paired.grant, paired.canUseSaved, paired.deviceId], ['owner', true, 'm-aud'])
    assert.equal(rows('device_owner_granted')[0]!.data.deviceId, 'm-aud')
    assert.deepEqual([rows('machine_secrets')[0]!.data.machineId, rows('machine_secrets')[0]!.data.on], ['m-aud', true])
    // acting through the device stamps its id; the owner token directly does not
    assert.equal((await r.call('/api/uc/credential', a.h, { method: 'POST', body: JSON.stringify({ machineId: 'm-aud', label: 'x' }) })).status, 200)
    assert.equal((await r.call('/api/devices/m-other/secrets', a.h, { method: 'PUT', body: JSON.stringify({ on: true }) })).status, 404) // exists-check; audit below uses a real one
    r.ctx.bridge.hello('m-real', { label: 'real', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'linux' }, false)
    assert.equal((await r.call('/api/devices/m-real/secrets', a.h, { method: 'PUT', body: JSON.stringify({ on: true }) })).status, 200)
    assert.equal(rows('machine_secrets')[0]!.data.viaDevice, 'm-aud')
    assert.equal((await r.call('/api/devices/m-real/secrets', r.owner, { method: 'PUT', body: JSON.stringify({ on: false }) })).status, 200)
    assert.equal(rows('machine_secrets')[0]!.data.viaDevice, undefined)
    // revoking through the device names it both ways
    assert.equal((await r.call('/api/devices/m-aud', a.h, { method: 'DELETE' })).status, 200)
    const rev = rows('device_revoked')[0]!.data
    assert.deepEqual([rev.by, rev.viaDevice], ['m-aud', 'm-aud'])
    // neither the token nor the code is in the log
    const dump = JSON.stringify(r.ctx.db.prepare('SELECT data FROM audit').all())
    assert.ok(!dump.includes(a.deviceToken))
  } finally { r.close() }
})

test('grants: an owner-grant device\'s open stream ends on revoke', async () => {
  const r = await rig()
  try {
    const a = await r.pairAs({ grant: 'owner' })
    const ctl = new AbortController()
    const res = await fetch(r.base + '/events', { headers: a.h, signal: ctl.signal })
    assert.equal(res.status, 200)
    const reader = res.body!.getReader()
    await new Promise((x) => setTimeout(x, 50)) // let the handler register its session
    await r.call('/api/devices/m-mac', r.owner, { method: 'DELETE' })
    const done = await Promise.race([
      (async () => { for (;;) { const { done } = await reader.read(); if (done) return true } })().catch(() => true),
      new Promise((x) => setTimeout(() => x(false), 2000)),
    ])
    ctl.abort()
    assert.equal(done, true)
  } finally { r.close() }
})

test('A: an owner-grant device may mint a device or owner code but never a secrets code; a limited device mints nothing', async () => {
  const r = await rig()
  try {
    const a = await r.pairAs({ grant: 'owner' }, 'm-a')
    const start = (h: Record<string, string>, body: Record<string, unknown>) => r.call('/api/devices/pair/start', h, { method: 'POST', body: JSON.stringify({ phone: true, url: 'http://home.ts.net', ...body }) })
    assert.equal((await start(a.h, { secrets: true })).status, 403)
    assert.equal((await start(a.h, { grant: 'owner', secrets: true })).status, 403)
    assert.equal((await start(a.h, {})).status, 200) // a plain device code
    assert.equal((await start(a.h, { grant: 'owner' })).status, 200) // allowed, with cascade revoke
    assert.equal((await start(r.owner, { grant: 'owner', secrets: true })).status, 200)
    const lim = await r.pairAs({}, 'm-lim')
    assert.equal((await start(lim.h, { grant: 'owner' })).status, 403)
    assert.equal((await start(lim.h, {})).status, 403)
  } finally { r.close() }
})

test('A2: a code minted by an owner-grant device records the parent, audits the minter, and revoking the parent revokes children and grandchildren', async () => {
  const r = await rig()
  try {
    const a = await r.pairAs({ grant: 'owner' }, 'm-a') // minted with the real owner token: no parent
    const b = await r.pairAs2(a.h, 'm-b') // minted by a
    const c = await r.pairAs2(b.h, 'm-c') // minted by b
    const sib = await r.pairAs({ grant: 'owner' }, 'm-sib') // unrelated
    const list = async () => (await (await r.call('/api/devices', r.owner)).json()) as Array<{ id: string; parentDeviceId?: string; addedBy?: string }>
    const by = (id: string) => (list().then((l) => l.find((d) => d.id === id)))
    assert.equal((await by('m-a'))!.parentDeviceId, undefined)
    assert.deepEqual([(await by('m-b'))!.parentDeviceId, (await by('m-b'))!.addedBy], ['m-a', 'Mac'])
    assert.equal((await by('m-c'))!.parentDeviceId, 'm-b')
    const minted = r.ctx.audit.list({ kinds: ['pair_code_minted'] })
    assert.equal(minted.filter((e) => e.data.viaDevice === 'm-a').length, 1)
    assert.equal(minted.filter((e) => e.data.viaDevice === 'm-b').length, 1)
    assert.equal(r.ctx.audit.list({ kinds: ['device_paired'] }).find((e) => e.data.deviceId === 'm-b')!.data.parentDeviceId, 'm-a')
    assert.equal((await r.call('/api/devices/m-a', r.owner, { method: 'DELETE' })).status, 200)
    for (const t of [a, b, c]) assert.equal((await r.call('/api/devices/me', t.h)).status, 401)
    assert.equal((await r.call('/api/devices/me', sib.h)).status, 200)
    const rev = r.ctx.audit.list({ kinds: ['device_revoked'] })
    assert.deepEqual(rev.filter((e) => e.data.cascadeFrom === 'm-a').map((e) => e.data.deviceId).sort(), ['m-b', 'm-c'])
    // a child forgetting itself takes its own children, not its parent
    const d = await r.pairAs({ grant: 'owner' }, 'm-d'), e = await r.pairAs2(d.h, 'm-e'), f = await r.pairAs2(e.h, 'm-f')
    assert.equal((await r.call('/api/devices/me', e.h, { method: 'DELETE' })).status, 200)
    assert.equal((await r.call('/api/devices/me', f.h)).status, 401)
    assert.equal((await r.call('/api/devices/me', d.h)).status, 200)
  } finally { r.close() }
})

test('B: an owner-grant device cannot re-mint the home machine credential; minting non-home clears a stale home flag', async () => {
  const r = await rig()
  try {
    const caps = { shell: true, read: true, ls: true, upload: true, download: true } as const
    r.ctx.bridge.mintCredential('home-m', 'Home', true)
    r.ctx.bridge.hello('home-m', { label: 'Home', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: caps, platform: 'darwin' })
    const a = await r.pairAs({ grant: 'owner' }, 'm-a')
    const res = await r.call('/api/uc/credential', a.h, { method: 'POST', body: JSON.stringify({ machineId: 'home-m', label: 'x' }) })
    assert.equal(res.status, 403)
    assert.equal(r.ctx.bridge.machines.get('home-m')?.home, true) // untouched
    // bridge level: a non-home mint drops `home` on the stored machine row at once, not at the next hello
    r.ctx.bridge.mintCredential('home-m', 'Re-minted', false)
    assert.equal(r.ctx.bridge.machines.get('home-m')?.home, undefined)
    assert.equal(r.ctx.bridge.canReceiveSecrets(r.ctx.bridge.machines.get('home-m')!), false)
  } finally { r.close() }
})

test('E: Touch ID enrolment needs the real owner token directly on loopback; a device or an owner-grant device is refused', async () => {
  const r = await rig()
  try {
    const key = Buffer.alloc(32, 7).toString('base64')
    const enroll = (h: Record<string, string>) => r.call('/api/vault/touchid/enroll', h, { method: 'POST', body: JSON.stringify({ key }) })
    const a = await r.pairAs({ grant: 'owner' }, 'm-a')
    const lim = await r.pairAs({}, 'm-lim')
    assert.equal((await enroll(a.h)).status, 403) // over direct loopback, but only a device
    assert.equal((await enroll(lim.h)).status, 403)
    assert.equal(r.ctx.store<any>('vault_meta').get('touchid'), undefined)
    assert.equal((await enroll(r.owner)).status, 200)
    assert.ok(r.ctx.store<any>('vault_meta').get('touchid'))
  } finally { r.close() }
})

test('D: tailscale-user-login is read only from a loopback socket; a tailnet peer cannot forge it and a LAN peer is refused with or without it', async () => {
  const r = await rig()
  try {
    const body = (code: string, id: string) => ({ code, label: 'Mac', platform: 'darwin', machineId: id })
    const paired = (id: string) => r.ctx.store<{ pairedVia?: string }>('devices').get(id)
    // a tailnet peer (socket 100.64.x) may try a code, but its header is ignored: no pairedVia, no login in the audit row
    let res = await r.fromPeer('100.64.0.9', '/pair/complete', { headers: TS, body: body((await r.mint()).code, 'm-ts') })
    assert.equal(res.status, 200)
    assert.equal(paired('m-ts')!.pairedVia, undefined)
    assert.equal(r.ctx.audit.list({ kinds: ['device_paired'] })[0]!.data.tailscaleLogin, undefined)
    // tailscaled's own proxy (loopback socket) vouches for the header: it is stored
    res = await r.fromPeer('127.0.0.1', '/pair/complete', { headers: { ...TS, 'x-forwarded-for': '100.64.0.9' }, body: body((await r.mint()).code, 'm-px') })
    assert.equal(res.status, 200)
    assert.equal(paired('m-px')!.pairedVia, 'me@x.com')
    // neither loopback nor tailnet: 403 whatever it sends, and the code is not spent
    const { code } = await r.mint()
    for (const h of [{}, TS]) assert.equal((await r.fromPeer('192.168.1.5', '/pair/complete', { headers: h, body: body(code, 'm-lan') })).status, 403)
    assert.equal((await r.fromPeer('203.0.113.7', '/pair/complete', { headers: TS, body: body(code, 'm-lan') })).status, 403)
    assert.equal((await r.redeem(code, {}, 'm-lan')).status, 200)
  } finally { r.close() }
})

test('pairing over HTTP: three wrong guesses burn the code, the 11th attempt in a minute is a 429, an expired code says so', async () => {
  const r = await rig()
  try {
    const m = await r.mint()
    const bad = m.code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 3; i++) assert.equal((await r.redeem(bad)).status, 400)
    const burned = await r.redeem(m.code)
    assert.deepEqual([burned.status, ((await burned.json()) as { reason: string }).reason], [400, 'wrong']) // the right code is gone too

    const rl = await rig() // fresh limiter
    try {
      const statuses: number[] = []
      for (let i = 0; i < 11; i++) statuses.push((await rl.redeem('999999')).status)
      assert.deepEqual([statuses.slice(0, 10).every((s) => s === 400), statuses[10]], [true, 429])
    } finally { rl.close() }

    const ex = await rig()
    const now = Date.now
    try {
      const { code } = await ex.mint()
      Date.now = () => now() + 6 * 60_000
      const res = await ex.redeem(code)
      assert.deepEqual([res.status, ((await res.json()) as { reason: string }).reason], [400, 'expired'])
    } finally { Date.now = now; ex.close() }
  } finally { r.close() }
})

test('C: re-pairing an expired machine resets its secrets flag to what the new code carries; a credential-only machine id is refused', async () => {
  const r = await rig()
  try {
    const caps = { shell: true, read: true, ls: true, upload: true, download: true } as const
    const hello = (id: string) => r.ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: caps, platform: 'linux' })
    // (1) flag on, token expires, re-paired with a no-secrets code: off everywhere
    await r.pairAs({ secrets: true }, 'm-x')
    hello('m-x')
    assert.equal(r.ctx.bridge.canReceiveSecrets(r.ctx.bridge.machines.get('m-x')!), true)
    r.ctx.store<any>('devices').put({ ...r.ctx.store<any>('devices').get('m-x'), expiresAt: Date.now() - 1 })
    const again = await r.pairAs({}, 'm-x')
    assert.equal(again.secrets, false)
    assert.equal(r.ctx.bridge.secretsOn('m-x'), false)
    assert.equal(r.ctx.bridge.canReceiveSecrets(r.ctx.bridge.machines.get('m-x')!), false)
    assert.equal(r.ctx.audit.list({ kinds: ['device_paired'] })[0]!.data.canUseSaved, false)
    // ...and with a secrets code it is on again
    r.ctx.store<any>('devices').put({ ...r.ctx.store<any>('devices').get('m-x'), expiresAt: Date.now() - 1 })
    assert.equal((await r.pairAs({ secrets: true }, 'm-x')).secrets, true)
    assert.equal(r.ctx.bridge.secretsOn('m-x'), true)
    // an old daemon credential does not survive a re-pair
    const cred = r.ctx.bridge.mintCredential('m-x', 'x')
    r.ctx.store<any>('devices').put({ ...r.ctx.store<any>('devices').get('m-x'), expiresAt: Date.now() - 1 })
    await r.pairAs({}, 'm-x')
    assert.equal(r.ctx.bridge.verify(cred, 'm-x'), false)

    // (2) a machine that only has a credential (a legacy Remote laptop, or one minted but not yet hello'd) cannot be claimed with a secrets code
    r.ctx.bridge.mintCredential('m-legacy', 'Legacy')
    hello('m-hello-only')
    for (const id of ['m-legacy', 'm-hello-only']) {
      const { code } = await r.mint({ secrets: true })
      assert.equal((await r.redeem(code, {}, id)).status, 409, id)
      assert.equal(r.ctx.bridge.secretsOn(id), false, id)
      assert.equal(r.ctx.store<any>('devices').get(id), undefined, id)
    }
  } finally { r.close() }
})

test('G: the device stamp is its own key, so callers that pass their own `via` still get it; concurrent requests never see each other\'s actor', async () => {
  const r = await rig()
  try {
    const A = { kind: 'owner', via: 'dev-a' } as const, B = { kind: 'owner', via: 'dev-b' } as const
    // a caller's own `via` (a label like 'tab' or 'draft') neither suppresses nor spoofs the stamp
    actAs(A, () => r.ctx.audit.log('t_own_via', undefined, { via: 'tab', viaDevice: 'forged' }))
    const row = r.ctx.audit.list({ kinds: ['t_own_via'] })[0]!.data
    assert.deepEqual([row.via, row.viaDevice], ['tab', 'dev-a'])
    // concurrent scopes: each sees only its own, and a plain owner sees none
    const seen = await Promise.all([A, B, { kind: 'owner' } as const, A].map((p, i) => actAs(p, async () => { await new Promise((x) => setTimeout(x, 20 - i * 5)); const v = currentVia(); await new Promise((x) => setImmediate(x)); return [v, currentVia()] })))
    assert.deepEqual(seen, [['dev-a', 'dev-a'], ['dev-b', 'dev-b'], [undefined, undefined], ['dev-a', 'dev-a']])
    assert.equal(currentVia(), undefined) // nothing leaks out of the scope

    // over HTTP: two owner-grant devices hit the same route at once; each audit row names its own device
    const a = await r.pairAs({ grant: 'owner' }, 'm-a'), b = await r.pairAs({ grant: 'owner' }, 'm-b')
    for (const id of ['m-1', 'm-2']) r.ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'linux' }, false)
    const put = (h: Record<string, string>, id: string) => r.call(`/api/devices/${id}/secrets`, h, { method: 'PUT', body: JSON.stringify({ on: true }) })
    const done = await Promise.all([put(a.h, 'm-1'), put(b.h, 'm-2'), put(a.h, 'm-1'), put(b.h, 'm-2')])
    assert.deepEqual(done.map((x) => x.status), [200, 200, 200, 200])
    const by = Object.fromEntries(r.ctx.audit.list({ kinds: ['machine_secrets'] }).filter((e) => e.data.machineId === 'm-1' || e.data.machineId === 'm-2').map((e) => [e.id, [e.data.machineId, e.data.viaDevice]]))
    for (const [m, v] of Object.values(by)) assert.equal(v, m === 'm-1' ? 'm-a' : 'm-b')
    assert.equal(Object.keys(by).length, 4)

    // a routine armed during a request does not carry the request's device into later firings
    const bot = r.ctx.agents.ensureMain()
    const firedUnder: (string | undefined)[] = []
    r.ctx.triggers.fireRoutine = async () => { firedUnder.push(currentVia()) }
    actAs(A, () => r.ctx.scheduler.create(bot.id, { name: 'later', prompt: 'p', trigger: { kind: 'once', at: Date.now() + 150 } }))
    await new Promise((x) => setTimeout(x, 500))
    assert.deepEqual(firedUnder, [undefined])
  } finally { r.close() }
})

test('H: an open owner terminal socket closes when the device token expires, not only on revoke', async () => {
  process.env.BOATHOUSE_SSE_HEARTBEAT_MS = '80'
  const r = await rig()
  let ws: WebSocket | undefined
  try {
    const a = await r.pairAs({ grant: 'owner' }, 'm-a')
    termRegister(r.ctx, { id: 't-exp', agentId: 'a1', cli: 'Claude Code', title: 'x', startedAt: 1, live: () => true })
    // the rig's server has no upgrade listener of its own
    const srv = r.server as Server
    srv.on('upgrade', upgradeListener(r.ctx))
    const port = Number(new URL(r.base).port)
    ws = new WebSocket(`ws://127.0.0.1:${port}/api/coding/terminals/t-exp/ws`, [`bearer.${a.deviceToken}`])
    await new Promise((res, rej) => { ws!.once('open', res); ws!.once('error', rej) })
    const closed = new Promise<number>((res) => ws!.once('close', (code) => res(code)))
    const early = await Promise.race([closed, new Promise((x) => setTimeout(() => x('open'), 400))])
    assert.equal(early, 'open') // a valid token keeps it open across several rechecks
    r.ctx.store<any>('devices').put({ ...r.ctx.store<any>('devices').get('m-a'), expiresAt: Date.now() - 1 })
    const code = await Promise.race([closed, new Promise((x) => setTimeout(() => x('still open'), 2000))])
    assert.equal(code, 4401)
  } finally { delete process.env.BOATHOUSE_SSE_HEARTBEAT_MS; ws?.terminate(); r.close() }
})

test('F: an owner code is 8 digits and redeems; a device code stays 6 digits', async () => {
  const r = await rig()
  try {
    const o = await r.mint({ grant: 'owner' })
    assert.match(o.code, /^\d{8}$/)
    assert.equal((await r.redeem(o.code)).status, 200)
    assert.match((await r.mint()).code, /^\d{6}$/)
    assert.match((await r.mint({ grant: 'device', secrets: true })).code, /^\d{6}$/)
  } finally { r.close() }
})

// ---- second review ----

const waitFor = async (f: () => boolean, ms = 3000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await new Promise((x) => setTimeout(x, 15)); return f() }

test('R1: websocket message and close handlers write audit rows stamped with the device (view socket, relay disconnect)', async () => {
  const r = await rig()
  const sockets: WebSocket[] = []
  try {
    const a = await r.pairAs({ grant: 'owner' }, 'm-ws')
    ;(r.server as Server).on('upgrade', upgradeListener(r.ctx))
    const port = Number(new URL(r.base).port)
    const open = (path: string, token: string) => new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}${path}`, [`bearer.${token}`]); sockets.push(w); w.once('open', () => res(w)); w.once('error', rej) })
    const botId = r.ctx.agents.ensureMain().id
    // the view socket: a control message is handled in the socket's own context, after the upgrade callback returned
    const v = await open(`/api/boathouse-browser/${botId}/ws`, a.deviceToken)
    v.send(JSON.stringify({ t: 'control', on: true }))
    assert.ok(await waitFor(() => r.ctx.audit.list({ kinds: ['browser_control'] }).length > 0), 'control row written')
    assert.equal(r.ctx.audit.list({ kinds: ['browser_control'] })[0]!.data.viaDevice, 'm-ws')
    // the relay: the disconnect row is written from the close listener
    const rel = await open('/api/boathouse-browser/relay', a.deviceToken)
    rel.close()
    assert.ok(await waitFor(() => r.ctx.audit.list({ kinds: ['browser_relay'] }).some((e) => e.data.event === 'disconnect')), 'disconnect row written')
    const rows = r.ctx.audit.list({ kinds: ['browser_relay'] })
    assert.equal(rows.find((e) => e.data.event === 'connect')!.data.viaDevice, 'm-ws')
    assert.equal(rows.find((e) => e.data.event === 'disconnect')!.data.viaDevice, 'm-ws')
    // a plain owner's socket is not stamped
    const o = await open('/api/boathouse-browser/relay', r.owner.authorization.slice(7))
    o.close()
    assert.ok(await waitFor(() => r.ctx.audit.list({ kinds: ['browser_relay'] }).filter((e) => e.data.event === 'disconnect').length === 2))
    assert.equal(r.ctx.audit.list({ kinds: ['browser_relay'] })[0]!.data.viaDevice, undefined)
  } finally { for (const w of sockets) w.terminate(); r.close() }
})

test('R2: a scope entered by one request never reaches another principal; actAs always sets its own scope', async () => {
  const A = { kind: 'owner', via: 'dev-a' } as const
  // a server created while a device's request is on the stack: its connections would inherit the device
  const seen: (string | undefined)[] = []
  const srv = actAs(A, () => createServer((_q, res) => { seen.push(actAs({ kind: 'owner' }, () => currentVia()), actAs({ kind: 'device', deviceId: 'd1', platform: 'darwin' }, () => currentVia())); res.end('ok') }))
  await new Promise<void>((x) => actAs(A, () => srv.listen(0, '127.0.0.1', () => x())))
  try {
    await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`)
    assert.deepEqual(seen, [undefined, undefined])
  } finally { srv.close(); srv.closeAllConnections() }
})

test('R2: an owner-grant device that sets the bind does not stamp what the new listener serves', async () => {
  const seen: (string | undefined)[] = []
  const orig = log.error
  log.error = ((_s: unknown, _m: unknown) => { seen.push(currentVia()) }) as typeof log.error // the extra listener's error callback runs in the listener's own context
  const r = await rig()
  try {
    attachBind(Number(new URL(r.base).port), () => new Response('ok'), () => {})
    const a = await r.pairAs({ grant: 'owner' }, 'm-bind')
    const res = await r.call('/api/bind', a.h, { method: 'PUT', body: JSON.stringify({ host: '100.127.255.254' }) }) // not a local address: fails asynchronously
    assert.equal(res.status, 200)
    assert.ok(await waitFor(() => seen.length > 0, 2000), 'the extra bind failed (not a local address)')
    assert.ok(seen.every((v) => v === undefined), JSON.stringify(seen))
  } finally { log.error = orig; await listenExtra(null); r.close() }
})

test('R4: the periodic re-check does not slide a device\'s idle expiry or last-seen', async () => {
  process.env.BOATHOUSE_SSE_HEARTBEAT_MS = '40'
  const r = await rig()
  let untrack = () => {}
  try {
    const a = await r.pairAs({ grant: 'owner' }, 'm-idle')
    const devices = r.ctx.store<any>('devices')
    const old = { ...devices.get('m-idle'), lastSeenAt: Date.now() - 10 * 60_000, expiresAt: Date.now() + 5 * 86_400_000 }
    untrack = trackSession(r.ctx, { kind: 'owner', via: 'm-idle' }, () => {}, a.deviceToken)
    devices.put(old)
    await new Promise((x) => setTimeout(x, 300)) // several ticks
    const after = devices.get('m-idle')
    assert.deepEqual([after.lastSeenAt, after.expiresAt], [old.lastSeenAt, old.expiresAt])
    // a real request still slides it
    await r.call('/api/devices/me', a.h)
    assert.ok(devices.get('m-idle').expiresAt > old.expiresAt)
  } finally { untrack(); delete process.env.BOATHOUSE_SSE_HEARTBEAT_MS; r.close() }
})

test('R4: a stream opened with a rotated-out token closes after the grace; a transient plugin error does not close it', async () => {
  process.env.BOATHOUSE_SSE_HEARTBEAT_MS = '40'
  const r = await rig()
  const stop: (() => void)[] = []
  try {
    const a = await r.pairAs({ grant: 'owner' }, 'm-rot')
    const track = (token: string) => { let closed = false; stop.push(trackSession(r.ctx, { kind: 'owner', via: 'm-rot' }, () => { closed = true }, token)); return () => closed }
    const rotated = track(a.deviceToken)
    const res = await r.call('/api/devices/me/refresh', a.h, { method: 'POST' })
    const { deviceToken: fresh } = (await res.json()) as { deviceToken: string }
    const current = track(fresh)
    await new Promise((x) => setTimeout(x, 200))
    assert.equal(rotated(), false, 'still inside the grace window')
    const devices = r.ctx.store<any>('devices')
    devices.put({ ...devices.get('m-rot'), prevValidUntil: Date.now() - 1 })
    assert.ok(await waitFor(rotated, 1000), 'closed once the old token is out of grace')
    assert.equal(current(), false)

    // a plugin whose principal throws is "could not check", not "gone"
    const plugin = r.ctx.plugins.list().find((p) => p.id === 'devices')!
    const real = plugin.principal
    plugin.principal = () => { throw new Error('transient') }
    try {
      await new Promise((x) => setTimeout(x, 250))
      assert.equal(current(), false)
    } finally { plugin.principal = real }
    await new Promise((x) => setTimeout(x, 150))
    assert.equal(current(), false) // and it still works after the plugin recovers
    devices.put({ ...devices.get('m-rot'), revokedAt: Date.now() })
    assert.ok(await waitFor(current, 1000), 'a definite revoke closes it')
  } finally { for (const s of stop) s(); delete process.env.BOATHOUSE_SSE_HEARTBEAT_MS; r.close() }
})
