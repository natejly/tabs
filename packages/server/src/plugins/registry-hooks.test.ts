import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../http.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import type { PluginManifest } from './types.js'

const tool = (name: string, extra: object = {}) =>
  ({ name, description: `does ${name}`, properties: {}, required: [], summary: () => name, run: async () => 'ok', ...extra }) as PluginManifest['tools'][number]
const plug = (id: string, provider: string, extra: Partial<PluginManifest> = {}): PluginManifest => ({
  id, name: id, icon: 'x', version: '1', description: 'd', hot: [], outbound: [], defaultEnabled: false, connection: { provider } as PluginManifest['connection'],
  tools: [tool('t_read', { readOnly: true }), tool('t_write'), tool('t_both', { readOnly: true })], ...extra,
})
const H = { authorization: 'Bearer tok' }
const put = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.request(path, { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('hook 1: a readOnly tool of an mcp plugin defaults to Allow; others and outbound ones still Ask', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('mcp:a', 'mcp', { outbound: ['t_both'] }), plug('mcp:b', 'mcp', { risk: { outbound: ['t_both'] } } as Partial<PluginManifest>)])
  assert.equal(ctx.plugins.defaultPolicy('mcp:a', 't_read'), 'allow')
  assert.equal(ctx.plugins.defaultPolicy('mcp:a', 't_write'), 'ask')
  assert.equal(ctx.plugins.defaultPolicy('mcp:a', 't_both'), 'ask') // outbound beats readOnly
  assert.equal(ctx.plugins.defaultPolicy('mcp:b', 't_both'), 'ask') // risk.outbound too
  assert.equal(ctx.plugins.defaultPolicy('mcp:a', 'unknown'), 'ask')
  assert.equal(ctx.plugins.policy('mcp:a', 't_read'), 'allow')
  ctx.settings.put({ toolPolicy: { t_read: 'block' } }, 'owner') // an owner override still wins
  assert.equal(ctx.plugins.policy('mcp:a', 't_read'), 'block')
  cleanup()
})

test('hook 1: other providers are unchanged', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('g', 'google', { outbound: ['t_write'] })])
  assert.equal(ctx.plugins.defaultPolicy('g', 't_read'), 'allow')
  assert.equal(ctx.plugins.defaultPolicy('g', 't_write'), 'ask')
  assert.equal(ctx.plugins.defaultPolicy('nope', 't_read'), 'allow')
  cleanup()
})

test('hook 1: PUT stores only differences from the new default', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('mcp:a', 'mcp')])
  const app = createApp(ctx, 'tok')
  assert.equal((await put(app, '/api/apps/mcp:a/tools/t_read', { policy: 'allow' })).status, 200)
  assert.ok(!('t_read' in ctx.settings.get().toolPolicy)) // Allow is the default: nothing stored
  await put(app, '/api/apps/mcp:a/tools/t_read', { policy: 'ask' })
  assert.equal(ctx.settings.get().toolPolicy.t_read, 'ask')
  await put(app, '/api/apps/mcp:a/tools/t_write', { policy: 'ask' })
  assert.ok(!('t_write' in ctx.settings.get().toolPolicy))
  cleanup()
})
