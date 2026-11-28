import assert from 'node:assert/strict'
import test from 'node:test'
import { findCli, parseIp, TAILSCALE_APP } from '../main/tailscale'
import { NO_KEY_NOTE, TAILSCALE_DOWNLOAD } from '../renderer/src/components/onboarding/cards'

test('tailscale download link', () => {
  assert.equal(TAILSCALE_DOWNLOAD, 'https://tailscale.com/download')
})

test('tailscale address: first CGNAT line, missing binary', () => {
  assert.equal(parseIp('100.64.1.2\n'), '100.64.1.2')
  assert.equal(parseIp('not an address\n100.63.255.255\n100.100.0.8\n100.89.1.1\n'), '100.100.0.8')
  assert.equal(parseIp('fd7a:115c:a1e0::1\n'), undefined)
  assert.equal(parseIp(''), undefined)
  assert.equal(parseIp('100.128.0.0\n'), undefined)
  assert.equal(findCli({ PATH: '' }, () => false), undefined)
  assert.equal(findCli({ PATH: '/usr/bin' }, (p) => p === '/usr/bin/tailscale'), '/usr/bin/tailscale')
  assert.equal(findCli({ PATH: '/bin:/usr/bin' }, (p) => p === '/usr/bin/tailscale' || p === TAILSCALE_APP), TAILSCALE_APP)
  assert.equal(findCli({ PATH: '/missing' }, (p) => p === TAILSCALE_APP), TAILSCALE_APP)
})

test('no-key banner is one short sentence that says where to act', () => {
  assert.ok(NO_KEY_NOTE.length <= 90, NO_KEY_NOTE)
  assert.equal((NO_KEY_NOTE.match(/[.!?](\s|$)/g) ?? []).length, 1)
  assert.match(NO_KEY_NOTE, /Settings › Models\.$/)
})
