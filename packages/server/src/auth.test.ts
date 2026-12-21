import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clientKey, isTailnet } from './auth.js'

const ctx = (headers: Record<string, string>, remoteAddress?: string) => ({
  req: { header: (n: string) => headers[n.toLowerCase()] },
  env: remoteAddress ? { incoming: { socket: { remoteAddress } } } : {},
})

test('clientKey: forwarded headers only count over loopback', () => {
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '100.64.0.5, 127.0.0.1' }, '127.0.0.1')), '100.64.0.5')
  assert.equal(clientKey(ctx({ 'tailscale-user-login': 'me@x' }, '::1')), 'me@x')
  assert.equal(clientKey(ctx({}, '127.0.0.1')), 'loopback')
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '1.1.1.1' }, '10.0.0.9')), '10.0.0.9')
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '1.1.1.1' }, '100.64.0.9')), '100.64.0.9')
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '8.8.8.8' }, '::ffff:100.64.0.9')), '::ffff:100.64.0.9')
  assert.equal(clientKey(ctx({})), 'unknown')
})

test('isTailnet: 100.64.0.0/10 from the socket, including mapped IPv6; headers do not count', () => {
  for (const a of ['100.64.0.0', '100.127.255.255', '100.64.0.1', '::ffff:100.64.0.1', '::FFFF:100.127.255.255'])
    assert.equal(isTailnet(ctx({ 'x-forwarded-for': '1.1.1.1', 'tailscale-user-login': 'a@b.c' }, a)), true, a)
  for (const a of ['100.63.255.255', '100.128.0.0', '10.0.0.1', '192.168.1.1', '127.0.0.1', '::1', '::ffff:100.63.255.255', '::ffff:100.128.0.0', '::ffff:10.0.0.1', 'fd7a:115c:a1e0::1'])
    assert.equal(isTailnet(ctx({ 'x-forwarded-for': '100.64.0.1', 'tailscale-user-login': 'a@b.c' }, a)), false, a)
  assert.equal(isTailnet(ctx({ 'x-forwarded-for': '100.64.0.1' }, '127.0.0.1')), false)
  assert.equal(isTailnet(ctx({})), false)
})

test('sec-4-09: X-Forwarded-For is read from the right, only from a configured proxy, and only if it is an address', () => {
  // the local proxy appends the real client; whatever the client put in front is ignored
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '9.9.9.9, 100.64.0.5' }, '127.0.0.1')), '100.64.0.5')
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '9.9.9.9, 100.64.0.5, 127.0.0.1' }, '::ffff:127.0.0.1')), '100.64.0.5')
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '100.64.0.5, <script>' }, '127.0.0.1')), 'loopback') // junk is never a key
  assert.equal(clientKey(ctx({ 'x-forwarded-for': 'a'.repeat(5000) }, '127.0.0.1')), 'loopback')
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '[2001:db8::1]' }, '127.0.0.1')), '2001:db8::1')
  assert.equal(clientKey(ctx({ 'x-forwarded-for': '1.1.1.1' }, '10.0.0.9')), '10.0.0.9') // not a proxy
  const was = process.env.BOATHOUSE_TRUSTED_PROXIES
  try {
    process.env.BOATHOUSE_TRUSTED_PROXIES = '' // no proxy configured: the socket address is the client
    assert.equal(clientKey(ctx({ 'x-forwarded-for': '1.1.1.1' }, '127.0.0.1')), '127.0.0.1')
    process.env.BOATHOUSE_TRUSTED_PROXIES = '10.0.0.9'
    assert.equal(clientKey(ctx({ 'x-forwarded-for': '8.8.8.8, 203.0.113.4' }, '10.0.0.9')), '203.0.113.4')
    assert.equal(clientKey(ctx({ 'x-forwarded-for': '8.8.8.8' }, '127.0.0.1')), '127.0.0.1')
  } finally { if (was === undefined) delete process.env.BOATHOUSE_TRUSTED_PROXIES; else process.env.BOATHOUSE_TRUSTED_PROXIES = was }
})
