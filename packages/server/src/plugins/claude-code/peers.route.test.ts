import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import { allowedRoutes, askProof } from '../../linkproof.js'
import { createApp } from '../../http.js'
import { seal } from '../../secrets.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { acceptSession } from './move.js'
import { couldNotAsk } from './routes.peers.js'
import { events, noteDeleted, sessions, wasDeleted } from './store.js'
import { forgetPeerList, pairPeer, peerById, peerSessions, peerView, relayJson, retryPeer, unlinkPeer, type PeerRow } from './peers.js'

// Real sockets on loopback: which address gets a link's token, and what a computer that is gone or asleep costs the others.
const open: http.Server[] = []
afterEach(() => { for (const s of open.splice(0)) { s.closeAllConnections(); s.close() } })
const listen = async (h: http.RequestListener, port = 0): Promise<{ url: string; port: number; srv: http.Server }> => { const srv = http.createServer(h); open.push(srv); await new Promise<void>((r) => srv.listen(port, '127.0.0.1', r)); const p = (srv.address() as AddressInfo).port; return { url: `http://127.0.0.1:${p}`, port: p, srv } }
const stop = (s: http.Server) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()) })

type Kind = 'tabs' | 'old' | 'other-tabs' | 'liar'
/** A linked server. `got` is every request that carried a token. */
function box(token: string, kind: Kind = 'tabs', o: { sessions?: string[]; addresses?: () => string[]; hold?: Promise<void> } = {}) {
  const got: string[] = []
  const h: http.RequestListener = (req, res) => {
    const u = new URL(req.url!, 'http://x')
    const json = (d: unknown, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)) }
    if (u.pathname === '/device-proof') {
      if (kind === 'old') return void (res.writeHead(404), res.end('404 Not Found'))
      if (kind === 'other-tabs') return json({ error: 'Unknown' }, 404)
      const key = crypto.createHash('sha256').update(kind === 'liar' ? 'guess' : token).digest('hex')
      return json({ proof: crypto.createHmac('sha256', key).update(u.searchParams.get('nonce')!).digest('hex') })
    }
    if (u.pathname === '/pair/complete') return json({ deviceId: 'd2', deviceToken: token, grant: 'owner', scope: 'code' })
    if (req.headers.authorization) got.push(`${req.method} ${u.pathname}`)
    if (u.pathname === '/api/claude-code/sessions') return void Promise.resolve(o.hold).then(() => json((o.sessions ?? ['s1']).map((id) => ({ id, title: id }))))
    if (u.pathname === '/api/instance') return json({ name: 'Box', addresses: o.addresses?.() ?? [] })
    if (u.pathname === '/api/claude-code/machines') return json({ machines: [{ id: 'm1', label: 'Box', platform: 'linux', server: true }] })
    json({ ok: true })
  }
  return { h, got }
}
function link(ctx: ReturnType<typeof makeCtx>['ctx'], url: string, more: Partial<PeerRow> = {}): PeerRow {
  return ctx.store<PeerRow>('claude_code_peers').put({ id: 'p1', name: 'Box', url, tokenSealed: seal(ctx.cfg.dataRoot, 'link-token'), pairedAt: 1, ...more })
}
const until = async (f: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)) } }

test('the proof tells the right server from a wrong one, an old one and none', async () => {
  for (const [kind, want] of [['tabs', 'yes'], ['old', 'old'], ['other-tabs', 'unknown'], ['liar', 'stranger']] as const) assert.equal(await askProof((await listen(box('t', kind).h)).url, 't'), want, kind)
  const gone = await listen(box('t').h); await stop(gone.srv)
  assert.equal(await askProof(gone.url, 't'), 'down')
})

test('a link made over https never moves to plain http', () => {
  const any = () => true
  assert.deepEqual(allowedRoutes('https://box.ts.net', ['https://box.ts.net', 'http://100.64.0.2:4000', undefined, 'https://other'], any), ['https://box.ts.net', 'https://other'])
  assert.deepEqual(allowedRoutes('http://100.64.0.1:4000', ['http://100.64.0.1:4000', 'http://100.64.0.2:4000', 'http://100.64.0.1:4000'], any), ['http://100.64.0.1:4000', 'http://100.64.0.2:4000'])
})

