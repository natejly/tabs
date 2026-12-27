// Real servers: starting on hold, stopping while a turn runs, refusing a bad database, and the same start and stop without any of those settings.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { IN_USE_EXIT } from '@boathouse/protocol/datalock'
import { freePort, waitUntil } from './chaos/harness.js'
import { FakeClaude } from './testutil.js'
import { loadConfig } from './config.js'
import { createCtx } from './ctx.js'
import { answers, boot, folder, sleep, type Run } from './datalock.helper.js'
import { backupDb, Coll, kvSet, openDb } from './db.js'

const OPTS = { timeout: 180_000 }
type Reply = { status: number; body: any; headers: Headers }
/** The server at `port`, as an owner's app would talk to it. */
const client = (root: string, port: number) => async (method: string, url: string, body?: unknown): Promise<Reply> => {
  const token = JSON.parse(fs.readFileSync(path.join(root, 'server.json'), 'utf8')).token as string
  const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  return { status: r.status, body: await r.json().catch(() => undefined), headers: r.headers }
}
const entries = async (api: ReturnType<typeof client>, bot: string) => ((await api('GET', `/api/agents/${bot}/transcript?limit=500`)).body as { entries: Entry[] }).entries.map((e) => e.body)
const replied = (bs: Entry['body'][], text: string) => bs.filter((b) => b.kind === 'assistant_text' && !b.streaming && b.text.includes(text)).length
const up = (r: Run, port: number) => waitUntil(async () => { if (r.child.exitCode !== null) throw new Error(`it ended:\n${r.out()}`); return answers(port) }, 60_000, 'the server')

/** A data folder with one Bot, and a script that makes the fake model slow or recognizable. */
function site(script: Record<string, unknown>) {
  const root = folder(), side = folder(), scriptFile = path.join(side, 'script.json')
  fs.writeFileSync(scriptFile, JSON.stringify(script))
  const ctx = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, root), slotDefaults: { retrieval: 'keyword' } as never })
  const main = ctx.agents.ensureMain().id
  ctx.settings.put({ model: 'openai:gpt-6.1-sol' }, 'owner') // one that also runs routines
  return { root, side, ctx, main, env: { BOATHOUSE_FAKE_SCRIPT: scriptFile }, close: () => { ctx.tasks.stop(); void ctx.plugins.stop(); ctx.scheduler.stop(); ctx.db.close() } }
}

