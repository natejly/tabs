import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createHash, createHmac } from 'node:crypto'
import { encodeJoin } from '@tabs/protocol/joinlink'
import { describeError, explain } from './errors.js'
import { enroll, parseTargets, verifyConnected } from './join.js'
import { machineId } from './machine-id.js'
import { describeCheck, loadServers, removeServer, saveServer, serveRules, serversFile, type ServerEntry } from './servers.js'
import { claimDaemonState } from './state.js'
import { createStatusWriter, readStatus, serverStatus } from './status.js'

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'gb-join-')))
const body = (req: IncomingMessage) => new Promise<any>((res) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => res(s ? JSON.parse(s) : {})) })

/** A stand-in Tabs server: /health, /pair/complete (codes in `codes`), /api/devices/me (tokens in `tokens`, `online` per token). */
async function fakeServer() {
  const st = { machine: undefined as string | undefined, alone: new Set<string>(), codes: new Map<string, number>(), tokens: new Set<string>(), online: new Set<string>(), pairs: [] as any[], meCalls: 0 }
  const srv = createServer(async (req, res: ServerResponse) => {
    const json = (code: number, j: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(j))
    if (req.url === '/health') return json(200, { ok: true })
    if (req.url?.startsWith('/device-proof')) {
      const q = new URL(req.url, 'http://x').searchParams, key = [...st.tokens].map((t) => createHash('sha256').update(t).digest('hex')).find((k) => k.startsWith(q.get('k')!))
      return key ? json(200, { proof: createHmac('sha256', key).update(q.get('nonce')!).digest('hex') }) : json(404, {})
    }
    if (req.url === '/api/devices/me') {
      st.meCalls++
      const t = req.headers.authorization?.replace(/^Bearer /, '') ?? ''
      return st.tokens.has(t) ? json(200, { label: 'x', expiresAt: 1, online: st.online.has(t), server: st.machine, ...(st.alone.has(t) ? { alone: true } : {}) }) : json(401, { error: 'unauthorized' })
    }
    if (req.url === '/pair/complete') {
      const b = await body(req)
      st.pairs.push(b)
      const status = st.codes.get(b.code)
      if (status === undefined) return json(400, { error: 'That code is wrong or was already used.', reason: 'wrong' })
      if (status !== 200) return json(status, { error: status === 409 ? 'That computer is already paired.' : 'nope' })
      st.codes.delete(b.code)
      const deviceToken = `tok-${b.code}`
      st.tokens.add(deviceToken)
      return json(200, { deviceId: b.machineId, deviceToken, grant: 'owner', expiresAt: 1, secrets: false })
    }
    json(404, {})
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  return { st, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => { srv.closeAllConnections(); srv.close() } }
}
const deadUrl = async () => { const s = await fakeServer(); s.close(); return s.url }

test('parseTargets: forgiving address and code, a join link; junk refused with a useful line', () => {
  assert.deepEqual(parseTargets(['100.99.2.50:4000', '9221 3017']), [{ url: 'http://100.99.2.50:4000', code: '92213017' }])
  assert.deepEqual(parseTargets(['http://100.64.1.2:4000/', '123-456']), [{ url: 'http://100.64.1.2:4000', code: '123456' }])
  assert.deepEqual(parseTargets(['box.tail1.ts.net', '123456']), [{ url: 'https://box.tail1.ts.net', code: '123456' }])
  const link = encodeJoin([{ name: 'Mac', url: 'http://100.64.1.2:4000', code: '12345678' }, { name: 'Box', url: 'https://box.ts.net', code: '654321' }])
  assert.deepEqual(parseTargets([link]), [{ url: 'http://100.64.1.2:4000', code: '12345678', name: 'Mac' }, { url: 'https://box.ts.net', code: '654321', name: 'Box' }])
  for (const bad of [[], ['http://100.64.1.2:4000'], ['http://example.com', '123456'], ['http://100.64.1.2:4000', 'abc'], ['boathouse://join?v=1&n=x'], [link, 'extra']]) assert.ok('error' in (parseTargets(bad) as object), bad.join(' '))
  assert.match((parseTargets(['http://example.com', '123456']) as { error: string }).error, /Tailscale/)
})

test('enroll: redeems as this computer and writes daemon-servers.json (0600); one failure does not stop the rest; reasons are specific', async () => {
  const s = await fakeServer(), dead = await deadUrl()
  s.st.codes.set('12345678', 200)
  const root = tmp()
  try {
    const res = await enroll({ dataRoot: root, label: 'sliger', targets: [{ url: s.url, code: '000000' }, { url: s.url, code: '12345678', name: 'Mac' }, { url: dead, code: '123456' }] })
    assert.deepEqual(res.map((r) => r.ok), [false, true, false])
    assert.match((res[0] as { error: string }).error, /wrong/)
    assert.match((res[2] as { error: string }).error, /can't reach.*ECONNREFUSED/)
    assert.match((res[2] as { hint: string }).hint, /Nothing is listening/)
    const p = s.st.pairs.at(-1)
    assert.deepEqual([p.machineId, p.label, p.platform], [machineId(root), 'sliger', process.platform]) // the same id the daemon says hello with
    const [{ joinedAt, ...kept }] = loadServers(root) as [ServerEntry]
    assert.deepEqual([kept, Date.now() - joinedAt! < 10_000], [{ url: s.url, deviceToken: 'tok-12345678', label: 'Mac' }, true])
    assert.equal(statSync(serversFile(root)).mode & 0o777, 0o600)
    assert.ok(!readFileSync(join(root, 'machine-id'), 'utf8').includes('tok-'))
  } finally { s.close() }
})

test('enroll: already joined with a working token spends no code; a dead token re-pairs and replaces it (no duplicate); 409 says what to do', async () => {
  const s = await fakeServer()
  const root = tmp()
  try {
    saveServer(root, { url: s.url, deviceToken: 'tok-live', joinedAt: 1 })
    s.st.tokens.add('tok-live')
    const again = await enroll({ dataRoot: root, label: 'x', targets: [{ url: `${s.url}/`, code: '111111' }] })
    assert.deepEqual(again, [{ url: s.url, ok: true, already: true }])
    assert.equal(s.st.pairs.length, 0, 'the code was not redeemed')
    assert.ok(loadServers(root)[0]!.joinedAt! > 1) // the owner says yes to it again: an earlier Revoke here is over

    s.st.tokens.delete('tok-live') // removed on the server
    s.st.codes.set('222222', 200)
    const re = await enroll({ dataRoot: root, label: 'x', targets: [{ url: s.url, code: '222222' }] })
    assert.equal(re[0]!.ok, true)
    assert.deepEqual(loadServers(root).map((e) => e.deviceToken), ['tok-222222'])

    s.st.tokens.clear(); s.st.codes.set('333333', 409)
    const paired = await enroll({ dataRoot: root, label: 'x', targets: [{ url: s.url, code: '333333' }] })
    assert.match((paired[0] as { hint: string }).hint, /Settings > Serving > Paired devices/)
  } finally { s.close() }
})

test('enroll: a server that moved proves at the new address that it gave the stored token: that pairing is used there, and the code is not', async () => {
  const s = await fakeServer(), stranger = await fakeServer(), old = await deadUrl(), root = tmp()
  try {
    saveServer(root, { url: old, deviceToken: 'tok-live', label: 'Box' })
    s.st.tokens.add('tok-live')
    s.st.codes.set('555555', 409); stranger.st.codes.set('555555', 409)
    assert.deepEqual(await enroll({ dataRoot: root, label: 'x', targets: [{ url: s.url, code: '555555' }] }), [{ url: s.url, ok: true, already: true, moved: true }])
    assert.equal(s.st.pairs.length, 0)
    const now = loadServers(root)
    assert.ok(now.every((e) => e.joinedAt! > 0)) // both: it is one pairing
    assert.deepEqual(now.map(({ joinedAt: _, ...e }) => e), [{ url: old, deviceToken: 'tok-live', label: 'Box' }, { url: s.url, deviceToken: 'tok-live', label: 'Box' }]) // what runs here is filed under the old address
    const no = await enroll({ dataRoot: root, label: 'x', targets: [{ url: stranger.url, code: '555555' }] })
    assert.deepEqual([no[0]!.ok, stranger.st.meCalls], [false, 0], 'an address that proves nothing is not shown a token')
    assert.match((no[0] as { hint: string }).hint, /no token stored here works at this address/)
  } finally { s.close(); stranger.close() }
})

test('enroll: the computer a server is on is kept with the join, and its first answer stays', async () => {
  const s = await fakeServer(), root = tmp(), ids = () => loadServers(root).map((e) => e.machineId), join1 = (code: string) => enroll({ dataRoot: root, label: 'x', targets: [{ url: s.url, code }] })
  try {
    s.st.codes.set('111111', 200)
    await join1('111111')
    assert.deepEqual(ids(), [undefined]) // an older server does not say it
    s.st.machine = 'box'
    await join1('222222') // already joined: learned now
    assert.deepEqual(ids(), ['box'])
    s.st.machine = 'other'
    await join1('222222')
    assert.deepEqual(ids(), ['box'])
    s.st.tokens.clear(); s.st.codes.set('333333', 200)
    await join1('333333') // the owner joins what is there now
    assert.deepEqual(ids(), ['other'])
  } finally { s.close() }
})

test('enroll: a pairing that was made without a code takes the code, at every address it is joined at; one the server does not take leaves it as it is, with the reason', async () => {
  const s = await fakeServer(), old = await deadUrl(), root = tmp(), join1 = (code: string) => enroll({ dataRoot: root, label: 'x', targets: [{ url: s.url, code }] })
  try {
    saveServer(root, { url: old, deviceToken: 'tok-alone', joinedAt: 1 })
    s.st.tokens.add('tok-alone'); s.st.alone.add('tok-alone'); s.st.codes.set('555555', 409)
    assert.deepEqual(await join1('555555'), [{ url: s.url, ok: true, already: true, moved: true, refused: 'That computer is already paired.' }])
    assert.match((await join1('000000') as { refused?: string }[])[0]!.refused!, /wrong/)
    assert.deepEqual(loadServers(root).map((e) => e.deviceToken), ['tok-alone', 'tok-alone'])
    s.st.codes.set('666666', 200)
    assert.deepEqual(await join1('666666'), [{ url: s.url, ok: true, already: false, grant: 'owner' }])
    assert.deepEqual(loadServers(root).map((e) => [e.url, e.deviceToken]), [[old, 'tok-666666'], [s.url, 'tok-666666']])
    const n = s.st.pairs.length
    assert.deepEqual(await join1('777777'), [{ url: s.url, ok: true, already: true }])
    assert.equal(s.st.pairs.length, n, 'this one has a yes: no code is used')
  } finally { s.close() }
})

test('enroll: a list that cannot be read is left alone, and no code is used up', async () => {
  const s = await fakeServer(), root = tmp()
  try {
    s.st.codes.set('444444', 200)
    const text = '[{"url":"http://100.64.0.5:4000","deviceToken":"HAND"},]'
    writeFileSync(serversFile(root), text)
    const r = await enroll({ dataRoot: root, label: 'x', targets: [{ url: s.url, code: '444444' }] })
    assert.equal(r[0]!.ok, false)
    assert.match((r[0] as { error: string }).error, /cannot be read/)
    assert.equal(s.st.pairs.length, 0)
    assert.throws(() => saveServer(root, { url: s.url, deviceToken: 'new' }), /cannot be read/)
    assert.equal(readFileSync(serversFile(root), 'utf8'), text)
  } finally { s.close() }
})

test('enroll: a refusal that the server explains gets no general advice about a 403, which can contradict it; one without a reason does', async () => {
  const refused = async (answer: string) => {
    const f = (async (u: string) => (u.endsWith('/health') ? new Response('{}') : new Response(answer, { status: 403 }))) as unknown as typeof fetch
    return (await enroll({ dataRoot: tmp(), label: 'x', targets: [{ url: 'http://100.64.1.2:4100', code: '123456' }] }, f))[0] as { error: string; hint?: string }
  }
  const why = 'On this server, an account on the server itself can only be paired to run coding sessions (pair --runner).'
  assert.deepEqual(await refused(JSON.stringify({ error: why })), { url: 'http://100.64.1.2:4100', ok: false, error: why })
  const bare = await refused('no')
  assert.equal(bare.error, 'HTTP 403')
  assert.match(bare.hint!, /Pairing only works over Tailscale/)
})

test('servers: remove by any spelling of the address; others stay', () => {
  const root = tmp()
  saveServer(root, { url: 'http://100.64.0.1:4000', deviceToken: 'a' })
  saveServer(root, { url: 'https://box.ts.net', deviceToken: 'b' })
  saveServer(root, { url: 'http://100.64.0.1:4000/', deviceToken: 'a2' }) // same server: replaced, not duplicated
  assert.deepEqual(loadServers(root).map((e) => e.deviceToken), ['b', 'a2'])
  assert.equal(removeServer(root, 'HTTP://100.64.0.1:4000/')?.deviceToken, 'a2')
  assert.equal(removeServer(root, 'http://nope'), undefined)
  assert.deepEqual(loadServers(root).map((e) => e.url), ['https://box.ts.net'])
})

test('servers: removing the old address of a server that moved leaves it joined at the new one, and what runs here for it goes on', () => {
  const root = tmp(), A = 'http://100.64.0.1:4000', B = 'http://100.64.0.2:4000'
  for (const url of [A, B]) saveServer(root, { url, deviceToken: 't' })
  removeServer(root, A)
  assert.deepEqual(loadServers(root), [{ url: B, deviceToken: 't', was: [A] }])
  const may = serveRules(root)
  assert.deepEqual([may({ url: A }), may({ url: B, own: true }), may({ url: A, own: true })], [true, true, false], 'the old address is only where its sessions are filed, not a server')
  removeServer(root, B)
  assert.deepEqual([loadServers(root), serveRules(root)({ url: A })], [[], false])
})

test('verifyConnected: connected per the daemon, online per the server, no daemon, token rejected, and a timeout that says why', async () => {
  const s = await fakeServer()
  s.st.tokens.add('t')
  try {
    // no daemon at all
    const none = tmp()
    assert.deepEqual(await verifyConnected({ dataRoot: none, url: s.url, token: 't', timeoutMs: 50, pollMs: 10 }), { ok: false, reason: 'no-daemon' })

    // the daemon's status file says connected (and the server agrees)
    const root = tmp()
    claimDaemonState(root, process.pid, Date.now(), true)
    const w = createStatusWriter(root, { pid: process.pid, startedAt: 0, supervised: false, machineId: 'm' }, 0)
    w.set(s.url, { state: 'connected' }); w.flush()
    assert.equal(serverStatus(readStatus(root), `${s.url}/`)?.state, 'connected')
    s.st.online.add('t')
    assert.deepEqual(await verifyConnected({ dataRoot: root, url: s.url, token: 't', timeoutMs: 50, pollMs: 10 }), { ok: true, via: 'daemon', serverOnline: true })

    // an older daemon writes no status: the server's word is enough
    const old = tmp()
    claimDaemonState(old, process.pid, Date.now(), false)
    assert.deepEqual(await verifyConnected({ dataRoot: old, url: s.url, token: 't', timeoutMs: 50, pollMs: 10 }), { ok: true, via: 'server', serverOnline: true })

    // the daemon cannot reach the server: the reason comes through, with what to do
    s.st.online.clear()
    w.set(s.url, { state: 'error', error: 'ECONNREFUSED' }); w.flush()
    const v = await verifyConnected({ dataRoot: root, url: s.url, token: 't', timeoutMs: 30, pollMs: 10 })
    assert.equal(v.ok, false)
    assert.deepEqual([(v as any).reason, (v as any).error], ['timeout', 'ECONNREFUSED'])
    assert.match((v as any).hint, /Nothing is listening/)

    // the server dropped this computer
    assert.equal(((await verifyConnected({ dataRoot: root, url: s.url, token: 'gone', timeoutMs: 30, pollMs: 10 })) as any).reason, 'rejected')
    // a dead pid in the state file is no daemon
    assert.equal(((await verifyConnected({ dataRoot: root, url: s.url, token: 't', timeoutMs: 30, pollMs: 10, alive: () => false })) as any).reason, 'no-daemon')
  } finally { s.close() }
})

test('status writer: coalesces, keeps `since` while the state holds, drops removed servers', async () => {
  const root = tmp()
  const w = createStatusWriter(root, { pid: 7, startedAt: 1, supervised: true, machineId: 'm' }, 5)
  w.set('http://a:1', { state: 'connecting' })
  w.set('http://a:1', { state: 'connected' })
  w.set('http://b:1', { state: 'error', error: 'ECONNREFUSED' })
  await new Promise((r) => setTimeout(r, 40))
  const s1 = readStatus(root)!
  assert.deepEqual(s1.servers.map((x) => [x.url, x.state, x.error]), [['http://a:1', 'connected', undefined], ['http://b:1', 'error', 'ECONNREFUSED']])
  assert.equal(statSync(join(root, 'daemon-status.json')).mode & 0o777, 0o600)
  const since = s1.servers[1]!.since
  w.set('http://b:1', { state: 'error', error: 'ECONNREFUSED' }) // unchanged: no rewrite needed, same since
  w.set('http://a:1', null)
  w.flush()
  const s2 = readStatus(root)!
  assert.deepEqual(s2.servers.map((x) => x.url), ['http://b:1'])
  assert.equal(s2.servers[0]!.since, since)
})

test('errors: causes become codes, and codes become advice', () => {
  assert.equal(describeError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })), 'ECONNREFUSED')
  assert.equal(describeError(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timed out')
  assert.match(explain('ETIMEDOUT', 'http://100.99.2.50:4000')!, /100\.99\.2\.50:4000.*Tailscale/)
  assert.match(explain('credential mint failed: HTTP 401')!, /join again/)
  assert.match(explain('/uc/hello -> HTTP 400')!, /versions/)
  assert.equal(explain('something else'), undefined)
})

test('describeCheck: the server view list and status print when the daemon writes no status', () => {
  assert.equal(describeCheck({ ok: true, online: true }), 'lists this computer as online')
  assert.equal(describeCheck({ ok: true, online: false }), 'accepts this computer, shows it offline')
  assert.equal(describeCheck({ ok: true }), 'accepts this computer')
  assert.match(describeCheck({ ok: false, status: 401, error: 'HTTP 401' }), /join again/)
  assert.equal(describeCheck({ ok: false, error: 'ECONNREFUSED' }), 'unreachable (ECONNREFUSED)')
})

test('sec-5-05: the code can come from BH_JOIN_CODE, so the SSH setup keeps it out of the command line', () => {
  assert.deepEqual(parseTargets(['http://127.0.0.1:47000'], { BH_JOIN_CODE: '1234 5678' }), [{ url: 'http://127.0.0.1:47000', code: '12345678' }])
  assert.ok('error' in (parseTargets(['http://127.0.0.1:47000'], {}) as object)) // no code anywhere
  assert.ok('error' in (parseTargets(['http://127.0.0.1:47000'], { BH_JOIN_CODE: 'abc' }) as object)) // not a code
  assert.deepEqual(parseTargets(['http://127.0.0.1:47000', '111111'], { BH_JOIN_CODE: '222222' }), [{ url: 'http://127.0.0.1:47000', code: '111111' }]) // the typed code wins
})
