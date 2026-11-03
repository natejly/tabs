import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromeLabel, type ChromeStatus } from '../renderer/src/plugins/chromectl/chromeStatus'

const st = (o: Partial<ChromeStatus>): ChromeStatus => ({ connected: true, active: false, stopped: false, extensionPaired: true, sites: [], ...o })

test('chromeLabel: not connected, stopped, ready, controlling', () => {
  assert.deepEqual(chromeLabel(null), { label: 'Not connected', tone: 'idle' })
  assert.equal(chromeLabel(st({ connected: false })).tone, 'bad') // paired but the extension isn't running
  assert.equal(chromeLabel(st({ connected: false, extensionPaired: false })).tone, 'idle')
  assert.equal(chromeLabel(st({ stopped: true })).label, 'Stopped')
  assert.equal(chromeLabel(st({})).label, 'Connected — ready')
  assert.equal(chromeLabel(st({ active: true })).label, 'Controlling a tab')
})
