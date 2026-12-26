import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kvGet } from '../db.js'
import { createApp } from '../http.js'
import { defaultOn } from './registry.js'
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

// Hook 2: autoEnable:false
const inst = (id: string, extra: Partial<PluginManifest> = {}): PluginManifest => plug(id, 'mcp', { tools: [], ...extra })
const botIds = (ctx: ReturnType<typeof makeCtx>['ctx']) => ctx.agents.list().filter((a) => a.kind === 'bot').map((a) => ctx.plugins.idsFor(a))
const seenSet = (ctx: ReturnType<typeof makeCtx>['ctx']): string[] => JSON.parse(kvGet(ctx.db, 'plugins.installedSeen') ?? '[]')

test('hook 2: autoEnable:false is on no Bot after a live register, a new Bot, or a reboot; the control is on for all', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.agents.create({ name: 'A', instructions: 'x' })
  ctx.plugins.syncInstalled()
  ctx.plugins.register(inst('mcp:manual', { autoEnable: false }))
  ctx.plugins.register(inst('mcp:control'))
  for (const ids of botIds(ctx)) { assert.ok(!ids.includes('mcp:manual')); assert.ok(ids.includes('mcp:control')) }
  const b = ctx.agents.create({ name: 'B', instructions: 'y' })
  assert.ok(!ctx.plugins.idsFor(b).includes('mcp:manual'))
  assert.ok(ctx.plugins.idsFor(b).includes('mcp:control'))
  assert.ok(!ctx.plugins.defaultIds().includes('mcp:manual'))
  assert.equal(defaultOn(ctx.plugins.get('mcp:manual')!), false)
  assert.ok(!seenSet(ctx).includes('mcp:manual')) // never handed out, so it is when its setting changes
  ctx.plugins.syncInstalled()
  for (const ids of botIds(ctx)) assert.ok(!ids.includes('mcp:manual'))
  cleanup()
})

test('hook 2: syncInstalled (first boot with untouched-default Bots, and a later boot) skips autoEnable:false', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [inst('mcp:manual', { autoEnable: false }), inst('mcp:control')])
  const old = ctx.plugins.list().filter((m) => m.defaultEnabled || m.id === 'computer').map((m) => m.id)
  const fresh = ctx.agents.create({ name: 'F', instructions: 'x' })
  ctx.agents.update(fresh.id, { plugins: old })
  ctx.plugins.syncInstalled() // first boot
  const ids = () => ctx.plugins.idsFor(ctx.agents.get(fresh.id)!)
  assert.ok(ids().includes('mcp:control'))
  assert.ok(!ids().includes('mcp:manual'))
  assert.ok(!seenSet(ctx).includes('mcp:manual'))
  ctx.plugins.syncInstalled() // later boot
  assert.ok(!ids().includes('mcp:manual'))
  cleanup()
})

test('hook 2: defaultEnabled:true with autoEnable:false is a default for new Bots only', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.create({ name: 'A', instructions: 'x' })
  ctx.plugins.syncInstalled()
  const m = inst('mcp:dflt', { autoEnable: false, defaultEnabled: true })
  ctx.plugins.register(m)
  assert.ok(!ctx.plugins.idsFor(ctx.agents.get(a.id)!).includes('mcp:dflt')) // existing Bot unchanged
  assert.ok(ctx.plugins.defaultIds().includes('mcp:dflt'))
  assert.equal(defaultOn(m), true)
  assert.ok(ctx.plugins.idsFor(ctx.agents.create({ name: 'B', instructions: 'y' })).includes('mcp:dflt'))
  cleanup()
})
