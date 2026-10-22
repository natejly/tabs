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
