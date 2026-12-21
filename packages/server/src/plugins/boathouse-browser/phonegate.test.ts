import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { ownerOrWatchPhone } from './phonegate.js'

const run = (kind: string, on: boolean, platform = 'ios') => {
  const ctx = { settings: { pluginSetting: () => on }, store: () => ({ get: () => ({ id: 'p', platform }) }) } as unknown as Ctx
  const c = { get: () => ({ kind, deviceId: 'p' }), json: (_b: unknown, s: 403) => ({ status: s }) as unknown as Response }
  return ownerOrWatchPhone(ctx, c)
}
test('watching a Bot browser: owner always; a paired iPhone only with the setting on; other devices never', () => {
  assert.equal(run('owner', false), undefined)
  assert.ok(run('device', false))
  assert.equal(run('device', true), undefined)
  assert.ok(run('device', true, 'macos'))
})
