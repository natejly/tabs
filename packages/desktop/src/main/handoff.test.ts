import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Backend } from '@tabs/protocol'
import { claimDaemonState, exitReason, readDaemonState, standaloneOwner as daemonSideOwner } from '../../../daemon/src/state.js'
import { loadServers, saveServer } from '../../../daemon/src/servers.js'
import { desktopEntries, dropDeadJoin, dropJoin, heldPairing, joinedInTerminal, refreshHandoff, reusablePairing, standaloneOwner, writeHandoff } from './handoff'

const B = (id: string, kind: 'local' | 'remote', url: string, token = ''): Backend => ({ id, name: id, url, token, kind, pairedAt: 0, lastUsedAt: 0 })
const backends = [B('local', 'local', 'http://localhost:4000'), B('mac', 'remote', 'http://100.1.1.1:4000/', 'tok-mac')]
const root = () => mkdtempSync(join(tmpdir(), 'onedaemon-'))

/** Both sides, as main.ts and daemon.ts decide: processes are pids in `up`; a tick is the daemon's exitReason check. */
function world() {
  const r = root(), up = new Set<number>(), alive = (p: number) => up.has(p)
  let exits: Record<number, number> = {}
  const w = {
    r, up, exits,
    standalone(pid: number) { up.add(pid); claimDaemonState(r, pid, 0, true) },
    /** Daemon side of a supervised start: yield if a standalone owns the root. */
    supervised(pid: number) { up.add(pid); if (daemonSideOwner(r, pid, alive)) { up.delete(pid); exits[pid] = 4; return } claimDaemonState(r, pid, 0, false) },
    tick(pid: number) {
      if (!up.has(pid)) return
      const sup = pid >= 100
      if (exitReason({ ownPid: pid, daemon: readDaemonState(r), supervised: sup, supervisor: { pid: 1, at: 1_000_000 }, startedAt: 0, inflight: 0, now: 1_000_000 })) { up.delete(pid); exits[pid] = sup ? 4 : 0 }
    },
    /** Desktop side: spawn only without a live standalone owner. Returns whether it spawned. */
    desktop(pid: number): boolean { if (standaloneOwner(r, undefined, alive)) { writeHandoff(r, desktopEntries(backends)); return false } w.supervised(pid); return true },
  }
  return w
}

test('standalone first, then the desktop: nothing spawns, backends land in daemon-servers.json', () => {
  const w = world()
  w.standalone(1)
  const gen = readDaemonState(w.r)!.generation
  assert.equal(w.desktop(100), false)
  for (let i = 0; i < 10; i++) { w.tick(1); w.desktop(100 + i) }
  assert.deepEqual([...w.up], [1])
  assert.equal(readDaemonState(w.r)!.generation, gen, 'ownership never flipped')
  assert.deepEqual(loadServers(w.r).map((e) => [e.url, e.deviceToken, e.source]), [['http://100.1.1.1:4000', 'tok-mac', 'desktop']])
  assert.equal(statSync(join(w.r, 'daemon-servers.json')).mode & 0o777, 0o600)
})

test('desktop daemon first, then the service starts: the desktop daemon steps aside once and the app hands off, no loop', () => {
  const w = world()
  assert.equal(w.desktop(100), true)
  w.standalone(1)
  const gen = readDaemonState(w.r)!.generation
  w.tick(100)
  assert.equal(w.exits[100], 4)
  for (let i = 1; i <= 10; i++) { assert.equal(w.desktop(100 + i), false); w.tick(1) } // the app's respawn attempts all hand off
  assert.deepEqual([...w.up], [1])
  assert.equal(readDaemonState(w.r)!.generation, gen)
})

test('a supervised daemon that races past the app check still yields at claim', () => {
  const w = world()
  w.standalone(1)
  w.supervised(100)
  assert.equal(w.exits[100], 4)
  assert.equal(readDaemonState(w.r)!.pid, 1)
})

test('a dead standalone owner is not an owner: the app spawns again', () => {
  const w = world()
  w.standalone(1)
  w.up.delete(1)
  assert.equal(w.desktop(100), true)
  assert.equal(readDaemonState(w.r)!.pid, 100)
})

