import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { test } from 'node:test'
import { hostIsLoopback, hostIsLoopbackAny } from './localHost.js'
import { startRelay } from './plugins/sshenv/tunnel.js'

test('Host check: exact for one listener, any port for a relay, never a rebound name', () => {
  assert.ok(hostIsLoopback('127.0.0.1:5', 5)); assert.ok(!hostIsLoopback('127.0.0.1:6', 5)); assert.ok(!hostIsLoopback('evil.test:5', 5)); assert.ok(!hostIsLoopback(undefined, 5))
  for (const h of ['127.0.0.1:47001', 'localhost:47001', '[::1]:9', '127.0.0.1']) assert.ok(hostIsLoopbackAny(h), h)
  for (const h of ['evil.test:47001', '127.0.0.1.evil.test', 'localhost.evil.test:1', '', undefined]) assert.ok(!hostIsLoopbackAny(h), String(h))
})

test('sshenv relay refuses a request whose Host is a rebound name, and still forwards 127.0.0.1', async () => {
  const up = http.createServer((_q, res) => res.end('up'))
  await new Promise<void>((r) => up.listen(0, '127.0.0.1', r))
  const relay = await startRelay((up.address() as { port: number }).port)
  const get = (host: string) => new Promise<number>((ok, bad) => http.get({ host: '127.0.0.1', port: relay.port, headers: { host } }, (r) => { r.resume(); ok(r.statusCode ?? 0) }).on('error', bad))
  assert.equal(await get('evil.test:47001'), 421)
  assert.equal(await get('127.0.0.1:47001'), 200)
  relay.close(); up.close()
})

test('sshenv relay WebSocket upgrade: a rebound Host is dropped, loopback is forwarded', async () => {
  const seen: string[] = []
  const up = http.createServer(); up.on('upgrade', (req, sock) => { seen.push(String(req.headers.host)); sock.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n') })
  await new Promise<void>((r) => up.listen(0, '127.0.0.1', r))
  const relay = await startRelay((up.address() as { port: number }).port)
  const upgrade = (host: string) => new Promise<string>((ok, bad) => {
    const q = http.request({ host: '127.0.0.1', port: relay.port, headers: { host, Connection: 'Upgrade', Upgrade: 'websocket' } })
    q.on('upgrade', (_r, sock) => { sock.destroy(); ok('upgraded') }); q.on('response', () => ok('response')); q.on('error', () => ok('dropped')); q.end()
  })
  assert.equal(await upgrade('evil.test:47001'), 'dropped')
  assert.deepEqual(seen, [], 'the rebound upgrade never reached the server')
  assert.equal(await upgrade('127.0.0.1:47001'), 'upgraded')
  assert.equal(seen.length, 1)
  relay.close(); up.close()
})

test('the canvas PDF server carries the same Host guard', () => {
  assert.match(fs.readFileSync(new URL('./plugins/canvas/pdf.ts', import.meta.url), 'utf8'), /hostIsLoopback\(req\.headers\.host/)
})
