import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { test } from 'node:test'
import { attachBind, bindHosts, bindView, busyPortText, closeExtra, listenExtra, writeExtraBind } from './bind.js'
import { FakeClaude, makeCtx } from './testutil.js'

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

test('an address another program holds is said to be taken, and no longer once it is free', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const host = '100.64.0.1', real = net.Server.prototype.listen
  let busy = true
  attachBind(4000, () => new Response('ok'), () => {})
  // This computer has no such address: the listener is a stand-in for one that is held, then free.
  net.Server.prototype.listen = function (this: net.Server, ...a: unknown[]) { setImmediate(() => (busy ? this.emit('error', Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' })) : (a.at(-1) as () => void)())); return this } as typeof real
  try {
    writeExtraBind(ctx, host)
    await listenExtra(host)
    assert.deepEqual(bindView(ctx), { hosts: ['127.0.0.1'], tailnetIp: host, restartRequired: true, taken: true })
    busy = false
    await listenExtra(host)
    assert.deepEqual(bindView(ctx), { hosts: ['127.0.0.1', host], tailnetIp: host })
  } finally { net.Server.prototype.listen = real; closeExtra(); cleanup() }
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
