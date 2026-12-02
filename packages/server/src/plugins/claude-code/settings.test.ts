import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kvGet, kvSet } from '../../db.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import plugin from './index.js'
import { haltSessions } from './runner.js'
import { config, DEFAULT_CONFIG, saveConfig } from './store.js'

const setup = () => makeCtx(new FakeClaude([]))
type C = ReturnType<typeof setup>['ctx']
const stored = (ctx: C) => ctx.settings.get().plugins?.['claude-code']
const col = (ctx: C) => ctx.store<Record<string, unknown> & { id: string }>('claude_code_config')
const OLD = { ...DEFAULT_CONFIG, maxBudgetUsd: 2.5, idleCloseMin: 12, model: 'claude-x', cliPath: '/opt/claude', maxSessions: 5 }

test('no plugins value and no collection: defaults; migrate writes nothing', async () => {
  const { ctx, cleanup } = setup()
  try {
    const before = JSON.stringify(config(ctx))
    await plugin.migrate!(ctx)
    assert.equal(stored(ctx), undefined)
    assert.equal(kvGet(ctx.db, 'claude_code.config_synced'), undefined)
    assert.equal(JSON.stringify(config(ctx)), before)
    assert.equal('model' in config(ctx), false)
  } finally { cleanup() }
})

test('collection-only migrates into plugins with identical config and JSON; second sync is a no-op', async () => {
  const { ctx, cleanup } = setup()
  try {
    col(ctx).put({ ...OLD, id: 'main' })
    const before = JSON.stringify(config(ctx))
    await plugin.migrate!(ctx)
    assert.equal(stored(ctx)!.idleCloseMin, 12)
    assert.equal(stored(ctx)!.model, 'claude-x')
    assert.equal('repos' in stored(ctx)!, false)
    assert.equal(JSON.stringify(config(ctx)), before)
    const snap = JSON.stringify(ctx.settings.get().plugins)
    await plugin.migrate!(ctx)
    assert.equal(JSON.stringify(ctx.settings.get().plugins), snap)
    assert.ok(col(ctx).get('main'))
  } finally { cleanup() }
})

test('saveConfig writes both and round-trips; clearing text keys leaves them absent', () => {
  const { ctx, cleanup } = setup()
  try {
    saveConfig(ctx, OLD)
    assert.equal(config(ctx).cliPath, '/opt/claude')
    assert.equal(stored(ctx)!.maxBudgetUsd, 2.5)
    assert.equal(kvGet(ctx.db, 'claude_code.config_synced'), JSON.stringify(col(ctx).get('main')))
    const { cliPath: _c, model: _m, maxSessions: _s, ...cleared } = OLD
    saveConfig(ctx, cleared)
    const c = config(ctx)
    assert.equal('cliPath' in c, false)
    assert.equal('model' in c, false)
    assert.equal(c.maxSessions, 4) // plugins held one: written as the effective default
    assert.equal(stored(ctx)!.cliPath, '')
  } finally { cleanup() }
})

test('collection rewritten by an older build after a sync is copied again', async () => {
  const { ctx, cleanup } = setup()
  try {
    saveConfig(ctx, OLD)
    col(ctx).put({ ...OLD, idleCloseMin: 99, id: 'main' })
    await plugin.migrate!(ctx)
    assert.equal(config(ctx).idleCloseMin, 99)
    assert.equal(stored(ctx)!.idleCloseMin, 99)
  } finally { cleanup() }
})

test('invalid plugins values are ignored', () => {
  const { ctx, cleanup } = setup()
  try {
    col(ctx).put({ ...OLD, id: 'main' })
    ctx.settings.put({ plugins: { 'claude-code': { idleCloseMin: 7 } } }, 'owner')
    assert.equal(config(ctx).idleCloseMin, 7)
    // the settings store rejects bad values, so write the blob around it
    const raw = JSON.parse(kvGet(ctx.db, 'settings')!)
    raw.plugins['claude-code'] = { idleCloseMin: 1.5, stallMin: 5000, auth: 'x', model: '' }
    kvSet(ctx.db, 'settings', JSON.stringify(raw))
    assert.equal(config(ctx).idleCloseMin, 12)
    assert.equal(config(ctx).stallMin, 5)
    assert.equal(config(ctx).auth, 'cli')
    assert.equal(config(ctx).model, 'claude-x')
  } finally { cleanup() }
})

test('per-session budget: unset by default; a set value round-trips; clearing it (or 0) means no cap', () => {
  const { ctx, cleanup } = setup()
  try {
    assert.equal('maxBudgetUsd' in DEFAULT_CONFIG, false)
    assert.equal(config(ctx).maxBudgetUsd, undefined)
    saveConfig(ctx, OLD)
    assert.equal(config(ctx).maxBudgetUsd, 2.5)
    const { maxBudgetUsd: _b, ...cleared } = OLD
    saveConfig(ctx, cleared)
    assert.equal(stored(ctx)!.maxBudgetUsd, 0) // plugins held one: 0 is its "no cap"
    assert.equal('maxBudgetUsd' in config(ctx), false)
    saveConfig(ctx, { ...OLD, maxBudgetUsd: 0 })
    assert.equal('maxBudgetUsd' in config(ctx), false)
  } finally { cleanup() }
})

