import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { attachBind, bindHosts, busyPortText, listenExtra } from './bind.js'

test('listenExtra reports restart required when the tailnet address is not local, and clear drops it', async () => {
  const loop = createServer((_q, r) => r.end('ok'))
  await new Promise<void>((resolve) => loop.listen(0, '127.0.0.1', () => resolve()))
  const port = (loop.address() as AddressInfo).port
  attachBind(port, () => new Response('ok'), () => {})
  try {
    const r = await listenExtra('100.127.255.254')
    if (r.restartRequired) assert.deepEqual(bindHosts(), ['127.0.0.1'])
    else assert.ok(bindHosts().includes('100.127.255.254'))
    assert.deepEqual(await listenExtra(null), { restartRequired: false })
    assert.deepEqual(bindHosts(), ['127.0.0.1'])
    assert.deepEqual(await listenExtra('10.1.1.1'), { restartRequired: true })
  } finally {
    await listenExtra(null)
    loop.close()
  }
})

test('a second server on a taken port gets EADDRINUSE, and the text says what to do about it', async () => {
  const a = createServer()
  await new Promise<void>((r) => a.listen(0, '127.0.0.1', () => r()))
  const port = (a.address() as AddressInfo).port
  const b = createServer()
  const err = await new Promise<NodeJS.ErrnoException>((r) => { b.once('error', r); b.listen(port, '127.0.0.1') })
  a.close()
  assert.equal(err.code, 'EADDRINUSE')
  assert.match(busyPortText(port), new RegExp(`Port ${port} is already in use.*PORT and BOATHOUSE_DATA_ROOT`))
})
