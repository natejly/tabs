import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { dataRootId } from '@tabs/protocol/dataroot'
import { writeLockNote } from '@tabs/protocol/datalock'
import { createSpawnRegistry } from './spawnreg.js'
import { createSupervisorHost, supervisionAvailable } from './supervisor.js'

// The daemon as a real process against stand-in servers: which token it gives to whom. Each run has its own data root, HOME and port.

const CLI = 'c'.repeat(40), OWNER = 'owner-secret'
const until = async (cond: () => boolean, ms = 20_000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('timeout waiting for condition'); await new Promise((r) => setTimeout(r, 50)) } }
const cleanup: (() => void)[] = [], roots: string[] = []
after(async () => {
  for (const f of cleanup) f()
  for (const r of roots) { await createSupervisorHost(r, createSpawnRegistry(r, { bootId: 'end' })).sweep(() => false); rmSync(r, { recursive: true, force: true }) } // a supervisor left behind would wait two days for a daemon
})

/** `uses`: the data root this server proves it uses, with its command token; `token`: the device token it gave out, `strict`: the only one it takes, `proves: false`: a server from before /device-proof; `port`: listen there; `host`: at another address than localhost, which on a Mac is not 127.0.0.1 as well (`::` is both); `machine`: the computer it says it is on. */
async function server(o: { uses?: string; cli?: string; token?: string; strict?: boolean; proves?: boolean; port?: number; host?: string; machine?: string } = {}) {
  const got: string[] = [], hellos: { auth: string; liveSpawns: string[]; app?: true }[] = [], frames: { type: string; requestId: string; event?: string; pid?: number }[] = [], watchers: ServerResponse[] = []
  /** `queue`: frames for whoever presents `auth`; `takes`: the credential accepted on /uc (unset: any); `revoked`: this computer was removed there; `access`: whose access was ended here, for the owner (plugins/devices/alone.ts). */
  const st: { queue: { auth: string; frame: { requestId: string } }[]; takes?: string; revoked?: boolean; access?: { ended?: { names: string[]; at: number }[]; revoked: string[][]; revokedAt: number[]; inside: string[][] }; /** Its answer from now on. */ machine?: string } = { queue: [] }
  const s = createServer(async (q, a) => {
    const u = new URL(q.url!, 'http://x'), auth = (q.headers.authorization ?? '-').replace(/^Bearer /, '')
    got.push(`${q.method} ${u.pathname} ${q.headers.authorization ?? '-'}`)
    let text = ''
    for await (const c of q) text += c
    const json = (v: unknown, status = 200) => { a.writeHead(status, { 'content-type': 'application/json' }); a.end(JSON.stringify(v)) }
    if (u.pathname === '/health') return json({ ok: true, ...(o.uses ? { dataRootId: dataRootId(o.uses), proof: createHmac('sha256', o.cli ?? CLI).update(`tabs-health:${(s.address() as AddressInfo).port}:${u.searchParams.get('proof')}`).digest('hex') } : {}) })
    if (u.pathname === '/device-proof' && o.token && o.proves !== false) {
      const key = createHash('sha256').update(o.token).digest('hex'), nonce = u.searchParams.get('nonce')!
      if (!key.startsWith(u.searchParams.get('k')!)) return json({ error: 'Unknown' }, 404)
      return st.revoked ? json({ error: 'Unknown', revoked: createHmac('sha256', key).update(`revoked:${nonce}`).digest('hex') }, 404) : json({ proof: createHmac('sha256', key).update(nonce).digest('hex') })
    }
    if (u.pathname === '/api/uc/credential') return st.revoked || (o.strict && auth !== o.token) ? json({}, 401) : json({ credential: 'minted' })
    if (u.pathname === '/api/devices/me' && o.machine && auth === o.token) return json({ server: st.machine ?? o.machine })
    if (u.pathname === '/api/devices/pair/tailnet' && st.access && auth === OWNER) return json(st.access)
    if (u.pathname === '/api/devices' && auth === OWNER) return json([]) // nobody is in with full control
    if (u.pathname.startsWith('/uc/') && (st.revoked || (st.takes !== undefined && auth !== st.takes))) return json({}, 401)
    if (u.pathname === '/uc/hello') { const h = JSON.parse(text) as { liveSpawns?: string[]; capabilities?: { app?: true } }; hellos.push({ auth, liveSpawns: h.liveSpawns ?? [], ...(h.capabilities?.app && { app: true }) }) }
    if (u.pathname === '/uc/submit') frames.push(...(JSON.parse(text) as { frames: typeof frames }).frames)
    if (u.pathname === '/uc/watch') { a.writeHead(200, { 'content-type': 'text/event-stream' }); watchers.push(a); return void a.write('event: connected\ndata: {}\n\n') }
    if (u.pathname === '/uc/poll') { const mine = st.queue.filter((x) => x.auth === auth); st.queue = st.queue.filter((x) => x.auth !== auth); return json({ requests: mine.map((x) => ({ id: `q-${x.frame.requestId}`, frame: x.frame, enqueuedAtMs: 0 })) }) }
    if (u.pathname.startsWith('/uc/')) return json({ requests: [] })
    json({}, 404)
  })
  await new Promise<void>((r) => s.listen({ port: o.port ?? 0, host: o.host ?? 'localhost' }, r))
  const close = () => { s.closeAllConnections(); s.close() }
  cleanup.push(close)
  const port = (s.address() as AddressInfo).port
  const send = (auth: string, frame: { requestId: string }) => { st.queue.push({ auth, frame }); for (const w of watchers) w.write('event: notify\ndata: {"pendingCount":1}\n\n') }
  return { got, hellos, frames, st, port, close, send, url: `http://localhost:${port}`, saw: (x: string) => got.some((l) => l.includes(x)) }
}
function daemon(root: string, port: number, args: string[] = [], env: Record<string, string> = {}): { p: ChildProcess; log: () => string } {
  let log = ''
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TABS_|BOATHOUSE_|GROKBOT_|PORT$)/.test(k)))
  const p = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), new URL('./main.ts', import.meta.url).pathname, ...args], { stdio: ['ignore', 'pipe', 'pipe', ...(args.length ? ['ipc' as const] : [])], env: { ...base, HOME: root, TABS_DATA_ROOT: root, PORT: String(port), ...env } })
  for (const s of [p.stdout!, p.stderr!]) s.on('data', (d) => { log += d })
  cleanup.push(() => p.kill('SIGKILL'))
  return { p, log: () => log }
}
const dataRoot = (joined: unknown[] = []) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gb-main-')))
  roots.push(root)
  writeFileSync(join(root, 'server.json'), JSON.stringify({ token: OWNER }))
  writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: CLI }))
  if (joined.length) writeFileSync(join(root, 'daemon-servers.json'), JSON.stringify(joined))
  return root
}

