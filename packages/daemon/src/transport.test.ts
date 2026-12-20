import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from 'node:fs'
import { getEventListeners } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createTcpServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { LocalSettings, RequestFrame, ResponseFrame, UcHelloRequest } from '@boathouse/protocol'
import { createExecutor } from './executor.js'
import { SseParser, createTransport } from './transport.js'

const body = (req: IncomingMessage) =>
  new Promise<any>((res) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => res(s ? JSON.parse(s) : {})) })

/** Tiny stand-in for the server's /uc/* endpoints. */
function stubServer(queue: { id: string; frame: RequestFrame }[]) {
  const got = { hellos: [] as any[], frames: [] as ResponseFrame[], acked: [] as string[], unauthorized: 0 }
  const watchers: ServerResponse[] = []
  const srv = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer cred' || req.headers['x-machine-id'] !== 'm1') { got.unauthorized++; res.writeHead(401).end(); return }
    if (req.url === '/uc/watch') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(`event: connected\ndata: ${JSON.stringify({ serverTime: Date.now() })}\n\n`)
      watchers.push(res)
      return
    }
    const b = await body(req)
    if (req.url === '/uc/hello') got.hellos.push(b)
    if (req.url === '/uc/submit') got.frames.push(...b.frames)
    if (req.url === '/uc/poll') {
      got.acked.push(...b.ackIds)
      for (const id of b.ackIds) { const i = queue.findIndex((q) => q.id === id); if (i >= 0) queue.splice(i, 1) }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ requests: queue.map((q) => ({ ...q, enqueuedAtMs: 0 })) }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
  })
  const notify = () => watchers.forEach((w) => w.write(`event: notify\ndata: {"pendingCount":${queue.length}}\n\n`))
  return { srv, got, notify, watchers }
}

async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now()
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition'); await new Promise((r) => setTimeout(r, 25)) }
}

