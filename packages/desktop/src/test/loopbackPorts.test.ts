import assert from 'node:assert/strict'
import net from 'node:net'
import { test } from 'node:test'
import { checkPorts, startLoopback } from '../main/loopback'

// INT-4: fixed redirect ports for services that register exact redirect URLs.
const freePort = (): Promise<number> => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)) }) })
const hold = (port: number): Promise<net.Server> => new Promise((res) => { const s = net.createServer(); s.listen(port, '127.0.0.1', () => res(s)) })
const portOf = (uri: string) => Number(new URL(uri).port)

test('ports: binds the first free port in order', async () => {
  const [a, b] = [await freePort(), await freePort()]
  const l = await startLoopback(10_000, undefined, [a, b])
  assert.equal(portOf(l.redirectUri), a)
  l.close()
})

test('ports: a busy port falls to the next', async () => {
  const [a, b] = [await freePort(), await freePort()]
  const h = await hold(a)
  const l = await startLoopback(10_000, undefined, [a, b])
  assert.equal(portOf(l.redirectUri), b)
  l.close()
  h.close()
})

test('ports: all busy rejects with a clear error', async () => {
  const [a, b] = [await freePort(), await freePort()]
  const [ha, hb] = [await hold(a), await hold(b)]
  await assert.rejects(startLoopback(10_000, undefined, [a, b]), /None of the ports this service allows is free/)
  ha.close()
  hb.close()
})

test('ports: the state check and the Host check hold on a fixed port', async () => {
  const p = await freePort()
  const l = await startLoopback(10_000, 'good', [p])
  const done = l.result.then((r) => r.code)
  assert.equal((await fetch(`${l.redirectUri}?code=evil&state=other`)).status, 400) // a stray callback does not end the sign-in
  const bad = await new Promise<number>((res, rej) => { import('node:http').then((http) => http.get({ host: '127.0.0.1', port: p, path: '/callback?code=x&state=good', headers: { host: `evil.example:${p}` } }, (r) => { r.resume(); res(r.statusCode ?? 0) }).on('error', rej)) })
  assert.equal(bad, 421)
  assert.equal((await fetch(`${l.redirectUri}?code=ok&state=good`)).status, 200)
  assert.equal(await done, 'ok')
})

test('ports absent: any free port, as before', async () => {
  const l = await startLoopback(10_000)
  assert.ok(portOf(l.redirectUri) > 0)
  l.close()
})

test('checkPorts: only 1 to 10 integers in 1024-65535 pass; anything else is ignored', () => {
  assert.deepEqual(checkPorts([48721, 48722]), [48721, 48722])
  for (const bad of [undefined, null, 'x', [], [80], [70000], [1.5], ['4000'], [1024, 'a'], Array.from({ length: 11 }, (_, i) => 2000 + i), {}]) assert.equal(checkPorts(bad), undefined)
  assert.equal(checkPorts(Array.from({ length: 10 }, (_, i) => 2000 + i))?.length, 10)
})
