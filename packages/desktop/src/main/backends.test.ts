import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Backend } from '@tabs/protocol'
import { afterRevoked, endedHere, keepOut, fallbackChoices, instanceNameOf, LOCAL_ID, nameForUrl, namesOf, otherAddresses, readBackends, refusedBefore, removeBackend, removedAfter, sharesId, renameBackend, servable, setRoutes, signInsOf, signInsWith, toViews, upsertRemote, type Entry } from './backends'

const L = { url: 'http://localhost:4000', name: 'Mac (local)' }
let n = 0
const id = () => `id${++n}`
const remote = (o: Partial<Entry> & { id: string }): Entry => ({ name: o.id, url: `http://100.99.2.${o.id.length}:4000`, token: `tok-${o.id}`, kind: 'remote', pairedAt: 1, lastUsedAt: 1, ...o })

test('an old remoteServer migrates into the list and stays active; local is always first', () => {
  const r = readBackends({ remoteServer: { url: 'http://100.99.2.50:4000', token: 'T' } }, L, 5, id)
  assert.equal(r.migrated, true)
  assert.deepEqual(r.backends.map((b) => [b.kind, b.url]), [['local', L.url], ['remote', 'http://100.99.2.50:4000']])
  assert.equal(r.backends[0]!.name, 'Mac (local)')
  assert.equal(r.backends[1]!.token, 'T')
  assert.equal(r.activeId, r.backends[1]!.id)
})

test('no remote at all: only local, active', () => {
  const r = readBackends({}, L, 5, id)
  assert.deepEqual(r.backends.map((b) => b.id), [LOCAL_ID])
  assert.equal(r.activeId, LOCAL_ID)
  assert.equal(readBackends({ remoteServer: null }, L).activeId, LOCAL_ID)
})

test('a stored list wins over the old key; junk is dropped; unknown active falls back to local; local is re-added', () => {
  const a = remote({ id: 'a' })
  const r = readBackends({ backends: [a, { id: 'x' }, { id: LOCAL_ID, url: 'http://evil', token: 't' }, a], activeBackendId: 'gone', remoteServer: { url: 'http://old', token: 'o' } }, L, 5, id)
  assert.deepEqual(r.backends.map((b) => b.id), [LOCAL_ID, 'a'])
  assert.equal(r.backends[0]!.url, L.url) // a stored "local" cannot repoint it
  assert.equal(r.activeId, LOCAL_ID)
  assert.equal(r.migrated, true)
  assert.equal(readBackends({ backends: [a], activeBackendId: 'a' }, L).activeId, 'a')
})

test('local keeps a rename but never a token', () => {
  const r = readBackends({ backends: [{ id: LOCAL_ID, name: 'Desk', url: 'x', token: 'secret', kind: 'local' }] }, L)
  assert.equal(r.backends[0]!.name, 'Desk')
  assert.equal(r.backends[0]!.token, '')
})

test('pairing adds a backend; re-pairing the same URL updates its token, not the list', () => {
  const base = readBackends({}, L, 1, id).backends
  const one = upsertRemote(base, { url: 'http://100.99.2.50:4000', token: 'A', name: 'sliger-ubuntu', grant: 'owner' }, 10, id)
  assert.equal(one.backends.length, 2)
  const again = upsertRemote(one.backends, { url: 'http://100.99.2.50:4000/', token: 'B', name: 'other name' }, 20, id)
  assert.equal(again.backends.length, 2)
  assert.equal(again.id, one.id)
  const b = again.backends.find((x) => x.id === one.id)!
  assert.equal(b.token, 'B')
  assert.equal(b.name, 'sliger-ubuntu') // the owner's name for it survives
  const noServe = (l: typeof base, id_: string) => l.find((x) => x.id === id_)!.noServe
  const unticked = upsertRemote(again.backends, { url: 'http://100.99.2.50:4000', token: 'B', name: 'x', noServe: true }, 21, id).backends // a join link with the box left empty
  assert.equal(noServe(upsertRemote(unticked, { url: 'http://100.99.2.50:4000', token: 'B2', name: 'x' }, 22, id).backends, one.id), true) // a fresh token says nothing about it
  assert.equal(noServe(upsertRemote(unticked, { url: 'http://100.99.2.50:4000', token: 'B3', name: 'x', noServe: false }, 23, id).backends, one.id), undefined) // paired by code later, both ways: served again
  const two = upsertRemote(again.backends, { url: 'https://box.example.com', token: 'C', name: 'box' }, 30, id)
  assert.equal(two.backends.length, 3)
})

