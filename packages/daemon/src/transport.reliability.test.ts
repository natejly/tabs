import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createTransport, type TransportOpts } from './transport.js'

const body = (req: IncomingMessage) => new Promise<any>((res) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => res(s ? JSON.parse(s) : {})) })
const until = async (cond: () => boolean, ms = 8000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition'); await new Promise((r) => setTimeout(r, 20)) } }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A scriptable /uc/* stand-in on a fixed port so it can go down and come back. */
class Stub {
  port = 0
  hellos = 0
  frames: ResponseFrame[] = []
  submits: ResponseFrame[][] = []
  pollBody: (res: ServerResponse) => void = (res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{"requests":[]}')
  submitStatus: (frames: ResponseFrame[]) => number = () => 200
  private srv?: Server
  private watchers: ServerResponse[] = []
  async start() {
    const srv = createServer(async (req, res) => {
      if (req.url === '/uc/watch') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: connected\ndata: {}\n\n'); this.watchers.push(res); return }
      const b = await body(req)
      if (req.url === '/uc/hello') this.hellos++
      if (req.url === '/uc/poll') return this.pollBody(res)
      if (req.url === '/uc/submit') {
        const st = this.submitStatus(b.frames)
        if (st !== 200) return void res.writeHead(st).end()
        this.submits.push(b.frames); this.frames.push(...b.frames)
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    })
    await new Promise<void>((r) => srv.listen(this.port, '127.0.0.1', r))
    this.port = (srv.address() as AddressInfo).port
    this.srv = srv
  }
  async stop() {
    this.watchers.forEach((w) => w.destroy()); this.watchers = []
    this.srv?.closeAllConnections()
    await new Promise<void>((r) => this.srv!.close(() => r()))
  }
}

function transport(s: Stub, o: Partial<TransportOpts> = {}) {
  const ac = new AbortController()
  const logs: string[] = []
  const t = createTransport({
    serverUrl: `http://127.0.0.1:${s.port}`, credential: 'c', machineId: 'm', signal: ac.signal, safetyPollMs: 100, minBackoffMs: 50, maxBackoffMs: 100,
    hello: () => ({ label: 't', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true } }),
    log: (m) => logs.push(m), ...o,
  })
  const handled: RequestFrame[] = []
  const running = t.run(async (f) => { handled.push(f) })
  return { t, logs, handled, stop: async () => { ac.abort(); await running } }
}

test('a big poll response that keeps arriving is not a stall (progress-based deadline)', async () => {
  const s = new Stub()
  const frame = { type: 'exec', requestId: 'big', kind: 'shell', command: 'x'.repeat(5000), timeoutSec: 1, authorizedBy: 'standing' }
  const json = JSON.stringify({ requests: [{ id: 'q1', frame, enqueuedAtMs: 0 }] })
  let served = false
  s.pollBody = (res) => {
    if (served) return void res.writeHead(200).end('{"requests":[]}')
    served = true
    res.writeHead(200, { 'content-type': 'application/json' })
    const parts = json.match(/[\s\S]{1,1200}/g)!
    let i = 0
    const tick = () => { if (i < parts.length) { res.write(parts[i++]); setTimeout(tick, 150) } else res.end() }
    tick() // ~750 ms in total, each gap well under the 400 ms deadline
  }
  await s.start()
  const d = transport(s, { requestTimeoutMs: 400 })
  try {
    await until(() => d.handled.length === 1, 4000)
    assert.ok(!d.logs.some((l) => /stalled/.test(l)), d.logs.join('\n'))
  } finally { await d.stop(); await s.stop() }
})

test('a response that goes silent is still a stall', async () => {
  const s = new Stub()
  s.pollBody = (res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"requests":[') } // never finishes
  await s.start()
  const d = transport(s, { requestTimeoutMs: 300 })
  try { await until(() => d.logs.some((l) => /stalled/.test(l)), 4000) } finally { await d.stop(); await s.stop() }
})

test('nudge cuts the reconnect backoff short', async () => {
  const s = new Stub()
  await s.start()
  const port = s.port
  await s.stop() // server gone: the daemon backs off
  const d = transport(s, { minBackoffMs: 4000, maxBackoffMs: 4000 })
  try {
    await sleep(400)
    const s2 = new Stub(); s2.port = port
    await s2.start()
    const t0 = Date.now()
    d.t.nudge()
    await until(() => s2.hellos > 0, 2500)
    assert.ok(Date.now() - t0 < 2500, 'reconnected long before the 4 s backoff')
    await s2.stop()
  } finally { await d.stop() }
})

test('a full queue drops the oldest streaming chunks first, keeps terminal frames and announces the loss', async () => {
  const s = new Stub()
  await s.start()
  const port = s.port
  await s.stop()
  const d = transport(s, { maxQueued: 20 })
  try {
    d.t.send({ type: 'control', requestId: 'r1', event: 'started' })
    for (let i = 0; i < 100; i++) d.t.send({ type: 'client', requestId: 'r1', stream: 'stdout', chunk: `${i}\n` })
    d.t.send({ type: 'control', requestId: 'r1', event: 'exit', exitCode: 0 })
    const s2 = new Stub(); s2.port = port
    await s2.start()
    await until(() => s2.frames.some((f) => f.type === 'control' && f.event === 'exit'))
    const chunks = s2.frames.filter((f) => f.type === 'client')
    assert.ok(chunks.length < 100 && chunks.length <= 22, `kept ${chunks.length}`)
    assert.ok(s2.frames.some((f) => f.type === 'control' && f.event === 'started'), 'started kept')
    const marker = s2.frames.find((f) => f.type === 'client' && f.stream === 'stderr' && /output truncated: \d+ chunks lost/.test(f.chunk))
    assert.ok(marker, 'truncation announced')
    assert.ok(s2.frames.indexOf(marker!) < s2.frames.findIndex((f) => f.type === 'control' && f.event === 'exit'), 'before the exit')
    await s2.stop()
  } finally { await d.stop() }
})

test('a permanent 4xx on submit fails the request visibly instead of silently dropping it', async () => {
  const s = new Stub()
  s.submitStatus = (frames) => (frames.some((f) => f.type === 'client' && f.chunk === 'bad') ? 400 : 200)
  await s.start()
  const d = transport(s)
  try {
    await until(() => s.hellos > 0)
    d.t.send({ type: 'client', requestId: 'r9', stream: 'stdout', chunk: 'bad' })
    d.t.send({ type: 'control', requestId: 'r9', event: 'exit', exitCode: 0 })
    await until(() => s.frames.some((f) => f.type === 'refused' && f.requestId === 'r9'))
    const r = s.frames.find((f) => f.type === 'refused') as { reason: string }
    assert.match(r.reason, /rejected this result \(HTTP 400\)/)
    assert.ok(d.logs.some((l) => /SUBMIT REJECTED/.test(l)), 'loud log')
  } finally { await d.stop(); await s.stop() }
})

test('move: a result on its way to the old address arrives once at the new one, in the same stream; a request answered there is not run again', async () => {
  const seen: { at: string; auth: string; stream: string; seq: number; frames: ResponseFrame[] }[] = [], ran: string[] = []
  const one = async (at: string, hang: boolean) => {
    const srv = createServer(async (req, res) => {
      const b = await body(req)
      if (req.url === '/uc/watch') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('event: connected\ndata: {}\n\n'); return }
      if (req.url === '/uc/submit') { seen.push({ at, auth: String(req.headers.authorization), ...b }); if (hang) return } // it has it; the answer never comes
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(req.url === '/uc/poll' && !b.ackIds.includes('q1') ? { requests: [{ id: 'q1', enqueuedAtMs: 0, frame: { type: 'cancel', requestId: 'r1' } }] } : { requests: [] }))
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => { srv.closeAllConnections(); srv.close() } }
  }
  const a = await one('a', true), b = await one('b', false), ac = new AbortController()
  const t = createTransport({ serverUrl: a.url, credential: 'ca', machineId: 'm1', signal: ac.signal, minBackoffMs: 5000, maxBackoffMs: 5000, safetyPollMs: 60_000, hello: () => ({}) as never })
  const running = t.run(async (f) => { ran.push(f.requestId); t.send({ type: 'refused', requestId: f.requestId, reason: 'x' }) })
  try {
    await until(() => seen.length === 1)
    t.move(b.url, 'cb')
    await until(() => seen.some((s) => s.at === 'b'), 3000) // at once, not after the 5 s backoff
    const [first, again] = [seen[0]!, seen.find((s) => s.at === 'b')!]
    assert.deepEqual([again.stream, again.seq, again.frames, again.auth], [first.stream, first.seq, first.frames, 'Bearer cb'])
    await sleep(300)
    assert.deepEqual(ran, ['r1'])
    assert.equal(seen.filter((s) => s.at === 'b').length, 1)
  } finally { ac.abort(); await running; a.close(); b.close() }
})
