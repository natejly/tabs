import assert from 'node:assert/strict'
import net from 'node:net'
import { test } from 'node:test'
import { WebSocketServer } from 'ws'
import { createBoxBrowser } from './browser.js'
import { openCdp } from './cdp.js'
import type { DisplayStream, Sandbox } from './sandbox.js'

/** A "pipe" that is really a TCP socket to a local ws server, standing in for docker exec socat. */
async function fakeBrowser(handler: (m: { id: number; method: string }) => unknown) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  wss.on('connection', (c) => c.on('message', (raw) => { const m = JSON.parse(String(raw)); c.send(JSON.stringify({ id: m.id, ...(handler(m) as object) })) }))
  await new Promise((r) => wss.once('listening', r))
  const port = (wss.address() as net.AddressInfo).port
  const pipe = (): DisplayStream => {
    const s = net.connect(port, '127.0.0.1')
    const cbs: ((b: Buffer) => void)[] = []
    s.on('data', (b) => cbs.forEach((f) => f(b)))
    return { send: (b) => void s.write(b), onData: (cb) => void cbs.push(cb), onClose: (cb) => void s.on('close', cb), close: () => void s.destroy() }
  }
  return { wss, pipe }
}

test('openCdp: round-trips send over a byte pipe, surfaces CDP errors, and fails pending calls on close', async () => {
  const f = await fakeBrowser((m) => (m.method === 'Bad' ? { error: { message: 'nope' } } : { result: { echoed: m.method } }))
  try {
    const c = await openCdp(f.pipe(), '/devtools/browser/x')
    assert.deepEqual(await c.send('Browser.getVersion'), { echoed: 'Browser.getVersion' })
    await assert.rejects(c.send('Bad'), /nope/)
    c.close()
    await assert.rejects(c.send('After'), /closed/)
  } finally { f.wss.close() }
})

test('openCdp: a call the browser never answers times out', async () => {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise((r) => wss.once('listening', r))
  const port = (wss.address() as net.AddressInfo).port
  const s = net.connect(port, '127.0.0.1'); const cbs: ((b: Buffer) => void)[] = []; s.on('data', (b) => cbs.forEach((f) => f(b)))
  try {
    const c = await openCdp({ send: (b) => void s.write(b), onData: (cb) => void cbs.push(cb), onClose: (cb) => void s.on('close', cb), close: () => void s.destroy() }, '/', { timeoutMs: 50 })
    await assert.rejects(c.send('Hang'), /timed out/)
    c.close()
  } finally { wss.close() }
})

test('box browser: cdp is null until Chromium runs; ensure starts it once and fires onStart; the unsubscribe stops it', async () => {
  const f = await fakeBrowser(() => ({ result: {} }))
  let up = false
  const cmds: string[] = []
  const sb = {
    display: { ensure: async () => 'ready' as const },
    pipe: async () => f.pipe(),
    exec: async (_i: string, c: string) => {
      cmds.push(c)
      if (c.includes('json/version')) return up ? { output: JSON.stringify({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/abc' }), exitCode: 0 } : { output: '', exitCode: 22 }
      if (c === 'box-browser') up = true
      return { output: '', exitCode: 0 }
    },
  } as unknown as Sandbox
  try {
    const b = createBoxBrowser(sb)
    assert.equal(await b.cdp('a'), null)
    let fired = 0
    const off = b.onStart('a', () => fired++)
    assert.equal(await b.ensure('a'), 'ready')
    assert.equal(await b.ensure('a'), 'ready') // idempotent: already running, no second launch, no second event
    assert.equal(cmds.filter((c) => c === 'box-browser').length, 1)
    assert.equal(fired, 1)
    const c = await b.cdp('a')
    assert.ok(c)
    assert.deepEqual(await c.send('X'), {})
    c.close()
    off()
    up = false
    await b.ensure('a')
    assert.equal(fired, 1)
  } finally { f.wss.close() }
})

test('box browser: unavailable without a screen', async () => {
  const b = createBoxBrowser({ exec: async () => ({ output: '', exitCode: 0 }) } as unknown as Sandbox)
  assert.equal(await b.ensure('a'), 'unavailable')
  assert.equal(await b.view?.('a'), null)
})