test('an old daemon file without the flag is never treated as a standalone owner', () => {
  const r = root()
  writeFileSync(join(r, 'local-exec-daemon.json'), JSON.stringify({ pid: process.pid, startedAt: 0, generation: 1 }))
  assert.equal(standaloneOwner(r, undefined, () => true), null)
})

test('removing a backend prunes its entry; hand-joined entries and their tokens are untouched', () => {
  const r = root()
  saveServer(r, { url: 'http://127.0.0.1:4100', deviceToken: 'mine' }) // tabs-daemon join
  writeHandoff(r, desktopEntries(backends))
  assert.deepEqual(loadServers(r).map((e) => e.url), ['http://127.0.0.1:4100', 'http://100.1.1.1:4000'])
  assert.equal(writeHandoff(r, desktopEntries(backends)), false, 'unchanged list: no write (the daemon polls the file)')
  writeHandoff(r, desktopEntries([backends[0]!]))
  assert.deepEqual(loadServers(r).map((e) => e.url), ['http://127.0.0.1:4100'])
  // the same pairing in both is one entry; with another token the app's stays too: only the server knows which of the two it still takes
  writeHandoff(r, [{ url: 'http://127.0.0.1:4100/', deviceToken: 'mine', source: 'desktop' }])
  assert.deepEqual(loadServers(r).map((e) => [e.url, e.deviceToken, e.source]), [['http://127.0.0.1:4100', 'mine', undefined]])
  writeHandoff(r, [{ url: 'http://127.0.0.1:4100/', deviceToken: 'desk', source: 'desktop' }])
  assert.deepEqual(loadServers(r).map((e) => [e.url, e.deviceToken]), [['http://127.0.0.1:4100', 'mine'], ['http://127.0.0.1:4100', 'desk']])
})

test('reusablePairing: a hand-joined token the server still accepts for this machine is reused; anything else is not', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bh-reuse-'))
  writeFileSync(join(root, 'daemon-servers.json'), JSON.stringify([
    { url: 'http://100.99.2.50:4000', deviceToken: 'tok-cli' },
    { url: 'http://100.99.2.51:4000', deviceToken: 'tok-app', source: 'desktop' },
  ]))
  const seen: string[] = []
  const f = (async (url: string, init?: RequestInit) => {
    seen.push(`${url} ${(init?.headers as Record<string, string>).authorization}`)
    if (url.startsWith('http://100.99.2.50:4000')) return new Response(JSON.stringify({ deviceId: 'mac-1', grant: 'owner' }))
    return new Response('{}', { status: 401 })
  }) as typeof fetch
  assert.deepEqual(await reusablePairing(root, 'http://100.99.2.50:4000/', 'mac-1', f), { token: 'tok-cli', grant: 'owner' })
  assert.deepEqual(seen, ['http://100.99.2.50:4000/api/devices/me Bearer tok-cli'])
  assert.equal(await reusablePairing(root, 'http://100.99.2.50:4000', 'another-machine', f), undefined) // the token names some other computer
  assert.equal(await reusablePairing(root, 'http://100.99.2.51:4000', 'mac-1', f), undefined) // the app's own entries are not "joined by hand"
  assert.equal(await reusablePairing(root, 'http://100.99.2.52:4000', 'mac-1', f), undefined)
  const refused = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch
  assert.equal(await reusablePairing(root, 'http://100.99.2.50:4000', 'mac-1', refused), undefined)
  assert.equal(await reusablePairing(mkdtempSync(join(tmpdir(), 'bh-reuse-')), 'http://100.99.2.50:4000', 'mac-1', f), undefined) // no file
  // the server moved: its new address proves that it gave the token, another one is not shown it
  const NEW = 'https://x.tail1.ts.net', sent: string[] = [], net = boxes({ [NEW]: 'tok-cli', 'https://y.tail1.ts.net': 'other' }, sent)
  assert.deepEqual(await reusablePairing(root, NEW, 'mac-1', net), { token: 'tok-cli', grant: 'owner' })
  assert.equal(await reusablePairing(root, 'https://y.tail1.ts.net', 'mac-1', net), undefined)
  assert.deepEqual(sent.filter((x) => x.includes('Bearer')), [`${NEW}/api/devices/me Bearer tok-cli`])
})

