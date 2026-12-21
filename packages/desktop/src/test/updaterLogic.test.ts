import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DesktopUpdateStatus } from '@boathouse/protocol'
import { channelFrom, channelOptions, checkDue, dialogFor, onWrongTrack, reduce, UPDATE_CHECK_MS } from '../main/updaterLogic'

test('periodic check: due at launch, every 6 h, and a wake from sleep inside the window does not recheck', () => {
  assert.equal(UPDATE_CHECK_MS, 6 * 3_600_000)
  assert.equal(checkDue(undefined, 1000), true)
  assert.equal(checkDue(1000, 1000 + UPDATE_CHECK_MS - 1), false)
  assert.equal(checkDue(1000, 1000 + UPDATE_CHECK_MS), true)
})

const s = (o: Partial<DesktopUpdateStatus>): DesktopUpdateStatus => ({ phase: 'idle', version: '1.2.0', channel: 'stable', ...o })

test('tracks: Nightly follows prereleases through the beta feed, Stable sets nothing; the old env switch applies only when the setting is unset', () => {
  assert.deepEqual(channelOptions('nightly'), { allowPrerelease: true, channel: 'beta' })
  assert.deepEqual(channelOptions('stable'), { allowPrerelease: false })
  assert.equal(channelFrom(undefined, 'beta'), 'nightly')
  assert.equal(channelFrom('stable', 'beta'), 'stable')
  assert.equal(channelFrom('nightly', undefined), 'nightly')
  assert.equal(onWrongTrack('1.3.0-beta.2', 'stable'), true)
  assert.equal(onWrongTrack('1.3.0-beta.2', 'nightly'), false)
  assert.equal(onWrongTrack('1.3.0', 'stable'), false)
})

test('one dialog per outcome, and the buttons do what they say', () => {
  assert.equal(dialogFor(s({ phase: 'idle' })), undefined)
  assert.equal(dialogFor(s({ phase: 'checking' })), undefined)
  assert.match(dialogFor(s({ phase: 'up-to-date' }))!.message, /1\.2\.0 is up to date/)
  assert.deepEqual(dialogFor(s({ phase: 'available', next: '1.3.0' }))!.actions, ['download', 'later'])
  assert.match(dialogFor(s({ phase: 'downloading', next: '1.3.0', percent: 41.6 }))!.detail!, /42%/)
  assert.deepEqual(dialogFor(s({ phase: 'ready', next: '1.3.0' }))!.actions, ['install', 'later'])
  for (const manual of ['unpackaged', 'no-token', 'track'] as const) assert.equal(dialogFor(s({ phase: 'manual', manual }))!.actions[0], 'open-releases')
  assert.deepEqual(dialogFor(s({ phase: 'error', error: 'offline' }))!.actions, ['none', 'retry'])
})

test('updater events fold into the status', () => {
  let x = s({})
  x = reduce(x, 'checking-for-update'); assert.equal(x.phase, 'checking')
  x = reduce(x, 'update-available', { version: '1.3.0' }, 5); assert.deepEqual([x.phase, x.next, x.checkedAt], ['available', '1.3.0', 5])
  x = reduce(x, 'download-progress', { percent: 50 }); assert.deepEqual([x.phase, x.next, x.percent], ['downloading', '1.3.0', 50])
  x = reduce(x, 'update-downloaded', {}); assert.deepEqual([x.phase, x.next, x.percent], ['ready', '1.3.0', undefined])
  x = reduce(x, 'error', { message: 'boom\nstack' }); assert.deepEqual([x.phase, x.error], ['error', 'boom'])
  x = reduce(x, 'update-not-available'); assert.deepEqual([x.phase, x.error, x.next], ['up-to-date', undefined, undefined])
})
