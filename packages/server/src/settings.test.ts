import assert from 'node:assert/strict'
import { test } from 'node:test'
import { systemTimezone } from '@grokbot/protocol'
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
