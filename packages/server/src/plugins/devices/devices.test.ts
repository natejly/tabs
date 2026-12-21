import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, mintTestDevice } from '../../testutil.js'
import type { Entry } from '@boathouse/protocol'
import { net } from '../notify/push.js'
import { WebSocket } from 'ws'
import { termRegister } from '../claude-code/term.js'
import { upgradeListener } from '../../upgrade.js'
import devices, { REFRESH_GRACE_MS, TOKEN_TTL_MS } from './index.js'
import { Pairing } from './pairing.js'
import { phoneClick, pingReason } from './rules.js'

test('phone ping: https /open when the serve origin is https, else the app link; new kinds still ping', () => {
  assert.equal(phoneClick('https://mac.tailnet.ts.net', 'a1', 'e1'), 'https://mac.tailnet.ts.net/open?agent=a1&entry=e1')
  assert.equal(phoneClick('https://mac.tailnet.ts.net/serve', 'a1', 'e1'), 'https://mac.tailnet.ts.net/open?agent=a1&entry=e1')
  assert.equal(phoneClick('http://home.ts.net', 'a1', 'e1'), 'boathouse://chat/a1?entry=e1')
  assert.equal(phoneClick(undefined, 'a1', 'e1'), 'boathouse://chat/a1?entry=e1')
  const e = (body: Entry['body']): Entry => ({ seq: 1, updatedSeq: 1, entryId: 'e', agentId: 'a', sessionId: 's', createdAt: 1, body })
  assert.equal(pingReason(e({ kind: 'routine_report', routineId: 'r', name: 'N', text: 'hi' })), 'report')
  assert.equal(pingReason(e({ kind: 'routine_report', routineId: 'r', name: 'N', text: 'hi', held: true })), null)
  assert.equal(pingReason(e({ kind: 'task_event', taskId: 't', taskKind: 'build', title: 'x', event: 'finished' })), 'task')
  assert.equal(pingReason(e({ kind: 'task_event', taskId: 't', taskKind: 'shell', title: 'ls', event: 'finished' })), null)
  assert.equal(pingReason(e({ kind: 'widget', pluginId: 'computer', type: 'computer.delivered', data: {}, fallback: 'Delivered', state: 'done' })), null)
})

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

    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: j({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }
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
    assert.equal((await complete({ 'x-forwarded-for': '8.8.8.8', 'tailscale-user-login': 'me@x.com' })).status, 400) // the burned code from another address replays nothing
    const replay = await complete({ 'x-forwarded-for': '9.9.9.9', 'tailscale-user-login': 'me@x.com' }) // identical retry within 2 minutes: same answer, no second device
    assert.equal(replay.status, 200)
    assert.equal(((await replay.json()) as { deviceToken: string }).deviceToken, deviceToken)
    const other = await fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: j({ code, label: 'Other', platform: 'darwin', machineId: 'm-other' }) })
    assert.equal(other.status, 400) // code is still single use for anyone else

    // device token: reads fine, cannot manage devices or mint someone else's credential
    const dev = { authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' }
    assert.equal((await fetch(base + '/api/agents', { headers: dev })).status, 200)
    const sse = new AbortController()
    assert.equal((await fetch(`${base}/events?token=${deviceToken}`)).status, 401) // device tokens never ride in a URL
    const ticket = ((await (await fetch(base + '/api/events/ticket', { method: 'POST', headers: dev })).json()) as { ticket: string }).ticket
    const ev = await fetch(`${base}/events?ticket=${ticket}`, { signal: sse.signal })
    assert.equal(ev.status, 200)
    assert.equal((await fetch(`${base}/events?ticket=${ticket}`)).status, 401) // single use
    sse.abort()
    const hdr = new AbortController()
    assert.equal((await fetch(`${base}/events`, { headers: dev, signal: hdr.signal })).status, 200)
    hdr.abort()
    assert.equal((await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: dev, body: j({ phone: true, url: 'http://x.io' }) })).status, 403)
    // only a paired phone (or the owner) may list and revoke others; a paired computer may not (see 'a paired phone can revoke')
    assert.equal((await fetch(base + '/api/devices', { headers: dev })).status, 403)
    assert.equal((await fetch(base + '/api/devices/m-nope', { method: 'DELETE', headers: dev })).status, 403)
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
    // an open /events stream, a websocket and /uc/watch ending on revoke are asserted in 'revoke ends live sessions' below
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
      const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }
      return fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: JSON.stringify({ code, label: 'Work Mac', platform: 'darwin', machineId: 'm-dup' }) })
    }
    const hello = (id: string, home: boolean) => ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, home)
    hello('m-dup', false) // legacy Remote laptop: machine row exists, no device row. A code cannot claim it (its flag and credential belong to the owner's own setup)
    assert.equal((await pair()).status, 409)
    ctx.bridge.machines.del('m-dup')
    assert.equal((await pair()).status, 200)
    const again = await pair()
    assert.equal(again.status, 409)
    assert.deepEqual(await again.json(), { error: 'That computer is already paired.' })
    assert.equal(((await (await fetch(base + '/api/devices', { headers: owner })).json()) as any[]).filter((d) => d.id === 'm-dup').length, 1)

    // never take over the home daemon
    hello('home', true)
    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }
    const homeTry = await fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: JSON.stringify({ code, label: 'x', platform: 'darwin', machineId: 'home' }) })
    assert.equal(homeTry.status, 409)

    // revoke drops the machine row and the stale agent-box default; no ghost row
    ctx.settings.put({ agentBox: 'm-dup' }, 'owner')
    const perBot = ctx.agents.create({ name: 'PB', agentBox: 'm-dup' })
    const other = ctx.agents.create({ name: 'OT', agentBox: 'm-other' })
    assert.equal((await fetch(base + '/api/devices/m-dup', { method: 'DELETE', headers: owner })).status, 200)
    assert.equal(((await (await fetch(base + '/api/devices', { headers: owner })).json()) as any[]).some((d) => d.id === 'm-dup'), false)
    assert.equal(ctx.bridge.machines.get('m-dup'), undefined)
    assert.equal(ctx.agents.get(perBot.id)!.agentBox, undefined) // per-Bot pick cleared too
    assert.equal(ctx.agents.get(other.id)!.agentBox, 'm-other')
    assert.equal(ctx.settings.get().agentBox, null)

    // and a revoked computer can pair again
    assert.equal((await pair()).status, 200)
  } finally {
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})