test('rename trims and rejects empty or unknown', () => {
  const l = [readBackends({}, L).backends[0]!, remote({ id: 'a' })]
  assert.equal(renameBackend(l, 'a', '  Linux box ')!.find((b) => b.id === 'a')!.name, 'Linux box')
  assert.equal(renameBackend(l, 'a', '  '), null)
  assert.equal(renameBackend(l, 'zzz', 'x'), null)
})

test('removing the active backend switches to local; local cannot be removed; removing another keeps the active one', () => {
  const l = [readBackends({}, L).backends[0]!, remote({ id: 'a' }), remote({ id: 'bb' })]
  const r = removeBackend(l, 'a', 'a')!
  assert.deepEqual(r.backends.map((b) => b.id), [LOCAL_ID, 'bb'])
  assert.equal(r.activeId, LOCAL_ID)
  assert.equal(removeBackend(l, 'a', 'bb')!.activeId, 'a')
  assert.equal(removeBackend(l, 'a', LOCAL_ID), null)
  assert.equal(removeBackend(l, 'a', 'nope'), null)
})

test('the renderer view never carries a token, secrets or the old key', () => {
  const l = [readBackends({}, L).backends[0]!, remote({ id: 'a', token: 'SUPER-SECRET', secrets: true, grant: 'owner' })]
  const views = toViews(l, 'a', LOCAL_ID)
  const json = JSON.stringify(views)
  assert.ok(!json.includes('SUPER-SECRET'))
  assert.ok(!/token|secrets/i.test(json))
  assert.deepEqual(views.map((v) => [v.id, v.active, v.running, v.removable]), [[LOCAL_ID, false, true, false], ['a', true, false, true]])
})

test('fallback: other remotes only, online first, then most recently used; local is a separate button', () => {
  const l = [readBackends({}, L).backends[0]!, remote({ id: 'home', lastUsedAt: 50 }), remote({ id: 'old', lastUsedAt: 1 }), remote({ id: 'recent', lastUsedAt: 40 }), remote({ id: 'up', lastUsedAt: 2 })]
  const order = fallbackChoices(l, 'home', { old: false, recent: false, up: true }).map((b) => b.id)
  assert.deepEqual(order, ['up', 'recent', 'old'])
})

test('instance name: read from /health when the server says it, else the URL host (TODO hook until the server exposes it)', () => {
  assert.equal(instanceNameOf({ ok: true, instanceName: ' sliger-ubuntu ' }), 'sliger-ubuntu')
  assert.equal(instanceNameOf({ ok: true }), undefined)
  assert.equal(nameForUrl('http://100.99.2.50:4000', { ok: true }), '100.99.2.50:4000')
  assert.equal(nameForUrl('http://100.99.2.50:4000', { name: 'sliger' }), 'sliger')
})

// The settings file: migration is written back atomically, the old key stays mirrored, and a token never leaves through the view.
test('local-settings: migrate on first read, write back, mirror remoteServer to the active backend', async () => {
  const root = mkdtempSync(join(tmpdir(), 'backends-'))
  process.env.TABS_DATA_ROOT = root
  const file = join(root, 'settings.json')
  writeFileSync(file, JSON.stringify({ devMode: true, remoteServer: { url: 'http://100.99.2.50:4000', token: 'T1' } }))
  const ls = await import('./local-settings')
  const first = ls.getBackendState()
  assert.equal(first.backends.length, 2)
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(stored.devMode, true)
  assert.equal(stored.backends.length, 2)
  assert.equal(stored.activeBackendId, first.activeId)
  assert.deepEqual(ls.getRemoteServer(), { url: 'http://100.99.2.50:4000', token: 'T1' })

  const added = ls.addBackend({ url: 'https://two.example.com', token: 'T2', name: 'two' })
  assert.equal(ls.getBackendState().backends.length, 3)
  assert.equal(ls.getBackendState().activeId, first.activeId) // pairing alone never switches
  assert.equal(ls.addBackend({ url: 'https://two.example.com', token: 'T3', name: 'two' }), added)
  assert.equal(ls.getBackendState().backends.find((b) => b.id === added)!.token, 'T3')

  assert.ok(ls.setActiveBackend(LOCAL_ID))
  assert.equal(ls.getRemoteServer(), null)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).remoteServer, null) // an older build follows local too

  assert.ok(ls.setActiveBackend(added))
  assert.ok(ls.removeBackend(added))
  assert.equal(ls.getBackendState().activeId, LOCAL_ID)
  ls.addRemovedComputer(['m-b', '100.99.2.60'])
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).removedComputers, [['two.example.com'], ['m-b', '100.99.2.60']]) // both survive a restart
  ls.removeBackend(ls.addBackend({ url: 'http://100.99.2.60:4000', token: 'T4', name: 'three' })) // paired by hand and removed again
  assert.deepEqual(ls.getRemovedComputers(), [['two.example.com'], ['100.99.2.60']])
  assert.equal(ls.removeBackend(LOCAL_ID), false)
  assert.equal(ls.renameBackend(LOCAL_ID, 'Desk'), true)
  assert.equal(ls.getBackendState().backends[0]!.name, 'Desk')
})

