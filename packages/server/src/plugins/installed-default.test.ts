import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginManifest } from './types.js'
import { FakeClaude, makeCtx } from '../testutil.js'

const app = (id: string): PluginManifest => ({ id, name: id, icon: 'plug', version: '1', description: 'd', tools: [], hot: [], outbound: [], defaultEnabled: false, connection: { provider: 'mcp' } })

test('installed apps default on for every Bot; an explicit disable survives; first boot only touches untouched-default Bots', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.create({ name: 'A', instructions: 'x' })
  const old = ctx.plugins.list().filter((m) => m.defaultEnabled || m.id === 'computer').map((m) => m.id)
  const fresh = ctx.agents.create({ name: 'F', instructions: 'x' }) // exactly the old defaults: untouched
  ctx.agents.update(fresh.id, { plugins: old })
  const custom = ctx.agents.create({ name: 'C', instructions: 'x' })
  ctx.agents.update(custom.id, { plugins: old.slice(2) }) // owner turned one off
  ctx.agents.update(a.id, { plugins: old.slice(2) })
  const bot = () => ctx.agents.get(a.id)!
  ctx.plugins.register(app('mcp:old'))
  ctx.plugins.syncInstalled() // first boot: seeds the seen set; only untouched-default Bots get installed apps
  assert.ok(!ctx.plugins.idsFor(bot()).includes('mcp:old'))
  assert.ok(ctx.plugins.idsFor(ctx.agents.get(fresh.id)!).includes('mcp:old'))
  assert.ok(!ctx.plugins.idsFor(ctx.agents.get(custom.id)!).includes('mcp:old'))

  ctx.plugins.register(app('mcp:new')) // live install: on for existing Bots
  assert.ok(ctx.plugins.idsFor(bot()).includes('mcp:new'))
  assert.ok(ctx.agents.create({ name: 'B', instructions: 'y' }).plugins?.includes('mcp:new')) // and new Bots

  ctx.agents.update(a.id, { plugins: ctx.plugins.idsFor(bot()).filter((i) => i !== 'mcp:new') }) // owner turns it off for A
  ctx.plugins.syncInstalled() // a reboot must not re-enable it
  assert.ok(!ctx.plugins.idsFor(bot()).includes('mcp:new'))
  cleanup()
})

// Boot safety declarations (checkSafety): strict in production.
import { checkDeclarations } from './registry.js'
const bare = (id: string, tools: PluginManifest['tools'], extra: Partial<PluginManifest> = {}): PluginManifest => ({ id, name: id, icon: 'x', version: '1', description: 'd', hot: [], outbound: [], defaultEnabled: false, tools, ...extra })
const tool = (extra: Record<string, unknown>) => ({ name: 't', description: 'd', properties: {}, required: [], summary: () => 't', run: async () => '', ...extra }) as PluginManifest['tools'][number]

test('checkDeclarations: skipApproval on a non-allowlisted plugin fails at boot', () => {
  assert.throws(() => checkDeclarations([bare('rogue', [tool({ skipApproval: () => true })])]), /skipApproval/)
})
test('checkDeclarations: a static host_* surface needs the host_shell capability', () => {
  assert.throws(() => checkDeclarations([bare('rogue', [tool({ surface: 'host_shell' })])]), /host_shell/)
  assert.doesNotThrow(() => checkDeclarations([bare('ok', [tool({ surface: 'host_shell' })], { capabilities: ['host_shell'] })]))
})