test('devices: a machine known only from a hello or a credential gets 409 at redeem, is removable in Settings, then pairs; home stays protected', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  try {
    const hello = (id: string, home: boolean) => ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, home)
    const pair = async (id: string) => {
      const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }
      return fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: JSON.stringify({ code, label: 'Laptop', platform: 'darwin', machineId: id }) })
    }
    const list = async () => (await (await fetch(base + '/api/devices', { headers: owner })).json()) as any[]
    const del = (id: string) => fetch(base + `/api/devices/${id}`, { method: 'DELETE', headers: owner })

    // hello-only machine with a credential, a secrets flag and an agent-box pick
    ctx.bridge.mintCredential('m-old', 'Old laptop')
    hello('m-old', false)
    ctx.bridge.setSecrets('m-old', true)
    ctx.settings.put({ agentBox: 'm-old' }, 'owner')
    const refused = await pair('m-old')
    assert.equal(refused.status, 409)
    assert.match(((await refused.json()) as { error: string }).error, /Settings › Devices.*pair again/)
    const row = (await list()).find((d) => d.id === 'm-old')
    assert.deepEqual([row.revocable, row.kind], [true, 'computer']) // removable now, not stuck
    assert.equal(ctx.store<any>('devices').get('m-old'), undefined) // the refusal made no device row

    assert.equal((await del('m-old')).status, 200)
    assert.equal(ctx.bridge.machines.get('m-old'), undefined)
    assert.equal(ctx.bridge.known('m-old'), false) // credential gone too
    assert.equal(ctx.bridge.secretsOn('m-old'), false)
    assert.equal(ctx.settings.get().agentBox, null)
    assert.equal((await list()).some((d) => d.id === 'm-old'), false)
    const audited = ctx.audit.list({ kinds: ['device_revoked'] })[0]!.data
    assert.deepEqual([audited.deviceId, audited.machineOnly], ['m-old', true])
    assert.equal((await del('m-old')).status, 404) // nothing left to remove
    assert.equal((await pair('m-old')).status, 200) // and it pairs now

    // a credential-only machine (minted, never said hello) is removable by id too
    ctx.bridge.mintCredential('m-cred', 'Minted')
    assert.equal((await pair('m-cred')).status, 409)
    assert.equal((await del('m-cred')).status, 200)
    assert.equal((await pair('m-cred')).status, 200)

    // the home row is still not removable, by its machine row or by its credential
    ctx.bridge.mintCredential('home', 'Mac', true)
    hello('home', true)
    assert.equal((await list()).find((d) => d.id === 'home').revocable, false)
    assert.equal((await del('home')).status, 404)
    assert.equal((await pair('home')).status, 409)
    assert.ok(ctx.bridge.machines.get('home'))
    ctx.bridge.machines.del('home') // credential only now: still home
    assert.equal((await del('home')).status, 404)
    assert.equal(ctx.bridge.known('home'), true)
  } finally {
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})

test('devices: PUT /api/devices/:id/secrets is owner-only, audited, listed, and a revoked then re-paired computer starts off', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const put = (id: string, headers: Record<string, string>, body: unknown = { on: true }) => fetch(`${base}/api/devices/${id}/secrets`, { method: 'PUT', headers, body: JSON.stringify(body) })
  const list = async () => (await (await fetch(base + '/api/devices', { headers: owner })).json()) as any[]
  const hello = (id: string) => ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'linux' }, false)
  try {
    const mac = mintTestDevice(ctx, 'm-box', 'Box', 'linux')
    mintTestDevice(ctx, 'p-1', 'Phone', 'ios')
    hello('m-box')
    hello('home-m'); ctx.bridge.machines.put({ ...ctx.bridge.machines.get('home-m')!, home: true })
    assert.equal((await list()).find((d) => d.id === 'm-box').secrets, false)
    assert.equal((await list()).find((d) => d.id === 'home-m').secrets, true) // home implies it
    assert.equal((await list()).find((d) => d.id === 'p-1').secrets, undefined)

    assert.equal((await put('m-box', { authorization: `Bearer ${mac.deviceToken}`, 'content-type': 'application/json' })).status, 403) // a device cannot trust itself
    assert.equal(ctx.bridge.canReceiveSecrets(ctx.bridge.machines.get('m-box')!), false)
    assert.equal((await put('nope', owner)).status, 404)
    assert.equal((await put('p-1', owner)).status, 400)
    assert.equal((await put('m-box', owner, { on: 'yes' })).status, 400)

    const r = await put('m-box', owner)
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { id: 'm-box', label: 'Box', secrets: true })
    assert.equal((await list()).find((d) => d.id === 'm-box').secrets, true)
    assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='machine_secrets'").get())

    // revoke, then pair the same machine id again: the flag is off until the owner turns it on again
    assert.equal((await fetch(base + '/api/devices/m-box', { method: 'DELETE', headers: owner })).status, 200)
    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }
    const again = await fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: JSON.stringify({ code, label: 'Box', platform: 'linux', machineId: 'm-box' }) })
    assert.equal(again.status, 200)
    assert.equal(hello('m-box').secrets, undefined)
    assert.equal((await list()).find((d) => d.id === 'm-box').secrets, false)
  } finally {
    server.close()
    ;(server as unknown as Server).closeAllConnections()
    cleanup()
  }
})

