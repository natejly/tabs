import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import WebSocket from 'ws'
import { ensureToken } from '../../config.js'
import { clearErrors, recentErrors } from '../../errors.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { upgradeListener } from '../../upgrade.js'
import { controlFor } from './control.js'
import { probes } from './tool.js'
import type { PluginManifest } from '../types.js'
import { limits } from './display.js'
import { frameChunk } from './display.js'
import computer from './index.js'
import { useSandbox, type DisplayAction, type DisplayStream, type Sandbox } from './sandbox.js'

const HELLO = Buffer.from('RFB 003.008\n')
const key = Buffer.from([4, 1, 0, 0, 0, 0, 0, 65])
const upd = Buffer.from([3, 0, 0, 0, 0, 0, 5, 0, 5, 0])

function fakeStream() {
  const sent: Buffer[] = []
  let data: (b: Buffer) => void = () => {}
  let onClose: () => void = () => {}
  let closed = false
  const s: DisplayStream & { sent: Buffer[]; push(b: Buffer): void; die(): void; closed(): boolean } = {
    sent, send: (b) => void sent.push(b), onData: (cb) => void (data = cb), onClose: (cb) => void (onClose = cb),
    close: () => { closed = true; onClose() }, push: (b) => data(b), die: () => onClose(), closed: () => closed,
  }
  return s
}

const devPlugin: PluginManifest = { id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true, principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined) }

async function setup(opts: { ensureThrows?: boolean; ensure?: 'ready' | 'unavailable'; state?: 'running' | 'stopped'; display?: 'ready' | 'asleep'; shotFails?: boolean; claude?: FakeClaude } = {}) {
  const m = makeCtx(opts.claude ?? new FakeClaude([]), undefined, [devPlugin])
  const streams: ReturnType<typeof fakeStream>[] = []
  const inputs: DisplayAction[] = []
  let execs = 0
  const shots: { maxWidth?: number; peek?: boolean }[] = []
  const sb = {
    exec: async () => (execs++, { output: '', exitCode: 0 }), state: async () => opts.state ?? ('running' as const),
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => { if (opts.ensureThrows) throw new Error('chown failed'); return opts.ensure ?? ('ready' as const) }, status: async () => opts.display ?? ('ready' as const),
      screenshot: async (_i: string, o?: { maxWidth?: number; peek?: boolean }) => { shots.push(o ?? {}); if (opts.shotFails) throw new Error('Screenshot failed: the box stopped'); return { jpegBase64: '/9j/', width: 640, height: 400 } }, input: async (_i: string, a: DisplayAction) => void inputs.push(a),
      view: async () => ({ kind: 'rfb' as const, open: async () => { const s = fakeStream(); streams.push(s); return s } }),
    },
  } as unknown as Sandbox
  useSandbox(m.ctx, sb)
  const agent = m.ctx.agents.ensureMain()
  const token = ensureToken(m.ctx.cfg.dataRoot)
  const server: Server = createServer()
  server.on('upgrade', upgradeListener(m.ctx))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const url = (id = agent.id, q = '') => `ws://127.0.0.1:${port}/api/agents/${id}/display/ws${q}`
  const open = (u: string, protocols?: string[], headers?: Record<string, string>) => new WebSocket(u, protocols, { headers })
  const settle = (w: WebSocket) => new Promise<{ ok: boolean; code?: number }>((res) => {
    w.once('open', () => res({ ok: true }))
    w.once('unexpected-response', (_q, r) => res({ ok: false, code: r.statusCode }))
    w.once('error', () => res({ ok: false, code: 0 })) // 0: the server dropped the socket without answering
  })
  const app = createApp(m.ctx, token)
  return { ...m, agent, token, url, open, settle, streams, inputs, shots, app, execs: () => execs, close: () => (server.closeAllConnections(), server.close(), m.cleanup()) }
}

