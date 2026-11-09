import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromeLabel, type ChromeStatus } from '../renderer/src/plugins/chromectl/chromeStatus'

const st = (o: Partial<ChromeStatus>): ChromeStatus => ({ connected: true, active: false, stopped: false, extensionPaired: true, sites: [], granted: null, lastClose: null, lastSeenAt: null, ...o })

test('chromeLabel: not connected, stopped, ready, controlling', () => {
  assert.deepEqual(chromeLabel(null), { label: 'Not connected', tone: 'idle' })
  assert.equal(chromeLabel(st({ connected: false })).tone, 'bad') // paired but the extension isn't running
  assert.equal(chromeLabel(st({ connected: false, extensionPaired: false })).tone, 'idle')
  assert.equal(chromeLabel(st({ stopped: true })).label, 'Stopped')
  assert.equal(chromeLabel(st({})).label, 'Connected — ready')
  assert.equal(chromeLabel(st({ active: true })).label, 'Controlling a tab')
})

test('chromeLabel: last seen, needs permission, unknown grant', () => {
  const now = 1_000_000_000
  assert.equal(chromeLabel(st({ connected: false, lastSeenAt: now - 5 * 60_000 }), now).label, 'Not connected, last seen 5m ago')
  assert.deepEqual(chromeLabel(st({ connected: false, lastSeenAt: now - 5 * 60_000, extensionPaired: false }), now).tone, 'idle')
  assert.equal(chromeLabel(st({ connected: false }), now).label, 'Not connected')
  assert.deepEqual(chromeLabel(st({ granted: false })), { label: 'Needs permission', tone: 'bad' })
  assert.equal(chromeLabel(st({ granted: false, stopped: true })).label, 'Needs permission') // matches the panel: permission before stopped
  assert.equal(chromeLabel(st({ granted: null })).label, 'Connected — ready') // unknown is never "needs permission"
  assert.equal(chromeLabel(st({ granted: true, stopped: true })).label, 'Stopped')
  assert.equal(chromeLabel(st({ granted: true, active: true })).label, 'Controlling a tab')
  assert.equal(chromeLabel(st({ connected: false, granted: false })).label, 'Not connected')
})