test('the token goes to no server that cannot prove it is the linked one', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    for (const kind of ['liar', 'other-tabs', 'old'] as const) {
      const wrong = box('link-token', kind), at = await listen(wrong.h)
      const row = link(ctx, at.url, { proven: true }) // this link has proved itself before
      const r = await retryPeer(ctx, row.id)
      assert.equal(peerView(ctx, r).online, false, kind)
      assert.match(peerView(ctx, r).error!, kind === 'other-tabs' ? /no longer accepts this link/ : /Something else answers/)
      assert.equal((await relayJson(ctx, r, 'POST', '/api/claude-code/sessions/s1/send', { text: 'secret' })).ok, false)
      assert.deepEqual(wrong.got, [], kind)
      await unlinkPeer(ctx, row.id, 'test')
    }
    const before = box('link-token', 'old'), at = await listen(before.h) // a server from before the proof, on a link that never proved itself: works as it did
    const r = await retryPeer(ctx, link(ctx, at.url).id)
    assert.equal(peerView(ctx, r).online, true)
    assert.ok(!r.proven)
  } finally { cleanup() }
})

test('when its address stops working the link moves to another one the computer reported', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const b = box('link-token'), first = await listen(b.h), second = await listen(b.h)
    const row = await retryPeer(ctx, link(ctx, first.url, { urls: [second.url] }).id)
    assert.ok(row.proven)
    await stop(first.srv)
    const r = await relayJson(ctx, row, 'POST', '/api/claude-code/sessions/s1/send', { text: 'x' })
    assert.equal(r.ok, false, 'the request that met the dead address fails: it is never sent twice')
    assert.equal((await relayJson(ctx, row, 'POST', '/api/claude-code/sessions/s1/send', { text: 'x' })).ok, true)
    assert.equal(b.got.filter((x) => x.endsWith('/send')).length, 1)
    const now = peerById(ctx, row.id)!
    assert.equal(now.route, second.url)
    assert.equal(now.url, first.url, 'the address the owner gave stays')
    assert.equal(peerView(ctx, now).route, second.url)
  } finally { cleanup() }
})

test('a computer that does not answer never holds up the list, and shows what it last had', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  let wake = () => {}
  try {
    const hold = new Promise<void>((r) => { wake = r })
    const asleep = box('link-token', 'tabs', { hold }), a = await listen(asleep.h), b = await listen(box('link-token', 'tabs', { sessions: ['s2'] }).h)
    link(ctx, a.url); ctx.store<PeerRow>('claude_code_peers').put({ id: 'p2', name: 'Awake', url: b.url, tokenSealed: seal(ctx.cfg.dataRoot, 'link-token'), pairedAt: 1 })
    const t = Date.now()
    assert.deepEqual((await peerSessions(ctx)).map((s) => s.id), ['s2'])
    assert.ok(Date.now() - t < 3000, 'not the request timeout')
    wake()
    await until(() => peerView(ctx, peerById(ctx, 'p1')!).online)
    assert.deepEqual((await peerSessions(ctx)).map((s) => s.id).sort(), ['s1', 's2'])
  } finally { wake(); cleanup() }
})

test('an offline computer is not asked on every poll, and the owner can ask at once', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    let asked = 0
    const b = box('link-token'), at = await listen((q, r) => { asked++; if (asked === 1) return void q.socket.destroy(); b.h(q, r) })
    const row = link(ctx, at.url)
    await peerSessions(ctx); await peerSessions(ctx); await peerSessions(ctx)
    assert.equal(asked, 1)
    assert.equal(peerView(ctx, row).online, false)
    assert.equal(peerView(ctx, await retryPeer(ctx, row.id)).online, true)
  } finally { cleanup() }
})

test('unlinking while it is being asked does not bring the link back', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  let go = () => {}
  try {
    const b = box('link-token', 'tabs', { hold: new Promise<void>((r) => { go = r }) }), at = await listen(b.h)
    const row = link(ctx, at.url)
    const asking = retryPeer(ctx, row.id)
    await until(() => b.got.includes('GET /api/claude-code/sessions'))
    await unlinkPeer(ctx, row.id, 'test')
    go(); await asking
    assert.equal(peerById(ctx, row.id), undefined)
    assert.deepEqual(await peerSessions(ctx), [])
  } finally { go(); cleanup() }
})