test('started by hand it serves this computer\'s own server on PORT, once that proved itself', async () => {
  const root = dataRoot(), own = await server({ uses: root })
  const { p } = daemon(root, own.port)
  await until(() => own.saw('/uc/hello'))
  assert.ok(own.saw(`/api/uc/credential Bearer ${OWNER}`))
  p.kill('SIGTERM')
})

test('another server on that port (a tunnel, a second copy) gets no owner token, and does not hide the one joined there', async () => {
  const root = dataRoot(), box = await server({ uses: root, cli: 'x'.repeat(40) })
  writeFileSync(join(root, 'daemon-servers.json'), JSON.stringify([{ url: box.url, deviceToken: 'dev-token' }]))
  const { p, log } = daemon(root, box.port)
  await until(() => box.saw('/uc/hello'))
  assert.ok(box.saw('/api/uc/credential Bearer dev-token'))
  await new Promise((r) => setTimeout(r, 2500)) // the own entry has tried again by now
  assert.ok(!box.saw(OWNER))
  assert.equal(log().split('owner token was not sent').length, 2, 'said once') // the daemon's log is a file someone reads
  p.kill('SIGTERM')
})

test('the background service uses the first address of a server that proves itself, never a stranger at the stored one', async () => {
  const stranger = await server(), box = await server({ token: 'dev-token' })
  const root = dataRoot([{ url: stranger.url, deviceToken: 'dev-token', source: 'desktop', also: [box.url] }]), nobody = await server()
  const { p } = daemon(root, nobody.port)
  await until(() => box.saw('/uc/hello'))
  assert.ok(!stranger.saw('dev-token'))
  p.kill('SIGTERM')
})

test('under the app: a pairing the app sent that was also joined by hand, at another address, is served once; with an empty list from the app it is still served', async () => {
  const a = await server({ token: 'dev-token' }), b = await server({ token: 'dev-token' }), other = await server({ token: 'dev-2' }), nobody = await server()
  const joined = [{ url: a.url, deviceToken: 'dev-token' }, { url: other.url, deviceToken: 'dev-2' }]
  const root = dataRoot(joined), one = daemon(root, nobody.port, ['--supervised'])
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ backends: [{ id: 'x', kind: 'remote', url: b.url, token: 'dev-token' }] }))
  one.p.send({ type: 'boathouse-local-exec-credential', credential: 'c', machineId: 'm1', servers: [{ id: 'x', url: b.url, credential: 'c' }] })
  await until(() => b.saw('/uc/hello') && other.saw('/uc/hello'))
  assert.ok(!a.saw('/api/uc/credential') && !a.saw('/uc/'))
  one.p.kill('SIGTERM')
  const two = daemon(dataRoot(joined), nobody.port, ['--supervised'])
  two.p.send({ type: 'boathouse-local-exec-credential', credential: '', machineId: 'm1', servers: [] })
  await until(() => a.saw('/uc/hello'))
  two.p.kill('SIGTERM')
})