test('devices: ios pairs, /me is open to a device token only for itself, phone topic is stable, ping rules, /open', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  ctx.plugins.start() // recover() does this at boot
  const real = net.fetch
  const calls: { url: string; init: RequestInit }[] = []
  net.fetch = async (url, init) => (calls.push({ url: String(url), init: init ?? {} }), new Response('ok'))
  const approval = (id: string, status: 'pending' | 'approved' = 'pending'): Entry => ({ seq: 1, updatedSeq: 1, entryId: id, agentId: 'a1', sessionId: 's', createdAt: 1, body: { kind: 'approval', approvalId: 'x', toolUseId: 't', surface: 'host_shell', title: 'Secret bot title', summary: 'Secret summary', detail: '', status } })
  const text = (id: string, over: object): Entry => ({ seq: 1, updatedSeq: 1, entryId: id, agentId: 'a1', sessionId: 's', createdAt: 1, body: { kind: 'assistant_text', text: 'private words', streaming: false, proactive: { source: 'routine', why: 'w' }, ...over } })
  const pub = (e: Entry) => ctx.hub.publish('entry', e)
  try {
    // no ios device yet: no ping, and the topic route is owner-only
    pub(approval('e0'))
    assert.equal(calls.length, 0)
    const dev = { authorization: 'Bearer nope' }
    assert.equal((await fetch(base + '/api/devices/phone', { headers: dev })).status, 401)

    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }
    const ok = await fetch(base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'My iPhone', platform: 'ios' }) })
    assert.equal(ok.status, 200)
    const { deviceId, deviceToken } = (await ok.json()) as { deviceId: string; deviceToken: string }
    const d = { authorization: `Bearer ${deviceToken}` }
    const me = await (await fetch(base + '/api/devices/me', { headers: d })).json() as { expiresAt: number }
    assert.deepEqual(me, { deviceId, label: 'My iPhone', expiresAt: me.expiresAt })
    assert.ok(me.expiresAt > Date.now())
    assert.deepEqual(await (await fetch(base + '/api/devices/me', { headers: owner })).json(), { kind: 'owner' })
    assert.equal((await fetch(base + '/api/devices/me')).status, 401)
    assert.equal(((await (await fetch(base + '/api/devices', { headers: owner })).json()) as any[]).find((x) => x.id === deviceId)?.kind, 'phone')
    assert.equal((await fetch(base + '/api/devices', { headers: d })).status, 200)
    assert.equal((await fetch(base + '/api/devices/phone', { headers: d })).status, 403)

    const ph = (await (await fetch(base + '/api/devices/phone', { headers: owner })).json()) as { topic: string; ntfyUrl: string }
    assert.match(ph.topic, /^[a-z2-7]{52}$/)
    assert.equal(ph.ntfyUrl, `ntfy://ntfy.sh/${ph.topic}`)
    assert.equal(((await (await fetch(base + '/api/devices/phone', { headers: owner })).json()) as { topic: string }).topic, ph.topic)

    // approval: urgent, exact payload, deep link; dedupe per entry; decided approvals stay quiet
    pub(approval('e1'))
    pub(approval('e1'))
    pub(approval('e2', 'approved'))
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.length, 1)
    const h = calls[0]!.init.headers as Record<string, string>
    assert.equal(calls[0]!.url, `https://ntfy.sh/${ph.topic}`)
    assert.deepEqual([h.Title, calls[0]!.init.body, h.Priority, h.Click], ['Tabs', 'Check Tabs', '4', 'boathouse://chat/a1?entry=e1'])

    // finished jobs ping once; routine chatter, streaming, and held text stay quiet; spend-limit errors ping
    pub(text('t1', { streaming: true }))
    pub(text('t1', { held: true }))
    pub(text('t2', { proactive: undefined }))
    pub(text('t1', { proactive: { source: 'task', why: 'w' } }))
    pub(text('t1', { proactive: { source: 'task', why: 'w' } }))
    pub({ ...approval('x'), entryId: 'er', body: { kind: 'error', message: 'Daily spend limit reached' } })
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.length, 3)
    assert.ok(calls.slice(1).every((c) => (c.init.headers as Record<string, string>).Priority === undefined && c.init.body === 'Check Tabs'))
    assert.ok(!calls.some((c) => JSON.stringify(c).match(/Secret|private|bot/i)))

    // 20 an hour for everything but approvals
    for (let i = 0; i < 25; i++) pub(text(`m${i}`, { proactive: { source: 'task', why: 'w' } }))
    pub(approval('e3'))
    await new Promise((r) => setTimeout(r, 20))
    // once the Mac has an https serve address, the click is the /open page; the words stay the generic ping
    await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'https://mac.tailnet.ts.net' }) })
    pub(approval('e9'))
    await new Promise((r) => setTimeout(r, 20))
    assert.equal((calls.at(-1)!.init.headers as Record<string, string>).Click, 'https://mac.tailnet.ts.net/open?agent=a1&entry=e9')
    assert.equal(calls.at(-1)!.init.body, 'Check Tabs')

    assert.equal(calls.length, 4 + 18 + 1)

    // revoked phone: silent again
    await fetch(base + `/api/devices/${deviceId}`, { method: 'DELETE', headers: owner })
    pub(approval('e4'))
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(calls.length, 23)

    // /open: public, redirects to the app link, rejects odd ids
    const o = await fetch(base + '/open?agent=a1&entry=e-1_x')
    assert.equal(o.status, 200)
    const html = await o.text()
    assert.ok(html.includes('url=boathouse://chat/a1?entry=e-1_x') && html.includes('Open Tabs'))
    for (const q of ['agent=a1&entry=<script>', 'agent=a/b', 'entry=e1', 'agent=' + 'a'.repeat(65)]) assert.equal((await fetch(base + '/open?' + q)).status, 400, q)
  } finally {
    net.fetch = real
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
    const { code } = (await (await fetch(base + '/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }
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

test('pairing: expired and wrong codes get distinct reasons; a phone can revoke itself', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const owner = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const start = async () => (await (await app.request('/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home' }) })).json()) as { code: string }
  const complete = (code: string) => app.request('/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json', 'tailscale-user-login': 'me@x.com' }, body: JSON.stringify({ code, label: 'Phone', platform: 'ios' }) }, { incoming: { socket: { remoteAddress: '127.0.0.1' } } }) // tailscaled's proxy: the header is trusted only from a loopback socket
  const realNow = Date.now
  let skew = 0
  Date.now = () => realNow() + skew // installed before the first start so Pairing captures it
  try {
    const { code } = await start()
    const bad = code === '000000' ? '111111' : '000000'
    const wrong = await complete(bad)
    assert.equal(wrong.status, 400)
    assert.equal(((await wrong.json()) as { reason: string }).reason, 'wrong')
    skew = 6 * 60_000
    const late = await complete(code)
    skew = 0
    assert.equal(late.status, 400)
    assert.equal(((await late.json()) as { reason: string }).reason, 'expired')

    const ok = await complete((await start()).code)
    const { deviceToken } = (await ok.json()) as { deviceToken: string }
    const dev = { authorization: `Bearer ${deviceToken}` }
    assert.equal((await app.request('/api/devices/me', { method: 'DELETE', headers: owner })).status, 400)
    assert.equal((await app.request('/api/devices/me', { method: 'DELETE', headers: dev })).status, 200)
    assert.equal((await app.request('/api/devices/me', { headers: dev })).status, 401)
    assert.ok(ctx.db.prepare("SELECT 1 FROM audit WHERE kind='device_revoked' AND data LIKE '%\"self\":true%'").get())
  } finally { Date.now = realNow; cleanup() }
})