/** A server that knows one token: /device-proof as the real one answers it, and /api/devices/me. */
const boxes = (tokens: Record<string, string>, seen: string[] = [], me: object = {}) => (async (url: string, init?: RequestInit) => {
  const u = new URL(url), auth = (init?.headers as Record<string, string> | undefined)?.authorization, token = tokens[u.origin]
  seen.push(`${u.origin}${u.pathname}${auth ? ` ${auth}` : ''}`)
  if (!token) throw new TypeError('fetch failed')
  if (u.pathname === '/device-proof') return Response.json({ proof: createHmac('sha256', createHash('sha256').update(token).digest('hex')).update(u.searchParams.get('nonce')!).digest('hex') })
  return auth === `Bearer ${token}` ? Response.json({ deviceId: 'mac-1', grant: 'owner', ...me }) : new Response('{}', { status: 401 })
}) as typeof fetch

test('heldPairing: joining again uses the pairing this app has, under any address that proves to be that server, also when the stored one is dead; no other address gets a token', async () => {
  const A = 'http://100.99.2.50:4000', NAME = 'https://x.tail1.ts.net', B2 = 'http://100.99.2.77:4000', NEW = 'http://100.99.2.78:4000'
  const l = [backends[0]!, { ...B('x', 'remote', A, 'tok-x'), routes: [B2] }, B('y', 'remote', 'http://100.99.2.51:4000', 'tok-y'), B('moved', 'remote', 'http://100.99.2.52:4000', 'tok-m')]
  const seen: string[] = []
  const f = boxes({ [A]: 'tok-x', [NAME]: 'tok-x', [B2]: 'someone-else', 'http://100.99.2.51:4000': 'other', [NEW]: 'tok-m' }, seen)
  assert.equal((await heldPairing(l, `${A}/`, 'mac-1', f))?.id, 'x')
  assert.equal((await heldPairing(l, NAME, 'mac-1', f))?.id, 'x', 'the same server by its name')
  assert.equal((await heldPairing(l, NEW, 'mac-1', f))?.id, 'moved', 'its stored address is dead')
  assert.equal(await heldPairing(l, B2, 'mac-1', f), undefined, 'a saved extra address that is another computer now: pair afresh')
  assert.equal(await heldPairing(l, A, 'other', f), undefined)
  assert.equal(await heldPairing(l, 'http://100.99.2.51:4000', 'mac-1', f), undefined) // revoked there
  assert.equal(await heldPairing(l, 'https://evil.example', 'mac-1', f), undefined)
  assert.deepEqual([...new Set(seen.filter((x) => x.includes('Bearer')))], [`${A}/api/devices/me Bearer tok-x`, `${NAME}/api/devices/me Bearer tok-x`, `${NEW}/api/devices/me Bearer tok-m`, 'http://100.99.2.51:4000/api/devices/me Bearer tok-y'])
})