test('migration: a stored $10 (the old default every save persisted) is dropped once; other values and a later explicit $10 survive', async () => {
  const { ctx, cleanup } = setup()
  try {
    saveConfig(ctx, { ...OLD, maxBudgetUsd: 10 })
    assert.equal(config(ctx).maxBudgetUsd, 10)
    await plugin.migrate!(ctx)
    assert.equal('maxBudgetUsd' in config(ctx), false)
    assert.equal('maxBudgetUsd' in col(ctx).get('main')!, false)
    assert.equal(stored(ctx)!.maxBudgetUsd, 0)
    assert.equal(config(ctx).idleCloseMin, 12) // nothing else touched
    saveConfig(ctx, { ...config(ctx), maxBudgetUsd: 10 }) // the owner sets $10 on purpose
    await plugin.migrate!(ctx) // next boot
    assert.equal(config(ctx).maxBudgetUsd, 10)
  } finally { cleanup() }
  const b = setup()
  try {
    saveConfig(b.ctx, OLD)
    await plugin.migrate!(b.ctx)
    assert.equal(config(b.ctx).maxBudgetUsd, 2.5)
  } finally { b.cleanup() }
})

test('turn cap: unset by default; a set value round-trips; clearing it (or 0) means no cap', () => {
  const { ctx, cleanup } = setup()
  try {
    assert.equal('turnCapMin' in DEFAULT_CONFIG, false)
    assert.equal('turnCapMin' in config(ctx), false)
    saveConfig(ctx, { ...OLD, turnCapMin: 45 })
    assert.equal(config(ctx).turnCapMin, 45)
    assert.equal(stored(ctx)!.turnCapMin, 45)
    saveConfig(ctx, OLD)
    assert.equal(stored(ctx)!.turnCapMin, 0) // plugins held one: 0 is its "no cap"
    assert.equal('turnCapMin' in config(ctx), false)
    saveConfig(ctx, { ...OLD, turnCapMin: 0 })
    assert.equal('turnCapMin' in config(ctx), false)
  } finally { cleanup() }
})

test('migration: a stored 120 min turn cap (the old default every save persisted) is dropped once; other values and a later explicit 120 survive', async () => {
  const { ctx, cleanup } = setup()
  try {
    saveConfig(ctx, { ...OLD, turnCapMin: 120 })
    assert.equal(config(ctx).turnCapMin, 120)
    await plugin.migrate!(ctx)
    assert.equal('turnCapMin' in config(ctx), false)
    assert.equal('turnCapMin' in col(ctx).get('main')!, false)
    assert.equal(stored(ctx)!.turnCapMin, 0)
    assert.equal(config(ctx).idleCloseMin, 12) // nothing else touched
    assert.equal(kvGet(ctx.db, 'claude_code.turncap_unset_v1'), '1')
    saveConfig(ctx, { ...config(ctx), turnCapMin: 120 }) // the owner sets 120 on purpose
    await plugin.migrate!(ctx) // next boot
    assert.equal(config(ctx).turnCapMin, 120)
  } finally { cleanup() }
  const b = setup()
  try {
    saveConfig(b.ctx, { ...OLD, turnCapMin: 60 })
    await plugin.migrate!(b.ctx)
    assert.equal(config(b.ctx).turnCapMin, 60)
  } finally { b.cleanup() }
})

test('manifest: safety keys excluded, halt and iOS bespoke, no cards', () => {
  const keys = plugin.settings!.fields.map((f) => f.key)
  assert.deepEqual(keys, ['maxBudgetUsd', 'idleCloseMin', 'stallMin', 'turnCapMin', 'maxSessions', 'auth', 'model', 'cliPath', 'defaultAgentId', 'notify', 'codingReportTo', 'globalSetup'])
  for (const k of ['repos', 'permissions', 'interactive']) assert.ok(!keys.includes(k))
  assert.equal(plugin.halt, haltSessions)
  assert.equal(plugin.client?.ios, 'bespoke')
  assert.equal(plugin.cards, undefined)
})

test('globalSetup: a paired device cannot turn it on; the owner can', () => {
  const { ctx, cleanup } = setup()
  try {
    assert.throws(() => ctx.settings.put({ plugins: { 'claude-code': { globalSetup: true } } }, 'device'), /home device/)
    assert.equal(ctx.settings.pluginSetting('claude-code', 'globalSetup'), false)
    ctx.settings.put({ plugins: { 'claude-code': { globalSetup: true } } }, 'owner')
    assert.equal(ctx.settings.pluginSetting('claude-code', 'globalSetup'), true)
  } finally { cleanup() }
})
