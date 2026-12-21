import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'

// The phone's whole pairing path against a real HTTP server, with the exact requests BoathouseKit makes
// (ios/BoathouseKit/Sources/BoathouseKit/API.swift: pairComplete, then launch(): me, instance, refresh() and the /events stream).
test('pair flow: desktop code -> iOS /pair/complete -> the first calls the app makes', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const owner = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, owner).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const json = { 'content-type': 'application/json' }
  const start = async (body: object): Promise<{ code: string; url: string; expiresAt: number; grant: string }> => {
    const r = await fetch(`${base}/api/devices/pair/start`, { method: 'POST', headers: { ...json, authorization: `Bearer ${owner}` }, body: JSON.stringify(body) })
    assert.equal(r.status, 200)
    return (await r.json()) as never
  }
  // Same shape as PairCompleteRequest and BoathouseAPI.request: no Authorization (cleared), client header, JSON body.
  const complete = (code: string, extra: Record<string, string> = {}) =>
    fetch(`${base}/pair/complete`, { method: 'POST', headers: { ...json, 'x-boathouse-client': 'ios', ...extra }, body: JSON.stringify({ code, label: 'iPhone', platform: 'ios' }) })
  try {
    // The desktop's body (SettingsDevices.pairStart): the address and `phone` (only a phone code may pair as an iPhone); the code is 6 digits and the QR link is boathouse://pair?url=&code=.
    const s = await start({ phone: true, url: 'https://sliger-ubuntu.tail02c77c.ts.net' })
    assert.match(s.code, /^\d{6}$/)
    assert.equal(s.grant, 'device')
    assert.ok(s.expiresAt > Date.now())

    const r = await complete(s.code)
    assert.equal(r.status, 200)
    const paired = (await r.json()) as { deviceId: string; deviceToken: string; expiresAt: number; grant: string }
    // PairCompleteResponse: deviceId and deviceToken strings, expiresAt a ms number.
    assert.equal(typeof paired.deviceId, 'string')
    assert.match(paired.deviceToken, /^[0-9a-f]{64}$/)
    assert.equal(typeof paired.expiresAt, 'number')
    const h = { authorization: `Bearer ${paired.deviceToken}`, 'x-boathouse-client': 'ios' }
    const get = (p: string) => fetch(base + p, { headers: h })

    // launch(): validate (me), loadInstance, refresh (agents, crews, settings, previews, approvals)
    const me = (await (await get('/api/devices/me')).json()) as { deviceId: string; label: string; grant?: string }
    assert.deepEqual([me.deviceId, me.label, me.grant], [paired.deviceId, 'iPhone', undefined]) // limited device: no grant, so isOwner is false
    assert.equal((await get('/api/instance')).status, 200)
    for (const p of ['/api/agents', '/api/crews', '/api/settings', '/api/agents/previews', '/api/approvals', '/api/devices']) assert.equal((await get(p)).status, 200, p)
    const ac = new AbortController()
    const ev = await fetch(`${base}/events?since=0&activity=1`, { headers: h, signal: ac.signal })
    assert.equal(ev.status, 200)
    assert.match(ev.headers.get('content-type') ?? '', /text\/event-stream/)
    ac.abort()
    // A limited phone does not manage devices, but it keeps its own token fresh.
    assert.equal((await fetch(`${base}/api/devices/pair/start`, { method: 'POST', headers: { ...json, ...h }, body: JSON.stringify({ url: 'https://x.ts.net' }) })).status, 403)
    assert.equal((await fetch(`${base}/api/devices/me/refresh`, { method: 'POST', headers: h })).status, 200)

    // The code is single use, and a lost answer is retried with the same request.
    assert.deepEqual(await (await complete(s.code)).json(), paired)
    assert.equal((await fetch(`${base}/pair/complete`, { method: 'POST', headers: json, body: JSON.stringify({ code: s.code, label: 'Other', platform: 'ios' }) })).status, 400)

    // Owner code (`pnpm pair --owner`, Add a phone): 8 digits, and the paired phone acts as the owner.
    const o = await start({ phone: true, url: 'http://100.64.1.2:4000', grant: 'owner', label: 'Phone' })
    assert.match(o.code, /^\d{8}$/)
    const op = (await (await complete(o.code)).json()) as { deviceToken: string; grant: string }
    assert.equal(op.grant, 'owner')
    const ome = (await (await fetch(`${base}/api/devices/me`, { headers: { authorization: `Bearer ${op.deviceToken}` } })).json()) as { grant?: string; label: string }
    assert.deepEqual([ome.grant, ome.label], ['owner', 'Phone'])

    // Through Tailscale Serve the socket is loopback with the identity header: allowed. A forwarded request with no identity is not.
    const t = await start({ phone: true, url: 'https://sliger-ubuntu.tail02c77c.ts.net' })
    assert.equal((await complete(t.code, { 'tailscale-user-login': 'a@example.com', 'x-forwarded-for': '100.64.0.9' })).status, 200)
    const f = await start({ phone: true, url: 'https://sliger-ubuntu.tail02c77c.ts.net' })
    assert.equal((await complete(f.code, { 'x-forwarded-for': '203.0.113.9' })).status, 403)

    // One live code: a second pair/start replaces the first, so a client must not mint twice.
    const a = await start({ phone: true, url: 'https://x.ts.net' }), b = await start({ phone: true, url: 'https://x.ts.net' })
    assert.equal((await complete(a.code)).status, 400)
    assert.equal((await complete(b.code)).status, 200)
  } finally { server.close(); cleanup() }
})