test('ws auth: missing or wrong token 401, query-string token 400, bad Origin 403, unknown agent 404, container names in the path go nowhere', async () => {
  const s = await setup()
  try {
    assert.deepEqual(await s.settle(s.open(s.url())), { ok: false, code: 401 })
    assert.deepEqual(await s.settle(s.open(s.url(), ['bearer.wrong'])), { ok: false, code: 401 })
    assert.deepEqual(await s.settle(s.open(s.url(s.agent.id, `?token=${s.token}`), [`bearer.${s.token}`])), { ok: false, code: 400 })
    assert.deepEqual(await s.settle(s.open(s.url(), [`bearer.${s.token}`], { Origin: 'https://evil.example' })), { ok: false, code: 403 })
    assert.deepEqual(await s.settle(s.open(s.url('nope'), [`bearer.${s.token}`])), { ok: false, code: 404 })
    assert.deepEqual(await s.settle(s.open(s.url('boathouse-box-x/../../etc', ''), [`bearer.${s.token}`])), { ok: false, code: 0 }) // no route: socket destroyed
    assert.deepEqual(await s.settle(s.open(s.url('boathouse-box-x', ''), [`bearer.${s.token}`])), { ok: false, code: 404 }) // a container name is not an agent
    assert.equal(s.streams.length, 0)
    const dev = s.open(s.url(), ['bearer.dev-tok'])
    assert.equal((await s.settle(dev)).ok, true) // a paired-device token is accepted
    assert.equal(dev.protocol, 'bearer.dev-tok')
    dev.close()
    assert.ok(s.ctx.audit.list().filter((e) => e.kind === 'auth_failure').length >= 2)
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes(s.token))
  } finally { s.close() }
})

test('ws: pipes RFB both ways; view-only drops input, control passes it; answers with the bearer subprotocol only', async () => {
  const s = await setup()
  try {
    const w = s.open(s.url(), [`bearer.${s.token}`], { Origin: 'file://' })
    assert.equal((await s.settle(w)).ok, true)
    assert.equal(w.protocol, `bearer.${s.token}`)
    await waitFor(() => s.streams.length === 1)
    const got: Buffer[] = []
    w.on('message', (d) => got.push(d as Buffer))
    s.streams[0].push(HELLO)
    await waitFor(() => got.length === 1)
    assert.deepEqual(got[0], HELLO)
    for (const b of [HELLO, Buffer.from([1]), Buffer.from([1])]) w.send(b)
    w.send(Buffer.concat([key, upd]))
    await waitFor(() => Buffer.concat(s.streams[0].sent).includes(upd))
    assert.ok(!Buffer.concat(s.streams[0].sent).includes(key), 'view-only: key event must not reach the box')
    const base = s.execs()
    controlFor(s.ctx).start(s.agent.id)
    w.send(key)
    await waitFor(() => Buffer.concat(s.streams[0].sent).includes(key))
    assert.ok(s.execs() > base, 'owner input counts as box activity')
    w.close()
    await waitFor(() => s.streams[0].closed())
    assert.equal(controlFor(s.ctx).active(s.agent.id), false, 'the last window closing hands the screen back')
  } finally { s.close() }
})

test('ws: a server that does not speak RFB 3.8 is dropped; an unknown client message closes; the box dying closes the socket', async () => {
  const s = await setup()
  try {
    const bad = s.open(s.url(), [`bearer.${s.token}`])
    await s.settle(bad)
    await waitFor(() => s.streams.length === 1)
    const closed = new Promise<number>((r) => bad.once('close', (c) => r(c)))
    s.streams[0].push(Buffer.from('SSH-2.0-OpenSSH\n'))
    assert.equal(await closed, 1011)

    const w = s.open(s.url(), [`bearer.${s.token}`])
    await s.settle(w)
    await waitFor(() => s.streams.length === 2)
    const c2 = new Promise<number>((r) => w.once('close', (c) => r(c)))
    for (const b of [HELLO, Buffer.from([1]), Buffer.from([1]), Buffer.from([99])]) w.send(b)
    assert.equal(await c2, 1008)

    const w3 = s.open(s.url(), [`bearer.${s.token}`])
    await s.settle(w3)
    await waitFor(() => s.streams.length === 3)
    const c3 = new Promise<number>((r) => w3.once('close', (c) => r(c)))
    s.streams[2].die()
    assert.equal(await c3, 1001)
  } finally { s.close() }
})

