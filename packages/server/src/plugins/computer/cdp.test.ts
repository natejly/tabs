import assert from 'node:assert/strict'
import net from 'node:net'
import { test } from 'node:test'
import { createBoxBrowser } from './browser.js'
import { openCdp } from './cdp.js'
import type { DisplayStream, Sandbox } from './sandbox.js'

/** A "pipe" that is really a TCP socket to a local server speaking NUL-terminated JSON, standing in for `docker exec socat` to the broker. */
async function fakeBrowser(handler: (m: { id: number; method: string }) => unknown) {
  const server = net.createServer((c) => {
    let b = ''
    c.on('data', (d) => {
      b += d.toString()
      for (let i; (i = b.indexOf('\0')) >= 0; ) {
        const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1)
        c.write(`${JSON.stringify({ id: m.id, ...(handler(m) as object) })}\0`)
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as net.AddressInfo).port
  const pipe = (): DisplayStream => {
    const s = net.connect(port, '127.0.0.1')
    const cbs: ((b: Buffer) => void)[] = []
    s.on('data', (b) => cbs.forEach((f) => f(b)))
    return { send: (b) => void s.write(b), onData: (cb) => void cbs.push(cb), onClose: (cb) => void s.on('close', cb), close: () => void s.destroy() }
  }
  return { server, pipe }
}

test('openCdp: round-trips send over a byte pipe, surfaces CDP errors, and fails pending calls on close', async () => {
  const f = await fakeBrowser((m) => (m.method === 'Bad' ? { error: { message: 'nope' } } : { result: { echoed: m.method } }))
  try {
    const c = await openCdp(f.pipe())
    assert.deepEqual(await c.send('Browser.getVersion'), { echoed: 'Browser.getVersion' })
    await assert.rejects(c.send('Bad'), /nope/)
    c.close()
    await assert.rejects(c.send('After'), /closed/)
  } finally { f.server.close() }
})

test('openCdp: a call the browser never answers times out', async () => {
  const server = net.createServer(() => {})
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const s = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1'); const cbs: ((b: Buffer) => void)[] = []; s.on('data', (b) => cbs.forEach((f) => f(b)))
  try {
    const c = await openCdp({ send: (b) => void s.write(b), onData: (cb) => void cbs.push(cb), onClose: (cb) => void s.on('close', cb), close: () => void s.destroy() }, { timeoutMs: 50 })
    await assert.rejects(c.send('Hang'), /timed out/)
    c.close()
  } finally { server.close() }
})

const isoSandbox = (f: { pipe(): DisplayStream }, o: { isolated?: boolean } = {}) => {
  let up = false
  const cmds: { c: string; as?: string }[] = []
  const targets: unknown[] = []
  const sb = {
    state: async () => 'running' as const,
    display: { ensure: async () => 'ready' as const },
    isolated: async () => o.isolated ?? true,
    pipe: async (_i: string, t: unknown) => (targets.push(t), f.pipe()),
    exec: async (_i: string, c: string, opt?: { as?: string }) => {
      cmds.push({ c, as: opt?.as })
      if (c.includes('cdp.sock')) return { output: '', exitCode: up ? 0 : 1 }
      if (c === 'box-browser') up = true
      return { output: '', exitCode: 0 }
    },
  } as unknown as Sandbox
  return { sb, cmds, targets, down: () => void (up = false) }
}

test('box browser: cdp is null until Chromium runs; ensure starts it once as the browser user and fires onStart; the unsubscribe stops it', async () => {
  const f = await fakeBrowser(() => ({ result: {} }))
  const s = isoSandbox(f)
  try {
    const b = createBoxBrowser(s.sb)
    assert.equal(await b.cdp('a'), null)
    let fired = 0
    const off = b.onStart('a', () => fired++)
    assert.equal(await b.ensure('a'), 'ready')
    assert.equal(await b.ensure('a'), 'ready') // idempotent: already running, no second launch, no second event
    assert.equal(s.cmds.filter((x) => x.c === 'box-browser').length, 1)
    assert.ok(s.cmds.every((x) => x.as === 'screen'), 'every browser command runs as the browser user, never the Bot')
    assert.equal(fired, 1)
    const c = await b.cdp('a')
    assert.ok(c)
    assert.deepEqual(s.targets, ['cdp'])
    assert.deepEqual(await c.send('X'), {})
    c.close()
    off()
    s.down()
    await b.ensure('a')
    assert.equal(fired, 1)
  } finally { f.server.close() }
})

test('box browser: a sandbox that does not isolate the Bot from the browser has no browser', async () => {
  const f = await fakeBrowser(() => ({ result: {} }))
  try {
    const b = createBoxBrowser(isoSandbox(f, { isolated: false }).sb)
    assert.equal(await b.ensure('a'), 'unavailable')
    assert.equal(await b.cdp('a'), null)
  } finally { f.server.close() }
})

test('box browser: unavailable without a screen', async () => {
  const b = createBoxBrowser({ exec: async () => ({ output: '', exitCode: 0 }) } as unknown as Sandbox)
  assert.equal(await b.ensure('a'), 'unavailable')
  assert.equal(await b.view?.('a'), null)
})