test('on hold it answers health checks only; a queued message and a due routine run when the hold ends', OPTS, async () => {
  const s = site({ q: { match: 'owner waits', reply: 'ANSWERED THE OWNER' }, r: { match: 'do nightly', tool: 'routine_report', input: { message: 'ROUTINE RAN', notify: false, done: false } } })
  const id = s.ctx.scheduler.create(s.main, { name: 'Nightly', prompt: 'do nightly', cron: '0 3 * * *' }).id
  new Coll<never>(s.ctx.db, 'routines').put({ ...s.ctx.scheduler.get(id), nextRunAt: Date.now() - 3600_000 } as never)
  s.ctx.tx.add(s.main, s.ctx.agents.get(s.main)!.currentSessionId, { kind: 'user_message', text: 'owner waits', initiator: 'user' } as never, undefined, 'q1')
  kvSet(s.ctx.db, `queue:${s.main}`, JSON.stringify([{ messageId: 'q1', text: 'owner waits', initiator: 'user', at: Date.now() }]))
  s.close()
  const hold = path.join(s.side, 'hold'), port = await freePort()
  fs.writeFileSync(hold, '')
  const server = boot(s.root, port, undefined, { ...s.env, BOATHOUSE_HOLD_FILE: hold })
  const get = async (url: string, init?: RequestInit) => { const r = await fetch(`http://127.0.0.1:${port}${url}`, init); return { status: r.status, body: await r.json(), headers: r.headers } }
  await up(server, port)
  await waitUntil(async () => (await get('/ready')).body.state === 'hold', 60_000, 'the hold')

  assert.deepEqual([(await get('/ready')).status, (await get('/ready')).body], [503, { state: 'hold', reasons: [] }])
  const key = JSON.parse(fs.readFileSync(path.join(s.root, 'cli.json'), 'utf8')).token as string
  const health = await get('/health?proof=n1')
  assert.equal(health.status, 200)
  assert.equal(health.body.proof, crypto.createHmac('sha256', key).update(`tabs-health:${port}:n1`).digest('hex'), 'it proves it owns the folder')
  for (const [url, init] of [['/api/agents'], ['/events'], ['/'], ['/api/sendPrompt', { method: 'POST', body: '{}' }], ['/uc/hello', { method: 'POST' }]] as [string, RequestInit?][]) {
    const r = await get(url, init)
    assert.deepEqual([r.status, r.headers.get('retry-after'), typeof r.body.error], [503, '5', 'string'], url)
  }
  assert.equal((await get('/api/agents', { method: 'POST', headers: { Origin: 'https://other.example' } })).status, 403, 'other sites are refused as always')
  const upgrade = await new Promise<string>((done, no) => { const c = net.connect(port, '127.0.0.1', () => c.write('GET /anything HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')); let got = ''; c.on('data', (b) => { got += b }); c.on('end', () => done(got)); c.on('error', no) })
  assert.match(upgrade, /^HTTP\/1\.1 503 /)
  const second = boot(s.root, await freePort())
  assert.equal(await second.exit, IN_USE_EXIT, 'it has its folder')
  await sleep(1500)
  const db = openDb(s.root)
  const rows = () => (db.prepare('SELECT data FROM entries').all() as { data: string }[]).map((r) => r.data).join('\n')
  assert.doesNotMatch(rows(), /ANSWERED THE OWNER|ROUTINE RAN/)
  assert.equal(new Coll<{ id: string; lastRunAt: number | null }>(db, 'routines').get(id)!.lastRunAt, null)
  db.close()
  assert.equal((await get('/ready')).body.state, 'hold')

  fs.rmSync(hold)
  const api = client(s.root, port)
  await waitUntil(async () => fs.existsSync(path.join(s.root, 'server.json')) && (await api('GET', '/api/agents')).status === 200, 30_000, 'the app')
  await waitUntil(async () => { const b = await entries(api, s.main); return replied(b, 'ANSWERED THE OWNER') === 1 && /ROUTINE RAN/.test(JSON.stringify(b)) }, 30_000, 'the work that waited')
  fs.writeFileSync(hold, '') // for the next start; this one is running
  await sleep(700)
  assert.equal((await api('GET', '/api/agents')).status, 200)
  server.child.kill('SIGTERM')
  assert.equal(await server.exit, 0)
})

test('a stop on hold ends at once, with nothing started and the folder free', OPTS, async () => {
  const s = site({ q: { match: 'owner waits', reply: 'ANSWERED THE OWNER' } })
  s.close()
  const hold = path.join(s.side, 'hold'), port = await freePort()
  fs.writeFileSync(hold, '')
  const server = boot(s.root, port, undefined, { ...s.env, BOATHOUSE_HOLD_FILE: hold, BOATHOUSE_DRAIN_MS: '60000' })
  await waitUntil(async () => (await fetch(`http://127.0.0.1:${port}/ready`).then((r) => r.json()).catch(() => ({}))).state === 'hold', 60_000, 'the hold')
  const t = Date.now()
  server.child.kill('SIGTERM')
  fs.rmSync(hold)
  assert.equal(await server.exit, 0)
  assert.ok(Date.now() - t < 8000)
  assert.doesNotMatch(server.out(), /the hold is over/)
  assert.equal(fs.existsSync(path.join(s.root, 'server.json')), false)
})

test('a stop waits for the turn that runs, takes messages meanwhile, and the next start answers them', OPTS, async () => {
  const s = site({ slow: { match: 'take your time', reply: 'THE SLOW REPLY', holdMs: 6000 }, late: { match: 'one more thing', reply: 'THE LATE REPLY' } })
  const other = s.ctx.agents.create({ name: 'Other' }).id
  s.close()
  const port = await freePort(), env = { ...s.env, BOATHOUSE_DRAIN_MS: '60000' }
  const first = boot(s.root, port, undefined, env)
  await up(first, port)
  const api = client(s.root, port)
  assert.equal((await api('POST', '/api/sendPrompt', { agentId: s.main, messageId: 'm1', text: 'take your time' })).status, 200)
  await waitUntil(async () => (await api('GET', '/api/agents')).body.find((a: { id: string }) => a.id === s.main).status !== 'idle', 10_000, 'the turn')
  first.child.kill('SIGTERM')
  await waitUntil(async () => /waiting up to 60 s/.test(first.out()), 10_000, 'the stop')
  assert.equal(await answers(port), true, 'an approval could still be given')
  assert.deepEqual((await api('POST', '/api/sendPrompt', { agentId: other, messageId: 'm2', text: 'one more thing' })).body, { dispatched: true, mode: 'started' })
  assert.equal(replied(await entries(api, s.main), 'THE SLOW REPLY'), 0, 'not a reply that was there before')
  first.child.kill('SIGTERM') // again: it goes on waiting
  assert.equal(await first.exit, 0)
  assert.equal(await answers(port), false)

  const second = boot(s.root, port, undefined, env)
  await up(second, port)
  await waitUntil(async () => replied(await entries(api, other), 'THE LATE REPLY') === 1, 30_000, 'the message that waited')
  const mine = await entries(api, s.main)
  assert.equal(replied(mine, 'THE SLOW REPLY'), 1)
  assert.ok(!mine.some((b) => b.kind === 'notice' && /restarted while the Bot was working/.test(b.text)))
  second.child.kill('SIGTERM')
  assert.equal(await second.exit, 0)
})

