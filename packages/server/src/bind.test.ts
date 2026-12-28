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

/** This computer has no such address: its listener is put on loopback, everything else is real. */
async function onTailnet(fetch: (r: Request) => Response | Promise<Response>, f: (o: { host: string; url: string; port: number }) => Promise<void>): Promise<void> {
  const host = '100.64.0.1', real = net.Server.prototype.listen
  let port = 0
  attachBind(4000, (r) => fetch(r as Request), (_q, sock) => { sock.on('error', () => {}); sock.write('HTTP/1.1 101 Switching Protocols\r\nconnection: upgrade\r\nupgrade: x\r\n\r\n') })
  net.Server.prototype.listen = function (this: net.Server, ...a: unknown[]) { return (real as (...x: unknown[]) => net.Server).apply(this, a[1] === host ? [0, '127.0.0.1', () => { port = (this.address() as AddressInfo).port; (a[2] as () => void)() }] : a) } as typeof real
  try {
    assert.deepEqual(await listenExtra(host), { restartRequired: false })
    await f({ host, url: `http://127.0.0.1:${port}`, port })
  } finally { await soon(listenExtra(null)).catch(() => {}); net.Server.prototype.listen = real; closeExtra() }
}
const soon = <T>(p: Promise<T>, ms = 1500): Promise<T> => Promise.race([p, new Promise<never>((_f, no) => setTimeout(() => no(new Error(`not within ${ms} ms`)), ms).unref())])
/** An open connection that says when it ends. */
const raw = (port: number, lines: string) => new Promise<{ sock: net.Socket; ended: Promise<void>; open: () => boolean }>((ok) => {
  const sock = net.connect(port, '127.0.0.1', () => sock.write(lines)), ended = new Promise<void>((f) => sock.once('close', () => f()))
  sock.on('error', () => {})
  sock.once('data', () => ok({ sock, ended, open: () => !sock.destroyed }))
})
const live = () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: hi\n\n')) } }), { headers: { 'content-type': 'text/event-stream' } })

test('closing the tailnet address ends what is connected there, and answers at once', async () => {
  await onTailnet(live, async ({ port }) => {
    const get = 'GET / HTTP/1.1\r\nhost: x\r\n', stream = await raw(port, `${get}\r\n`), up = await raw(port, `${get}connection: upgrade\r\nupgrade: x\r\n\r\n`)
    assert.deepEqual(await soon(listenExtra(null)), { restartRequired: false })
    assert.deepEqual(bindHosts(), ['127.0.0.1'])
    await soon(Promise.all([stream.ended, up.ended]), 600)
  })
})

test('the request that closes the tailnet address may come in there: it gets its answer', async () => {
  await onTailnet(async (r) => (r.url.endsWith('/off') ? (await listenExtra(null), new Response('closed')) : new Promise<Response>(() => {})), async ({ url, port }) => {
    const silent = net.connect(port, '127.0.0.1', () => silent.write('GET /never HTTP/1.1\r\nhost: x\r\n\r\n')), ended = new Promise<void>((f) => silent.once('close', () => f()))
    silent.on('error', () => {})
    await new Promise((f) => setTimeout(f, 50))
    assert.equal(await (await soon(fetch(`${url}/off`))).text(), 'closed')
    await soon(ended, 3000) // one that never gets an answer does not stay either
  })
})

test('setting the address that is already open changes nothing', async () => {
  await onTailnet(live, async ({ host, port }) => {
    const stream = await raw(port, 'GET / HTTP/1.1\r\nhost: x\r\n\r\n')
    assert.deepEqual(await soon(listenExtra(host)), { restartRequired: false })
    await new Promise((f) => setTimeout(f, 100))
    assert.ok(stream.open())
    assert.deepEqual(bindHosts(), ['127.0.0.1', host])
  })
})

test('a second server on a taken port gets EADDRINUSE, and the text says what to do about it', async () => {
  const a = createServer()
  await new Promise<void>((r) => a.listen(0, '127.0.0.1', () => r()))
  const port = (a.address() as AddressInfo).port
  const b = createServer()
  const err = await new Promise<NodeJS.ErrnoException>((r) => { b.once('error', r); b.listen(port, '127.0.0.1') })
  a.close()
  assert.equal(err.code, 'EADDRINUSE')
  assert.match(busyPortText(port), new RegExp(`Port ${port} is already in use.*PORT and TABS_DATA_ROOT`))
})
