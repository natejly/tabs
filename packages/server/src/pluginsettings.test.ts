import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SettingsSchema } from '@boathouse/protocol'
import { kvGet, kvSet } from './db.js'
import { SettingsStore } from './settings.js'
import { FakeClaude, makeCtx } from './testutil.js'

const docs: SettingsSchema = { fields: [{ key: 'docDiffs', kind: 'toggle', label: 'Diffs', default: true, legacy: 'docDiffs' }] }
const list = [{ id: 'docs', settings: docs }]
const raw = (db: Parameters<typeof kvGet>[0]) => JSON.parse(kvGet(db, 'settings') ?? '{}')
// makeCtx already registered the built-in schemas on ctx.settings; a fresh store on the same DB is the "next boot".
const boot = () => { const { ctx, cleanup } = makeCtx(new FakeClaude([])); kvSet(ctx.db, 'settings_plugins_v', ''); return { ctx, cleanup, fresh: () => { const s = new SettingsStore(ctx.db); s.registerPluginSchemas(list); return s } } }

test('migrate forward copies the flat value into plugins[id], keeps the flat key', () => {
  const { ctx, cleanup, fresh } = boot()
  kvSet(ctx.db, 'settings', JSON.stringify({ docDiffs: false }))
  const s = fresh()
  assert.equal(raw(ctx.db).plugins.docs.docDiffs, false)
  assert.equal(raw(ctx.db).docDiffs, false)
  assert.equal(s.get().plugins?.docs?.docDiffs, false)
  assert.equal(kvGet(ctx.db, 'settings_plugins_v'), '2')
  cleanup()
})

test('re-run is a no-op and never overwrites a newer plugins value', () => {
  const { ctx, cleanup, fresh } = boot()
  kvSet(ctx.db, 'settings', JSON.stringify({ docDiffs: false }))
  fresh().put({ plugins: { docs: { docDiffs: true } } }, 'owner')
  const before = kvGet(ctx.db, 'settings')
  fresh()
  assert.equal(kvGet(ctx.db, 'settings'), before)
  kvSet(ctx.db, 'settings_plugins_v', '') // even with the marker cleared the copy only fills gaps
  kvSet(ctx.db, 'settings', JSON.stringify({ docDiffs: false, plugins: { docs: { docDiffs: true } } }))
  fresh()
  assert.equal(raw(ctx.db).plugins.docs.docDiffs, true)
  cleanup()
})

test('plugins put mirrors to the flat key an old build reads', () => {
  const { ctx, cleanup, fresh } = boot()
  const s = fresh()
  s.put({ plugins: { docs: { docDiffs: false } } }, 'owner')
  assert.equal(raw(ctx.db).docDiffs, false)
  assert.equal(s.get().docDiffs, false)
  s.put({ docDiffs: true }, 'owner') // old client writes the flat key
  assert.equal(raw(ctx.db).plugins.docs.docDiffs, true)
  assert.equal(s.pluginSetting('docs', 'docDiffs'), true)
  cleanup()
})

test('new reader falls back to the flat key; default last', () => {
  const { ctx, cleanup, fresh } = boot()
  const s = fresh()
  assert.equal(s.pluginSetting('docs', 'docDiffs'), true)
  kvSet(ctx.db, 'settings', JSON.stringify({ docDiffs: false }))
  assert.equal(s.get().docDiffs, false)
  assert.equal(s.pluginSetting('docs', 'docDiffs'), false)
  cleanup()
})

test('a schema naming a safety key throws at boot', () => {
  const { ctx, cleanup } = boot()
  const s = new SettingsStore(ctx.db)
  for (const key of ['halted', 'autonomy', 'toolPolicy', 'trustedDomains', 'skipPermissions', 'approvalModes'])
    assert.throws(() => s.registerPluginSchemas([{ id: 'x', settings: { fields: [{ key, kind: 'toggle', label: 'x', default: false }] } }]), /safety/)
  assert.throws(() => s.registerPluginSchemas([{ id: 'x', settings: { fields: [{ key: 'ok', kind: 'toggle', label: 'x', default: false, legacy: 'halted' }] } }]), /safety/)
  cleanup()
})