test('no IPC handler hands a token to the renderer: the list is toViews, getRemoteServer returns only the url, and the old set/test handlers are gone', () => {
  const ipc = readFileSync(join(import.meta.dirname, 'ipc.ts'), 'utf8')
  const line = (ch: string) => ipc.split('\n').find((l) => l.includes(`'${ch}'`)) ?? ''
  const code = (l: string) => l.replace(/\/\/.*$/, '')
  assert.match(line('desktop:listBackends'), /toViews/)
  assert.match(line('desktop:getRemoteServer'), /url: r\.url/)
  assert.doesNotMatch(code(line('desktop:getRemoteServer')), /token/)
  assert.doesNotMatch(ipc, /desktop:setRemoteServer|desktop:testRemoteServer/)
})

test('Serving, the palette entry are everyday surfaces: none is gated on Dev mode', async () => {
  const { settingsEntry } = await import('@tabs/protocol')
  const e = settingsEntry('health.server')!
  assert.equal(e.tier, 'everyday')
  assert.equal(e.section, 'backends') // a page the nav shows with Dev mode off
  const r = join(import.meta.dirname, '../renderer/src')
  for (const f of ['lib/backends.ts', 'lib/palette.ts']) assert.doesNotMatch(readFileSync(join(r, f), 'utf8'), /devMode|useDevMode/, f)
  assert.match(readFileSync(join(r, 'lib/useCommands.ts'), 'utf8'), /window\.desktop\.listBackends\) add\(SWITCH_BACKEND/) // gated on the API, not on Dev mode
})

test('an address taken off the list is remembered (a session may be filed under it) but not shown, and survives a read', () => {
  const l = [readBackends({}, L).backends[0]!, remote({ id: 'a', url: 'http://100.99.2.50:4000', routes: ['https://a.tail1.ts.net'] })]
  const next = readBackends({ backends: setRoutes(l, 'a', ['https://a.tail1.ts.net'])! }, L).backends
  const a = next.find((b) => b.id === 'a')!
  assert.deepEqual([a.url, a.routes, a.was], ['https://a.tail1.ts.net', undefined, ['http://100.99.2.50:4000']])
  assert.deepEqual(otherAddresses(a, next), { was: ['http://100.99.2.50:4000'] }, 'apart from the ones to connect to')
  assert.ok(!JSON.stringify(toViews(next, 'a', 'a')).includes('100.99.2.50'))
  assert.equal(setRoutes(next, 'a', ['https://a.tail1.ts.net', 'http://100.99.2.50:4000'])!.find((b) => b.id === 'a')!.was, undefined, 'put back')
  assert.deepEqual(otherAddresses(a, [...next, remote({ id: 'b', url: 'http://100.99.2.50:4000/', token: 'U' })]), {}, 'another server has that number now')
})

test('the same computer at a new address updates its entry and keeps the owner\'s no; a proven extra address is added', () => {
  const l = [readBackends({}, L).backends[0]!, remote({ id: 'a', url: 'https://a.tail1.ts.net', noServe: true, machineId: 'm-a' })]
  const moved = upsertRemote(l, { url: 'http://100.64.0.9:4000', token: 'T2', name: 'a', machineId: 'm-a' }, 5, id)
  assert.equal(moved.id, 'a')
  const a = moved.backends.find((b) => b.id === 'a')!
  assert.deepEqual([moved.backends.length, a.url, a.token, a.routes, a.noServe], [2, 'http://100.64.0.9:4000', 'T2', ['https://a.tail1.ts.net'], true])
  assert.equal(upsertRemote(l, { url: 'http://100.64.0.9:4000', token: 'T2', name: 'c', machineId: 'm-c' }, 5, id).backends.length, 3)
  const T = l[1]!.token, also = upsertRemote(l, { url: 'http://100.64.0.9:4000', token: T, name: 'a' }, 5, id)
  const b = also.backends.find((x) => x.id === 'a')!
  assert.deepEqual([also.backends.length, b.url, b.routes], [2, 'https://a.tail1.ts.net', ['http://100.64.0.9:4000']], 'the same pairing: the address the token was given at stays first')
  assert.equal(upsertRemote(l, { url: 'https://a.tail1.ts.net/', token: T, name: 'a' }, 5, id).backends.find((x) => x.id === 'a')!.routes, undefined)
})

