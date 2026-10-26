import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { createApp } from './http.js'
import { ensureToken } from './config.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}

test('H5: a paired device is refused the host-level config, skills and vault routes but keeps chat-level controls', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dev = { authorization: 'Bearer dev-token', 'content-type': 'application/json' }
  const main = ctx.agents.ensureMain().id
  try {
    const hit = (method: string, p: string, body: unknown = {}) => fetch(base + p, { method, headers: dev, body: JSON.stringify(body) }).then((r) => r.status)
    assert.equal(await hit('PUT', '/api/claude-code/config'), 403)
    assert.equal(await hit('POST', '/api/skills/install', { path: '/tmp/x' }), 403)
    assert.equal(await hit('POST', '/api/vault', { name: 'a', value: 'b' }), 403)
    assert.equal(await hit('PATCH', '/api/vault/x', { value: 'b' }), 403)
    assert.equal(await hit('DELETE', '/api/vault/x'), 403)
    for (const [m, p, b] of [['PATCH', `/api/agents/${main}`, { skipPermissions: true }], ['PUT', '/api/settings', {}], ['POST', '/api/coding/terminals/t1/input', { data: 'x' }]] as const) assert.notEqual(await hit(m, p, b), 403, p) // chat-level controls stay open
  } finally { server.close(); cleanup() }
})
