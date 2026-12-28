import { dataRootId } from '@tabs/protocol/dataroot'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { WebSocket } from 'ws'
import { attachBind, bindHosts, closeExtra, listenExtra, LOCAL_HOST } from './bind.js'
import { ensureToken } from './config.js'
import { createApp } from './http.js'
import { FakeClaude, makeCtx } from './testutil.js'
import { upgradeListener } from './upgrade.js'

// Every route the server mounts must refuse an unauthenticated caller unless it is on this list. Public routes authenticate themselves (pairing code, hook secret, machine credential).
const PUBLIC = new Set(['/health', '/hooks/:id', '/hooks/workflows/:name', '/open', '/pair/complete', '/capture', '/claude-code-hook/:id', '/api/ssh/askpass', '/device-proof']) // device-proof: a hash-keyed answer for the desktop choosing a route; askpass: loopback and a one-run secret (sshenv)
const isPublic = (path: string) => PUBLIC.has(path) || path.startsWith('/uc/') || path === '/uc'

test('auth surface: every non-public route is 401 without a token and with a bogus one', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'owner-tok')
  try {
    const routes = app.routes.filter((r) => r.method !== 'ALL' && r.method !== 'OPTIONS')
    assert.ok(routes.length > 100, `only ${routes.length} routes enumerated`)
    const bad: string[] = []
    for (const r of routes) {
      if (isPublic(r.path)) continue
      const url = r.path.replace(/:[^/]+/g, 'x').replace(/\*/g, 'x')
      for (const headers of [{} as Record<string, string>, { authorization: 'Bearer bogus' }]) {
        const res = await app.request(url, { method: r.method, headers })
        // /mcp checks loopback, Host and Origin before the token (#1088), so a bare request is refused with 403, not 401.
        // /pair/tailnet (opt-in pairing without a code, 10f922ab4) takes no token: it checks for a direct tailnet socket first, so anyone else is 403 too. So does /pair/vouch, which only says whether the app here made a nonce.
        const want = r.path === '/mcp' || r.path === '/mcp/pair' || r.path === '/pair/tailnet' || r.path === '/pair/vouch' ? 403 : 401
        if (res.status !== want) bad.push(`${r.method} ${r.path} -> ${res.status} (${Object.keys(headers).length ? 'bogus' : 'none'})`)
        res.body?.cancel().catch(() => {})
      }
    }
    assert.deepEqual(bad, [])
    // The outbox cancel routes moved money-adjacent state once; pin them by name.
    for (const p of ['/api/apps/google/outbox/x/cancel', '/api/apps/imessage/outbox/x/cancel']) assert.equal((await app.request(p, { method: 'POST' })).status, 401, p)
  } finally { cleanup() }
})

test('websocket upgrades: no or invalid bearer subprotocol is refused; Origin null is refused even with a valid token', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: LOCAL_HOST })
  server.on('upgrade', upgradeListener(ctx))
  await new Promise((r) => server.once('listening', r))
  const port = (server.address() as AddressInfo).port
  const settle = (w: WebSocket) => new Promise<number>((res) => {
    w.once('open', () => (w.close(), res(101)))
    w.once('unexpected-response', (_q, r) => res(r.statusCode ?? 0))
    w.once('error', () => res(0))
  })
  const paths = ['/api/agents/x/display/ws', '/api/coding/terminals/x/ws']
  try {
    for (const p of paths) {
      const u = `ws://${LOCAL_HOST}:${port}${p}`
      assert.equal(await settle(new WebSocket(u)), 401, `${p} no token`)
      assert.equal(await settle(new WebSocket(u, ['bearer.wrong'])), 401, `${p} wrong token`)
      assert.equal(await settle(new WebSocket(u, [`bearer.${token}`], { headers: { Origin: 'null' } })), 403, `${p} Origin null`)
    }
  } finally {
    ;(server as unknown as Server).closeAllConnections()
    server.close()
    cleanup()
  }
})

test('/health reports the data root id (not the path) to loopback callers only', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok')
    const local = await (await app.request('/health', {}, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })).json() as { dataRootId?: string }
    assert.equal(local.dataRootId, dataRootId(ctx.cfg.dataRoot))
    assert.ok(!JSON.stringify(local).includes(ctx.cfg.dataRoot))
    const remote = await (await app.request('/health', {}, { incoming: { socket: { remoteAddress: '100.64.0.5' } } })).json() as object
    assert.ok(!('dataRootId' in remote))
    // the smoke test of a packaged build reads the version and commit the same way: loopback only
    assert.equal(typeof (local as { version?: unknown }).version, 'string')
    assert.equal(typeof (local as { commit?: unknown }).commit, 'string')
    assert.ok(!('version' in remote) && !('commit' in remote))
  } finally { cleanup() }
})

test('buildInfo: the bundled values, else dev / unknown', async () => {
  const { buildInfo } = await import('./buildInfo.js')
  assert.deepEqual(buildInfo({ version: '1.2.3', commit: 'abc' }), { version: '1.2.3', commit: 'abc' })
  assert.deepEqual(buildInfo({}), { version: 'dev', commit: 'unknown' })
})

test('CORS: Origin null gets no allow-origin header; the dev server origin does', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const app = createApp(ctx, 'tok')
  try {
    assert.equal((await app.request('/health', { headers: { Origin: 'null' } })).headers.get('access-control-allow-origin'), null)
    assert.equal((await app.request('/health', { headers: { Origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null)
    assert.equal((await app.request('/health', { headers: { Origin: 'http://localhost:5173' } })).headers.get('access-control-allow-origin'), 'http://localhost:5173')
    const pre = await app.request('/api/agents', { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'GET' } })
    assert.equal(pre.headers.get('access-control-allow-origin'), null)
  } finally { cleanup() }
})

test('bind: loopback by default; listenExtra refuses anything outside the tailnet range and binds nothing', async () => {
  assert.deepEqual(bindHosts(), [LOCAL_HOST])
  assert.equal(LOCAL_HOST, '127.0.0.1')
  attachBind(54321, (() => new Response('')) as never, () => {}) // a port is set so the refusal is the host check, not "not attached"
  try {
    for (const h of ['0.0.0.0', '192.168.1.5', '::']) {
      assert.deepEqual(await listenExtra(h), { restartRequired: true }, h)
      assert.deepEqual(bindHosts(), [LOCAL_HOST], h)
    }
  } finally { closeExtra() }
})
