import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { ownerOrReviewPhone, PHONE_APPROVAL_PATH, PHONE_SESSION_PATH } from './ownerphone.js'

test('a paired phone reaches a linked server only on the routes it may use on its own sessions', () => {
  const B = '/api/claude-code/sessions/s1'
  for (const p of ['events', 'events/stream', 'approval', 'send', 'steer', 'model', 'interrupt', 'send-held', 'queued/12', 'tool-images/a.png', 'media/b.pdf']) assert.ok(PHONE_SESSION_PATH.test(`${B}/${p}`), p)
  for (const p of ['stop', 'git/push', 'file', 'bash', 'shells', 'resume', 'queued/x', 'events/../stop', '']) assert.ok(!PHONE_SESSION_PATH.test(`${B}/${p}`), p)
  assert.ok(PHONE_APPROVAL_PATH.test('/api/approvals/abc/resolve'))
  assert.ok(!PHONE_APPROVAL_PATH.test('/api/approvals/abc/make-rule'))
})

const run = (kind: string, on: boolean, platform = 'ios') => {
  const ctx = { settings: { pluginSetting: () => on }, store: () => ({ get: () => ({ id: 'p', platform }) }) } as unknown as Ctx
  const c = { get: () => ({ kind, deviceId: 'p' }), json: (_b: unknown, s: 403) => ({ status: s }) as unknown as Response }
  return ownerOrReviewPhone(ctx, c)
}
test('review reads: owner always; a paired iPhone only with the setting on; other devices never', () => {
  assert.equal(run('owner', false), undefined)
  assert.ok(run('device', false))
  assert.equal(run('device', true), undefined)
  assert.ok(run('device', true, 'macos'))
})
