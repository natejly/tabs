import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { allow, checkToken, gatewayRoutes, limits, mintToken } from './gateway.js'
import { parse, signature, sessionServers, store, type Wire } from './model.js'
import { resolveValue } from './agentadd.js'

const loop = { incoming: { socket: { remoteAddress: '127.0.0.1' } } }

test('gateway: tokens are per session and server, rate limited, and the route refuses browsers and strangers', async () => {
  const seen: { auth?: string; body: string }[] = []
  const up = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { seen.push({ auth: req.headers['x-api'] as string, body: b }); res.setHeader('content-type', 'application/json'); res.setHeader('www-authenticate', 'Bearer x'); res.end('{"ok":true}') }) })
  await new Promise<void>((ok) => up.listen(0, '127.0.0.1', ok))
  const m = makeCtx(new FakeClaude([]))
  const ctx = m.ctx
  try {
    const url = `http://127.0.0.1:${(up.address() as AddressInfo).port}/mcp`
    const r = store(ctx).put(parse(ctx, { name: 'docs', type: 'http', url, enabled: true, headers: { 'X-Api': { value: 'upstream-secret', secret: true } } }))
    store(ctx).put({ ...r, approvedSig: signature(r) })
    const app = new Hono(); gatewayRoutes(app, ctx)
    const go = (name: string, token: string | undefined, h: Record<string, string> = {}, env: unknown = loop) => app.request(`http://127.0.0.1/mcp/up/${name}`, { method: 'POST', body: '{"x":1}', headers: { 'content-type': 'application/json', host: '127.0.0.1:4000', ...(token ? { authorization: `Bearer ${token}` } : {}), ...h } }, env)
    const tok = mintToken(ctx, 's1', 'docs')
    assert.equal((await go('docs', tok)).status, 404, 'off by default')
    ctx.settings.put({ plugins: { 'code-mcp': { share: true, gateway: true } } }, 'owner')
    const ok = await go('docs', tok)
    assert.equal(ok.status, 200)
    assert.equal(ok.headers.get('www-authenticate'), null, 'upstream auth challenge is not passed on')
    assert.deepEqual(seen[0], { auth: 'upstream-secret', body: '{"x":1}' }, 'the upstream header is added by Tabs')
    assert.equal(checkToken(ctx, tok, 'docs'), 's1')
    assert.equal(checkToken(ctx, tok, 'other'), undefined, 'a token is for one server')
    assert.equal((await go('docs', 's1.deadbeef')).status, 401)
    assert.equal((await go('docs', undefined)).status, 401)
    assert.equal((await go('docs', tok, { origin: 'http://evil.example' })).status, 403, 'a web page is refused')
    assert.equal((await go('docs', tok, { host: 'evil.example' })).status, 403, 'rebinding host is refused')
    assert.equal((await go('docs', tok, {}, {})).status, 403, 'not a loopback peer')
    // a session config carries the gateway, never the upstream URL or secret
    const w = sessionServers(ctx, { id: 's1' }).servers.docs as Extract<Wire, { type: 'http' }>
    assert.match(w.url, /\/mcp\/up\/docs$/)
    assert.equal(JSON.stringify(w).includes('upstream-secret'), false)
    const old = limits.perMinute; limits.perMinute = 2
    assert.equal(allow(ctx, 'x', 1000) && allow(ctx, 'x', 1001), true)
    assert.equal(allow(ctx, 'x', 1002), false)
    assert.equal(allow(ctx, 'x', 62_000), true)
    limits.perMinute = old
  } finally { up.close(); m.cleanup() }
})

test('agent-added servers: a credential never comes as a plain value', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const notes: string[] = []
    await assert.rejects(resolveValue(m.ctx, 'a', 'Authorization', { value: 'Bearer abc' }, undefined, notes), /looks like a credential/)
    assert.deepEqual(await resolveValue(m.ctx, 'a', 'X-Key', { env: 'MY_KEY' }, undefined, notes), { value: '${MY_KEY}' })
    assert.deepEqual(await resolveValue(m.ctx, 'a', 'X-Mode', { value: 'fast' }, undefined, notes), { value: 'fast' })
    await assert.rejects(resolveValue(m.ctx, 'a', 'X-Key', { secretRef: 'nope' }, undefined, notes), /no saved secret/)
    await assert.rejects(resolveValue(m.ctx, 'a', 'X-Key', { stored: true }, undefined, notes), /no stored value/)
    assert.equal(await resolveValue(m.ctx, 'a', 'X-Key', { stored: true }, { value: 'x', secret: true }, notes), null)
  } finally { m.cleanup() }
})
