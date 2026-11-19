import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { attachBind, bindHosts, listenExtra } from './bind.js'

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
