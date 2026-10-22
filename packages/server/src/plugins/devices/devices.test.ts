import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { Pairing } from './pairing.js'

test('pairing: single use, expiry, 3 wrong guesses burn the code, per-IP limit', () => {
  let t = 1000
  const p = new Pairing(() => t)
  let { code } = p.start('http://x')
  assert.equal(p.complete(code), 'ok')
  assert.equal(p.complete(code), 'wrong') // single use
  ;({ code } = p.start('http://x'))
  t += 5 * 60_000 + 1
  assert.equal(p.complete(code), 'expired')
  ;({ code } = p.start('http://x'))
  const bad = code === '000000' ? '111111' : '000000'
  for (let i = 0; i < 3; i++) assert.equal(p.complete(bad), 'wrong')
  assert.equal(p.complete(code), 'wrong') // burned
  for (let i = 0; i < 10; i++) assert.ok(p.allow('1.1.1.1'))
  assert.equal(p.allow('1.1.1.1'), false)
  assert.ok(p.allow('2.2.2.2'))
  t += 61_000
  assert.ok(p.allow('1.1.1.1'))
})

test('devices: pairing, device-token scope, revoke, no secrets in audit', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const j = (body: unknown) => JSON.stringify(body)
  try {
    // unauthenticated surface is pinned
    assert.equal((await fetch(base + '/health')).status, 200)
    assert.notEqual((await fetch(base + '/hooks/x', { method: 'POST' })).status, 401)
    assert.notEqual((await fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)
    for (const p of ['/api/agents', '/events', '/api/devices']) assert.equal((await fetch(base + p)).status, 401, p)

    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: j({ url: 'http://home.ts.net' }) })).json()) as { code: string }
    const complete = (headers: Record<string, string>, c = code) =>
      fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: j({ code: c, label: 'Work Mac', platform: 'darwin', machineId: 'm-work' }) })

    // a proxied request with no Tailscale identity is refused; with it, accepted
    assert.equal((await complete({ 'x-forwarded-for': '9.9.9.9' })).status, 403)
    const wrong = await complete({ 'x-forwarded-for': '9.9.9.9', 'tailscale-user-login': 'me@x.com' }, code === '000000' ? '111111' : '000000')
    assert.equal(wrong.status, 400)
    const ok = await complete({ 'x-forwarded-for': '9.9.9.9', 'tailscale-user-login': 'me@x.com' })
    assert.equal(ok.status, 200)
    const { deviceId, deviceToken } = (await ok.json()) as { deviceId: string; deviceToken: string }
    assert.equal(deviceId, 'm-work')
    assert.equal((await complete({ 'tailscale-user-login': 'me@x.com' })).status, 400) // code is single use

    // device token: reads fine, cannot manage devices or mint someone else's credential
    const dev = { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' }
    assert.equal((await fetch(base + '/api/agents', { headers: dev })).status, 200)
    const sse = new AbortController()
    const ev = await fetch(`${base}/events?token=${deviceToken}`, { signal: sse.signal })
    assert.equal(ev.status, 200)
    sse.abort()
    assert.equal((await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: dev, body: j({ url: 'http://x.io' }) })).status, 403)
    assert.equal((await fetch(base + '/api/devices', { headers: dev })).status, 403)
    assert.equal((await fetch(base + '/api/devices/m-work', { method: 'DELETE', headers: dev })).status, 403)
    assert.equal((await fetch(base + '/api/uc/credential', { method: 'POST', headers: dev, body: j({ machineId: 'm-other', label: 'x' }) })).status, 403)
    assert.equal((await fetch(base + '/api/uc/credential', { method: 'POST', headers: dev, body: j({ machineId: 'm-work', label: 'Work Mac' }) })).status, 200)

    // owner sees it, offline until its daemon says hello
    const list = (await (await fetch(base + '/api/devices', { headers: owner })).json()) as any[]
    const row = list.find((d) => d.id === 'm-work')
    assert.deepEqual([row.online, row.revocable, row.kind], [false, true, 'computer'])

    // revoke: token dead, credential gone
    assert.equal((await fetch(base + '/api/devices/m-work', { method: 'DELETE', headers: owner })).status, 200)
    assert.equal((await fetch(base + '/api/agents', { headers: dev })).status, 401)
    assert.equal((await fetch(base + '/api/devices/m-work', { method: 'DELETE', headers: owner })).status, 404)
    assert.equal(ctx.bridge.verify('anything', 'm-work'), false)
    assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='auth_failure'").get())
    assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='device_revoked'").get())
    assert.equal((await (await fetch(base + '/api/devices', { headers: owner })).json() as any[]).some((d) => d.id === 'm-work'), false)

    // the token and the code never reach the audit log
    const dump = JSON.stringify(ctx.db.prepare('SELECT data FROM audit').all())
    assert.ok(!dump.includes(deviceToken) && !dump.includes(`"${code}"`))
    // ponytail: the open-/events-stream-ends-on-revoke path needs SSE_HEARTBEAT_MS (a protocol const) to be injectable; not asserted here.
  } finally {
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})

test('devices: pairing a machine id that is already paired is a 409 and creates no second row', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  try {
    const pair = async () => {
      const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ url: 'http://home.ts.net' }) })).json()) as { code: string }
      return fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: JSON.stringify({ code, label: 'Work Mac', platform: 'darwin', machineId: 'm-dup' }) })
    }
    const hello = (id: string, home: boolean) => ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, home)
    hello('m-dup', false) // legacy Remote laptop: machine row exists, no device row
    assert.equal((await pair()).status, 200)
    const again = await pair()
    assert.equal(again.status, 409)
    assert.deepEqual(await again.json(), { error: 'That computer is already paired' })
    assert.equal(((await (await fetch(base + '/api/devices', { headers: owner })).json()) as any[]).filter((d) => d.id === 'm-dup').length, 1)

    // never take over the home daemon
    hello('home', true)
    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ url: 'http://home.ts.net' }) })).json()) as { code: string }
    const homeTry = await fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: JSON.stringify({ code, label: 'x', platform: 'darwin', machineId: 'home' }) })
    assert.equal(homeTry.status, 409)

    // revoke drops the machine row and the stale agent-box default; no ghost row
    ctx.settings.put({ agentBox: 'm-dup' })
    assert.equal((await fetch(base + '/api/devices/m-dup', { method: 'DELETE', headers: owner })).status, 200)
    assert.equal(((await (await fetch(base + '/api/devices', { headers: owner })).json()) as any[]).some((d) => d.id === 'm-dup'), false)
    assert.equal(ctx.bridge.machines.get('m-dup'), undefined)
    assert.equal(ctx.settings.get().agentBox, null)

    // and a revoked computer can pair again
    assert.equal((await pair()).status, 200)
  } finally {
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})

test('devices: pairing attempts are rate limited per forwarded client, not per proxy socket', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  try {
    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ url: 'http://home.ts.net' }) })).json()) as { code: string }
    const wrong = code === '000000' ? '111111' : '000000'
    const attempt = (ip: string) =>
      fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'tailscale-user-login': 'me@x.com' }, body: JSON.stringify({ code: wrong, label: 'x', platform: 'darwin' }) })
    for (let i = 0; i < 10; i++) assert.equal((await attempt('9.9.9.9')).status, 400)
    assert.equal((await attempt('9.9.9.9')).status, 429)
    assert.equal((await attempt('8.8.8.8')).status, 400)
    assert.ok(!JSON.stringify(ctx.db.prepare('SELECT data FROM audit').all()).includes(`"${code}"`))
  } finally {
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})