test('a clock set back does not freeze what is known about a computer', async (t) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  let wall = Date.now()
  t.mock.method(Date, 'now', () => wall)
  try {
    const b = box('link-token'), at = await listen(b.h)
    link(ctx, at.url)
    await peerSessions(ctx)
    await stop(at.srv)
    wall -= 3_600_000
    await peerSessions(ctx)
    assert.equal(peerView(ctx, peerById(ctx, 'p1')!).online, false, 'gone, so not shown online')
    await listen(b.h, at.port)
    wall -= 3_600_000
    await peerSessions(ctx)
    assert.equal(peerView(ctx, peerById(ctx, 'p1')!).online, true, 'back, so asked again')
  } finally { cleanup() }
})

test('a change made while its computer drops off does not empty the list', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const at = await listen(box('link-token').h)
    link(ctx, at.url)
    assert.equal((await peerSessions(ctx)).length, 1)
    await stop(at.srv)
    forgetPeerList(ctx, 'p1') // what ending or starting a session there does
    assert.deepEqual((await peerSessions(ctx)).map((s) => [s.id, s.peer!.online]), [['s1', false]])
  } finally { cleanup() }
})

test('linking a computer again at another of its addresses keeps one link', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const b = box('link-token'), first = await listen(b.h), second = await listen(b.h)
    link(ctx, first.url, { urls: [second.url] })
    const row = await pairPeer(ctx, { url: second.url, code: 'code', name: 'Box' }, 'test')
    assert.equal(row.id, 'p1')
    assert.equal(ctx.store<PeerRow>('claude_code_peers').list().length, 1)
  } finally { cleanup() }
})

test('another Tabs server at a stale address does not drop the sessions of one that is asleep', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const at = await listen(box('link-token').h), other = await listen(box('x', 'other-tabs').h)
    link(ctx, at.url, { urls: [other.url] })
    await peerSessions(ctx)
    await stop(at.srv)
    await retryPeer(ctx, 'p1')
    assert.deepEqual((await peerSessions(ctx)).map((s) => s.id), ['s1'])
  } finally { cleanup() }
})

test('a move whose answer got lost can be done again, unless the session was used over there', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const ev = (seq: number) => ({ seq, at: seq, kind: 'note' as const, text: `line ${seq}` })
    const h = { id: 'moved-1', path: ctx.cfg.dataRoot + '-work', sdkSessionId: 'sdk', rec: { title: 'Moved' }, events: [ev(1)], wasRunning: false }
    fs.mkdirSync(h.path, { recursive: true })
    await acceptSession(ctx, h)
    await acceptSession(ctx, { ...h, events: [ev(1), ev(2)] }) // the sender still had it, went on a little, and moves again
    assert.equal(events(ctx, 'moved-1', 0, 10).length, 2)
    ctx.db.prepare('INSERT INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)').run('moved-1', 3, JSON.stringify(ev(3))) // used here now
    await assert.rejects(acceptSession(ctx, { ...h, events: [ev(1), ev(2)] }), /already has that session/)
    await assert.rejects(acceptSession(ctx, { ...h, sdkSessionId: 'another' }), /already has that session/)
    fs.rmSync(h.path, { recursive: true, force: true })
  } finally { cleanup() }
})

test('a link to a session on a computer that is off says so instead of calling it deleted, and opens once that computer is back', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok'), owner = { authorization: 'Bearer tok' }
    const get = async (id: string, h: Record<string, string> = owner) => { const r = await app.request(`/api/claude-code/sessions/${id}`, { headers: h }); return { status: r.status, body: (await r.json()) as { error?: string; message?: string } } }
    assert.equal((await get('s1')).status, 404) // nothing is linked: it is simply not here

    const at = await listen(box('link-token').h), row = link(ctx, at.url)
    await stop(at.srv) // linked, and off since this server started: nothing here knows whose session s1 is
    const off = await get('s1')
    assert.deepEqual([off.status, off.body.error], [502, 'peer_offline'])
    assert.equal(off.body.message, 'This session is not on this server. Could not ask Box, so it may be there.')
    assert.match((off.body as { detail?: string }).detail!, /Box is not reachable/)

    // A paired computer that may not use sessions is told nothing about the linked ones.
    const json = { 'content-type': 'application/json' }
    const { code } = (await (await app.request('/api/devices/pair/start', { method: 'POST', headers: { ...json, ...owner }, body: JSON.stringify({ url: 'https://x.ts.net' }) })).json()) as { code: string }
    const { deviceToken } = (await (await app.request('/pair/complete', { method: 'POST', headers: { ...json, host: 'localhost' }, body: JSON.stringify({ code, label: 'Box', platform: 'linux' }) }, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })).json()) as { deviceToken: string }
    const stranger = await get('s1', { authorization: `Bearer ${deviceToken}` })
    assert.ok(stranger.status === 403 || stranger.status === 404, String(stranger.status))
    assert.doesNotMatch(JSON.stringify(stranger.body), /Box|linked computer/)

    await listen(box('link-token').h, at.port)
    await retryPeer(ctx, row.id)
    assert.equal((await get('s1')).status, 200)
    assert.equal((await get('never-was')).status, 404) // every linked computer answered and none has it
  } finally { cleanup() }
})

