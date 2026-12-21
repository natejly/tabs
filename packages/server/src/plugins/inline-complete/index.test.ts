import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SILENT_BUDGET_SOURCES } from '../../claude.js'
import { kvGet, kvSet } from '../../db.js'
import { BUILTIN } from '../builtin.js'
import { checkDeclarations } from '../registry.js'
import inlineComplete from './index.js'
import { rig } from './test/fakeComplete.js'

const ID = 'inline-complete'

test('manifest: always on, hidden, off by default, no tools, no outbound', () => {
  const m = inlineComplete
  assert.equal(m.id, ID)
  assert.equal(m.alwaysOn, true)
  assert.equal(m.hidden, true)
  assert.equal(m.suggestable, false)
  assert.equal(m.defaultEnabled, false)
  assert.deepEqual([m.tools, m.hot, m.outbound], [[], [], []])
  assert.equal(m.halt!({} as never), 0)
  assert.deepEqual(m.settings!.devOnly, [])
  const keys = m.settings!.fields.map((f) => f.key)
  assert.deepEqual(keys, ['editors', 'composers', 'terminals', 'model', 'speed', 'lines', 'acceptKey', 'dailyUsd', 'neverIn', 'announce'])
  for (const k of keys) assert.doesNotMatch(k, /skip|approv/i) // safety-key names are rejected at boot
})

test('the plugin is registered once in the built-in list and its declarations check out', () => {
  assert.equal(BUILTIN.filter((p) => p.id === ID).length, 1)
  assert.doesNotThrow(() => checkDeclarations(BUILTIN))
})

test('a fresh data folder boots and every setting reads its default', () => {
  const r = rig()
  try {
    const get = (k: string) => r.ctx.settings.pluginSetting(ID, k)
    assert.equal(get('editors'), true)
    assert.equal(get('composers'), true)
    assert.equal(get('terminals'), 'history')
    assert.equal(get('model'), '')
    assert.equal(get('speed'), 'balanced')
    assert.equal(get('lines'), 'two')
    assert.equal(get('acceptKey'), 'tab')
    assert.equal(get('dailyUsd'), 1)
    assert.match(String(get('neverIn')), /\.env\*/)
    assert.equal(get('announce'), true)
  } finally { r.cleanup() }
})

test('a data folder from before the plugin (settings.plugins with other entries only) reads the defaults', () => {
  const r = rig()
  try {
    const raw = kvGet(r.ctx.db, 'settings')
    const s = raw ? JSON.parse(raw) : {}
    delete s.plugins?.[ID]
    kvSet(r.ctx.db, 'settings', JSON.stringify({ ...s, plugins: { ...(s.plugins ?? {}), other: { x: 1 } } }))
    assert.equal(r.ctx.settings.pluginSetting(ID, 'dailyUsd'), 1)
    assert.equal(r.ctx.settings.pluginSetting(ID, 'editors'), true)
  } finally { r.cleanup() }
})

test('adding the plugin leaves a customised Bot plugin list unchanged', () => {
  const r = rig()
  try {
    const main = r.ctx.agents.ensureMain()
    r.ctx.agents.update(main.id, { plugins: ['memory'] } as never)
    const before = [...r.ctx.agents.get(main.id)!.plugins!]
    r.set({ model: 'x' }) // the plugin is live and has settings: still no Bot list changes
    assert.deepEqual(r.ctx.agents.get(main.id)!.plugins, before)
    assert.equal(before.includes(ID), false) // alwaysOn: it applies without being listed
  } finally { r.cleanup() }
})

test('start adds the silent budget source and its stopper removes it', () => {
  const ctx = {} as never
  assert.equal(SILENT_BUDGET_SOURCES.has(ID), false)
  const stop = inlineComplete.start!(ctx)
  assert.equal(SILENT_BUDGET_SOURCES.has(ID), true)
  stop()
  assert.equal(SILENT_BUDGET_SOURCES.has(ID), false)
  const a = inlineComplete.start!(ctx), b = inlineComplete.start!(ctx) // a second start keeps it until the first stopper runs
  b() // b saw it already present and leaves it
  assert.equal(SILENT_BUDGET_SOURCES.has(ID), true)
  a()
  assert.equal(SILENT_BUDGET_SOURCES.has(ID), false)
})