test('pairing: a tailnet socket still needs the code; other ranges stay closed', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const owner = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  try {
    const start = async () => (await (await app.request('/api/devices/pair/start', { method: 'POST', headers: owner, body: JSON.stringify({ phone: true, url: 'http://home' }) })).json()) as { code: string }
    const complete = (code: string, addr: string, extra: Record<string, string> = {}) =>
      app.request('/pair/complete', {
        method: 'POST', headers: { 'content-type': 'application/json', ...extra },
        body: JSON.stringify({ code, label: 'Phone', platform: 'ios' }),
      }, { incoming: { socket: { remoteAddress: addr } } })
    const { code } = await start()
    for (const addr of ['100.63.255.255', '100.128.0.0', '192.168.1.9', '10.1.1.1'])
      assert.equal((await complete(code, addr)).status, 403, addr)
    assert.equal((await complete(code, '10.1.1.1', { 'x-forwarded-for': '100.64.0.1' })).status, 403)
    const bad = code === '000000' ? '111111' : '000000'
    assert.equal((await complete(bad, '100.64.0.1')).status, 400)
    assert.equal((await complete(code, '::ffff:100.64.0.1')).status, 200)
    assert.equal((await complete((await start()).code, '100.64.0.0')).status, 200)
    assert.equal((await complete((await start()).code, '100.127.255.255')).status, 200)
  } finally { cleanup() }
})