test('the background service is told every address of a server, those taken off it apart; one pairing joined by hand as well is one entry', () => {
  const r = root(), A = 'http://100.99.2.50:4000', NAME = 'https://x.tail1.ts.net', OLD = 'http://100.99.2.49:4000'
  const x = { ...B('x', 'remote', NAME, 'tok-x'), routes: [A], was: [OLD] }
  writeHandoff(r, desktopEntries([x]))
  assert.deepEqual(loadServers(r), [{ url: NAME, deviceToken: 'tok-x', label: 'x', source: 'desktop', id: 'x', also: [A], was: [OLD] }])
  saveServer(r, { url: A, deviceToken: 'tok-x' })
  writeHandoff(r, desktopEntries([x]))
  assert.deepEqual(loadServers(r), [{ url: A, deviceToken: 'tok-x', also: [NAME], was: [OLD] }], 'one entry, the one joined by hand')
  assert.equal(writeHandoff(r, desktopEntries([x])), false)
  writeHandoff(r, [])
  assert.deepEqual(loadServers(r), [{ url: A, deviceToken: 'tok-x' }])
  // another server is at an address of this one now (a tunnel's port): it learns nothing from it
  for (const at of [A, OLD]) {
    const s = root()
    saveServer(s, { url: at, deviceToken: 'tok-other' })
    writeHandoff(s, desktopEntries([x]))
    assert.deepEqual(loadServers(s), [{ url: at, deviceToken: 'tok-other' }, { url: NAME, deviceToken: 'tok-x', label: 'x', source: 'desktop', id: 'x', also: [A], was: [OLD] }])
  }
  const s = root()
  writeHandoff(s, desktopEntries([x, { ...x, id: 'twin', url: A, routes: [] }]))
  assert.deepEqual(loadServers(s).map((e) => [e.id, e.also]), [['x', [A]]], 'listed twice, handed over once')
})

test('which computer a server is on goes to the background service; what its list has already for that pairing stays', () => {
  const r = root(), URL1 = 'http://100.99.2.50:4000', x = { ...B('x', 'remote', URL1, 'tok-x'), machineId: 'said-now' }, ids = () => loadServers(r).map((e) => [e.deviceToken, e.machineId])
  writeHandoff(r, desktopEntries([x]))
  assert.deepEqual(ids(), [['tok-x', 'said-now']])
  assert.equal(writeHandoff(r, desktopEntries([{ ...x, machineId: 'said-later' }])), false)
  saveServer(r, { url: URL1, deviceToken: 'tok-x', machineId: 'said-first' }); saveServer(r, { url: 'http://100.99.2.51:4000', deviceToken: 'tok-y' })
  writeHandoff(r, desktopEntries([x]))
  assert.deepEqual(ids(), [['tok-x', 'said-first'], ['tok-y', undefined]])
  writeHandoff(r, desktopEntries([{ ...x, token: 'fresh' }])) // paired again: another pairing, so what is there now
  assert.deepEqual(ids(), [['tok-x', 'said-first'], ['tok-y', undefined], ['fresh', 'said-now']])
})

test('a pairing that was made without a code says so, in the list of this app and in the one joined by hand', async () => {
  const A = 'http://100.99.2.50:4000', r = root(), f = boxes({ [A]: 'tok-x' }, [], { alone: true })
  saveServer(r, { url: A, deviceToken: 'tok-x' })
  assert.equal((await heldPairing([B('x', 'remote', A, 'tok-x')], A, 'mac-1', f))?.alone, true)
  assert.equal((await reusablePairing(r, A, 'mac-1', f))?.alone, true)
  assert.equal((await heldPairing([B('x', 'remote', A, 'tok-x')], A, 'mac-1', boxes({ [A]: 'tok-x' })))?.alone, undefined)
})

test('an element that is no server entry is kept: a mistyped key still holds a token', () => {
  const r = root(), f = join(r, 'daemon-servers.json'), odd = { url: 'http://100.64.0.5:4000', token: 'HAND' }
  writeFileSync(f, JSON.stringify([odd, null, { url: 'http://100.64.0.6:4000', deviceToken: 'ok' }]))
  writeHandoff(r, desktopEntries(backends))
  assert.deepEqual((JSON.parse(readFileSync(f, 'utf8')) as unknown[]).slice(0, 3), [odd, null, { url: 'http://100.64.0.6:4000', deviceToken: 'ok' }])
})