async function withDaemon(settings: LocalSettings, queue: { id: string; frame: RequestFrame }[], fn: (s: ReturnType<typeof stubServer>, root: string) => Promise<void>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gb-tr-')))
  const s = stubServer(queue)
  await new Promise<void>((r) => s.srv.listen(0, '127.0.0.1', r))
  const ac = new AbortController()
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${(s.srv.address() as AddressInfo).port}`, credential: 'cred', machineId: 'm1', signal: ac.signal,
    safetyPollMs: 200, minBackoffMs: 50, maxBackoffMs: 100,
    hello: () => ({ label: 'test', localRoot: root, supervised: false, localToolPermission: settings.localToolPermission, capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }),
  })
  const ex = createExecutor({ journal: null, getSettings: () => ({ ...settings, localRoot: root }), send: t.send })
  const running = t.run(ex.handle)
  try { await fn(s, root) } finally {
    ac.abort(); await running
    s.watchers.forEach((w) => w.destroy()); s.srv.closeAllConnections(); s.srv.close()
  }
}

test('exec over the transport: hello, started, stdout, exit 0, acked', async () => {
  const queue: { id: string; frame: RequestFrame }[] = [
    { id: 'q1', frame: { type: 'exec', requestId: 'r1', kind: 'shell', command: 'echo hello', timeoutSec: 10, authorizedBy: 'standing' } },
  ]
  await withDaemon({ localToolPermission: 'always' }, queue, async (s) => {
    await until(() => s.got.hellos.length > 0)
    s.notify()
    await until(() => s.got.frames.some((f) => f.type === 'control' && f.event === 'exit') && s.got.acked.includes('q1'))
    const f = s.got.frames
    assert.deepEqual(f[0], { type: 'control', requestId: 'r1', event: 'started' })
    assert.ok(f.some((x) => x.type === 'client' && x.stream === 'stdout' && x.chunk === 'hello\n'))
    assert.ok(f.some((x) => x.type === 'control' && x.event === 'exit' && x.exitCode === 0))
    assert.equal(s.got.hellos[0].capabilities.shell, true)
  })
})

test('ask without approval is refused; with approval runs; read/upload are root-scoped', async () => {
  const queue: { id: string; frame: RequestFrame }[] = []
  await withDaemon({ localToolPermission: 'ask' }, queue, async (s, root) => {
    mkdirSync(join(root, 'd')); symlinkSync('/etc', join(root, 'etc-link'))
    queue.push(
      { id: 'a', frame: { type: 'exec', requestId: 'r-ref', kind: 'shell', command: 'touch should-not-exist', timeoutSec: 5, authorizedBy: 'auto-review' } },
      { id: 'b', frame: { type: 'upload', requestId: 'r-up', path: 'd/f.txt', contentBase64: Buffer.from('data').toString('base64'), authorizedBy: 'approval' } },
      { id: 'd', frame: { type: 'read', requestId: 'r-esc', path: 'etc-link/hosts', authorizedBy: 'approval' } },
      { id: 'e', frame: { type: 'upload', requestId: 'r-up2', path: '../x', contentBase64: '', authorizedBy: 'approval' } },
    )
    await until(() => s.got.hellos.length > 0)
    s.notify()
    await until(() => s.got.frames.some((f) => f.requestId === 'r-up'))
    queue.push({ id: 'c', frame: { type: 'read', requestId: 'r-rd', path: 'd/f.txt', authorizedBy: 'approval' } })
    s.notify()
    await until(() => ['r-ref', 'r-up', 'r-rd', 'r-esc', 'r-up2'].every((id) => s.got.frames.some((f) => f.requestId === id)))
    const of = (id: string) => s.got.frames.find((f) => f.requestId === id)!
    assert.equal(of('r-ref').type, 'refused')
    assert.equal(of('r-up').type, 'file')
    assert.equal(readFileSync(join(root, 'd/f.txt'), 'utf8'), 'data')
    const rd = of('r-rd') as any
    assert.equal(Buffer.from(rd.contentBase64, 'base64').toString(), 'data')
    assert.deepEqual([of('r-esc').type, (of('r-esc') as any).message], ['file_error', 'Path is outside the allowed local-exec root'])
    assert.equal(of('r-up2').type, 'file_error')
  })
})

test('cancel kills a running exec', async () => {
  const queue: { id: string; frame: RequestFrame }[] = [
    { id: 'q1', frame: { type: 'exec', requestId: 'r1', kind: 'shell', command: 'sleep 30', timeoutSec: 60, authorizedBy: 'standing' } },
  ]
  await withDaemon({ localToolPermission: 'always' }, queue, async (s) => {
    await until(() => s.got.hellos.length > 0)
    s.notify()
    await until(() => s.got.frames.some((f) => f.type === 'control' && f.event === 'started'))
    queue.push({ id: 'q2', frame: { type: 'cancel', requestId: 'r1' } })
    s.notify()
    await until(() => s.got.frames.some((f) => f.type === 'control' && f.event === 'exit'))
    assert.equal((s.got.frames.find((f) => f.type === 'control' && f.event === 'exit') as any).signal, 'SIGKILL')
  })
})

test('reconnects with backoff after the watch stream drops', async () => {
  await withDaemon({ localToolPermission: 'always' }, [], async (s) => {
    await until(() => s.watchers.length === 1)
    s.watchers[0].destroy()
    await until(() => s.watchers.length === 2 && s.got.hellos.length === 2)
  })
})

test('a stall-abort that reconnects at once is quiet; a stall that does not reconnect is still logged', async () => {
  const s = stubServer([])
  await new Promise<void>((r) => s.srv.listen(0, '127.0.0.1', r))
  const ac = new AbortController()
  const loud: string[] = [], quiet: string[] = []
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${(s.srv.address() as AddressInfo).port}`, credential: 'cred', machineId: 'm1', signal: ac.signal,
    watchStallMs: 100, minBackoffMs: 20, maxBackoffMs: 20, stallQuietMs: 100,
    hello: () => ({ label: 't', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }),
    log: (m) => loud.push(m), debug: (m) => quiet.push(m),
  })
  const running = t.run(async () => {})
  try {
    await until(() => quiet.length >= 1)
    assert.ok(/disconnected/.test(quiet[0]!) && !loud.some((m) => m.startsWith('disconnected')), JSON.stringify({ loud, quiet }))
    // Now the server goes away: the next stall-abort cannot reconnect, so it must reach log.
    s.srv.closeAllConnections(); s.srv.close()
    await until(() => loud.some((m) => m.startsWith('disconnected')))
  } finally { ac.abort(); await running; s.watchers.forEach((w) => w.destroy()); s.srv.closeAllConnections() }
})

test('SseParser: CRLF, comments, split chunks, multi-line data', () => {
  const p = new SseParser()
  assert.deepEqual(p.feed(': hi\r\nevent: notify\r\nda'), [])
  assert.deepEqual(p.feed('ta: {"a":\ndata: 1}\r\n\r\nevent: x\ndata: y\n\n'), [
    { event: 'notify', data: '{"a":\n1}' },
    { event: 'x', data: 'y' },
  ])
})

test('401 triggers onUnauthorized and continues with the fresh credential', async () => {
  const s = stubServer([])
  await new Promise<void>((r) => s.srv.listen(0, '127.0.0.1', r))
  const ac = new AbortController()
  let calls = 0
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${(s.srv.address() as AddressInfo).port}`, credential: 'stale', machineId: 'm1', signal: ac.signal,
    minBackoffMs: 20, maxBackoffMs: 50,
    onUnauthorized: async () => { calls++; return 'cred' },
    hello: () => ({ label: 't', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }) as any,
  })
  const running = t.run(async () => {})
  try { await until(() => s.got.hellos.length > 0); assert.equal(calls, 1) } finally {
    ac.abort(); await running; s.watchers.forEach((w) => w.end()); s.srv.closeAllConnections(); s.srv.close()
  }
})

test('a credential the server keeps refusing backs off to minutes, not seconds', async () => {
  const s = stubServer([])
  await new Promise<void>((r) => s.srv.listen(0, '127.0.0.1', r))
  const ac = new AbortController()
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${(s.srv.address() as AddressInfo).port}`, credential: 'stale', machineId: 'm1', signal: ac.signal,
    minBackoffMs: 10, maxBackoffMs: 20, authMinBackoffMs: 400, authMaxBackoffMs: 400,
    onUnauthorized: async () => { throw new Error('mint refused') },
    hello: () => ({ label: 't', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }) as any,
  })
  const running = t.run(async () => {})
  try { await new Promise((r) => setTimeout(r, 900)); assert.ok(s.got.unauthorized <= 4, `${s.got.unauthorized} refused attempts`) } finally {
    ac.abort(); await running; s.srv.closeAllConnections(); s.srv.close()
  }
})