test('a server list the app sends while the daemon still starts is not lost', async () => {
  const no = await server(), yes = await server(), nobody = await server()
  const { p } = daemon(dataRoot(), nobody.port, ['--supervised'])
  p.send({ type: 'boathouse-local-exec-credential', credential: 'c', machineId: 'm1', servers: [{ url: no.url, credential: 'c' }] })
  p.send({ type: 'boathouse-daemon-servers', servers: [{ url: yes.url, credential: 'c' }] }) // the owner said no to one meanwhile
  await until(() => yes.saw('/uc/hello'))
  assert.ok(!no.saw('/uc/'))
  p.kill('SIGTERM')
})

test('a session of a server the owner said no to while no daemon ran is stopped at the next start; one of a server that is only away is not', { skip: !supervisionAvailable() }, async () => {
  const root = dataRoot(), nobody = await server()
  const NO = 'http://100.99.2.50:4000', AWAY = 'http://100.99.2.51:4000'
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ backends: [{ id: 'n', kind: 'remote', url: 'https://no.tail.ts.net', routes: [NO], token: 't-n', noServe: true }, { id: 'a', kind: 'remote', url: 'https://away.tail.ts.net', was: [AWAY], token: 't-a' }] }))
  const reg = createSpawnRegistry(root, { bootId: 'before' }), host = createSupervisorHost(root, reg)
  const run = async (id: string, srv: string) => { reg.intent(id); const { child } = (await host.launch(id, srv, { command: '/bin/cat', args: [], cwd: root, env: { PATH: '/bin' } }))!; const pid = child.pid!; child.detach(); return pid }
  const refused = await run('no1', NO), away = await run('away1', AWAY)
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
  const { p } = daemon(root, nobody.port, ['--supervised'])
  p.send({ type: 'boathouse-local-exec-credential', credential: '', machineId: 'm1', servers: [] })
  await until(() => !alive(refused))
  assert.ok(alive(away))
  p.kill('SIGTERM')
})

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const later = (ms: number) => new Promise((r) => setTimeout(r, ms))
const list = (root: string, backends: unknown[]) => writeFileSync(join(root, 'settings.json'), JSON.stringify({ localToolPermission: 'always', backends: [{ id: 'local', kind: 'local', url: 'http://localhost:1' }, ...backends] }))
const remote = (id: string, url: string, more: object = {}) => ({ id, kind: 'remote', url, token: `t-${id}`, ...more })
const hand = (p: ChildProcess, servers: unknown[], more: object = {}) => p.send({ type: 'boathouse-local-exec-credential', credential: '', machineId: 'm1', servers, ...more })
const tell = (p: ChildProcess, servers: unknown[], more: object = {}) => p.send({ type: 'boathouse-daemon-servers', servers, ...more })
const spawnFrame = (id: string) => ({ type: 'spawn', requestId: id, command: '/bin/cat', args: [], cwd: tmpdir(), authorizedBy: 'approval', replay: true })
const pidOf = (s: Awaited<ReturnType<typeof server>>, id: string) => s.frames.find((f) => f.requestId === id && f.event === 'started')?.pid ?? 0

test('a server the owner refused or removed is left at once, also while an older entry still lists its address', { skip: !supervisionAvailable() }, async () => {
  const cases: ((url: string) => unknown[])[] = [
    (url) => [remote('old', 'https://a.tail.ts.net', { routes: [url] }), remote('mine', url, { noServe: true })], // joined again with the box empty
    (url) => [remote('old', 'https://a.tail.ts.net', { routes: [url] })], // removed in Settings
    (url) => [remote('old', 'https://a.tail.ts.net', { was: [url] })], // an address taken off another server, a tunnel port used again
  ]
  for (const after of cases) {
    const a = await server(), nobody = await server(), root = dataRoot()
    list(root, [remote('old', 'https://a.tail.ts.net'), remote('mine', a.url)])
    const { p, log } = daemon(root, nobody.port, ['--supervised'])
    hand(p, [{ id: 'mine', url: a.url, credential: 'c' }])
    a.send('c', spawnFrame('s1'))
    await until(() => pidOf(a, 's1') > 0)
    list(root, after(a.url))
    tell(p, [])
    await until(() => log().includes(`left ${a.url}`) && !alive(pidOf(a, 's1')), 6000)
    p.kill('SIGTERM')
  }
})