test('dropDeadJoin: a fresh pairing replaces the dead one joined by hand for that server, also at another of its addresses, and nothing else', async () => {
  const r = root(), X = 'http://100.64.0.5:4000', NAME = 'https://x.tail1.ts.net', f = join(r, 'daemon-servers.json'), seen: string[] = [], net = boxes({ [X]: 'new', [NAME]: 'new', 'http://100.64.0.6:4000': 'other' }, seen)
  await dropDeadJoin(r, X, 'new', net) // no file: none is made
  assert.deepEqual(loadServers(r), [])
  saveServer(r, { url: X, deviceToken: 'dead' }); saveServer(r, { url: 'http://100.64.0.6:4000', deviceToken: 'other' }); saveServer(r, { url: NAME, deviceToken: 'dead-too' })
  await dropDeadJoin(r, `${X}/`, 'new', net)
  assert.deepEqual(loadServers(r).map((e) => e.deviceToken), ['other'])
  assert.ok(!seen.some((x) => x.includes('Bearer')))
  // a code replaced the pairing it was joined with: it goes on with the new one, at an address that is off now too
  saveServer(r, { url: 'http://100.64.0.7:4000', deviceToken: 'replaced', label: 'x' })
  await dropDeadJoin(r, X, 'new', net, 'replaced')
  assert.deepEqual(loadServers(r).map((e) => [e.url, e.deviceToken]), [['http://100.64.0.6:4000', 'other'], ['http://100.64.0.7:4000', 'new']])
  assert.ok(loadServers(r)[1]!.joinedAt! > Date.now() - 5000) // joined now: an access that ended before does not end this one
  writeFileSync(f, '[ half')
  await dropDeadJoin(r, X, 'new', net)
  assert.equal(readFileSync(f, 'utf8'), '[ half')
})

test('refreshHandoff: a list left for the background service follows the owner\'s choice, and is never created', () => {
  const r = root()
  assert.equal(refreshHandoff(r, desktopEntries(backends)), false)
  assert.deepEqual(loadServers(r), [])
  saveServer(r, { url: 'http://127.0.0.1:4100', deviceToken: 'mine' })
  writeHandoff(r, desktopEntries(backends))
  refreshHandoff(r, desktopEntries(backends.map((b) => ({ ...b, noServe: true }))))
  assert.deepEqual(loadServers(r).map((e) => e.url), ['http://127.0.0.1:4100'])
})

test('a list that cannot be read is left alone: it may hold servers joined in the terminal', () => {
  const r = root(), f = join(r, 'daemon-servers.json')
  for (const text of ['[{"url":"http://100.64.0.5:4000","deviceToken":"HAND"},]', '{}']) {
    writeFileSync(f, text)
    assert.throws(() => refreshHandoff(r, desktopEntries(backends)), /left as it is/)
    assert.throws(() => writeHandoff(r, desktopEntries(backends)), /left as it is/)
    assert.equal(readFileSync(f, 'utf8'), text)
  }
})

test('joinedInTerminal: a server the daemon serves whatever the app says', () => {
  const r = root()
  assert.equal(joinedInTerminal(r, 'mine'), false)
  saveServer(r, { url: 'http://100.64.0.5:4000', deviceToken: 'mine' })
  writeHandoff(r, desktopEntries(backends))
  assert.equal(joinedInTerminal(r, 'mine'), true, 'whatever address the app holds it under')
  assert.equal(joinedInTerminal(r, 'made-again-in-the-app'), false, 'the terminal pairing there is dead')
  assert.equal(joinedInTerminal(r, desktopEntries(backends)[0]!.deviceToken), false, 'handed over by the app')
})

test('dropJoin: a join made in the terminal goes when its access here ended; what the app handed over and the others stay', () => {
  const r = root(), file = join(r, 'daemon-servers.json'), tokens = () => (JSON.parse(readFileSync(file, 'utf8')) as { deviceToken: string }[]).map((e) => e.deviceToken)
  saveServer(r, { url: 'http://100.64.0.5:4000', deviceToken: 'mine' })
  saveServer(r, { url: 'http://100.64.0.6:4000', deviceToken: 'other' })
  writeHandoff(r, desktopEntries(backends))
  const all = tokens()
  dropJoin(r, 'nobody'); dropJoin(r, desktopEntries(backends)[0]!.deviceToken)
  assert.deepEqual(tokens(), all)
  dropJoin(r, 'mine')
  assert.deepEqual(tokens(), all.filter((t) => t !== 'mine'))
  dropJoin(root(), 'mine') // no list at all
})
