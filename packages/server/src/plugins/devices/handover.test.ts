import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import devices, { revokeTree, rows, type DeviceRow } from './index.js'

type C = ReturnType<typeof makeCtx>['ctx']
/** `from` is in use, and `to` is the data opened next. */
const hand = async (from: C, to: C) => { const told = devices.handOver!(from); if (told !== undefined) await devices.takeOver!(to, JSON.parse(JSON.stringify(told))) }
/** Two data folders of one computer, `a` in use, and a third one. */
async function pair(fn: (a: C, b: C, next: () => Promise<void>, c: C) => Promise<void> | void) {
  const [a, b, c] = [makeCtx(new FakeClaude([])), makeCtx(new FakeClaude([])), makeCtx(new FakeClaude([]))]
  try { await fn(a.ctx, b.ctx, () => hand(a.ctx, b.ctx), c.ctx) } finally { for (const x of [a, b, c]) x.cleanup() }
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

test('from one backup to another: what was removed before stays removed there too, though the first one never had it', () => pair(async (current, monday, next, wednesday) => {
  const t = Date.now()
  for (const c of [current, wednesday]) {
    for (const id of ['phone', 'found', 'kept']) rows(c).put(row(id, t - 9000))
    for (const id of ['computer', 'found computer']) c.bridge.mintCredential(id, id)
  }
  wednesday.bridge.mintCredential('laptop', 'laptop') // only a connection then; the owner paired it after that
  rows(current).put(row('laptop', t - 1000))
  await new Promise((r) => setTimeout(r, 5))
  for (const id of ['phone', 'found', 'laptop']) revokeTree(current, id, 'owner')
  for (const id of ['computer', 'found computer']) current.bridge.removeMachine(id)
  await next()
  assert.deepEqual([rows(monday).list(), monday.audit.list({ kinds: ['device_revoked', 'machine_removed'] })], [[], []], 'nothing to remove here')
  await new Promise((r) => setTimeout(r, 5))
  for (const c of [monday, wednesday]) { rows(c).put(row('found', Date.now())); c.bridge.mintCredential('found computer', 'found computer') } // paired again since
  await hand(monday, wednesday)
  assert.deepEqual(live(wednesday), ['found', 'kept'])
  assert.deepEqual(['computer', 'found computer', 'laptop'].map((id) => wednesday.bridge.credentialSince(id) !== undefined), [false, true, false])
  await hand(monday, current)
  assert.deepEqual(live(current), ['kept'], 'and back')
  assert.deepEqual((devices.handOver!(monday) as { id: string }[]).map((x) => x.id).sort(), ['computer', 'laptop', 'phone'], 'one that is back here is not passed on')
}))

test('what cannot be understood ends the switch, so that nobody is let back in', () => {
  const a = makeCtx(new FakeClaude([]))
  try { assert.throws(() => devices.takeOver!(a.ctx, [{ id: 1 }])) } finally { a.cleanup() }
})