test('two pairings with one server (joined in the terminal, then again in the app): the service uses the one that works', async () => {
  for (const proves of [true, false]) { // a server from before /device-proof cannot say which one it knows
    const one = await server({ token: 'NEW', strict: true, proves, host: '::' }), nobody = await server()
    const root = dataRoot([{ url: `${one.url.replace('localhost', '127.0.0.1')}`, deviceToken: 'OLD', also: [one.url] }, { url: one.url, deviceToken: 'NEW', source: 'desktop' }])
    const { p } = daemon(root, nobody.port)
    await until(() => one.saw('/uc/hello'), 15_000)
    assert.ok(one.saw('/api/uc/credential Bearer NEW'))
    p.kill('SIGTERM')
  }
})

test('the background service never sends the token to a server that failed the proof at an extra address', async () => {
  const a = await server({ token: 'dev-token' }), nobody = await server(), closed = await server()
  closed.close()
  const { p } = daemon(dataRoot([{ url: closed.url, deviceToken: 'dev-token', source: 'desktop', also: [a.url] }]), nobody.port)
  await until(() => a.saw('/uc/watch'))
  await later(1100) // past the gap in which a refused credential is not minted again
  a.close() // the tunnel is closed, and one to another computer opened on its port
  const stranger = await server({ port: a.port })
  stranger.st.takes = 'nothing'
  await until(() => stranger.saw('/uc/hello') && stranger.saw('/device-proof'))
  await later(2500)
  assert.ok(!stranger.saw('dev-token'))
  p.kill('SIGTERM')
})

test('this computer\'s own server is served when the daemon was given another spelling of the same data folder', async () => {
  const root = dataRoot(), link = `${root}-link`
  symlinkSync(root, link)
  cleanup.push(() => rmSync(link, { force: true }))
  const own = await server({ uses: link })
  writeLockNote(link, own.port) // as the server does at start
  const { p } = daemon(root, own.port)
  await until(() => own.saw('/uc/hello'), 8000)
  p.kill('SIGTERM')
})

test('this computer\'s own server that is started for the first time after the background service is served, and makes link codes', async () => {
  const far = await server(), later = await server(), root = dataRoot([{ url: far.url, deviceToken: 'dev-token' }]), port = later.port
  later.close() // nothing there yet
  for (const f of ['server.json', 'cli.json']) rmSync(join(root, f))
  writeFileSync(join(root, 'settings.json'), JSON.stringify({ localToolPermission: 'always' }))
  const { p, log } = daemon(root, port)
  const offer = async (requestId: string) => { far.send('minted', { type: 'link_offer', requestId, authorizedBy: 'approval' } as never); await until(() => far.frames.some((f) => f.requestId === requestId)); return (far.frames.find((f) => f.requestId === requestId) as { reason?: string }).reason }
  await until(() => far.hellos.length > 0)
  assert.match((await offer('l1'))!, /^No Tabs server runs/)
  const own = await server({ uses: root, port })
  writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: CLI })); writeFileSync(join(root, 'server.json'), JSON.stringify({ token: OWNER }))
  await until(() => own.hellos.length > 0)
  assert.ok(own.saw(`/api/uc/credential Bearer ${OWNER}`))
  assert.match((await offer('l2'))!, /would not make a link code/) // the stand-in has none: it was asked
  rmSync(join(root, 'server.json')) // a file that goes away ends nothing
  await new Promise((r) => setTimeout(r, 2500))
  assert.deepEqual([far.hellos.length, own.hellos.length, /left /.test(log())], [1, 1, false])
  p.kill('SIGTERM')
})

test('the port this computer\'s own server wrote down wins over a PORT from some project shell', async () => {
  const root = dataRoot(), own = await server({ uses: root }), other = await server()
  writeLockNote(root, own.port)
  const { p } = daemon(root, other.port, [], { TABS_SERVER_URL: 'https://mac.tail.ts.net:8443' })
  await until(() => own.saw('/uc/hello'), 8000)
  assert.ok(!other.saw(OWNER))
  p.kill('SIGTERM')
})