test('one whose access was ended here runs nothing here either; a link for part of this server says nothing about it, nor one computer about another', () => {
  const x = remote({ id: 'x', url: 'http://100.64.0.6:4000', machineId: 'm-x' }), y = remote({ id: 'y', url: 'http://100.64.0.7:4000', machineId: 'm-y' })
  const after = (l: Entry[], revoked: string[][], inside: string[][] = []) => (afterRevoked(l, { revoked, inside }) ?? []).map((b) => [b.id, b.noServe, b.ended])
  const lost = [['x', true, true], ['y', undefined, undefined]]
  assert.deepEqual(after([x, y], [['m-x', '100.64.0.6']]), lost)
  assert.deepEqual(after([x, y], [['made-up', 'n-x', '100.64.0.6', 'x.t1.ts.net']]), lost) // it came in by itself under another id
  assert.deepEqual(after([x, y], [['m-x', '100.64.0.6']], [['link', '100.64.0.6']]), lost) // what is left is a link only
  assert.deepEqual(after([{ ...x, machineId: undefined }, y], [['m-x', '100.64.0.6']]), lost) // from before the list said which computer it is
  assert.deepEqual(after([x, y], [['link', '100.64.0.6']]), []) // Unlink ends these, and they come back
  assert.deepEqual(after([x, y], [['made-up', 'n-x', '100.64.0.6']], [['m-x', '100.64.0.6']]), []) // still in
  assert.deepEqual(after([x, y], [['m-z', '100.64.0.8']]), [])
  assert.deepEqual(after([{ ...x, noServe: true }], [['m-x']]), []) // the owner's own no stays that
  const twin = { ...y, machineId: 'm-x' }
  assert.deepEqual(after([x, twin], [['m-x', '100.64.0.6']]), [['x', true, true], ['y', undefined, undefined]]) // a copied data folder: the address tells which
  assert.equal(endedHere(x, [x, y], { revoked: [['m-x']], revokedAt: [7], inside: [] }), 7)
})

test('a yes by hand holds while the server here still has the old Revoke, and no longer than that', () => {
  const x = remote({ id: 'x', url: 'http://100.64.0.6:4000', machineId: 'm-x', noServe: true, ended: true }), out = { revoked: [['m-x']], inside: [] as string[][] }
  const [yes] = upsertRemote([x], { url: x.url, token: x.token, name: 'x', noServe: false }, 100).backends
  assert.deepEqual([yes!.noServe, yes!.ended, yes!.letIn], [undefined, undefined, 100])
  assert.equal(afterRevoked([yes!], out), null)
  assert.equal(afterRevoked([yes!], { ...out, revokedAt: [99] }), null)
  assert.deepEqual(afterRevoked([yes!], { ...out, revokedAt: [101] })!.map((b) => [b.noServe, b.ended, b.letIn]), [[true, true, undefined]]) // a Revoke since that yes, also when nobody saw that computer in between
  const [now] = afterRevoked([yes!], { revoked: [], inside: [['m-x']] })!
  assert.equal(now!.letIn, undefined)
  assert.equal(afterRevoked([now!], out)![0]!.noServe, true)
  const [same] = upsertRemote([x], { url: x.url, token: 'T2', name: 'x' }).backends, [no] = upsertRemote([yes!], { url: x.url, token: 'T2', name: 'x', noServe: true }).backends
  assert.deepEqual([same!.noServe, same!.ended], [true, true]) // nobody asked the owner
  assert.deepEqual([no!.noServe, no!.ended, no!.letIn], [true, undefined, undefined])
  const kept = readBackends({ backends: [L, { ...x, oneWay: true }, { ...remote({ id: 'zz' }), letIn: 100 }] as never }, L).backends
  assert.deepEqual(kept.slice(1).map((b) => [b.ended, b.oneWay, b.letIn]), [[true, true, undefined], [undefined, undefined, 100]])
})

