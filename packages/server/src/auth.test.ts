import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clientKey } from './auth.js'

const ctx = (headers: Record<string, string>, remoteAddress?: string) => ({
  req: { header: (n: string) => headers[n.toLowerCase()] },
  env: remoteAddress ? { incoming: { socket: { remoteAddress } } } : {},
})

test('clientKey: forwarded headers only count over loopback', () => {
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '100.64.0.5, 127.0.0.1' }, '127.0.0.1')), '100.64.0.5')
  assert.equal(clientKey(ctx({ 'tailscale-user-login': 'me@x' }, '::1')), 'me@x')
  assert.equal(clientKey(ctx({}, '127.0.0.1')), 'loopback')
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '1.1.1.1' }, '10.0.0.9')), '10.0.0.9')
  assert.equal(clientKey(ctx({})), 'unknown')
})