test('bind: only 100.64.0.0/10 is saved; clear removes it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  const owner = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const row = () => ctx.store<{ id: string; host?: string }>('device_settings').get('extraBindHost')
  const put = (host: unknown) => app.request('/api/bind', { method: 'PUT', headers: owner, body: JSON.stringify({ host }) })
  try {
    assert.equal((await app.request('/api/bind')).status, 401)
    for (const host of ['10.0.0.1', '100.63.255.255', '100.128.0.0', '::ffff:100.64.0.1', '100.064.0.1'])
      assert.equal((await put(host)).status, 400, String(host))
    assert.equal(row(), undefined)
    const ok = await put('100.64.0.1')
    assert.equal(ok.status, 200)
    const body = await ok.json() as { hosts: string[]; tailnetIp?: string; restartRequired?: boolean }
    assert.equal(body.tailnetIp, '100.64.0.1')
    assert.equal(body.restartRequired, true)
    assert.ok(body.hosts.includes('127.0.0.1'))
    assert.equal(row()?.host, '100.64.0.1')
    assert.equal((await put('100.128.0.0')).status, 400)
    assert.equal(row()?.host, '100.64.0.1')
    assert.equal((await put('100.127.255.255')).status, 200)
    assert.equal((await put('100.64.0.0')).status, 200)
    const cleared = await put(null)
    assert.equal(cleared.status, 200)
    const after = await cleared.json() as { tailnetIp?: string; restartRequired?: boolean }
    assert.equal(after.tailnetIp, undefined)
    assert.equal(after.restartRequired, undefined)
    assert.equal(row(), undefined)
  } finally { cleanup() }
})

