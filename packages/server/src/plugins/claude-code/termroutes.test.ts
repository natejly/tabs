import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { termRegister } from './term.js'
import { termRoutes } from './termroutes.js'

function appAs(kind: string | undefined, halted = false) {
  const ctx = { settings: { get: () => ({ halted }) } } as unknown as Ctx
  const sent: string[] = []
  const sizes: string[] = []
  termRegister(ctx, { id: 't1', agentId: 'a1', cli: 'Claude Code', title: 'x', startedAt: 1, live: () => true, write: (d) => sent.push(d), resize: (c, r) => sizes.push(`${c}x${r}`) })
  const app = new Hono()
  app.use('*', async (c, next) => { if (kind) (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() })
  termRoutes(app, ctx)
  return { app, sent, sizes }
}
const post = (app: Hono, path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('the owner can type into and resize a live coding terminal; a paired phone gets 403 (E22)', async () => {
  const { app, sent, sizes } = appAs('owner')
  assert.equal((await post(app, '/api/coding/terminals/t1/input', { data: '\x1b[Z' })).status, 200)
  assert.equal((await post(app, '/api/coding/terminals/t1/resize', { cols: 44, rows: 30 })).status, 200)
  assert.deepEqual(sent, ['\x1b[Z'])
  assert.deepEqual(sizes, ['44x30'])
  const d = appAs('device')
  assert.equal((await post(d.app, '/api/coding/terminals/t1/input', { data: 'rm -rf x\r' })).status, 403)
  assert.equal((await post(d.app, '/api/coding/terminals/t1/resize', { cols: 44, rows: 30 })).status, 403)
  assert.deepEqual([d.sent, d.sizes], [[], []])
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

test('the list says which terminals take input from whoever asks: a paired phone, whose keys are refused, is told watch only', async () => {
  for (const [kind, takes] of [['owner', true], ['device', false]] as const) {
    const list = await (await appAs(kind).app.request('/api/coding/terminals?agentId=a1')).json() as { id: string; interactive: boolean; live: boolean }[]
    assert.deepEqual(list.map((t) => [t.id, t.interactive, t.live]), [['t1', takes, true]], kind)
  }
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
  const ctx = { cfg: { dataRoot }, plugins: { list: () => [] }, settings: { get: () => ({ halted: false }) }, audit: { log() {} } } as unknown as Ctx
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
  assert.deepEqual(JSON.parse(await next()), { t: 'out', d: 'old', replay: true })
  termAppend(ctx, 't1', 'new')
  assert.deepEqual(JSON.parse(await next()), { t: 'out', d: 'new' })
  ws.send(JSON.stringify({ t: 'in', d: 'ls\r' }))
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(sent, ['ls\r'])
  ws.close()
  srv.close()
})

test('E19: terminal input is refused while halted; resize stays', async () => {
  const { app, sent, sizes } = appAs('owner', true)
  app.onError((e, c) => c.json({ error: e.message }, (e as { status?: number }).status as 409 ?? 500))
  const r = await post(app, '/api/coding/terminals/t1/input', { data: 'hi' })
  assert.equal(r.status, 409)
  assert.match(await r.text(), /Tabs is stopped/)
  assert.equal((await post(app, '/api/coding/terminals/t1/resize', { cols: 44, rows: 30 })).status, 200)
  assert.deepEqual(sent, [])
  assert.deepEqual(sizes, ['44x30'])
})

test('co-input: owner terminal input is never held by who is sending to the session (no canWrite); a read-only view still refuses', async () => {
  const ctx = { settings: { get: () => ({ halted: false }) } } as unknown as Ctx
  const sent: string[] = []
  termRegister(ctx, { id: 't9', agentId: 'a1', cli: 'Claude Code', title: 'x', startedAt: 1, live: () => true, write: (d) => sent.push(d) })
  let ro = true
  termRegister(ctx, { id: 't10', agentId: 'a1', cli: 'Claude Code', title: 'y', startedAt: 1, live: () => true, write: (d) => sent.push(`ro:${d}`), canWrite: () => !ro })
  const app = new Hono()
  app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: 'owner' }); await next() })
  app.onError((e, c) => c.json({ error: e.message }, (e as { status?: number }).status as 409 ?? 500))
  termRoutes(app, ctx)
  assert.equal((await post(app, '/api/coding/terminals/t9/input', { data: 'ls\r' })).status, 200)
  assert.deepEqual(sent, ['ls\r'])
  const r = await post(app, '/api/coding/terminals/t10/input', { data: 'x' })
  assert.equal(r.status, 409)
  assert.match(await r.text(), /read-only/)
  ro = false
  assert.equal((await post(app, '/api/coding/terminals/t10/input', { data: 'y' })).status, 200)
  assert.deepEqual(sent, ['ls\r', 'ro:y'])
})