test('a server that removed this computer: its session here ends, under the app and in the background service', { skip: !supervisionAvailable() }, async () => {
  const x = await server(), nobody = await server(), root = dataRoot()
  list(root, [remote('x', x.url)])
  const app = daemon(root, nobody.port, ['--supervised'])
  hand(app.p, [{ id: 'x', url: x.url, credential: 'c' }])
  x.send('c', spawnFrame('s1'))
  await until(() => pidOf(x, 's1') > 0)
  tell(app.p, []) // it only does not answer now
  await later(1500)
  assert.ok(alive(pidOf(x, 's1')))
  tell(app.p, [], { refused: ['x'] })
  await until(() => !alive(pidOf(x, 's1')), 6000)
  app.p.kill('SIGTERM')

  const y = await server({ token: 'dev-token' })
  const service = daemon(dataRoot([{ url: y.url, deviceToken: 'dev-token' }]), nobody.port)
  writeFileSync(join(roots.at(-1)!, 'settings.json'), JSON.stringify({ localToolPermission: 'always' }))
  y.send('minted', spawnFrame('s2'))
  await until(() => pidOf(y, 's2') > 0)
  await later(1100) // past the gap in which a refused credential is not minted again
  y.st.revoked = true
  service.p.kill('SIGUSR2')
  await until(() => !alive(pidOf(y, 's2')), 15_000)
  service.p.kill('SIGTERM')
})

test('a list lost with a damaged settings.json stops nothing that ran before', { skip: !supervisionAvailable() }, async () => {
  const x = await server(), nobody = await server(), root = dataRoot()
  list(root, [remote('x', x.url), remote('off', 'http://100.99.2.50:4000')])
  const reg = createSpawnRegistry(root, { bootId: 'before' }), host = createSupervisorHost(root, reg)
  reg.intent('off1')
  const { child } = (await host.launch('off1', 'http://100.99.2.50:4000', { command: '/bin/cat', args: [], cwd: root, env: { PATH: '/bin' } }))!
  const off = child.pid!
  child.detach()
  const { p } = daemon(root, nobody.port, ['--supervised'])
  hand(p, [{ id: 'x', url: x.url, credential: 'c' }])
  x.send('c', spawnFrame('s1'))
  await until(() => pidOf(x, 's1') > 0)
  writeFileSync(join(root, `settings.json.corrupt-${Date.now()}`), '{ half') // what the app does with it: put aside, and a new list started
  list(root, [])
  tell(p, [])
  await later(2000)
  assert.ok(alive(off) && alive(pidOf(x, 's1')))
  // the list works again: a server added since and removed is stopped as ever
  const y = await server()
  await later(20)
  list(root, [remote('y', y.url)])
  tell(p, [{ id: 'y', url: y.url, credential: 'c' }])
  y.send('c', spawnFrame('s2'))
  await until(() => pidOf(y, 's2') > 0)
  list(root, [])
  tell(p, [])
  await until(() => !alive(pidOf(y, 's2')), 6000)
  assert.ok(alive(off) && alive(pidOf(x, 's1')))
  p.kill('SIGTERM')
})

test('a session started while the background service takes over from the app\'s daemon is picked up by the service', { skip: !supervisionAvailable() }, async () => {
  const x = await server({ token: 'dev-token' }), nobody = await server(), root = dataRoot([{ url: x.url, deviceToken: 'dev-token' }])
  list(root, [remote('x', x.url)])
  const app = daemon(root, nobody.port, ['--supervised'])
  hand(app.p, [{ id: 'x', url: x.url, credential: 'c' }])
  await until(() => x.saw('/uc/watch Bearer c'))
  const service = daemon(root, nobody.port)
  await until(() => service.log().includes('serving'))
  x.send('c', spawnFrame('s1'))
  await until(() => pidOf(x, 's1') > 0)
  await until(() => app.p.exitCode !== null, 15_000)
  await until(() => x.hellos.some((h) => h.auth === 'minted' && h.liveSpawns.includes('s1')))
  assert.ok(alive(pidOf(x, 's1')))
  service.p.kill('SIGTERM')
})

/** What a daemon that ends (or was stopped) leaves behind for the next one: sessions, by the entry they were started for. */
async function leftBehind(root: string, id: string, srv: string, bid?: string): Promise<number> {
  const reg = createSpawnRegistry(root, { bootId: 'before' })
  reg.intent(id)
  const { child } = (await createSupervisorHost(root, reg).launch(id, srv, { command: '/bin/cat', args: [], cwd: root, env: { PATH: '/bin' } }, bid))!
  child.detach()
  return child.pid!
}
const file = (root: string, entries: unknown[]) => writeFileSync(join(root, 'daemon-servers.json'), JSON.stringify(entries))
/** An entry as the app hands it over. */
const handed = (b: { id: string; url: string; token: string }, more: object = {}) => ({ url: b.url, deviceToken: b.token, source: 'desktop', id: b.id, ...more })

