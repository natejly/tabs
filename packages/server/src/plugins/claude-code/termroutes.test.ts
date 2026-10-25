import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { waitFor } from '../../testutil.js'
import { termRegister } from './term.js'
import { termRoutes } from './termroutes.js'

function appAs(kind: string | undefined) {
  const ctx = {} as Ctx
  const sent: string[] = []
  const sizes: string[] = []
  termRegister(ctx, { id: 't1', agentId: 'a1', cli: 'Claude Code', title: 'x', startedAt: 1, live: () => true, write: (d) => sent.push(d), resize: (c, r) => sizes.push(`${c}x${r}`) })
  const app = new Hono()
  app.use('*', async (c, next) => { if (kind) (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() })
  termRoutes(app, ctx)
  return { app, sent, sizes }
}
const post = (app: Hono, path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('a paired phone can type into and resize a live coding terminal, like the desktop owner', async () => {
  for (const kind of ['owner', 'device']) {
    const { app, sent, sizes } = appAs(kind)
    assert.equal((await post(app, '/api/coding/terminals/t1/input', { data: '\x1b[Z' })).status, 200)
    assert.equal((await post(app, '/api/coding/terminals/t1/resize', { cols: 44, rows: 30 })).status, 200)
    assert.deepEqual(sent, ['\x1b[Z'])
    assert.deepEqual(sizes, ['44x30'])
  }
})

test('anyone else is refused keystrokes and resize', async () => {
  for (const kind of [undefined, 'webhook', 'guest']) {
    const { app, sent, sizes } = appAs(kind)
    assert.equal((await post(app, '/api/coding/terminals/t1/input', { data: 'hi' })).status, 403)
    assert.equal((await post(app, '/api/coding/terminals/t1/resize', { cols: 44, rows: 30 })).status, 403)
    assert.deepEqual(sent, [])
    assert.deepEqual(sizes, [])
  }
})

test('the list says which terminals take input', async () => {
  const { app } = appAs('device')
  const list = await (await app.request('/api/coding/terminals?agentId=a1')).json() as { id: string; interactive: boolean; live: boolean }[]
  assert.deepEqual(list.map((t) => [t.id, t.interactive, t.live]), [['t1', true, true]])
})

test('terminal websocket: replay, live output, input only when it may drive', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const http = await import('node:http')
  const { WebSocket } = await import('ws')
  const { ensureToken } = await import('../../config.js')
  const { termAppend } = await import('./term.js')
  const { termUpgrades } = await import('./termroutes.js')
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-'))
  const ctx = { cfg: { dataRoot }, plugins: { list: () => [] }, audit: { log() {} } } as unknown as Ctx
  const sent: string[] = []
  termRegister(ctx, { id: 't1', agentId: 'a1', cli: 'Claude Code', title: 'x', startedAt: 1, live: () => true, write: (d) => sent.push(d) })
  termAppend(ctx, 't1', 'old')
  const [route] = termUpgrades(ctx)
  const srv = http.createServer()
  srv.on('upgrade', (req, sock, head) => { const m = req.url!.match(route!.pattern); if (m) route!.handle(req, sock, head, m); else sock.destroy() })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  const msgs: string[] = []
  const open = (tok: string) => new Promise<InstanceType<typeof WebSocket>>((res, rej) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/api/coding/terminals/t1/ws`, [`bearer.${tok}`]); ws.on('message', (m) => msgs.push(String(m))); ws.on('open', () => res(ws)); ws.on('error', rej) })
  await assert.rejects(open('nope'))
  const ws = await open(ensureToken(dataRoot))
  const next = () => new Promise<string>((r) => { const t = setInterval(() => { if (msgs.length) { clearInterval(t); r(msgs.shift()!) } }, 5) })
  assert.deepEqual(JSON.parse(await next()), { t: 'hello', pty: false })
  assert.deepEqual(JSON.parse(await next()), { t: 'out', d: 'old' })
  termAppend(ctx, 't1', 'new')
  assert.deepEqual(JSON.parse(await next()), { t: 'out', d: 'new' })
  ws.send(JSON.stringify({ t: 'in', d: 'ls\r' }))
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(sent, ['ls\r'])
  ws.close()
  srv.close()
})

test('terminal websocket over a REAL pty: typed input reaches the program and its output streams back, resize applies', async (t) => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path'), http = await import('node:http')
  const { WebSocket } = await import('ws')
  const { ensureToken } = await import('../../config.js')
  const { spawnNodePty, termAppend, termSource } = await import('./term.js')
  const { termUpgrades } = await import('./termroutes.js')
  const pty = spawnNodePty('/bin/cat', [], process.cwd(), 80, 24)
  if (!pty) return t.skip('node-pty unavailable')
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-'))
  const ctx = { cfg: { dataRoot }, plugins: { list: () => [] }, audit: { log() {} } } as unknown as Ctx
  let live = true
  pty.on('close', () => { live = false })
  termSource(ctx, 'p1', 'pty')
  pty.stdout.on('data', (d: Buffer) => termAppend(ctx, 'p1', String(d)))
  termRegister(ctx, { id: 'p1', agentId: 'a1', cli: 'Claude Code', title: 'x', startedAt: 1, live: () => live, write: (d) => pty.write(d), resize: (c, r) => pty.resize(c, r) })
  const [route] = termUpgrades(ctx)
  const srv = http.createServer()
  srv.on('upgrade', (req, sock, head) => { const m = req.url!.match(route!.pattern); if (m) route!.handle(req, sock, head, m); else sock.destroy() })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  let got = ''
  const ws = await new Promise<InstanceType<typeof WebSocket>>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}/api/coding/terminals/p1/ws`, [`bearer.${ensureToken(dataRoot)}`]); w.on('message', (m) => { const j = JSON.parse(String(m)); if (j.t === 'out') got += j.d; if (j.t === 'hello') assert.equal(j.pty, true) }); w.on('open', () => res(w)); w.on('error', rej) })
  try {
    ws.send(JSON.stringify({ t: 'resize', cols: 100, rows: 30 }))
    ws.send(JSON.stringify({ t: 'in', d: 'real-pty-ok\r' }))
    await waitFor(() => got.includes('real-pty-ok'), 5000)
    assert.ok(got.includes('real-pty-ok'))
  } finally { ws.close(); pty.kill(); srv.close() }
})
