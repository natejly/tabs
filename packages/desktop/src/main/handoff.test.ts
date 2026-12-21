import assert from 'node:assert/strict'
import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Backend } from '@boathouse/protocol'
import { claimDaemonState, exitReason, readDaemonState, standaloneOwner as daemonSideOwner } from '../../../daemon/src/state.js'
import { loadServers, saveServer } from '../../../daemon/src/servers.js'
import { desktopEntries, reusablePairing, standaloneOwner, writeHandoff } from './handoff'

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
  saveServer(r, { url: 'http://127.0.0.1:4100', deviceToken: 'mine' }) // boathouse-daemon join
  writeHandoff(r, desktopEntries(backends))
  assert.deepEqual(loadServers(r).map((e) => e.url), ['http://127.0.0.1:4100', 'http://100.1.1.1:4000'])
  assert.equal(writeHandoff(r, desktopEntries(backends)), false, 'unchanged list: no write (the daemon polls the file)')
  writeHandoff(r, desktopEntries([backends[0]!]))
  assert.deepEqual(loadServers(r).map((e) => e.url), ['http://127.0.0.1:4100'])
  // an entry the owner joined by hand for the same address wins over the app's
  writeHandoff(r, [{ url: 'http://127.0.0.1:4100/', deviceToken: 'desk', source: 'desktop' }])
  assert.deepEqual(loadServers(r).map((e) => [e.url, e.deviceToken]), [['http://127.0.0.1:4100', 'mine']])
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
})