async function liveServer() {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  server.on('upgrade', upgradeListener(ctx))
  await new Promise((r) => server.once('listening', r))
  const port = (server.address() as AddressInfo).port
  const base = `http://127.0.0.1:${port}`
  const owner = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const rows = ctx.store<{ id: string; platform?: string; expiresAt?: number; lastSeenAt: number; prevValidUntil?: number }>('devices')
  const close = () => { server.close(); (server as unknown as Server).closeAllConnections(); cleanup() }
  return { ctx, root, base, port, owner, rows, close, dev: (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json' }) }
}
const within = <T>(p: Promise<T>, ms: number, what: string) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what}: not within ${ms}ms`)), ms))])

test('devices: idle expiry (explicit and legacy rows), audited once, pair response carries expiresAt', async () => {
  const s = await liveServer()
  try {
    const { deviceToken } = mintTestDevice(s.ctx, 'd-exp', 'Phone', 'ios')
    const get = () => fetch(s.base + '/api/agents', { headers: s.dev(deviceToken) })
    assert.equal((await get()).status, 200)
    const me = (await (await fetch(s.base + '/api/devices/me', { headers: s.dev(deviceToken) })).json()) as { deviceId: string; label: string; expiresAt: number }
    assert.deepEqual([me.deviceId, me.label], ['d-exp', 'Phone'])
    assert.ok(me.expiresAt > Date.now() + TOKEN_TTL_MS - 60_000)
    const row = s.rows.get('d-exp')!
    s.rows.put({ ...row, expiresAt: Date.now() - 1 })
    assert.equal((await get()).status, 401)
    assert.equal((await get()).status, 401)
    assert.equal((s.ctx.db.prepare("SELECT count(*) n FROM audit WHERE kind='device_expired'").get() as { n: number }).n, 1) // once, not per request
    // legacy row (no expiresAt): idle for 31 days is expired, idle for 1 day is not, and use gives it an expiresAt
    s.rows.put({ ...row, expiresAt: undefined, lastSeenAt: Date.now() - 31 * 86_400_000 })
    assert.equal((await get()).status, 401)
    s.rows.put({ ...row, expiresAt: undefined, lastSeenAt: Date.now() - 86_400_000 })
    assert.equal((await get()).status, 200)
    assert.ok(s.rows.get('d-exp')!.expiresAt! > Date.now() + TOKEN_TTL_MS - 60_000)
    assert.equal((await fetch(`${s.base}/events?token=${ensureToken(s.root)}`)).status, 401) // owner token in a URL is no longer accepted
    // /pair/complete
    const { code } = (await (await fetch(s.base + '/api/devices/pair/start', { method: 'POST', headers: s.owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }
    const done = await fetch(s.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'P', platform: 'ios' }) })
    assert.equal(done.status, 200)
    assert.ok(((await done.json()) as { expiresAt: number }).expiresAt > Date.now())
    assert.ok(!JSON.stringify(s.ctx.db.prepare("SELECT data FROM audit WHERE kind='device_expired'").all()).includes(deviceToken))
  } finally { s.close() }
})

type Fresh = { deviceId: string; deviceToken: string; expiresAt: number }
const refreshWith = (s: Awaited<ReturnType<typeof liveServer>>, t: string) => fetch(s.base + '/api/devices/me/refresh', { method: 'POST', headers: s.dev(t) })
const statusWith = (s: Awaited<ReturnType<typeof liveServer>>, t: string) => fetch(s.base + '/api/agents', { headers: s.dev(t) }).then((x) => x.status)

test('devices: refresh rotates the token; owner gets 400; old token works until the new one is used', async () => {
  const s = await liveServer()
  try {
    const { deviceToken: old } = mintTestDevice(s.ctx, 'd-ref', 'Phone', 'ios')!
    assert.equal((await fetch(s.base + '/api/devices/me/refresh', { method: 'POST', headers: s.owner })).status, 400)
    const r = await refreshWith(s, old)
    assert.equal(r.status, 200)
    const fresh = (await r.json()) as Fresh
    assert.equal(fresh.deviceId, 'd-ref')
    assert.notEqual(fresh.deviceToken, old)
    assert.ok(fresh.expiresAt > Date.now() + TOKEN_TTL_MS - 60_000)
    assert.equal(await statusWith(s, old), 200) // (c) valid before the ack
    assert.equal(await statusWith(s, old), 200)
    assert.equal(await statusWith(s, fresh.deviceToken), 200) // ack
    assert.equal(await statusWith(s, old), 401) // (b) dropped at once
    assert.equal((await refreshWith(s, old)).status, 401)
    const row = s.rows.get('d-ref') as Record<string, unknown>
    assert.equal(row.prevTokenHash, undefined)
    assert.equal(row.pendingTokenSealed, undefined)
    assert.ok(s.ctx.db.prepare("SELECT 1 FROM audit WHERE kind='device_token_refreshed'").get())
    assert.ok(!JSON.stringify(s.ctx.db.prepare('SELECT data FROM audit').all()).includes(fresh.deviceToken))
    assert.equal((await fetch(s.base + '/api/devices/phone', { headers: s.dev(fresh.deviceToken) })).status, 403)
  } finally { s.close() }
})

test('devices: refresh is retry-safe (lost response returns the same successor)', async () => {
  const s = await liveServer()
  try {
    const { deviceToken: old } = mintTestDevice(s.ctx, 'd-lost', 'Phone', 'ios')!
    const a = (await (await refreshWith(s, old)).json()) as Fresh
    const b = await refreshWith(s, old) // client never saw the first response
    assert.equal(b.status, 200)
    assert.deepEqual(await b.json(), a)
    assert.ok(s.ctx.db.prepare("SELECT 1 FROM audit WHERE kind='device_token_refresh_replayed'").get())
    // (e) sealed at rest, never audited
    const rowJson = JSON.stringify(s.rows.get('d-lost'))
    assert.ok(!rowJson.includes(a.deviceToken))
    assert.ok(rowJson.includes('pendingTokenSealed'))
    assert.ok(!JSON.stringify(s.ctx.db.prepare('SELECT data FROM audit').all()).includes(a.deviceToken))
    // refreshing with the current token while unacked supersedes the pending one
    const c = (await (await refreshWith(s, a.deviceToken)).json()) as Fresh
    assert.notEqual(c.deviceToken, a.deviceToken)
    assert.equal(await statusWith(s, a.deviceToken), 200)
  } finally { s.close() }
})

test('devices: refresh grace is long, and expiry kills the old token and the replay', async () => {
  assert.ok(REFRESH_GRACE_MS >= 10 * 60_000) // (f)
  const s = await liveServer()
  try {
    const { deviceToken: old } = mintTestDevice(s.ctx, 'd-grace', 'Phone', 'ios')!
    const fresh = (await (await refreshWith(s, old)).json()) as Fresh
    const row = s.rows.get('d-grace')!
    assert.ok(row.prevValidUntil! <= Date.now() + REFRESH_GRACE_MS)
    s.rows.put({ ...row, prevValidUntil: Date.now() - 1 }) // (d)
    assert.equal(await statusWith(s, old), 401)
    assert.equal((await refreshWith(s, old)).status, 401)
    assert.equal(await statusWith(s, fresh.deviceToken), 200)
  } finally { s.close() }
})

test('devices: pair/complete replays the same result for a retry within the window', async () => {
  const s = await liveServer()
  try {
    const start = async () => ((await (await fetch(s.base + '/api/devices/pair/start', { method: 'POST', headers: s.owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }).code
    const complete = (code: string, over: object = {}) => fetch(s.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'My iPhone', platform: 'ios', ...over }) })
    const code = await start()
    const first = await complete(code)
    assert.equal(first.status, 200)
    const body = await first.json()
    const again = await complete(code)
    assert.equal(again.status, 200)
    assert.deepEqual(await again.json(), body)
    assert.equal(s.rows.list().filter((d) => d.platform === 'ios').length, 1)
    assert.ok(s.ctx.db.prepare("SELECT 1 FROM audit WHERE kind='device_pair_replayed'").get())
    assert.ok(!JSON.stringify(s.ctx.db.prepare('SELECT data FROM audit').all()).includes((body as { deviceToken: string }).deviceToken))
    // a different body does not replay
    const other = await complete(code, { label: 'Other' })
    assert.equal(other.status, 400)
    assert.equal(((await other.json()) as { reason: string }).reason, 'wrong')
    assert.equal((await complete(code, { platform: 'darwin' })).status, 400)
    assert.equal(s.rows.list().length, 1)
  } finally { s.close() }
})

test('pairing: remembered redemption replays only for the same body and only within 2 minutes', () => {
  let t = 1000
  const p = new Pairing(() => t)
  const body = { label: 'Phone', platform: 'ios', machineId: undefined }
  p.remember('123456', body, { deviceToken: 'x' })
  assert.deepEqual(p.replayOf('123456', body), { deviceToken: 'x' })
  assert.equal(p.replayOf('123456', { ...body, label: 'Other' }), undefined)
  assert.equal(p.replayOf('123456', { ...body, machineId: 'm1' }), undefined)
  assert.equal(p.replayOf('654321', body), undefined)
  t += 2 * 60_000 + 1
  assert.equal(p.replayOf('123456', body), undefined)
})

test('devices: revoke ends live sessions now (SSE, websocket, /uc/watch), not at the next heartbeat', async () => {
  process.env.BOATHOUSE_SSE_HEARTBEAT_MS = '60000'
  const s = await liveServer()
  try {
    const { deviceToken } = mintTestDevice(s.ctx, 'd-live', 'Phone', 'darwin')!
    // SSE
    const ev = await fetch(s.base + '/events', { headers: s.dev(deviceToken) })
    assert.equal(ev.status, 200)
    const reader = ev.body!.getReader()
    const ended = (async () => { for (;;) { const { done } = await reader.read(); if (done) return true } })().catch(() => true)
    // websocket (terminal)
    termRegister(s.ctx, { id: 't1', agentId: 'a1', cli: 'Claude Code', title: 'x', startedAt: 1, live: () => true })
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/api/coding/terminals/t1/ws`, [`bearer.${deviceToken}`])
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej) })
    const wsClosed = new Promise<number>((res) => ws.once('close', (code) => res(code)))
    // /uc/watch
    const cred = s.ctx.bridge.mintCredential('m-live', 'Mac')
    const watch = await fetch(s.base + '/uc/watch', { headers: { authorization: `Bearer ${cred}`, 'x-machine-id': 'm-live' } })
    assert.equal(watch.status, 200)
    const wr = watch.body!.getReader()
    const watchEnded = (async () => { for (;;) { const { done } = await wr.read(); if (done) return true } })().catch(() => true)

    assert.equal((await fetch(s.base + '/api/devices/d-live', { method: 'DELETE', headers: s.owner })).status, 200)
    assert.equal(await within(ended, 1500, 'sse'), true)
    assert.equal(await within(wsClosed, 1500, 'ws'), 4401)
    // the machine credential is a separate revoke path
    s.ctx.bridge.revokeCredential('m-live')
    assert.equal(await within(watchEnded, 1500, 'uc watch'), true)
  } finally { delete process.env.BOATHOUSE_SSE_HEARTBEAT_MS; s.close() }
})

