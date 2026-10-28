import assert from 'node:assert/strict'
import { test } from 'node:test'
import { systemTimezone } from '@boathouse/protocol'
import { kvSet } from './db.js'
import { SettingsStore } from './settings.js'
import { FakeClaude, makeCtx } from './testutil.js'

const mk = () => makeCtx(new FakeClaude([]))

test('fresh store follows the system zone', () => {
  const { ctx, cleanup } = mk()
  assert.equal(ctx.settings.get().timezone, '')
  assert.equal(ctx.settings.timezone(), systemTimezone())
  cleanup()
})

test('legacy stuck UTC is reset once; an explicit UTC afterwards sticks', () => {
  const { ctx, cleanup } = mk()
  kvSet(ctx.db, 'settings_tz_migrated', '') // makeCtx already built a store; un-mark it
  kvSet(ctx.db, 'settings', JSON.stringify({ timezone: 'UTC' }))
  assert.equal(new SettingsStore(ctx.db).get().timezone, '')
  const s = new SettingsStore(ctx.db)
  s.put({ timezone: 'UTC' })
  assert.equal(new SettingsStore(ctx.db).get().timezone, 'UTC')
  assert.equal(new SettingsStore(ctx.db).timezone(), 'UTC')
  cleanup()
})

test('an explicit zone resolves to itself', () => {
  const { ctx, cleanup } = mk()
  ctx.settings.put({ timezone: 'Pacific/Auckland' })
  assert.equal(ctx.settings.timezone(), 'Pacific/Auckland')
  cleanup()
})

// Regression: ISSUE-006 — an unknown zone name was saved, then showed up in every prompt's clock and broke new cron routines
// Found by /qa on 2026-10-21
test('an unknown timezone is rejected and the old zone is kept; "" still follows the system', () => {
  const { ctx, cleanup } = mk()
  ctx.settings.put({ timezone: 'Pacific/Auckland' })
  assert.throws(() => ctx.settings.put({ timezone: 'Mars/Base' }), /Unknown timezone/)
  assert.equal(ctx.settings.timezone(), 'Pacific/Auckland')
  ctx.settings.put({ timezone: '' })
  assert.equal(ctx.settings.timezone(), systemTimezone())
  cleanup()
})

test('budget patch: partial merge, records replaced whole, bad input rejected', () => {
  const { ctx, cleanup } = mk()
  try {
    ctx.settings.put({ budget: { perProvider: { openai: 3 }, perFeature: { chat: 2 } } })
    ctx.settings.put({ budget: { dailyUsdTotal: 7 } })
    let b = ctx.settings.get().budget
    assert.equal(b.dailyUsdTotal, 7)
    assert.deepEqual(b.perProvider, { openai: 3 })
    ctx.settings.put({ budget: { perProvider: { anthropic: 1 } } })
    b = ctx.settings.get().budget
    assert.deepEqual(b.perProvider, { anthropic: 1 }) // nested record replaced, not merged
    assert.deepEqual(b.perFeature, { chat: 2 })
    for (const bad of [{ dailyUsdTotal: -1 }, { bogus: 1 }, { perProvider: { nope: 1 } }, { perFeature: { chat: -2 } }])
      assert.throws(() => ctx.settings.put({ budget: bad }), /./)
    assert.equal(ctx.settings.get().budget.dailyUsdTotal, 7)
  } finally { cleanup() }
})

test('lowModel: no key on the Bot provider falls back to a local model only when a local server is up', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const low = ctx.settings.lowModel()
    ctx.settings.lowFallback = undefined
    assert.equal(ctx.settings.lowModel(), low)
    let usable: string | undefined
    ctx.settings.lowFallback = () => usable
    assert.equal(ctx.settings.lowModel(), low)
    usable = 'local:default'
    assert.equal(ctx.settings.lowModel(), 'local:default')
    ctx.settings.put({ reviewerModel: 'openai:gpt-6-luna' }) // an explicit pick is never replaced
    assert.equal(ctx.settings.lowModel(), 'openai:gpt-6-luna')
    ctx.settings.put({ model: 'local:phi' })
    assert.equal(ctx.settings.modelFor({ id: 'x', model: '' } as never), 'local:phi') // the main model is untouched
  } finally { cleanup() }
})

test('a Bot follows the live default until it has its own model; turn overrides restore', () => {
  const { ctx, cleanup } = mk()
  try {
    const main = ctx.agents.list().find((a) => a.kind === 'bot')!
    const bot = ctx.agents.update(main.id, { model: '' })
    ctx.settings.put({ model: 'openai:gpt-6.1-sol' })
    assert.equal(ctx.settings.modelFor(bot), 'openai:gpt-6.1-sol')
    ctx.settings.put({ model: 'local:phi' })
    assert.equal(ctx.settings.modelFor(ctx.agents.get(main.id)!), 'local:phi')
    const own = ctx.agents.update(main.id, { model: 'openai:gpt-6.1-sol' })
    ctx.settings.put({ model: 'local:other' })
    assert.equal(ctx.settings.modelFor(own), 'openai:gpt-6.1-sol')
    const cleared = ctx.agents.update(main.id, { model: '' })
    assert.equal(ctx.settings.modelFor(cleared), 'local:other')
    ctx.settings.setTurnModel(main.id, 'local:turn')
    assert.equal(ctx.settings.modelFor(cleared), 'local:turn')
    ctx.settings.setTurnModel(main.id, null)
    assert.equal(ctx.settings.modelFor(cleared), 'local:other')
  } finally { cleanup() }
})

test('font settings: curated ids and local families pass; CSS injection is rejected; textSize is clamped', () => {
  const { ctx, cleanup } = mk()
  for (const fontFamily of ['system', 'rounded', 'plex', 'atkinson', 'quattro', 'mono', 'local:Helvetica Neue']) assert.equal(ctx.settings.put({ fontFamily }).fontFamily, fontFamily)
  for (const monoFont of ['jetbrains', 'fira', 'plex-mono', 'berkeley', 'local:SF Mono']) assert.equal(ctx.settings.put({ monoFont }).monoFont, monoFont)
  for (const bad of ["local:x';}body{", 'local:a"b', 'local:a\\b', 'local:a;b', 'local:', 'local:' + 'a'.repeat(81), 'comic-sans']) {
    assert.throws(() => ctx.settings.put({ fontFamily: bad }))
    assert.throws(() => ctx.settings.put({ monoFont: bad }))
  }
  assert.equal(ctx.settings.get().fontFamily, 'local:Helvetica Neue')
  assert.equal(ctx.settings.put({ textSize: 99 }).textSize, 4)
  assert.equal(ctx.settings.put({ textSize: -9 }).textSize, -2)
  assert.equal(ctx.settings.put({ textSize: 1.6 }).textSize, 2)
  cleanup()
})