test('put rejects unknown plugin, unknown key and wrong kind with 400', () => {
  const { cleanup, fresh } = boot()
  const s = fresh()
  for (const plugins of [{ nope: { a: 1 } }, { docs: { nope: 1 } }, { docs: { docDiffs: 'fast' } }]) {
    assert.throws(() => s.put({ plugins }, 'owner'), (e: { status?: number }) => e.status === 400)
  }
  assert.equal(s.get().docDiffs, true)
  cleanup()
})

test('rollback: a flat key written by an older build beats the stale plugins copy', () => {
  const { ctx, cleanup, fresh } = boot()
  const s = fresh()
  s.put({ plugins: { docs: { docDiffs: true } } }, 'owner')
  kvSet(ctx.db, 'settings', JSON.stringify({ ...raw(ctx.db), docDiffs: false })) // old build: put spreads cur, writes only the flat key
  const up = fresh()
  assert.equal(up.get().docDiffs, false)
  assert.equal(up.pluginSetting('docs', 'docDiffs'), false)
  up.put({ model: up.get().model }, 'owner') // next write re-syncs the plugins copy
  assert.equal(raw(ctx.db).plugins.docs.docDiffs, false)
  cleanup()
})

test('a retired flat key (voiceAckMs, from the archived voice feature) is accepted from an old client and ignored', () => {
  const { ctx, cleanup, fresh } = boot()
  const s = fresh()
  kvSet(ctx.db, 'settings', JSON.stringify({ voiceAckMs: 900, plugins: { voice: { voiceAckMs: 900 } } }))
  assert.equal(s.put({ ...s.get(), theme: 'dark', voiceAckMs: 700 } as never, 'owner').theme, 'dark')
  cleanup()
})

test('echoed unknown plugin entries do not 400 a save; changing them does', () => {
  const { ctx, cleanup, fresh } = boot()
  const s = fresh()
  kvSet(ctx.db, 'settings', JSON.stringify({ plugins: { gone: { old: 1 } } }))
  const all = s.get()
  assert.equal(s.put({ ...all, theme: 'dark' }, 'owner').plugins?.gone?.old, 1)
  assert.throws(() => s.put({ plugins: { gone: { old: 2 } } }, 'owner'), (e: { status?: number }) => e.status === 400)
  cleanup()
})

test('retrieval.rerank: a v1 install with the flat key gets plugins.retrieval.rerank at v2, flat kept, never clobbered', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  kvSet(ctx.db, 'settings_plugins_v', '1') // already ran v1, before retrieval declared rerank
  kvSet(ctx.db, 'settings', JSON.stringify({ rerank: true, plugins: { docs: { docDiffs: false } } }))
  const mk = () => { const s = new SettingsStore(ctx.db); s.registerPluginSchemas([{ id: 'retrieval', settings: { fields: [{ key: 'rerank', kind: 'toggle', label: 'Rerank search results', default: false, legacy: 'rerank' }] } }, ...list]); return s }
  const s = mk()
  assert.equal(raw(ctx.db).plugins.retrieval.rerank, true)
  assert.equal(raw(ctx.db).rerank, true)
  assert.equal(raw(ctx.db).plugins.docs.docDiffs, false, 'other plugins untouched')
  assert.equal(kvGet(ctx.db, 'settings_plugins_v'), '2')
  s.put({ plugins: { retrieval: { rerank: false } } }, 'owner')
  kvSet(ctx.db, 'settings_plugins_v', '1')
  mk() // a re-run only fills gaps
  assert.equal(raw(ctx.db).plugins.retrieval.rerank, false)
  assert.equal(raw(ctx.db).rerank, false, 'plugins put mirrors to the flat key')
  cleanup()
})

