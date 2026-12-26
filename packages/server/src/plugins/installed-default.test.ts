import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginManifest } from './types.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { kvSet } from '../db.js'

const app = (id: string): PluginManifest => ({ id, name: id, icon: 'plug', version: '1', description: 'd', tools: [], hot: [], outbound: [], defaultEnabled: false, connection: { provider: 'mcp' } })

test('installed apps default on for every Bot, old lists included; a switch the owner flipped off stays off', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const bot = (id: string) => ctx.plugins.idsFor(ctx.agents.get(id)!)
  const old = ctx.agents.create({ name: 'Old', instructions: 'x', plugins: ['memory', 'files'] }) // a smaller list from an older version
  const chose = ctx.agents.create({ name: 'Chose', instructions: 'x', plugins: ['memory'] })
  ctx.agents.switchedOff(chose.id, ['mcp:old'])
  ctx.plugins.register(app('mcp:old'))
  ctx.plugins.syncInstalled()
  assert.ok(bot(old.id).includes('mcp:old'))
  assert.ok(bot(old.id).includes('imessage')) // built-in connections too
  assert.ok(!bot(chose.id).includes('mcp:old'))
  assert.ok(bot(chose.id).includes('imessage'))

  ctx.plugins.register(app('mcp:new')) // live install: on for existing Bots
  assert.ok(bot(old.id).includes('mcp:new') && bot(chose.id).includes('mcp:new'))
  assert.ok(ctx.agents.create({ name: 'B', instructions: 'y' }).plugins?.includes('mcp:new')) // and new Bots

  ctx.agents.update(old.id, { plugins: bot(old.id).filter((i) => i !== 'mcp:new') })
  ctx.agents.switchedOff(old.id, ['mcp:new'])
  ctx.plugins.syncInstalled() // a reboot must not re-enable it
  ctx.plugins.unregister('mcp:new'); ctx.plugins.register(app('mcp:new')) // nor removing and adding it again
  assert.ok(!bot(old.id).includes('mcp:new'))
  assert.ok(bot(chose.id).includes('mcp:new'))

  ctx.agents.update(old.id, { plugins: [...bot(old.id), 'mcp:new'] }) // turned on again: no longer "off"
  assert.ok(!ctx.agents.get(old.id)!.pluginsOff?.includes('mcp:new'))
  cleanup()
})

test('catching up reads the switches flipped before pluginsOff existed from the audit log; the latest one counts', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.create({ name: 'A', instructions: 'x', plugins: ['memory'] })
  ctx.audit.log('app_toggled', a.id, { pluginId: 'google', enabled: false })
  ctx.audit.log('app_toggled', a.id, { pluginId: 'imessage', enabled: false })
  ctx.audit.log('app_toggled', a.id, { pluginId: 'imessage', enabled: true })
  kvSet(ctx.db, 'plugins.everyBot', '') // a data folder from before this version
  ctx.plugins.syncInstalled()
  const got = ctx.agents.get(a.id)!
  assert.deepEqual(got.pluginsOff, ['google'])
  assert.ok(!got.plugins!.includes('google'))
  assert.ok(got.plugins!.includes('imessage') && got.plugins!.includes('boathouse-browser') && got.plugins!.includes('claude-code'))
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