test('devices: a paired phone can revoke other devices, never the host', async () => {
  process.env.BOATHOUSE_SSE_HEARTBEAT_MS = '60000'
  const s = await liveServer()
  try {
    const a = mintTestDevice(s.ctx, 'd-a', 'Phone A', 'ios')!.deviceToken
    const b = mintTestDevice(s.ctx, 'd-b', 'Phone B', 'ios')!.deviceToken
    const evB = await fetch(s.base + '/events', { headers: s.dev(b) })
    assert.equal(evB.status, 200)
    const rb = evB.body!.getReader()
    const endedB = (async () => { for (;;) { const { done } = await rb.read(); if (done) return true } })().catch(() => true)
    s.ctx.bridge.hello('home', { label: 'Home', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'darwin' }, true)
    const del = (id: string, t: string) => fetch(s.base + '/api/devices/' + id, { method: 'DELETE', headers: s.dev(t) })

    assert.equal((await fetch(s.base + '/api/devices', { headers: s.dev(a) })).status, 200)
    // the host is refused explicitly and untouched
    const hostTry = await del('home', a)
    assert.equal(hostTry.status, 403)
    assert.deepEqual(await hostTry.json(), { error: 'Only the home device can do that' })
    assert.equal(s.ctx.bridge.machines.get('home')?.home, true)
    // owner-only routes stay closed to devices
    assert.equal((await fetch(s.base + '/api/devices/phone', { headers: s.dev(a) })).status, 403)
    assert.equal((await fetch(s.base + '/api/devices/pair/start', { method: 'POST', headers: s.dev(a), body: JSON.stringify({ phone: true, url: 'http://x.io' }) })).status, 403)
    assert.equal((await fetch(s.base + '/api/bind', { method: 'PUT', headers: s.dev(a), body: JSON.stringify({ host: null }) })).status, 403)

    // expired caller cannot revoke
    const rowA = s.rows.get('d-a')!
    s.rows.put({ ...rowA, expiresAt: Date.now() - 1 })
    assert.equal((await del('d-b', a)).status, 401)
    assert.equal((s.rows.get('d-b') as any).revokedAt, undefined)
    s.rows.put({ ...rowA, expiresAt: Date.now() + TOKEN_TTL_MS })
    // revoked caller cannot revoke
    const c = mintTestDevice(s.ctx, 'd-c', 'Phone C', 'ios')!.deviceToken
    assert.equal((await fetch(s.base + '/api/devices/d-c', { method: 'DELETE', headers: s.owner })).status, 200)
    assert.equal((await del('d-b', c)).status, 401)
    assert.equal((s.rows.get('d-b') as any).revokedAt, undefined)

    // A revokes B: token dead, stream closed, audited with A as the actor
    assert.equal((await del('d-b', a)).status, 200)
    assert.equal((await fetch(s.base + '/api/agents', { headers: s.dev(b) })).status, 401)
    assert.equal(await within(endedB, 1500, 'sse'), true)
    const audit = s.ctx.db.prepare("SELECT data FROM audit WHERE kind='device_revoked'").all() as { data: string }[]
    assert.ok(audit.some((r) => JSON.parse(r.data).deviceId === 'd-b' && JSON.parse(r.data).by === 'd-a'))
    assert.equal((await fetch(s.base + '/api/agents', { headers: s.dev(a) })).status, 200)
  } finally { delete process.env.BOATHOUSE_SSE_HEARTBEAT_MS; s.close() }
})