test('ws: a third viewer is refused; no display image closes with 1011; an idle socket closes', async () => {
  const s = await setup()
  try {
    const a = s.open(s.url(), [`bearer.${s.token}`]); const b = s.open(s.url(), [`bearer.${s.token}`])
    await Promise.all([s.settle(a), s.settle(b)])
    assert.deepEqual(await s.settle(s.open(s.url(), [`bearer.${s.token}`])), { ok: false, code: 429 })
    a.close(); b.close()
    await waitFor(() => s.streams.every((x) => x.closed()))
    const was = limits.idleMs
    limits.idleMs = 30
    try {
      const w = s.open(s.url(), [`bearer.${s.token}`])
      const closed = new Promise<number>((r) => w.once('close', (c) => r(c)))
      await s.settle(w)
      assert.equal(await closed, 1000) // nothing moved for idleMs
    } finally { limits.idleMs = was }
  } finally { s.close() }
  const u = await setup({ ensure: 'unavailable' })
  try {
    const w = u.open(u.url(), [`bearer.${u.token}`])
    const code = new Promise<number>((r) => w.once('close', (c) => r(c)))
    await u.settle(w)
    assert.equal(await code, 1011)
  } finally { u.close() }
})

test('routes: need the owner token; state does not start anything; control and wake behave; screenshot is a rate-limited JPEG', async () => {
  const s = await setup()
  try {
    const auth = { authorization: `Bearer ${s.token}` }
    const id = s.agent.id
    for (const [m, p] of [['GET', ''], ['POST', '/wake'], ['POST', '/control'], ['GET', '/screenshot']] as const)
      assert.equal((await s.app.request(`/api/agents/${id}/display${p}`, { method: m })).status, 401, p)
    const st = await (await s.app.request(`/api/agents/${id}/display`, { headers: auth })).json()
    assert.deepEqual(st, { state: 'running', display: 'ready', width: 1280, height: 800, control: false })
    assert.equal(s.execs(), 0)
    const on = await s.app.request(`/api/agents/${id}/display/control`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ on: true }) })
    assert.deepEqual(await on.json(), { control: true })
    assert.equal(controlFor(s.ctx).active(id), true)
    await s.app.request(`/api/agents/${id}/display/control`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) })
    assert.equal(controlFor(s.ctx).active(id), false)
    assert.deepEqual(s.ctx.audit.list().filter((e) => e.kind === 'display_control').map((e) => e.data.on), [false, true])
    assert.equal((await s.app.request(`/api/agents/${id}/display/wake`, { method: 'POST', headers: auth })).status, 200)
    assert.equal((await s.app.request(`/api/agents/${id}/display/wake`, { method: 'POST', headers: auth })).status, 429)
    const shot = await s.app.request(`/api/agents/${id}/display/screenshot`, { headers: auth })
    assert.equal(shot.headers.get('content-type'), 'image/jpeg')
    assert.equal(shot.headers.get('cache-control'), 'no-store')
    assert.equal((await s.app.request(`/api/agents/${id}/display/screenshot`, { headers: auth })).status, 429)
    assert.equal((await s.app.request(`/api/agents/nope/display`, { headers: auth })).status, 404)
  } finally { s.close() }
})