test('a dead pairing from the terminal at its address does not keep a refused or removed server\'s session running', { skip: !supervisionAvailable() }, async () => {
  for (const after of [(b: object) => [{ ...b, noServe: true }], () => []]) { // joined again with the box empty; removed in Settings
    const x = await server({ token: 't-x', strict: true }), nobody = await server(), b = remote('x', x.url), DEAD = { url: x.url, deviceToken: 'dead' }
    const root = dataRoot([DEAD])
    list(root, [b])
    const app = daemon(root, nobody.port, ['--supervised'])
    hand(app.p, [{ id: 'x', url: x.url, credential: 'c' }])
    x.send('c', spawnFrame('s1'))
    await until(() => pidOf(x, 's1') > 0)
    list(root, after(b))
    tell(app.p, [])
    await until(() => !alive(pidOf(x, 's1')), 6000)
    app.p.kill('SIGTERM')

    const other = dataRoot([DEAD, handed(b)]) // the same in the background service
    list(other, [b])
    const service = daemon(other, nobody.port)
    x.send('minted', spawnFrame('s2'))
    await until(() => pidOf(x, 's2') > 0)
    list(other, after(b)); file(other, [DEAD])
    await until(() => !alive(pidOf(x, 's2')), 8000)
    service.p.kill('SIGTERM')
    // and at the next start, had none run then
    const pid = await leftBehind(other, 's3', x.url, 'x'), next = daemon(other, nobody.port)
    await until(() => !alive(pid), 8000)
    next.p.kill('SIGTERM')
  }
})

test('two servers that share an address are both served: one only listed, or taken off, says nothing about who is there', async () => {
  const nobody = await server()
  for (const more of [(u: string): { also?: string[]; was?: string[] } => ({ also: [u] }), (u: string): { also?: string[]; was?: string[] } => ({ was: [u] })]) {
    const a = await server({ token: 't-a', strict: true }), b = await server({ token: 't-b', strict: true })
    const entry = remote('a', a.url, { routes: more(b.url).also, was: more(b.url).was })
    const root = dataRoot([{ url: b.url, deviceToken: 't-b' }, handed(entry, more(b.url))])
    list(root, [entry])
    const service = daemon(root, nobody.port)
    await until(() => a.saw('/uc/hello') && b.saw('/uc/hello'), 8000)
    service.p.kill('SIGTERM')
    await until(() => service.p.exitCode !== null) // one daemon per computer
    a.got.length = b.got.length = 0
    const app = daemon(root, nobody.port, ['--supervised'])
    hand(app.p, [{ id: 'a', url: a.url, credential: 'c', ...more(b.url) }])
    await until(() => a.saw('/uc/hello Bearer c') && b.saw('/uc/hello Bearer minted'), 8000)
    assert.ok(!a.saw('t-b') && !b.saw('t-a'))
    app.p.kill('SIGTERM')
  }
})

test('a server joined at the default port through a tunnel is served while this computer\'s own one is on another port', async () => {
  const root = dataRoot(), own = await server({ uses: root }), box = await server({ token: 'dev-token' })
  writeLockNote(root, own.port)
  file(root, [{ url: box.url, deviceToken: 'dev-token' }])
  const { p } = daemon(root, box.port)
  await until(() => own.saw('/uc/hello') && box.saw('/uc/hello'), 8000)
  assert.ok(!box.saw(OWNER) && !own.saw('dev-token'))
  p.kill('SIGTERM')
})

test('an address the owner took off a server is not connected to; a session filed under it is still found', { skip: !supervisionAvailable() }, async () => {
  const x = await server({ token: 'dev-token' }), nobody = await server(), closed = await server(), OLD = 'http://100.99.2.50:4000', root = dataRoot([{ url: closed.url, deviceToken: 'dev-token', source: 'desktop', id: 'x', was: [x.url, OLD] }])
  closed.close()
  const pid = await leftBehind(root, 'old1', OLD)
  const one = daemon(root, nobody.port)
  await until(() => one.log().includes(`[${closed.url}] credential:`))
  await later(2500)
  assert.ok(!x.saw('/uc/') && !x.saw('dev-token'))
  file(root, [{ url: x.url, deviceToken: 'dev-token', source: 'desktop', id: 'x', was: [OLD] }])
  await until(() => x.hellos.some((h) => h.liveSpawns.includes('old1')), 8000)
  assert.ok(alive(pid))
  one.p.kill('SIGTERM')
})

test('a server that removed this computer while it is reached at an extra address: its session ends all the same', { skip: !supervisionAvailable() }, async () => {
  const x = await server({ token: 't-x' }), nobody = await server(), closed = await server()
  closed.close()
  for (const how of ['nudged', 'silent for a while']) {
    x.st.revoked = false
    const b = { id: 'x', url: closed.url, token: 't-x' }, root = dataRoot([handed(b, { also: [x.url] })]), id = `s-${how[0]}`
    list(root, [remote('x', closed.url, { routes: [x.url] })])
    const service = daemon(root, nobody.port)
    x.send('minted', spawnFrame(id))
    await until(() => pidOf(x, id) > 0)
    await later(1100)
    x.st.revoked = true
    if (how === 'nudged') service.p.kill('SIGUSR2')
    else { // the service starts while that is so already
      service.p.kill('SIGTERM')
      await until(() => service.p.exitCode !== null)
      assert.ok(alive(pidOf(x, id)))
      const next = daemon(root, nobody.port)
      await until(() => !alive(pidOf(x, id)), 15_000)
      next.p.kill('SIGTERM')
    }
    await until(() => !alive(pidOf(x, id)), 15_000)
    service.p.kill('SIGTERM')
  }
})