test('devices: revoking a phone rotates the ntfy topic; a computer does not', async () => {
  const s = await liveServer()
  try {
    mintTestDevice(s.ctx, 'p1', 'Phone 1', 'ios')
    const { deviceToken: p2 } = mintTestDevice(s.ctx, 'p2', 'Phone 2', 'ios')!
    mintTestDevice(s.ctx, 'mac2', 'Mac 2', 'darwin')
    const topic = async () => ((await (await fetch(s.base + '/api/devices/phone', { headers: s.owner })).json()) as { topic: string }).topic
    const t0 = await topic()
    assert.equal(await topic(), t0) // stable until a phone is revoked
    const mac = await fetch(s.base + '/api/devices/mac2', { method: 'DELETE', headers: s.owner })
    assert.deepEqual(await mac.json(), { ok: true })
    assert.equal(await topic(), t0)
    const r = await fetch(s.base + '/api/devices/p1', { method: 'DELETE', headers: s.owner })
    assert.deepEqual(await r.json(), { ok: true, phoneTopicReset: true })
    const t1 = await topic()
    assert.notEqual(t1, t0)
    assert.equal((s.ctx.db.prepare("SELECT count(*) n FROM audit WHERE kind='phone_topic_rotated'").get() as { n: number }).n, 1)
    assert.ok(!JSON.stringify(s.ctx.db.prepare('SELECT data FROM audit').all()).includes(t0)) // never the topic
    // a phone forgetting itself rotates too
    const self = await fetch(s.base + '/api/devices/me', { method: 'DELETE', headers: s.dev(p2) })
    assert.deepEqual(await self.json(), { ok: true, phoneTopicReset: true })
    assert.notEqual(await topic(), t1)
  } finally { s.close() }
})

test('devices: Stop all has nothing to stop (phone pings are not agent work)', () => {
  assert.equal(devices.halt!({} as never), 0)
})

test('mintLocalDevice is gone: a device row only comes from pairing', async () => {
  assert.equal('mintLocalDevice' in (await import('./index.js')), false)
})

test('devices: a refused re-pair keeps the code; an expired row can be re-paired, a live one cannot', async () => {
  const s = await liveServer()
  try {
    const start = async () => ((await (await fetch(s.base + '/api/devices/pair/start', { method: 'POST', headers: s.owner, body: JSON.stringify({ phone: true, url: 'http://home.ts.net' }) })).json()) as { code: string }).code
    const complete = (code: string, machineId: string) => fetch(s.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'Work Mac', platform: 'darwin', machineId }) })
    mintTestDevice(s.ctx, 'm-exp', 'Work Mac', 'darwin')
    const code = await start()
    const bad = code === '000000' ? '111111' : '000000'
    const w = await complete(bad, 'm-exp') // a wrong code learns nothing about paired ids
    assert.equal(w.status, 400)
    assert.equal(((await w.json()) as { reason: string }).reason, 'wrong')
    assert.equal((await complete(code, 'm-exp')).status, 409) // live row: refused...
    assert.equal((await complete(code, 'm-new')).status, 200) // ...and the code was not spent
    s.rows.put({ ...s.rows.get('m-exp')!, expiresAt: Date.now() - 1 }) // 30 days idle
    const r = await complete(await start(), 'm-exp')
    assert.equal(r.status, 200)
    const { deviceToken } = (await r.json()) as { deviceToken: string }
    assert.equal((await fetch(s.base + '/api/agents', { headers: s.dev(deviceToken) })).status, 200)
    s.rows.put({ ...s.rows.get('m-exp')!, revokedAt: Date.now() } as never) // a revoked row is replaceable too
    assert.equal((await complete(await start(), 'm-exp')).status, 200)
  } finally { s.close() }
})

test('devices: /me says whether the computer is online (boathouse-daemon join confirms with it); leaving drops it from the list', async () => {
  const s = await liveServer()
  try {
    const { code } = (await (await fetch(s.base + '/api/devices/pair/start', { method: 'POST', headers: s.owner, body: JSON.stringify({ phone: true, url: 'http://100.64.0.9:4000', grant: 'owner' }) })).json()) as { code: string }
    const done = (await (await fetch(s.base + '/pair/complete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'linux-box', platform: 'linux', machineId: 'm-box' }) })).json()) as { deviceToken: string }
    const me = async () => (await (await fetch(s.base + '/api/devices/me', { headers: s.dev(done.deviceToken) })).json()) as { deviceId: string; online: boolean }
    assert.deepEqual(await me(), { ...(await me()), deviceId: 'm-box', online: false })
    s.ctx.bridge.hello('m-box', { label: 'linux-box', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'linux' }, false)
    assert.equal((await me()).online, true)
    const listed = (await (await fetch(s.base + '/api/devices', { headers: s.owner })).json()) as { id: string; online: boolean }[]
    assert.equal(listed.find((d) => d.id === 'm-box')?.online, true) // Settings > Devices shows it online
    assert.equal((await fetch(s.base + '/api/devices/me', { method: 'DELETE', headers: s.dev(done.deviceToken) })).status, 200)
    const after = (await (await fetch(s.base + '/api/devices', { headers: s.owner })).json()) as { id: string }[]
    assert.ok(!after.some((d) => d.id === 'm-box'), 'no offline ghost row after the computer leaves')
  } finally { s.close() }
})