test('with a linked computer off: reordering the list still works, and a session deleted here is gone, not "maybe there"', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok'), h = { authorization: 'Bearer tok', 'content-type': 'application/json' }
    const at = await listen(box('link-token').h)
    link(ctx, at.url)
    await stop(at.srv)
    for (const r of ['pin-order', 'manual-order']) assert.equal((await app.request(`/api/claude-code/sessions/${r}`, { method: 'POST', headers: h, body: JSON.stringify({ ids: [] }) })).status, 200, r)

    sessions(ctx).put({ id: 'mine', agentId: ctx.agents.ensureMain().id, title: 'Mine', state: 'idle', createdAt: 1, updatedAt: 1 } as never)
    assert.equal((await app.request('/api/claude-code/sessions/mine', { method: 'DELETE', headers: h })).status, 200)
    assert.equal((await app.request('/api/claude-code/sessions/mine', { headers: h })).status, 404)
    assert.equal((await app.request('/api/claude-code/sessions/never-heard-of', { headers: h })).status, 502)
  } finally { cleanup() }
})

test('a session deleted on a linked computer from here, or handed over by it and deleted here, is gone once that computer is off', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok'), h = { authorization: 'Bearer tok' }
    const list = ['theirs', 'moved']
    const at = await listen(box('link-token', 'tabs', { sessions: list }).h), row = link(ctx, at.url)
    await retryPeer(ctx, row.id)
    assert.equal((await app.request('/api/claude-code/sessions/theirs', { method: 'DELETE', headers: h })).status, 200)
    noteDeleted(ctx, 'moved') // it came over here and was deleted
    list.length = 0
    await retryPeer(ctx, row.id)
    await stop(at.srv)
    for (const id of ['theirs', 'moved']) assert.equal((await app.request(`/api/claude-code/sessions/${id}`, { headers: h })).status, 404, id)
  } finally { cleanup() }
})

test('a session handed over to this server and deleted here is gone, whether or not its old computer was asked in between', async () => {
  for (const askedAgain of [false, true]) {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([])), dir = `${root}-moved`
    try {
      const app = createApp(ctx, 'tok'), h = { authorization: 'Bearer tok' }
      fs.mkdirSync(dir)
      const list = ['moved']
      const at = await listen(box('link-token', 'tabs', { sessions: list }).h), row = link(ctx, at.url)
      await retryPeer(ctx, row.id)
      await acceptSession(ctx, { id: 'moved', path: dir, sdkSessionId: 's', rec: {}, events: [], wasRunning: false })
      if (askedAgain) {
        await retryPeer(ctx, row.id) // it had not let go yet
        list.length = 0
        await retryPeer(ctx, row.id)
      }
      await stop(at.srv)
      assert.equal((await app.request('/api/claude-code/sessions/moved', { method: 'DELETE', headers: h })).status, 200)
      assert.equal((await app.request('/api/claude-code/sessions/moved', { headers: h })).status, 404, `asked again: ${askedAgain}`)
    } finally { cleanup(); fs.rmSync(dir, { recursive: true, force: true }) }
  }
})

test('a leftover copy deleted here does not make a session that lives on a linked computer "gone"', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const app = createApp(ctx, 'tok'), h = { authorization: 'Bearer tok' }
    const at = await listen(box('link-token', 'tabs', { sessions: ['lives-there'] }).h), row = link(ctx, at.url)
    noteDeleted(ctx, 'lives-there', Date.now() + 60_000) // deleted after that computer was asked: its list is older news
    await retryPeer(ctx, row.id)
    assert.equal(wasDeleted(ctx, 'lives-there'), true)
    noteDeleted(ctx, 'lives-there', Date.now() - 1)
    await retryPeer(ctx, row.id)
    await stop(at.srv)
    assert.equal(wasDeleted(ctx, 'lives-there'), false)
    assert.equal((await app.request('/api/claude-code/sessions/lives-there', { headers: h })).status, 502)
  } finally { cleanup() }
})

