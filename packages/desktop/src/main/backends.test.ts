import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Backend } from '@boathouse/protocol'
import { fallbackChoices, instanceNameOf, LOCAL_ID, nameForUrl, readBackends, removeBackend, renameBackend, toViews, upsertRemote } from './backends'

const L = { url: 'http://localhost:4000', name: 'Mac (local)' }
let n = 0
const id = () => `id${++n}`
const remote = (o: Partial<Backend> & { id: string }): Backend => ({ name: o.id, url: `http://100.99.2.${o.id.length}:4000`, token: `tok-${o.id}`, kind: 'remote', pairedAt: 1, lastUsedAt: 1, ...o })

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
  process.env.BOATHOUSE_DATA_ROOT = root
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
  const { settingsEntry } = await import('@boathouse/protocol')
  const e = settingsEntry('health.server')!
  assert.equal(e.tier, 'everyday')
  assert.equal(e.section, 'backends') // a page the nav shows with Dev mode off
  const r = join(import.meta.dirname, '../renderer/src')
  for (const f of ['lib/backends.ts', 'lib/palette.ts']) assert.doesNotMatch(readFileSync(join(r, f), 'utf8'), /devMode|useDevMode/, f)
  assert.match(readFileSync(join(r, 'lib/useCommands.ts'), 'utf8'), /window\.desktop\.listBackends\) add\(SWITCH_BACKEND/) // gated on the API, not on Dev mode
})