for (const [name, env] of [['a stop that takes too long goes on when its time is up', { BOATHOUSE_DRAIN_MS: '1000' }], ['with no settings a stop does not wait for the turn', {}]] as const) {
  test(name, OPTS, async () => {
    const s = site({ slow: { match: 'take your time', reply: 'THE SLOW REPLY', holdMs: 90_000 } })
    s.close()
    const port = await freePort()
    const server = boot(s.root, port, undefined, { ...s.env, ...env })
    await up(server, port)
    const api = client(s.root, port)
    await api('POST', '/api/sendPrompt', { agentId: s.main, messageId: 'm1', text: 'take your time' })
    await waitUntil(async () => (await api('GET', '/api/agents')).body.find((a: { id: string }) => a.id === s.main).status !== 'idle', 10_000, 'the turn')
    const t = Date.now()
    server.child.kill('SIGTERM')
    assert.equal(await server.exit, 0)
    const took = Date.now() - t
    if ('BOATHOUSE_DRAIN_MS' in env) assert.ok(took >= 950, `${took} ms`)
    else assert.doesNotMatch(server.out(), /stopping/)
    assert.ok(took < 12_000, `${took} ms`)
  })
}

test('a taken port ends the start with one line the desktop shows', OPTS, async () => {
  const other = net.createServer()
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r))
  try {
    const { port } = other.address() as net.AddressInfo
    const server = boot(folder(), port)
    assert.equal(await server.exit, 1)
    const said = server.out().split('\n').flatMap((l) => { try { return [JSON.parse(l) as { msg: string; fields?: { fatal?: boolean } }] } catch { return [] } }).filter((l) => l.fields?.fatal)
    assert.equal(said.length, 1)
    assert.match(said[0]!.msg, new RegExp(`Port ${port} is already in use`))
  } finally { other.close() }
})

test('a damaged or missing database stops an unattended server and nothing is touched; one with no settings starts on its copy', OPTS, async () => {
  const root = folder()
  const db = openDb(root)
  kvSet(db, 'owner', 'me')
  const copy = backupDb(db, root, 'auto')
  db.close()
  const file = path.join(root, 'server.db'), bad = Buffer.alloc(8192, 0xab)
  fs.writeFileSync(file, bad)
  const refused = boot(root, await freePort(), undefined, { BOATHOUSE_DB_CORRUPT: 'stop', BOATHOUSE_REQUIRE_DATA: '1' })
  assert.equal(await refused.exit, 1)
  assert.match(refused.out(), /Tabs did not start: its database is damaged .*BOATHOUSE_DB_CORRUPT=stop/)
  assert.deepEqual(fs.readFileSync(file), bad)
  assert.ok(fs.existsSync(copy))
  assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith('server.db')), ['server.db'])

  const empty = folder()
  const none = boot(empty, await freePort(), undefined, { BOATHOUSE_REQUIRE_DATA: '1' })
  assert.equal(await none.exit, 1)
  assert.match(none.out(), /Tabs did not start: there is no database in .*BOATHOUSE_REQUIRE_DATA=1/)
  assert.equal(fs.existsSync(path.join(empty, 'server.db')), false)

  const port = await freePort()
  const plain = boot(root, port)
  await up(plain, port)
  assert.ok(fs.readdirSync(root).some((n) => n.startsWith('server.db.corrupt-')))
  plain.child.kill('SIGTERM')
  assert.equal(await plain.exit, 0)
})