test('an entry from before a yes was kept goes by when it was paired; one added with nobody asked by no time at all', () => {
  const x = remote({ id: 'x', url: 'http://100.64.0.6:4000', machineId: 'm-x', pairedAt: 100 }), at = (when: number, b = x) => afterRevoked([b], { ended: [{ names: ['m-x'], at: when }], revoked: [], inside: [] })
  assert.equal(at(99), null)
  assert.deepEqual(at(101)!.map((b) => [b.noServe, b.ended]), [[true, true]])
  const { backends: [auto] } = upsertRemote([], { url: x.url, token: 'T', name: 'x', machineId: 'm-x' }, 100) // it was redeemed while the owner pressed Revoke
  assert.equal(at(99, auto)![0]!.noServe, true)
  assert.equal(afterRevoked([auto!], { ended: [], revoked: [], inside: [] }), null)
  assert.equal(upsertRemote([{ ...x, noServe: true }], { url: x.url, token: 'T', name: 'x' }).backends[0]!.letIn, undefined)
})

test('the sign-ins of one computer: by its id, its addresses, and all that Tailscale names alike; a claimed id is no address', () => {
  const inside = [['m-x', '100.64.0.6'], ['second', 'n-x', '100.64.0.6', 'x.t1.ts.net'], ['link', 'x.t1.ts.net'], ['m-y', 'n-y', '100.64.0.7']]
  assert.deepEqual(signInsOf({ url: 'http://100.64.0.6:4000', machineId: 'm-x' }, inside), ['m-x', 'second', 'link'])
  assert.deepEqual(signInsWith('link', inside), ['second', 'link'])
  assert.deepEqual(signInsWith('m-x', inside), ['m-x', 'second'])
  assert.deepEqual(signInsOf({ url: 'http://100.64.0.9:4000', machineId: '100.64.0.7' }, inside), [])
  const moved = [['m-x', 'n1CNTRL', '100.64.0.6', 'x.t1.ts.net'], ['m-y', 'n2CNTRL', '100.64.0.6', 'y.t1.ts.net']] // y has the address x had
  assert.deepEqual([signInsWith('m-x', moved), signInsOf({ url: 'https://x.t1.ts.net', routes: ['http://100.64.0.6:4000'] }, moved)], [['m-x'], ['m-x']])
})

test('pairing again at another address of a server in the list does not list it twice: the pairing (token) is what it is known by', () => {
  const A = 'http://100.64.0.9:4000', NAME = 'https://a.tail1.ts.net', l = [readBackends({}, L).backends[0]!, remote({ id: 'a', url: NAME, routes: [A], token: 'T' })]
  const again = upsertRemote(l, { url: A, token: 'T', name: 'x', noServe: false }, 5, id)
  assert.deepEqual([again.id, again.backends.length, again.backends[1]!.url, again.backends[1]!.routes], ['a', 2, NAME, [A]])
})

test('servable: one entry per pairing, at the addresses of both when an older version listed it twice; a no at either holds', () => {
  const A = 'http://100.64.0.9:4000', NAME = 'https://a.tail1.ts.net', local = readBackends({}, L).backends[0]!
  const one = remote({ id: 'a', url: NAME, token: 'T' }), two = remote({ id: 'b', url: A, token: 'T' }), other = remote({ id: 'c', url: 'https://c.tail1.ts.net', token: 'U' })
  assert.deepEqual(servable([local, one, two, other]).map((b) => [b.id, b.routes]), [[LOCAL_ID, undefined], ['a', [A]], ['c', undefined]])
  assert.deepEqual(otherAddresses(servable([one, two])[0]!, [one, two]), { also: [A] })
  assert.deepEqual(servable([local, one, { ...two, noServe: true }, other]).map((b) => b.id), [LOCAL_ID, 'c'])
})

test('refusedBefore: a computer the owner said no to is known by its id or address; one that never said its id may be it', () => {
  const offer = { url: 'http://100.64.0.9:4000', machineId: 'm-a' }
  const list = (o: Partial<Backend>) => [remote({ id: 'x', url: 'https://a.tail1.ts.net', noServe: true, ...o })]
  assert.equal(refusedBefore(list({ machineId: 'm-a' }), offer), 'no')
  assert.equal(refusedBefore(list({ url: 'http://100.64.0.9:4000/' }), offer), 'no')
  assert.equal(refusedBefore(list({}), offer), 'unsure')
  assert.equal(refusedBefore(list({ machineId: 'm-other' }), offer), undefined)
  assert.equal(refusedBefore(list({ noServe: undefined }), offer), undefined)
  for (const at of [{ routes: ['http://100.64.0.9:4000/'] }, { was: ['http://100.64.0.9:4000'] }]) assert.equal(refusedBefore(list({ machineId: 'm-before-it-was-set-up-again', ...at }), offer), 'unsure')
})