const helloOf = (): UcHelloRequest => ({ label: 't', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } })
const port = (srv: { address(): unknown }) => (srv.address() as AddressInfo).port

test('a peer that accepts the connection but never reads or answers: the daemon times out and reconnects', async () => {
  const socks: Socket[] = []
  const hole = createTcpServer((sock) => { sock.pause(); socks.push(sock) }) // bytes sit in Recv-Q, like the wedged sshd end of the tunnel
  await new Promise<void>((r) => hole.listen(0, '127.0.0.1', r))
  const ac = new AbortController()
  const logs: string[] = []
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${port(hole)}`, credential: 'cred', machineId: 'm1', signal: ac.signal,
    requestTimeoutMs: 150, minBackoffMs: 20, maxBackoffMs: 40, hello: helloOf, log: (m) => logs.push(m),
  })
  const running = t.run(async () => {})
  try {
    await until(() => socks.length >= 3) // timed out, tore the socket down and dialled again, more than once
    assert.ok(logs.some((m) => /\/uc\/hello: no response in 150 ms, connection stalled; reconnecting/.test(m)), JSON.stringify(logs))
    assert.ok(logs.some((m) => m.startsWith('disconnected: /uc/hello: no response')), JSON.stringify(logs))
  } finally { ac.abort(); await running; socks.forEach((s) => s.destroy()); hole.close() }
})

test('a submit that is swallowed by a stalled connection is retried on a fresh connection and lands once', async () => {
  const s = stubServer([])
  const real = s.srv.listeners('request')[0] as (req: IncomingMessage, res: ServerResponse) => void
  s.srv.removeAllListeners('request')
  let blackhole = true
  const swallowed: Socket[] = []
  s.srv.on('request', (req: IncomingMessage, res: ServerResponse) => {
    if (blackhole && req.url === '/uc/submit') { req.socket.pause(); swallowed.push(req.socket); return } // never read, never answer
    real(req, res)
  })
  await new Promise<void>((r) => s.srv.listen(0, '127.0.0.1', r))
  const ac = new AbortController()
  const logs: string[] = []
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${port(s.srv)}`, credential: 'cred', machineId: 'm1', signal: ac.signal,
    requestTimeoutMs: 200, minBackoffMs: 20, maxBackoffMs: 40, hello: helloOf, log: (m) => logs.push(m),
  })
  const running = t.run(async () => {})
  try {
    await until(() => s.watchers.length === 1)
    t.send({ type: 'control', requestId: 'r1', event: 'started' })
    await until(() => swallowed.length === 1)
    blackhole = false
    await until(() => s.got.frames.length > 0)
    assert.deepEqual(s.got.frames, [{ type: 'control', requestId: 'r1', event: 'started' }])
    assert.ok(logs.some((m) => /\/uc\/submit: no response in \d+ ms, connection stalled/.test(m)), JSON.stringify(logs))
    await until(() => s.watchers.length >= 2 && s.got.hellos.length >= 2) // the stall rebuilt the watch too
    t.send({ type: 'control', requestId: 'r1', event: 'exit', exitCode: 0, signal: null })
    await until(() => s.got.frames.length === 2)
  } finally { ac.abort(); await running; swallowed.forEach((x) => x.destroy()); s.watchers.forEach((w) => w.destroy()); s.srv.closeAllConnections(); s.srv.close() }
})

test('the connection signal keeps a flat abort-listener count across many polls and submits', async () => {
  const s = stubServer([])
  let polls = 0
  s.srv.prependListener('request', (req: IncomingMessage) => { if (req.url === '/uc/poll') polls++ })
  await new Promise<void>((r) => s.srv.listen(0, '127.0.0.1', r))
  const ac = new AbortController()
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${port(s.srv)}`, credential: 'cred', machineId: 'm1', signal: ac.signal,
    safetyPollMs: 5, minBackoffMs: 20, maxBackoffMs: 40, hello: helloOf,
  })
  const running = t.run(async () => {})
  let max = 0 // the watch holds one; each in-flight poll or submit one more until it settles
  const sample = setInterval(() => { max = Math.max(max, getEventListeners(ac.signal, 'abort').length) }, 1)
  try {
    await until(() => polls >= 20)
    for (let i = 0; i < 50; i++) t.send({ type: 'control', requestId: `r${i}`, event: 'started' })
    await until(() => polls >= 300 && s.got.frames.length === 50, 20_000)
    assert.ok(max <= 3, `up to ${max} abort listeners over ${polls} polls (one leaked per poll before the fix)`)
  } finally { clearInterval(sample); ac.abort(); await running; s.watchers.forEach((w) => w.destroy()); s.srv.closeAllConnections(); s.srv.close() }
})
