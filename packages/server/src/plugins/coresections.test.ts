import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppRow } from '@boathouse/protocol'
import { createApp } from '../http.js'
import { kvSet } from '../db.js'
import { FakeClaude, makeCtx } from '../testutil.js'
import { migrateSections } from './core/sections.js'
import { CORE_SECTIONS } from '../apps.js'

const H = { authorization: 'Bearer tok' }
const call = (app: ReturnType<typeof createApp>, method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { ...H, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
const mk = () => {
  const m = makeCtx(new FakeClaude([]))
  return { ...m, app: createApp(m.ctx, 'tok') }
}
const SWITCHABLE = { computer: 'Computers', mac: 'Computers', python: 'Code', selfimprove: 'Self-improvement' }

test('sections: genui is always on in Generative UI, decks are not a plugin, the rest keep a switch in their section', () => {
  const { ctx, cleanup } = mk()
  try {
    const g = ctx.plugins.get('genui')!
    assert.deepEqual([g.partOfCore, g.coreSection], [true, 'Generative UI'])
    assert.equal(ctx.plugins.get('deck'), undefined)
    for (const n of ['deck_build', 'deck_render', 'deck_check', 'deck_view', 'ui_render']) assert.ok(g.tools.some((t) => t.name === n), n)
    for (const [id, sec] of Object.entries(SWITCHABLE)) { const m = ctx.plugins.get(id)!; assert.deepEqual([m.coreSection, !!m.partOfCore], [sec, false], id) }
    assert.deepEqual([ctx.plugins.get('code')!.coreSection, ctx.plugins.get('code')!.partOfCore], ['Code', true]) // always on
    // current defaults unchanged: new Bots get mac, code, python, selfimprove, not the Bot's computer
    const d = ctx.plugins.defaultIds()
    for (const id of ['mac', 'code', 'python', 'selfimprove']) assert.ok(d.includes(id), id)
    assert.equal(ctx.plugins.get('computer')!.defaultEnabled, false) // (the test ctx adds it to defaultIds)
  } finally { cleanup() }
})

test('migration: deck becomes genui, global deck off is dropped, mac and the others are untouched, audited once', () => {
  const { ctx, cleanup } = mk()
  try {
    const withMac = ctx.agents.create({ name: 'A', instructions: 'x', plugins: ['core', 'mac', 'computer'] })
    // an old install: the Bot's list holds `deck`, which is no longer a plugin (the API would refuse it, so seed the row directly)
    ;(ctx.agents as unknown as { coll: { put(a: unknown): void } }).coll.put({ ...ctx.agents.get(withMac.id)!, plugins: ['core', 'deck', 'mac', 'computer'] })
    const noMac = ctx.agents.create({ name: 'B', instructions: 'x', plugins: ['core', 'python'] })
    const narrow = ctx.agents.create({ name: 'C', instructions: 'x', plugins: ['core'] })
    kvSet(ctx.db, 'settings', JSON.stringify({ ...ctx.settings.get(), disabledPlugins: ['deck', 'mac'] }))
    migrateSections(ctx)
    migrateSections(ctx)
    assert.deepEqual(ctx.agents.get(withMac.id)!.plugins, ['core', 'genui', 'mac', 'computer'])
    assert.deepEqual(ctx.agents.get(noMac.id)!.plugins, ['core', 'python'])
    assert.deepEqual(ctx.agents.get(narrow.id)!.plugins, ['core'])
    for (const a of [withMac, noMac, narrow]) assert.ok(ctx.plugins.idsFor(ctx.agents.get(a.id)!).includes('genui'), a.name)
    assert.ok(!ctx.plugins.idsFor(ctx.agents.get(noMac.id)!).includes('mac'), 'host access is not switched on for anyone')
    assert.ok(!ctx.plugins.idsFor(ctx.agents.get(narrow.id)!).includes('mac'))
    assert.deepEqual(ctx.settings.get().disabledPlugins, ['mac'])
    const ev = ctx.audit.list({ kinds: ['core_sections'] })
    assert.equal(ev.length, 1)
    assert.deepEqual((ev[0]!.data as { hadDeck: string[] }).hadDeck, [withMac.id])
    // the plugin's own migrate hook runs it
    ctx.plugins.get('core')!.migrate!(ctx)
  } finally { cleanup() }
})

test('Apps: Core lists its sections in order; always-on ones have no switch, the others do; genui cannot be turned off, mac still can', async () => {
  const { ctx, app, cleanup } = mk()
  try {
    const bot = ctx.agents.create({ name: 'N', instructions: 'x', plugins: ['core', 'mac'] })
    const rows = (await (await call(app, 'GET', '/api/apps')).json()) as AppRow[]
    const inc = rows.find((r) => r.id === 'core')!.includes!
    const secs = [...new Set(inc.map((i) => i.section))]
    assert.deepEqual(secs, CORE_SECTIONS.filter((s) => secs.includes(s)))
    assert.deepEqual(secs, ['Basics', 'Generative UI', 'Code', 'Computers', 'Self-improvement'])
    const by = (id: string) => inc.find((i) => i.id === id)!
    assert.deepEqual([by('genui').section, by('genui').optional], ['Generative UI', undefined])
    for (const [id, sec] of Object.entries(SWITCHABLE)) assert.deepEqual([by(id).section, by(id).optional], [sec, true], id)
    assert.deepEqual([by('code').section, by('code').optional], ['Code', undefined]) // no switch
    assert.ok(by('mac').usedBy!.includes(bot.id))
    assert.equal(by('mac').defaultOn, true)
    assert.equal(by('computer').defaultOn, false)
    const mac = rows.find((r) => r.id === 'mac')!
    assert.deepEqual([mac.coreSection, mac.alwaysOn], ['Computers', undefined])
    assert.equal((await call(app, 'PUT', `/api/apps/genui/agents/${bot.id}`, { enabled: false })).status, 400)
    assert.equal((await call(app, 'PUT', `/api/apps/mac/agents/${bot.id}`, { enabled: false })).status, 200)
    assert.ok(!ctx.plugins.idsFor(ctx.agents.get(bot.id)!).includes('mac'))
  } finally { cleanup() }
})