test('one pairing joined at two addresses is one connection', async () => {
  const a = await server({ token: 'dev-token' }), b = await server({ token: 'dev-token' }), nobody = await server()
  const { p, log } = daemon(dataRoot([{ url: a.url, deviceToken: 'dev-token' }, { url: b.url, deviceToken: 'dev-token' }]), nobody.port)
  await until(() => a.saw('/uc/hello'))
  await later(1000)
  assert.ok(!b.saw('/uc/') && !log().includes(`joined ${b.url}`))
  p.kill('SIGTERM')
})

test('with nothing left to serve, what the owner said no to while no daemon ran is ended before the daemon gives up; so does removing a server with none running', { skip: !supervisionAvailable() }, async () => {
  const bare = () => { const root = dataRoot(); rmSync(join(root, 'server.json')); return root }
  const nobody = await server(), root = bare(), X = 'http://100.99.2.50:4000'
  list(root, [remote('x', X, { noServe: true })]); file(root, [])
  const pid = await leftBehind(root, 's1', X, 'x'), { p, log } = daemon(root, nobody.port)
  await until(() => p.exitCode !== null)
  assert.match(log(), /no credential/)
  assert.ok(!alive(pid))

  const box = await server({ token: 'dev-token' }), away = await server(), other = bare()
  file(other, [{ url: box.url, deviceToken: 'dev-token' }, { url: away.url, deviceToken: 'dev-2' }])
  const its = await leftBehind(other, 's2', box.url), stays = await leftBehind(other, 's3', away.url)
  const cli = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), new URL('./cli.ts', import.meta.url).pathname, 'remove', box.url, '--data-root', other], { stdio: 'ignore', env: { ...process.env, HOME: other, TABS_DATA_ROOT: other } })
  await until(() => cli.exitCode !== null)
  assert.ok(!alive(its) && alive(stays))
  assert.deepEqual((JSON.parse(readFileSync(join(other, 'daemon-servers.json'), 'utf8')) as { url: string }[]).map((e) => e.url), [away.url])
})