test('retrieval.rerank reads: default false, plugins-only works, flat written by an old build wins, bad value 400', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const s = ctx.settings
  assert.equal(s.pluginSetting('retrieval', 'rerank'), false)
  kvSet(ctx.db, 'settings', JSON.stringify({ plugins: { retrieval: { rerank: true } } }))
  assert.equal(s.pluginSetting('retrieval', 'rerank'), true)
  kvSet(ctx.db, 'settings', JSON.stringify({ rerank: false, plugins: { retrieval: { rerank: true } } }))
  assert.equal(s.pluginSetting('retrieval', 'rerank'), false)
  assert.throws(() => s.put({ plugins: { retrieval: { rerank: 'yes' } } }, 'owner'), (e: { status?: number }) => e.status === 400)
  cleanup()
})

// Real manifest: fails if retrieval drops `legacy: 'rerank'` or the flat alias stops resolving (kept on purpose, Nate 2026-11-03).
import retrievalPlugin from './plugins/retrieval/index.js'
test('retrieval real manifest: legacy rerank declared, flat get().rerank and plugin setting stay in sync both ways', () => {
  assert.equal(retrievalPlugin.settings?.fields.find((f) => f.key === 'rerank')?.legacy, 'rerank')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const s = new SettingsStore(ctx.db)
  s.registerPluginSchemas([retrievalPlugin])
  assert.equal(s.get().rerank, false)
  s.put({ rerank: true }, 'owner')
  assert.equal(s.pluginSetting('retrieval', 'rerank'), true)
  assert.equal(s.get().rerank, true)
  s.put({ plugins: { retrieval: { rerank: false } } }, 'owner')
  assert.equal(s.get().rerank, false)
  assert.equal(s.pluginSetting('retrieval', 'rerank'), false)
  cleanup()
})

// Phase 3A: canvas dashboardStyle / dashboardStylePrompt and docs docDiffs (real manifests).
import canvasPlugin from './plugins/canvas/index.js'
import docsPlugin from './plugins/docs/index.js'
const p3 = [canvasPlugin, docsPlugin]
test('canvas + docs settings: flat value migrates into plugins[id], plugins put mirrors to flat, flat from an old build wins, defaults', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const mk = () => { const s = new SettingsStore(ctx.db); s.registerPluginSchemas(p3); return s }
  kvSet(ctx.db, 'settings_plugins_v', '')
  kvSet(ctx.db, 'settings', JSON.stringify({ dashboardStyle: 'terminal', dashboardStylePrompt: 'dense', docDiffs: false }))
  const s = mk()
  assert.equal(raw(ctx.db).plugins.canvas.dashboardStyle, 'terminal')
  assert.equal(raw(ctx.db).plugins.canvas.dashboardStylePrompt, 'dense')
  assert.equal(raw(ctx.db).plugins.docs.docDiffs, false)
  assert.equal(raw(ctx.db).dashboardStyle, 'terminal', 'flat kept')
  s.put({ plugins: { canvas: { dashboardStyle: 'editorial' }, docs: { docDiffs: true } } }, 'owner')
  assert.equal(raw(ctx.db).dashboardStyle, 'editorial', 'plugins put mirrors to flat')
  assert.equal(raw(ctx.db).docDiffs, true)
  kvSet(ctx.db, 'settings', JSON.stringify({ dashboardStyle: 'boathouse', plugins: { canvas: { dashboardStyle: 'editorial' } } }))
  assert.equal(s.pluginSetting('canvas', 'dashboardStyle'), 'boathouse', 'flat written by an old build wins')
  kvSet(ctx.db, 'settings', '{}')
  assert.equal(s.pluginSetting('canvas', 'dashboardStyle'), 'apple-hig')
  assert.equal(s.pluginSetting('canvas', 'dashboardStylePrompt'), '')
  assert.equal(s.pluginSetting('docs', 'docDiffs'), true)
  cleanup()
})