test('deleted ids: the newest 1000 are kept', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    for (let i = 0; i < 1003; i++) noteDeleted(ctx, `s${i}`, i)
    assert.deepEqual(['s0', 's2', 's3', 's1002'].map((x) => wasDeleted(ctx, x)), [false, false, true, true])
  } finally { cleanup() }
})

test('the "could not ask" sentence stays short enough to be shown, whatever the computers are called', () => {
  assert.equal(couldNotAsk(["Kitchen MacBook Pro", 'Linux workstation']), "This session is not on this server. Could not ask Kitchen MacBook Pro or Linux workstation, so it may be there.")
  assert.match(couldNotAsk(['a', 'b', 'c', 'd']), /Could not ask a, b and 2 more, so/)
  assert.ok(couldNotAsk(Array.from({ length: 40 }, () => 'x'.repeat(200))).length <= 160)
})

test('one that came in without a code does not reach a linked server through this one, nor does a phone it added; the owner and the background still do', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const b = box('link-token', 'tabs', { sessions: ['s1'] }), at = await listen(b.h), row = link(ctx, at.url), app = createApp(ctx, 'owner-tok'), now = Date.now()
    ctx.settings.put({ workflowsEnabled: true }, 'owner')
    for (const [id, more] of [['alone', { grant: 'owner', alone: true }], ['phone', { platform: 'ios', parentDeviceId: 'alone' }], ['coded', { grant: 'owner' }]] as const) ctx.store('devices').put({ id, label: id, platform: 'linux', tokenHash: crypto.createHash('sha256').update(id).digest('hex'), createdAt: now, lastSeenAt: now, expiresAt: now + 1e6, ...more } as never)
    const ask = async (token: string, method: string, p: string, body?: unknown) => { const r = await app.request(p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: (await r.json().catch(() => null)) as { error?: string } } }
    const list = async (token: string) => ((await ask(token, 'GET', '/api/claude-code/sessions')).body as unknown as { id: string }[]).map((s) => s.id)
    const far = `peer:${row.id}`, dir = encodeURIComponent(root)
    const ways: [string, string, unknown?][] = [['GET', '/api/claude-code/sessions/s1'], ['GET', '/api/claude-code/sessions/s1/events'], ['DELETE', '/api/claude-code/sessions/s1'], ['POST', '/api/claude-code/sessions/s1/send', { text: 'x' }], ['GET', `/api/claude-code/browse?machineId=${far}&path=${dir}`], ['GET', `/api/claude-code/repos/candidates?machineId=${far}`],
      ['POST', '/api/claude-code/sessions', { machineId: far, scratch: true, engine: 'claude-code', prompt: 'x' }], ['GET', `/api/claude-code/peers/${row.id}/relay/api/claude-code/config`], ['GET', `/api/workflows/runs/r1?server=${row.id}`], ['GET', `/api/workflows/runs?server=${row.id}`]]
    assert.equal((await ask('alone', 'GET', '/api/claude-code/sessions/s1')).status, 409) // asked first by one that may not: this server itself reads the list all the same
    await until(() => peerView(ctx, peerById(ctx, row.id)!).online)
    await until(() => b.got.includes('GET /api/claude-code/machines')) // what the link learns by itself
    b.got.length = 0
    for (const [method, p, body] of ways) {
      const r = await ask('alone', method, p, body)
      assert.deepEqual([r.status, /without a code/.test(r.body.error ?? '')], [409, true], `${method} ${p}`)
    }
    for (const p of ['/api/claude-code/sessions/s1/events', `/api/workflows/runs/r1?server=${row.id}`]) assert.equal((await ask('phone', 'GET', p)).status, 409, p)
    assert.deepEqual([await list('alone'), await list('phone')], [[], []])
    assert.deepEqual(b.got.filter((x) => x !== 'GET /api/claude-code/sessions'), []) // nothing of it got there
    for (const t of ['owner-tok', 'coded']) {
      assert.deepEqual(await list(t), ['s1'], t)
      assert.equal((await ask(t, 'GET', '/api/claude-code/sessions/s1')).status, 200, t)
    }
    assert.equal((await ask('alone', 'DELETE', `/api/claude-code/peers/${row.id}`)).status, 200)
    assert.ok(b.got.includes('DELETE /api/devices/me')) // unlinking still ends the link there: it takes access away
  } finally { cleanup() }
})
