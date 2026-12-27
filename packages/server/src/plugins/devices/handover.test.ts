import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import devices, { revokeTree, rows, type DeviceRow } from './index.js'

/** Two data folders of one computer: `from` is in use, `to` is the one opened next. */
async function pair(fn: (a: ReturnType<typeof makeCtx>['ctx'], b: ReturnType<typeof makeCtx>['ctx'], next: () => Promise<void>) => Promise<void> | void) {
  const a = makeCtx(new FakeClaude([])), b = makeCtx(new FakeClaude([]))
  try { await fn(a.ctx, b.ctx, async () => { const told = devices.handOver!(a.ctx); if (told !== undefined) await devices.takeOver!(b.ctx, JSON.parse(JSON.stringify(told))) }) } finally { a.cleanup(); b.cleanup() }
}
const row = (id: string, createdAt: number, more: Partial<DeviceRow> = {}): DeviceRow => ({ id, label: id, platform: 'linux', tokenHash: `h-${id}`, createdAt, lastSeenAt: createdAt, ...more })
const live = (ctx: Parameters<typeof rows>[0]) => rows(ctx).list().filter((d) => !d.revokedAt).map((d) => d.id).sort()

test('nothing was removed: nothing is said', () => pair((a) => {
  rows(a).put(row('d', 1))
  assert.equal(devices.handOver!(a), undefined)
}))

test('a removed device, and what it had added, is removed there too; one paired there after that is not', () => pair(async (a, b, next) => {
  const t = Date.now()
  for (const c of [a, b]) for (const d of [row('kept', t - 9000), row('gone', t - 9000), row('back', t - 9000)]) rows(c).put(d)
  rows(b).put(row('added', t - 5000, { parentDeviceId: 'gone' })) // known only there
  rows(b).put(row('back', t + 60_000)) // removed in one, paired again in the other later
  revokeTree(a, 'gone', 'owner'); revokeTree(a, 'back', 'owner')
  await next()
  assert.deepEqual(live(b), ['back', 'kept'])
  assert.deepEqual(b.audit.list({ kinds: ['device_revoked'] }).map((e) => e.data.deviceId).sort(), ['added', 'gone'])
}))

test('a computer that only ever had a connection, and so leaves no device behind, loses it there too', () => pair(async (a, b, next) => {
  for (const c of [a, b]) for (const id of ['forgotten', 'revoked', 'kept']) c.bridge.mintCredential(id, id)
  for (const c of [a, b]) c.bridge.mintCredential('home', 'home', true)
  assert.equal(a.bridge.removeMachine('forgotten'), true)
  revokeTree(a, 'revoked', 'owner', true)
  revokeTree(a, 'home', 'owner', true) // the computer Tabs runs on is never cut off from its own server
  await next()
  assert.deepEqual(['forgotten', 'revoked', 'kept', 'home'].map((id) => b.bridge.credentialSince(id) !== undefined), [false, false, true, true])
}))

test('what cannot be understood ends the switch, so that nobody is let back in', () => {
  const a = makeCtx(new FakeClaude([]))
  try { assert.throws(() => devices.takeOver!(a.ctx, [{ id: 1 }])) } finally { a.cleanup() }
})