test('a computer whose access was ended here: its server runs nothing here any more, with no app open; one the owner let in since stays', { skip: !supervisionAvailable() }, async () => {
  const at = Date.now(), ends = { revoked: [['ma', 'far.ts.net'], ['mb'], ['mc'], ['md'], ['l1', 'localhost'], ['mf']], revokedAt: [at, at, at, at, at, at], inside: [] }
  const [byHand, handedOver, again, joinedAgain, linked] = await Promise.all(['ma', 'mb', 'mc', 'md', 'me'].map((machine) => server({ token: `t-${machine}`, machine })))
  const root = dataRoot(), own = await server({ uses: root }), b = remote('mb', handedOver!.url), c = remote('mc', again!.url, { letIn: at + 1 })
  list(root, [b, c])
  file(root, [{ url: byHand!.url, deviceToken: 't-ma', joinedAt: at - 1 }, handed(b), handed(c), { url: joinedAgain!.url, deviceToken: 't-md', joinedAt: at + 1 }, { url: linked!.url, deviceToken: 't-me' }])
  const off = { ...remote('off', 'http://100.99.2.51:4000'), machineId: 'mf' } // that server is off; a session of it still runs here from before
  list(root, [b, c, off])
  file(root, [...JSON.parse(readFileSync(join(root, 'daemon-servers.json'), 'utf8')) as unknown[], handed(off)])
  const orphan = await leftBehind(root, 'o1', off.url, 'off')
  const { p, log } = daemon(root, own.port), all = [byHand!, handedOver!, again!, joinedAgain!, linked!]
  await until(() => all.every((s) => s.hellos.length > 0))
  for (const [i, s] of all.entries()) s.send('minted', spawnFrame(`e${i}`))
  await until(() => all.every((s, i) => pidOf(s, `e${i}`) > 0))
  assert.ok(alive(orphan))
  own.st.access = ends // Revoke, on this computer's own server
  const runs = () => all.map((s, i) => alive(pidOf(s, `e${i}`)))
  await until(() => !runs()[0] && !runs()[1] && !alive(orphan))
  await later(1500)
  assert.deepEqual(runs(), [false, false, true, true, true]) // the last one ended a link for coding sessions, which says nothing about the server
  assert.deepEqual((JSON.parse(readFileSync(join(root, 'daemon-servers.json'), 'utf8')) as { url: string }[]).map((e) => e.url), [again!.url, joinedAgain!.url, linked!.url])
  assert.match(log(), /its access to this computer's server was ended/)
  p.kill('SIGTERM')
})

test('which computer a server is on is kept from the first connection: what it says after its computer was thrown out changes nothing. One that left by itself goes on running things here', { skip: !supervisionAvailable() }, async () => {
  const at = Date.now(), [out, left, gone] = await Promise.all(['ma', 'mb', 'mc'].map((machine) => server({ token: `t-${machine}`, machine }))), root = dataRoot(), own = await server({ uses: root })
  const joined = () => JSON.parse(readFileSync(join(root, 'daemon-servers.json'), 'utf8')) as { url: string; machineId?: string }[]
  file(root, [{ url: out!.url, deviceToken: 't-ma', joinedAt: at - 1 }, { url: left!.url, deviceToken: 't-mb' }, { url: gone!.url, deviceToken: 't-mc', machineId: 'first' }])
  const { p } = daemon(root, own.port), all = [out!, left!]
  await until(() => all.every((s) => s.hellos.length > 0) && joined().every((e) => e.machineId))
  assert.deepEqual(joined().map((e) => e.machineId), ['ma', 'mb', 'first'])
  for (const [i, s] of all.entries()) s.send('minted', spawnFrame(`k${i}`))
  await until(() => all.every((s, i) => pidOf(s, `k${i}`) > 0))
  out!.st.machine = 'someone-else'
  own.st.access = { ended: [{ names: ['ma', '100.64.0.9'], at }], revoked: [['ma', '100.64.0.9'], ['mb']], revokedAt: [at, at], inside: [] } // `tabs-daemon remove` on the second one
  await until(() => !alive(pidOf(out!, 'k0')))
  await later(6000) // one more look
  assert.ok(alive(pidOf(left!, 'k1')))
  assert.deepEqual(joined().map((e) => e.url), [left!.url, gone!.url])
  p.kill('SIGTERM')
})

test('a server that never says which computer it is on, joined by its name while this one has its address only: it runs nothing here any more either', { skip: !supervisionAvailable() }, async () => {
  const at = Date.now(), old = await server({ token: 't-old' }), root = dataRoot(), own = await server({ uses: root })
  file(root, [{ url: old.url, deviceToken: 't-old' }])
  const { p } = daemon(root, own.port)
  await until(() => old.hellos.length > 0)
  old.send('minted', spawnFrame('n0'))
  await until(() => pidOf(old, 'n0') > 0)
  own.st.access = { ended: [{ names: ['mold', '127.0.0.1', '::1'], at }], revoked: [], revokedAt: [], inside: [['its-coding-link', '127.0.0.1']] }
  await until(() => !alive(pidOf(old, 'n0')))
  assert.equal(readFileSync(join(root, 'daemon-servers.json'), 'utf8'), '[]')
  p.kill('SIGTERM')
})

test('under the app: one joined only in the terminal whose access was ended here is dropped too; the app sees to its own', async () => {
  const at = Date.now(), byHand = await server({ token: 't-ma', machine: 'ma' }), its = await server({ token: 't-mb', machine: 'mb' }), root = dataRoot(), own = await server({ uses: root }), b = remote('mb', its.url)
  list(root, [b])
  file(root, [{ url: byHand.url, deviceToken: 't-ma' }, handed(b)])
  own.st.access = { revoked: [['ma'], ['mb']], revokedAt: [at, at], inside: [] }
  const { p } = daemon(root, own.port, ['--supervised'])
  hand(p, [])
  await until(() => !readFileSync(join(root, 'daemon-servers.json'), 'utf8').includes(byHand.url))
  assert.ok(readFileSync(join(root, 'daemon-servers.json'), 'utf8').includes(its.url))
  p.kill('SIGTERM')
})

test('the background service says that the app is open here while it is, so "Local" is this computer', async () => {
  const said = async (beat?: { pid: number; at: number }) => {
    const root = dataRoot(), own = await server({ uses: root })
    if (beat) writeFileSync(join(root, 'local-exec-supervisor.json'), JSON.stringify(beat))
    const { p } = daemon(root, own.port)
    await until(() => own.hellos.length > 0)
    p.kill('SIGTERM')
    return own.hellos[0]!.app
  }
  assert.deepEqual(await Promise.all([said({ pid: process.pid, at: Date.now() }), said({ pid: process.pid, at: Date.now() - 100_000 }), said()]), [true, undefined, undefined])
})