test("screenshot ?peek=1: a preview's look is small, on its own clock, never a use; a screen that is off is an empty answer and a failed look is not an app error", async () => {
  const s = await setup()
  const look = (x: typeof s, q = '?peek=1') => x.app.request(`/api/agents/${x.agent.id}/display/screenshot${q}`, { headers: { authorization: `Bearer ${x.token}` } })
  try {
    assert.equal((await s.app.request(`/api/agents/${s.agent.id}/display/screenshot?peek=1`)).status, 401)
    const r = await look(s)
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('content-type'), 'image/jpeg')
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.equal((await look(s)).status, 429)
    assert.equal((await look(s, '')).status, 200) // a peek never costs the full screenshot its turn
    assert.deepEqual(s.shots, [{ maxWidth: 480, peek: true }, { maxWidth: 640 }])
    assert.equal(s.execs(), 0)
  } finally { s.close() }
  // Off: nothing is asked for a picture or started.
  const off = await setup({ state: 'stopped', display: 'asleep' })
  try {
    assert.equal((await look(off)).status, 204)
    assert.equal((await look(off, '')).status, 409)
    assert.deepEqual(off.shots, [])
    assert.equal(off.execs(), 0)
  } finally { off.close() }
  const bad = await setup({ shotFails: true })
  try {
    clearErrors()
    assert.equal((await look(bad)).status, 409)
    assert.deepEqual(recentErrors(), [])
    assert.equal((await look(bad, '')).status, 500)
    assert.equal(recentErrors().length, 1)
  } finally { bad.close() }
})

test('ws: a client that talks past the handshake before the screen is up is cut off; RFB 3.3 is refused', async () => {
  const s = await setup()
  try {
    const w = s.open(s.url(), [`bearer.${s.token}`])
    await s.settle(w)
    await waitFor(() => s.streams.length === 1)
    const c = new Promise<number>((r) => w.once('close', (code) => r(code)))
    w.send(Buffer.from('RFB 003.003\n'))
    w.send(Buffer.from([1]))
    assert.equal(await c, 1008) // the filter refuses the version before anything reaches the box
    assert.equal(Buffer.concat(s.streams[0].sent).length, 0)
  } finally { s.close() }
})

test('frames and input: owner or paired device, JPEG parts, taps only while in control, typed text stays out of the audit', async () => {
  const s = await setup()
  try {
    const id = s.agent.id
    const auth = { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }
    const dev = { authorization: 'Bearer dev-tok', 'content-type': 'application/json' }
    assert.equal((await s.app.request(`/api/agents/${id}/display/frames?n=1`)).status, 401)
    assert.equal((await s.app.request(`/api/agents/${id}/display/input`, { method: 'POST', headers: auth, body: JSON.stringify({ type: 'click', x: 1, y: 2 }) })).status, 409)
    const on = await s.app.request(`/api/agents/${id}/display/control`, { method: 'POST', headers: dev, body: JSON.stringify({ on: true }) })
    assert.equal(on.status, 200)
    const typed = await s.app.request(`/api/agents/${id}/display/input`, { method: 'POST', headers: dev, body: JSON.stringify({ type: 'type', text: 'p@ssw0rd' }) })
    assert.equal(typed.status, 200)
    assert.deepEqual(s.inputs.at(-1), { type: 'type', text: 'p@ssw0rd' })
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('p@ssw0rd'))
    const row = s.ctx.audit.list().find((e) => e.kind === 'display_input')!
    assert.equal((row.data as { textLen: number }).textLen, 8)
    const scroll = await s.app.request(`/api/agents/${id}/display/input`, { method: 'POST', headers: dev, body: JSON.stringify({ type: 'scroll', x: 10, y: 20, dir: 'up', amount: 2 }) })
    assert.equal(scroll.status, 200)
    assert.deepEqual(s.inputs.at(-1), { type: 'scroll', x: 10, y: 20, dir: 'up', amount: 2 })
    const orig = probes.password
    probes.password = async () => true
    const blocked = await s.app.request(`/api/agents/${id}/display/input`, { method: 'POST', headers: dev, body: JSON.stringify({ type: 'type', text: 'hunter2' }) })
    probes.password = orig
    assert.equal(blocked.status, 409)
    const blockedBody = await blocked.text()
    assert.match(blockedBody, /password field/)
    assert.ok(!blockedBody.includes('hunter2'))
    assert.ok(!s.inputs.some((a) => a.type === 'type' && a.text === 'hunter2'))
    const frames = await s.app.request(`/api/agents/${id}/display/frames?n=1&pace=slow`, { headers: dev })
    assert.equal(frames.status, 200)
    assert.match(frames.headers.get('content-type') ?? '', /multipart\/x-mixed-replace/)
    const body = Buffer.from(await frames.arrayBuffer())
    assert.ok(body.includes(Buffer.from('Content-Type: image/jpeg')))
    assert.ok(body.includes(frameChunk(Buffer.from('/9j/', 'base64'))))
    const back = await s.app.request(`/api/agents/${id}/display/control`, { method: 'POST', headers: auth, body: JSON.stringify({ on: false, note: 'signed in' }) })
    assert.equal(back.status, 200)
    assert.match(String(computer.context!(s.ctx, s.agent, () => true)), /signed in/)
    assert.ok(!JSON.stringify(s.ctx.audit.list().filter((e) => e.kind === 'display_control')).includes('signed in'))
    assert.ok(JSON.stringify(s.ctx.audit.list()).includes('noteChars'))
    await s.ctx.loop.idle(id)
  } finally { s.close() }
})