test('a computer taken off the list is remembered by every name it had, until it is in the list again', () => {
  const r = (id: string, url: string, more: object = {}) => ({ id, name: id, url, token: id, kind: 'remote' as const, pairedAt: 0, lastUsedAt: 0, ...more })
  const box = r('b', 'https://Box.t1.ts.net', { machineId: 'm-b', routes: ['http://100.64.0.3:4000'] }), mac = r('m', 'http://100.64.0.4:4000')
  assert.deepEqual(namesOf(box), ['m-b', 'box.t1.ts.net', '100.64.0.3'])
  const gone = removedAfter(undefined, [box, mac], [mac])
  assert.deepEqual(gone, [namesOf(box)])
  assert.deepEqual(removedAfter(gone, [mac], [mac]), gone) // any other change keeps it
  assert.deepEqual(removedAfter(gone, [mac], [mac, r('n', 'http://100.64.0.3:4000')]), []) // paired by hand, at one of its addresses
  assert.deepEqual(removedAfter(gone, [mac], [mac, r('n', 'https://new.example', { machineId: 'm-b' })]), [])
  assert.deepEqual(removedAfter([], [box, r('b2', 'http://100.64.0.3:4000')], [r('b2', 'http://100.64.0.3:4000')]), []) // listed twice: it is still here
  assert.deepEqual(removedAfter(['junk', [1], [], ['ok']], [], []), [['ok']])
})

test('two computers with one machine id (a copied data folder): each has its entry, and taking one off keeps that one out by its addresses', () => {
  const r = (id: string, url: string, more: object = {}) => ({ id, name: id, url, token: id, kind: 'remote' as const, pairedAt: 0, lastUsedAt: 0, machineId: 'm-1', ...more })
  const one = r('one', 'http://100.64.0.3:4000'), at = { url: 'http://100.64.0.4:4000', token: 'T2', name: 'two', machineId: 'm-1' }
  const { backends, id: added } = upsertRemote([one], { ...at, apart: true }, 5, () => 'two')
  assert.deepEqual([added, backends[0], backends[1]!.url, backends[1]!.token], ['two', one, at.url, 'T2'])
  assert.equal(upsertRemote(backends, { ...at, token: 'T3', apart: true }, 6, () => 'three').id, 'two') // its own entry, by address
  assert.ok(sharesId(one, backends))
  assert.ok(!sharesId(one, [one, r('again', 'https://one.example', { token: 'one' })])) // one server, listed twice
  assert.deepEqual(removedAfter([], backends, [one]), [['100.64.0.4']])
  assert.deepEqual(removedAfter([], [one, r('again', 'https://one.example', { token: 'one' })], [one]), [])
})

test('what the server here keeps out: the removed and the refused, and what only it still knows, until that one is in the list again', () => {
  const local = readBackends({}, L).backends[0]!, no = remote({ id: 'a', url: 'https://a.tail1.ts.net', noServe: true, machineId: 'm-a' }), none = { removed: [], refused: [], unsure: false }
  assert.deepEqual(keepOut([local, no], [['m-x']], none), { removed: [['m-x']], refused: [['m-a', 'a.tail1.ts.net']], unsure: false })
  assert.equal(keepOut([local, { ...no, machineId: undefined }], [], none).unsure, true)
  const there = { removed: [['m-x']], refused: [['m-a', 'a.tail1.ts.net']], unsure: true }
  assert.deepEqual(keepOut([local], [], there), { removed: [['m-x'], ['m-a', 'a.tail1.ts.net']], refused: [], unsure: false }) // the list here started over
  assert.deepEqual(keepOut([local, { ...no, noServe: undefined }, remote({ id: 'x', url: 'https://x.tail1.ts.net', machineId: 'm-x' })], [], there), none)
})

test('pairing by itself with one that is in the list keeps its entry, whatever address and id it has now', () => {
  const l = [readBackends({}, L).backends[0]!, remote({ id: 'a', url: 'https://a.tail1.ts.net' })]
  const r = upsertRemote(l, { id: 'a', url: 'http://100.64.0.9:4000', token: 'T2', name: 'x', machineId: 'm-new' }, 5, id)
  assert.deepEqual([r.id, r.backends.length, r.backends[1]!.token], ['a', 2, 'T2'])
})
