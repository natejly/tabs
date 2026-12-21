import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { ownerOrWatchPhone, watchPrincipal } from './phonegate.js'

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

test('sec-2-07: the socket guard (watchPrincipal) turns false the moment the setting goes off or the device is revoked', () => {
  const store = new Map<string, { id: string; platform: string; revokedAt?: number }>([['ph', { id: 'ph', platform: 'ios' }]])
  let on = true
  const ctx = { settings: { pluginSetting: () => on }, store: () => ({ get: (id: string) => store.get(id) }) } as never
  const p = { kind: 'device', deviceId: 'ph' }
  assert.equal(watchPrincipal(ctx, p), 'phone')
  on = false
  assert.equal(watchPrincipal(ctx, p), undefined)
  on = true
  store.set('ph', { id: 'ph', platform: 'ios', revokedAt: 1 })
  assert.equal(watchPrincipal(ctx, p), undefined)
})
