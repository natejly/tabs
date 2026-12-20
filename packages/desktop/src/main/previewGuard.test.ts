import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bypassKey, isAppLoopbackPort, isLoopbackHost, proxyConfig } from './previewGuard'

const APP = ['http://127.0.0.1:4321']
// sec-1-08: every spelling of this computer, on the server's own port, is the server.
test('isAppLoopbackPort: alternate loopback spellings of the server port are all caught', () => {
  for (const h of ['localhost', 'localhost.', 'LOCALHOST', 'app.localhost', 'app.localhost.', '127.0.0.1', '127.1', '127.255.255.254', '2130706433', '0x7f.1', '0177.0.0.1', '0x7f000001', '0.0.0.0', '0', '[::1]', '[0:0:0:0:0:0:0:1]', '[::]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:0.0.0.0]', '[::127.0.0.1]', '[64:ff9b::7f00:1]']) {
    assert.equal(isAppLoopbackPort(`http://${h}:4321/x`, APP), true, h)
  }
})
test('isAppLoopbackPort: other ports, other hosts and look-alikes are left alone', () => {
  for (const u of ['http://localhost:4322/', 'http://localhost.evil.com:4321/', 'http://127.0.0.1.evil.com:4321/', 'http://notlocalhost:4321/', 'http://192.168.1.5:4321/', 'http://[2001:db8::1]:4321/', 'http://[::ffff:8.8.8.8]:4321/', 'http://128.0.0.1:4321/', 'http://example.com:4321/', 'not a url']) assert.equal(isAppLoopbackPort(u, APP), false, u)
  assert.equal(isAppLoopbackPort('http://localhost/', ['http://localhost:80']), true, 'the default port counts as 80')
  assert.equal(isAppLoopbackPort('https://localhost/', ['http://localhost:80']), false, 'https defaults to 443')
  assert.equal(isLoopbackHost('[::ffff:127.0.0.1]'), true)
})

// sec-1-07: a bypass rule with no port matches every port of the host.
test('proxyConfig: a key on the default port goes into the bypass list with its port', () => {
  assert.equal(bypassKey('localhost'), 'localhost:80')
  assert.equal(bypassKey('[::1]'), '[::1]:80')
  assert.equal(bypassKey('localhost:3000'), 'localhost:3000')
  assert.equal(bypassKey('localhost:443'), 'localhost:443')
  assert.equal(proxyConfig(['localhost', '127.0.0.1:5173', '[::1]']).proxyBypassRules, '<-loopback>,localhost:80,127.0.0.1:5173,[::1]:80')
  assert.equal(proxyConfig([]).proxyBypassRules, '<-loopback>')
})
