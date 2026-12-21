import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../http.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import type { PluginManifest } from './types.js'

const tool = (name: string) =>
  ({ name, description: `does ${name}`, properties: {}, required: [], summary: () => name, run: async () => 'ok' }) as PluginManifest['tools'][number]
const plug = (id: string, extra: Partial<PluginManifest> = {}): PluginManifest => ({
  id, name: id, icon: 'x', version: '1', description: 'd', hot: [], outbound: [], defaultEnabled: false,
  connection: { provider: 'google' } as PluginManifest['connection'], tools: [tool('t_risky'), tool('t_plain'), tool('t_send')], ...extra,
})
const H = { authorization: 'Bearer tok' }
const put = (app: ReturnType<typeof createApp>, path: string, body: unknown) =>
  app.request(path, { method: 'PUT', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('noAllow: a stored Allow reads back as Ask; Block stays Block', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('p', { risk: { noAllow: ['t_risky'] } })])
  ctx.settings.put({ toolPolicy: { t_risky: 'allow', t_plain: 'allow' } }, 'owner')
  assert.equal(ctx.plugins.policy('p', 't_risky'), 'ask')
  assert.equal(ctx.plugins.policy('p', 't_plain'), 'allow')
  ctx.settings.put({ toolPolicy: { t_risky: 'block' } }, 'owner')
  assert.equal(ctx.plugins.policy('p', 't_risky'), 'block')
  cleanup()
})

test('noAllow: PUT allow is 400; ask and block succeed', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('p', { risk: { noAllow: ['t_risky'] } })])
  const app = createApp(ctx, 'tok')
  const r = await put(app, '/api/apps/p/tools/t_risky', { policy: 'allow' })
  assert.equal(r.status, 400)
  assert.ok(!('t_risky' in ctx.settings.get().toolPolicy))
  assert.equal((await put(app, '/api/apps/p/tools/t_risky', { policy: 'block' })).status, 200)
  assert.equal(ctx.settings.get().toolPolicy.t_risky, 'block')
  assert.equal((await put(app, '/api/apps/p/tools/t_risky', { policy: 'ask' })).status, 200)
  assert.equal(ctx.settings.get().toolPolicy.t_risky, 'ask') // not outbound, so Ask differs from the default and is stored
  cleanup()
})

test('noAllow: a plugin without it (and an outbound tool) still accepts Allow', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plug('p', { outbound: ['t_send'] })])
  const app = createApp(ctx, 'tok')
  assert.equal((await put(app, '/api/apps/p/tools/t_send', { policy: 'allow' })).status, 200)
  assert.equal(ctx.settings.get().toolPolicy.t_send, 'allow')
  assert.equal(ctx.plugins.policy('p', 't_send'), 'allow')
  cleanup()
})
