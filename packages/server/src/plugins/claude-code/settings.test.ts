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
const OLD = { ...DEFAULT_CONFIG, model: 'claude-x', cliPath: '/opt/claude', defaultAgentId: 'b1' }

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
    assert.equal(stored(ctx)!.defaultAgentId, 'b1')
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
    assert.equal(stored(ctx)!.model, 'claude-x')
    assert.equal(kvGet(ctx.db, 'claude_code.config_synced'), JSON.stringify(col(ctx).get('main')))
    const { cliPath: _c, model: _m, ...cleared } = OLD
    saveConfig(ctx, cleared)
    const c = config(ctx)
    assert.equal('cliPath' in c, false)
    assert.equal('model' in c, false)
    assert.equal(stored(ctx)!.cliPath, '')
  } finally { cleanup() }
})

test('collection rewritten by an older build after a sync is copied again', async () => {
  const { ctx, cleanup } = setup()
  try {
    saveConfig(ctx, OLD)
    col(ctx).put({ ...OLD, defaultAgentId: 'b2', id: 'main' })
    await plugin.migrate!(ctx)
    assert.equal(config(ctx).defaultAgentId, 'b2')
    assert.equal(stored(ctx)!.defaultAgentId, 'b2')
  } finally { cleanup() }
})

test('invalid plugins values are ignored', () => {
  const { ctx, cleanup } = setup()
  try {
    col(ctx).put({ ...OLD, id: 'main' })
    ctx.settings.put({ plugins: { 'claude-code': { defaultAgentId: 'b3' } } }, 'owner')
    assert.equal(config(ctx).defaultAgentId, 'b3')
    // the settings store rejects bad values, so write the blob around it
    const raw = JSON.parse(kvGet(ctx.db, 'settings')!)
    raw.plugins['claude-code'] = { defaultAgentId: 7, auth: 'x', model: '' }
    kvSet(ctx.db, 'settings', JSON.stringify(raw))
    assert.equal(config(ctx).defaultAgentId, 'b1')
    assert.equal(config(ctx).auth, 'cli')
    assert.equal(config(ctx).model, 'claude-x')
  } finally { cleanup() }
})

test('old saved configs still carrying removed limit keys load and are ignored', () => {
  const { ctx, cleanup } = setup()
  try {
    col(ctx).put({ ...OLD, maxBudgetUsd: 2.5, idleCloseMin: 12, stallMin: 1, turnCapMin: 5, maxSessions: 5, id: 'main' })
    const raw = JSON.parse(kvGet(ctx.db, 'settings')!)
    raw.plugins = { 'claude-code': { maxSessions: 5, idleCloseMin: 3 } }
    kvSet(ctx.db, 'settings', JSON.stringify(raw))
    const c = config(ctx) as unknown as Record<string, unknown>
    assert.equal(c.model, 'claude-x')
    for (const k of ['maxBudgetUsd', 'idleCloseMin', 'stallMin', 'turnCapMin', 'maxSessions']) assert.equal(k in c, false, k)
  } finally { cleanup() }
})

test('manifest: safety keys excluded, halt and iOS bespoke, no cards', () => {
  const keys = plugin.settings!.fields.map((f) => f.key)
  assert.deepEqual(keys, ['auth', 'model', 'cliPath', 'defaultAgentId', 'notify', 'notifyHow', 'notifyToast', 'rowLayout', 'snoozePresets', 'autoSettleDays', 'autoSettleOnMerge', 'autoSettleKeepPrs', 'hideTaggedThreads', 'hiddenThreadTags', 'sessionSort', 'sessionsLayout', 'projectGrouping', 'projectOrder', 'workingSection', 'threadGroups', 'codingReportTo', 'sendMedia', 'mediaMaxMb', 'staleAfter', 'diffLayout', 'proactivePanels', 'fileWrap', 'diffWrap', 'diffIgnoreWs', 'diffContext', 'diffHideTests', 'diffColorblind', 'phoneReview', 'sharedTerminals', 'sharedTerminalsOperate', 'globalSetup'])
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