test('ws: a stopped box is not woken by a viewer; the socket closes 1011 and nothing is exec\'d', async () => {
  const s = await setup({ state: 'stopped' })
  try {
    const w = s.open(s.url(), [`bearer.${s.token}`])
    const closed = new Promise<number>((r) => w.once('close', (c) => r(c)))
    assert.equal(await closed, 1011)
    assert.equal(s.execs(), 0)
    assert.equal(s.streams.length, 0)
  } finally { s.close() }
})

test('wake: a failing start is a 503 with the reason, and does not hold the wake gap', async () => {
  const s = await setup({ ensureThrows: true })
  try {
    const wake = () => s.app.request(`/api/agents/${s.agent.id}/display/wake`, { method: 'POST', headers: { authorization: `Bearer ${s.token}` } })
    const r = await wake()
    assert.equal(r.status, 503)
    assert.match(JSON.stringify(await r.json()), /chown failed/)
    assert.equal((await wake()).status, 503, 'retry is not 429')
  } finally { s.close() }
})

test('hand back with an instruction: the Bot resumes at once and acts on it', async () => {
  let saw = ''
  const claude = new FakeClaude([
    (req) => (saw = JSON.stringify(req.messages ?? req), [toolUse('t1', 'computer', { action: 'left_click', coordinate: [100, 200] })]),
    [text('Clicked Submit.')],
  ])
  const s = await setup({ claude })
  try {
    const id = s.agent.id
    s.ctx.agents.update(id, { approvalModes: { computer: 'always-allow' } as never })
    const auth = { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }
    assert.equal((await s.app.request(`/api/agents/${id}/display/control`, { method: 'POST', headers: auth, body: JSON.stringify({ on: true }) })).status, 200)
    assert.equal((await s.app.request(`/api/agents/${id}/display/control`, { method: 'POST', headers: auth, body: JSON.stringify({ on: false, note: 'click Submit' }) })).status, 200)
    await waitFor(() => s.inputs.some((a) => a.type === 'click' && a.x === 100 && a.y === 200))
    assert.match(saw, /click Submit/)
    assert.equal(controlFor(s.ctx).blocksBot(id), false) // no grace after a handback with an instruction
    await s.ctx.loop.idle(id)
  } finally { s.close() }
})

test('hand back without a note keeps the grace period and starts no turn', async () => {
  const claude = new FakeClaude([])
  const s = await setup({ claude })
  try {
    const id = s.agent.id, auth = { authorization: `Bearer ${s.token}`, 'content-type': 'application/json' }
    await s.app.request(`/api/agents/${id}/display/control`, { method: 'POST', headers: auth, body: JSON.stringify({ on: true }) })
    await s.app.request(`/api/agents/${id}/display/control`, { method: 'POST', headers: auth, body: JSON.stringify({ on: false }) })
    assert.equal(controlFor(s.ctx).blocksBot(id), true)
    assert.equal(claude.calls.length, 0)
  } finally { s.close() }
})
