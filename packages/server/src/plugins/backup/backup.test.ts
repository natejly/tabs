import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { disk } from '../../uploads/blobs.js'
import { GB } from '../../uploads/limits.js'
import { keychain, sealedKeys, seal, unseal, type KeyStore } from './crypto.js'
import { openRepo, prune, quarantine, REPO_DIR, readSnapshot, restore, SECRETS_ENTRY, snapshots } from './engine.js'
import { deps, snapshotNeeds, sweepStaleTmp, tick } from './index.js'
import type { PluginManifest } from '../types.js'

disk.free = () => Infinity // a nearly-full dev machine must not skip the scheduler tests
const MARKER = 'PLAINTEXT-MARKER-Zq81'
const auth = { authorization: 'Bearer tok', 'content-type': 'application/json' }

function setup() {
  const m = makeCtx(new FakeClaude([]))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-test-'))
  const home = path.join(tmp, 'home')
  const volumes = path.join(tmp, 'Volumes')
  fs.mkdirSync(path.join(volumes, 'Ext'), { recursive: true })
  fs.symlinkSync('/', path.join(volumes, 'Boot')) // like "Macintosh HD"
  fs.mkdirSync(path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'), { recursive: true })
  const map = new Map<string, Buffer>()
  const keys: KeyStore = { get: async (a) => map.get(a), set: async (a, k) => void map.set(a, k) }
  Object.assign(deps, { keys, home, volumes, platform: 'darwin' }) // the Mac's rules wherever the tests run; linuxSetup() changes it
  const root = m.root
  fs.mkdirSync(path.join(root, 'files'), { recursive: true })
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(root, 'files', `f${i}.txt`), `file ${i} ${MARKER}`)
  fs.mkdirSync(path.join(root, 'logs'))
  fs.writeFileSync(path.join(root, 'logs', 'x.log'), 'log')
  fs.writeFileSync(path.join(root, 'secrets.key'), 'k'.repeat(32))
  const app = createApp(m.ctx, 'tok')
  const call = async (method: string, p: string, body?: object) => {
    const r = await app.request(`/api/apps/backup${p}`, { method, headers: auth, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any }
  }
  const repoId = () => (m.ctx.store('backup_config').get('main') as { repoId?: string } | undefined)?.repoId ?? 'unset'
  const localDir = () => path.join(home, 'Library', 'Application Support', 'Boathouse Backups', REPO_DIR, repoId())
  const objects = (dir = localDir()) => { const o = path.join(dir, 'objects'); return fs.existsSync(o) ? fs.readdirSync(o).flatMap((h) => fs.readdirSync(path.join(o, h)).map((f) => path.join(o, h, f))) : [] }
  const enable = (extra: object = {}) => call('PUT', '', { enabled: true, mode: 'keychain', intervalHours: 24, keep: 14, targets: {}, ...extra })
  return { ...m, tmp, home, volumes, map, call, objects, enable, get local() { return localDir() }, get mid() { return repoId() }, cleanup: () => (m.cleanup(), fs.rmSync(tmp, { recursive: true, force: true })) }
}
const sleep = (ms = 5) => new Promise((r) => setTimeout(r, ms))

test('round trip: back up, restore, bytes match and the DB opens', async () => {
  const s = setup()
  try {
    assert.equal((await s.call('GET', '')).json.config.enabled, false)
    assert.equal((await s.enable()).status, 200)
    const run = await s.call('POST', '/run', {})
    assert.equal(run.json.lastRuns.local.status, 'ok', JSON.stringify(run.json))
    const snaps = (await s.call('GET', '/snapshots?target=local')).json
    assert.equal(snaps.length, 1)
    const dest = path.join(s.tmp, 'restored')
    const r = await s.call('POST', '/restore', { target: 'local', snapshot: snaps[0].id, dest })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    for (let i = 0; i < 5; i++) assert.equal(fs.readFileSync(path.join(dest, 'files', `f${i}.txt`), 'utf8'), `file ${i} ${MARKER}`)
    assert.equal(fs.readFileSync(path.join(dest, 'secrets.key'), 'utf8'), 'k'.repeat(32))
    assert.ok(!fs.existsSync(path.join(dest, 'logs')))
    assert.ok(!fs.readdirSync(dest).some((f) => f.startsWith('backup-tmp') || f.endsWith('-wal')))
    const db = new Database(path.join(dest, 'server.db'), { readonly: true })
    assert.ok((db.prepare('SELECT count(*) n FROM agents').get() as { n: number }).n >= 1)
    db.close()
  } finally { s.cleanup() }
})

test('dedupe: a second run with one changed file adds only that file (plus the DB)', async () => {
  const s = setup()
  try {
    await s.enable()
    await s.call('POST', '/run', {})
    const before = new Set(s.objects())
    fs.writeFileSync(path.join(s.root, 'files', 'f0.txt'), 'changed ' + MARKER)
    await sleep()
    const run = await s.call('POST', '/run', {})
    const added = s.objects().filter((o) => !before.has(o))
    assert.ok(added.length >= 1 && added.length <= 3, `added ${added.length}`) // f0, plus the DB and audit.jsonl which the first run itself changed
    assert.equal(run.json.lastRuns.local.newObjects, added.length)
  } finally { s.cleanup() }
})

test('retention keeps the newest N and garbage-collects unreferenced objects', async () => {
  const s = setup()
  try {
    await s.enable({ keep: 2 })
    for (let i = 0; i < 4; i++) {
      fs.writeFileSync(path.join(s.root, 'files', 'f1.txt'), `version ${i}`)
      await s.call('POST', '/run', {})
      await sleep()
    }
    const ids = snapshots(s.local)
    assert.equal(ids.length, 2)
    const key = s.map.get(s.mid)!
    const live = new Set(ids.flatMap((id) => readSnapshot(s.local, key, id).map((e) => e.object)))
    const onDisk = s.objects().map((f) => path.basename(f, '.bin'))
    assert.deepEqual(new Set(onDisk), live)
    assert.equal(onDisk.length, live.size)
  } finally { s.cleanup() }
})

test('nothing in the repo is plaintext: no marker, no key', async () => {
  const s = setup()
  try {
    await s.enable()
    await s.call('POST', '/run', {})
    const key = s.map.get(s.mid)!
    const all: string[] = []
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : all.push(path.join(d, e.name))))
    walk(s.local)
    assert.ok(all.length > 5)
    for (const f of all) {
      const b = fs.readFileSync(f)
      assert.equal(fs.statSync(f).mode & 0o077, 0, f) // never group/world readable
      assert.ok(!b.includes(MARKER), f)
      assert.ok(!b.includes(key) && !b.includes(key.toString('hex')), f)
    }
    assert.ok(!fs.readFileSync(path.join(s.local, 'repo.json'), 'utf8').includes(key.toString('hex')))
  } finally { s.cleanup() }
})

test('passphrase mode: wrong passphrase gives a clear error; the right one restores on a "new Mac"', async () => {
  const s = setup()
  try {
    assert.equal((await s.enable({ mode: 'passphrase' })).status, 400) // needs a passphrase
    assert.equal((await s.enable({ mode: 'passphrase', passphrase: 'correct horse battery' })).status, 200)
    assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'ok')
    s.map.clear() // a new Mac: no cached key
    const id = (await s.call('GET', '/snapshots?target=local')).json[0].id
    const bad = await s.call('POST', '/restore', { target: 'local', snapshot: id, dest: path.join(s.tmp, 'r1'), passphrase: 'wrong horse battery' })
    assert.equal(bad.status, 400)
    assert.match(bad.json.error ?? JSON.stringify(bad.json), /Wrong passphrase/)
    assert.ok(!fs.existsSync(path.join(s.tmp, 'r1', 'server.db')))
    const none = await s.call('POST', '/restore', { target: 'local', snapshot: id, dest: path.join(s.tmp, 'r1') })
    assert.equal(none.status, 400)
    const ok = await s.call('POST', '/restore', { target: 'local', snapshot: id, dest: path.join(s.tmp, 'r1'), passphrase: 'correct horse battery' })
    assert.equal(ok.status, 200, JSON.stringify(ok.json))
    assert.ok(fs.existsSync(path.join(s.tmp, 'r1', 'server.db')))
    // The passphrase is never stored: not in config rows, audit, or the repo.
    const dump = JSON.stringify(s.ctx.db.prepare('SELECT data FROM backup_config').all()) + JSON.stringify(s.ctx.db.prepare('SELECT data FROM audit').all())
    assert.ok(!dump.includes('correct horse battery'))
  } finally { s.cleanup() }
})

test('a tampered object makes verify fail and names the path', async () => {
  const s = setup()
  try {
    await s.enable()
    await s.call('POST', '/run', {})
    assert.equal((await s.call('POST', '/verify', {})).json.ok, true)
    const key = s.map.get(s.mid)!
    const e = readSnapshot(s.local, key, snapshots(s.local)[0]!).find((x) => x.path === 'files/f2.txt')!
    const f = path.join(s.local, 'objects', e.object.slice(0, 2), `${e.object}.bin`)
    const b = fs.readFileSync(f)
    b[b.length - 1] ^= 1
    fs.writeFileSync(f, b)
    const v = await s.call('POST', '/verify', {})
    assert.equal(v.json.ok, false)
    assert.deepEqual(v.json.errors.map((x: { path: string }) => x.path), ['files/f2.txt'])
    assert.match(v.json.message, /files\/f2\.txt/)
  } finally { s.cleanup() }
})

test('restore refuses a non-empty destination, the live data root and ../ paths', async () => {
  const s = setup()
  try {
    await s.enable()
    await s.call('POST', '/run', {})
    const id = snapshots(s.local)[0]!
    const full = path.join(s.tmp, 'full')
    fs.mkdirSync(full)
    fs.writeFileSync(path.join(full, 'keep.txt'), 'x')
    assert.equal((await s.call('POST', '/restore', { target: 'local', snapshot: id, dest: full })).status, 400)
    assert.deepEqual(fs.readdirSync(full), ['keep.txt'])
    assert.equal((await s.call('POST', '/restore', { target: 'local', snapshot: id, dest: path.join(s.root, 'sub') })).status, 400)
    assert.equal((await s.call('POST', '/restore', { target: 'local', snapshot: id, dest: 'relative/dir' })).status, 400)
    assert.equal((await s.call('POST', '/restore', { target: 'local', snapshot: '../x', dest: path.join(s.tmp, 'q') })).status, 400)
    // A hostile manifest: written with the real key, but with a traversal path.
    const key = s.map.get(s.mid)!
    const entries = readSnapshot(s.local, key, id)
    const evil = [{ ...entries[0]!, path: '../escape.txt' }]
    fs.writeFileSync(path.join(s.local, 'snapshots', 'evil.bin'), seal(key, Buffer.from(JSON.stringify(evil))))
    const dest = path.join(s.tmp, 'safe')
    fs.mkdirSync(dest)
    assert.throws(() => restore(s.local, key, 'evil', dest), /outside the restore folder/)
    assert.ok(!fs.existsSync(path.join(s.tmp, 'escape.txt')))
  } finally { s.cleanup() }
})

test('a missing external target is skipped; local still runs; targets must come from the detected lists', async () => {
  const s = setup()
  try {
    const g = (await s.call('GET', '')).json
    assert.deepEqual(g.volumes.map((v: { name: string }) => v.name), ['Ext']) // the boot symlink is excluded
    assert.equal(g.cloudFolders[0].name, 'iCloud Drive')
    assert.equal((await s.enable({ targets: { external: { volume: '/etc' } } })).status, 400)
    assert.equal((await s.enable({ targets: { cloud: { path: '/tmp' } } })).status, 400)
    const ext = path.join(s.volumes, 'Ext')
    const cloud = g.cloudFolders[0].path
    assert.equal((await s.enable({ targets: { external: { volume: ext }, cloud: { path: cloud } } })).status, 200)
    let r = (await s.call('POST', '/run', {})).json.lastRuns
    assert.deepEqual([r.local.status, r.external.status, r.cloud.status], ['ok', 'ok', 'ok'])
    assert.ok(fs.existsSync(path.join(ext, REPO_DIR, s.mid, 'repo.json')))
    fs.rmSync(ext, { recursive: true })
    r = (await s.call('POST', '/run', {})).json.lastRuns
    assert.equal(r.external.status, 'skipped')
    assert.match(r.external.message, /not mounted/)
    assert.equal(r.local.status, 'ok')
    assert.equal(r.cloud.status, 'ok')
  } finally { s.cleanup() }
})

test('off by default: status asks to turn on, runs refuse, and the scheduler does nothing', async () => {
  const s = setup()
  try {
    const apps = await (await createApp(s.ctx, 'tok').request('/api/apps', { headers: auth })).json() as { id: string; state: string; hint?: string }[]
    const row = apps.find((a) => a.id === 'backup')!
    assert.equal(row.state, 'needs_connection')
    assert.equal(row.hint, "Turn on backups on this app's page.")
    assert.equal((await s.call('POST', '/run', {})).status, 400)
    await tick(s.ctx)
    assert.equal(fs.existsSync(path.join(s.home, 'Library', 'Application Support', 'Boathouse Backups')), false)
    await s.enable()
    await tick(s.ctx) // enabled and never run: due
    assert.equal(snapshots(s.local).length, 1)
    await tick(s.ctx) // not due again for a day
    assert.equal(snapshots(s.local).length, 1)
  } finally { s.cleanup() }
})

test('tick skips under 2 GB without touching runs, then runs on the very next tick; manual run is not gated', async () => {
  const s = setup()
  try {
    await s.enable()
    const store = s.ctx.store<{ id: string }>('backup_config')
    const before = JSON.stringify(store.get('runs'))
    disk.free = () => 2 * GB - 1
    await tick(s.ctx); await tick(s.ctx)
    assert.equal(snapshots(s.local).length, 0)
    assert.equal(JSON.stringify(store.get('runs')), before)
    assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'ok') // the owner asked
  } finally { disk.free = () => Infinity; s.cleanup() }
})

test('tick under low disk leaves runs alone and runs as soon as there is room', async () => {
  const s = setup()
  try {
    await s.enable()
    disk.free = () => 1 * GB
    await tick(s.ctx)
    assert.equal(snapshots(s.local).length, 0)
    disk.free = () => 2 * GB
    await tick(s.ctx)
    assert.equal(snapshots(s.local).length, 1)
  } finally { disk.free = () => Infinity; s.cleanup() }
})

test('switching modes keeps old keychain-mode snapshots verifiable (separate keychain accounts)', async () => {
  const s = setup()
  try {
    await s.enable()
    assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'ok')
    const ext = path.join(s.volumes, 'Ext')
    assert.equal((await s.enable({ mode: 'passphrase', passphrase: 'another long phrase', targets: { external: { volume: ext } } })).status, 200)
    const r = (await s.call('POST', '/run', {})).json.lastRuns
    assert.deepEqual([r.local.status, r.external.status], ['ok', 'ok']) // local repo keeps its own (keychain) mode
    assert.ok(s.map.has(s.mid) && s.map.has(`${s.mid}.passphrase`))
    assert.equal((await s.call('POST', '/verify', { target: 'local' })).json.ok, true)
    assert.equal((await s.call('POST', '/verify', { target: 'external' })).json.ok, true)
    assert.equal(JSON.parse(fs.readFileSync(path.join(ext, REPO_DIR, s.mid, 'repo.json'), 'utf8')).mode, 'passphrase')
  } finally { s.cleanup() }
})

test('PUT checks a passphrase against an existing passphrase repo and does not cache a wrong one', async () => {
  const s = setup()
  try {
    await s.enable({ mode: 'passphrase', passphrase: 'the right passphrase' })
    await s.call('POST', '/run', {})
    const good = Buffer.from(s.map.get(`${s.mid}.passphrase`)!)
    const bad = await s.enable({ mode: 'passphrase', passphrase: 'a wrong passphrase' })
    assert.equal(bad.status, 400)
    assert.match(bad.json.error ?? JSON.stringify(bad.json), /Wrong passphrase/)
    assert.deepEqual(s.map.get(`${s.mid}.passphrase`), good)
    assert.equal((await s.enable({ mode: 'passphrase', passphrase: 'the right passphrase' })).status, 200)
  } finally { s.cleanup() }
})

test('a fresh install on a new data root lists and restores the old Mac\'s snapshots with the passphrase', async () => {
  const s = setup()
  const b = makeCtx(new FakeClaude([]))
  try {
    await s.enable({ mode: 'passphrase', passphrase: 'new mac passphrase' })
    assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'ok')
    const oldRepo = s.mid
    s.map.clear() // empty key store
    const app = createApp(b.ctx, 'tok')
    const call2 = async (method: string, p: string, body?: object) => {
      const r = await app.request(`/api/apps/backup${p}`, { method, headers: auth, ...(body ? { body: JSON.stringify(body) } : {}) })
      return { status: r.status, json: (await r.json().catch(() => ({}))) as any }
    }
    const list = (await call2('GET', '/snapshots?target=local')).json
    assert.equal(list.length, 1)
    assert.equal(list[0].repo, oldRepo)
    assert.equal(list[0].current, false)
    const dest = path.join(s.tmp, 'on-b')
    const req = { target: 'local', snapshot: list[0].id, repo: oldRepo, dest }
    assert.equal((await call2('POST', '/restore', req)).status, 400) // no passphrase
    assert.equal((await call2('POST', '/restore', { ...req, passphrase: 'nope nope nope' })).status, 400)
    assert.equal((await call2('POST', '/restore', { ...req, repo: '../x', passphrase: 'new mac passphrase' })).status, 400)
    assert.equal((await call2('POST', '/restore', { ...req, repo: 'nosuchrepo', passphrase: 'new mac passphrase' })).status, 400)
    const ok = await call2('POST', '/restore', { ...req, passphrase: 'new mac passphrase' })
    assert.equal(ok.status, 200, JSON.stringify(ok.json))
    assert.equal(fs.readFileSync(path.join(dest, 'files', 'f0.txt'), 'utf8'), `file 0 ${MARKER}`)
    assert.equal(s.map.size, 0) // the foreign repo's derived key was not cached
    assert.equal((await call2('POST', '/verify', { target: 'local', repo: oldRepo, passphrase: 'new mac passphrase' })).json.ok, true)
  } finally { b.cleanup(); s.cleanup() }
})

test('a failure before the run starts (data folder not writable) does not leave the backup stuck as "already running"', async () => {
  const s = setup()
  try {
    await s.enable()
    fs.chmodSync(s.root, 0o500)
    assert.notEqual((await s.call('POST', '/run', {})).status, 200)
    fs.chmodSync(s.root, 0o700)
    const again = await s.call('POST', '/run', {})
    assert.equal(again.status, 200, JSON.stringify(again.json))
  } finally { fs.chmodSync(s.root, 0o700); s.cleanup() }
})

test('a keychain read failure never mints or overwrites a key; only "not found" (exit 44) means no key', async () => {
  // 1. the real keychain.get, against a fake `security` binary
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-security-'))
  const oldPath = process.env.PATH
  const fake = (body: string) => fs.writeFileSync(path.join(bin, 'security'), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  process.env.PATH = `${bin}:${oldPath}`
  try {
    fake('exit 44')
    assert.equal(await keychain.get('acct'), undefined)
    fake('echo "denied" >&2; exit 51')
    await assert.rejects(keychain.get('acct'), /Could not read the backup key/)
    fake('echo not-a-key')
    await assert.rejects(keychain.get('acct'), /Could not read the backup key/)
    fake(`echo ${'ab'.repeat(32)}`)
    assert.equal((await keychain.get('acct'))?.length, 32)
  } finally { process.env.PATH = oldPath; fs.rmSync(bin, { recursive: true, force: true }) }

  // 2. a failing key store: a new target fails and set is never called, so the existing key stays
  const s = setup()
  try {
    await s.enable()
    await s.call('POST', '/run', {})
    const good = Buffer.from(s.map.get(s.mid)!)
    let sets = 0
    deps.keys = { get: async () => { throw new Error('Could not read the backup key from the keychain') }, set: async () => { sets++ } }
    await assert.rejects(openRepo(path.join(s.tmp, 'fresh-repo'), { create: true, mode: 'keychain', keys: deps.keys, account: s.mid }), /Could not read/)
    assert.equal(fs.existsSync(path.join(s.tmp, 'fresh-repo', 'repo.json')), false)
    assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'error')
    assert.notEqual((await s.enable()).status, 200)
    assert.equal(sets, 0)
    assert.deepEqual(s.map.get(s.mid), good)
  } finally { s.cleanup() }
})

test('H13: models, speech weights, partial downloads, stale temp folders and job logs are not backed up; unchanged files are not read again', async () => {
  const s = setup()
  try {
    for (const [p, c] of [['whisper/m.bin', 'w'], ['models/x.gguf', 'm'], ['files/dl.bin.part', 'p'], ['backup-tmp-old/z', 'z'], ['jobs/a.log', 'l'], ['jobs/keep.txt', 'k']] as const) {
      fs.mkdirSync(path.dirname(path.join(s.root, p)), { recursive: true })
      fs.writeFileSync(path.join(s.root, p), c)
    }
    await s.enable()
    await s.call('POST', '/run', {})
    const key = s.map.get(s.mid)!
    const paths = readSnapshot(s.local, key, snapshots(s.local)[0]!).map((e) => e.path)
    assert.ok(paths.includes('jobs/keep.txt') && paths.includes('files/f0.txt'))
    for (const gone of ['whisper/m.bin', 'models/x.gguf', 'files/dl.bin.part', 'backup-tmp-old/z', 'jobs/a.log']) assert.ok(!paths.includes(gone), gone)
    // unchanged since the last snapshot (size + mtime): not read again, so even an unreadable file still backs up
    const f = path.join(s.root, 'files', 'f3.txt')
    fs.chmodSync(f, 0)
    try {
      await sleep(10)
      assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'ok')
    } finally { fs.chmodSync(f, 0o644) }
  } finally { s.cleanup() }
})

test('H14: a truncated object is written again, a damaged one is caught by the daily full verify and repaired by the next run', async () => {
  const s = setup()
  try {
    await s.enable()
    await s.call('POST', '/run', {})
    const key = s.map.get(s.mid)!
    const objOf = (p: string) => { const e = readSnapshot(s.local, key, snapshots(s.local)[0]!).find((x) => x.path === p)!; return path.join(s.local, 'objects', e.object.slice(0, 2), `${e.object}.bin`) }
    fs.truncateSync(objOf('files/f1.txt'), 10) // power-cut leftover
    await sleep(10)
    const r2 = await s.call('POST', '/run', {})
    assert.equal(r2.json.lastRuns.local.status, 'ok')
    assert.ok(r2.json.lastRuns.local.newObjects >= 1)
    assert.equal((await s.call('POST', '/verify', {})).json.ok, true)

    const f2 = objOf('files/f2.txt') // same size, one flipped bit: only a full verify can see it
    const b = fs.readFileSync(f2); b[b.length - 1] ^= 1; fs.writeFileSync(f2, b)
    await sleep(10)
    assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'ok')
    const runs = s.ctx.store('backup_config').get('runs') as any
    s.ctx.store('backup_config').put({ ...runs, targets: { local: { ...runs.targets.local, fullAt: 1 } } })
    await sleep(10)
    const bad = await s.call('POST', '/run', {})
    assert.equal(bad.json.lastRuns.local.status, 'error')
    assert.ok(fs.readdirSync(path.join(s.local, 'snapshots')).some((f) => f.endsWith('.bad')))
    await sleep(10)
    assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'ok') // the object is written again
    assert.equal((await s.call('POST', '/verify', {})).json.ok, true)
  } finally { s.cleanup() }
})

test('H14: a quarantined snapshot does not count toward keep, so it cannot push good ones out', async () => {
  const s = setup()
  try {
    await s.enable()
    for (let i = 0; i < 3; i++) { fs.writeFileSync(path.join(s.root, 'files', 'f1.txt'), `v${i}`); await s.call('POST', '/run', {}); await sleep(10) }
    const key = s.map.get(s.mid)!
    const [newest, second, third] = snapshots(s.local)
    quarantine(s.local, newest!, [])
    assert.equal(prune(s.local, key, 2), 0)
    assert.deepEqual(snapshots(s.local), [second, third])
  } finally { s.cleanup() }
})

test('stale backup-tmp-* folders are swept, other folders kept', () => {
  const s = setup()
  try {
    const stale = path.join(s.root, 'backup-tmp-abc'); fs.mkdirSync(stale); fs.writeFileSync(path.join(stale, 'server.db'), 'x')
    sweepStaleTmp(s.root)
    assert.equal(fs.existsSync(stale), false)
    assert.equal(fs.existsSync(path.join(s.root, 'files')), true)
  } finally { s.cleanup() }
})

/** setup() on a pretend Linux box: no keychain, the platform's own key store (sealed credential store). */
function linuxSetup() {
  const s = setup()
  delete deps.keys
  deps.platform = 'linux'
  const local = path.join(s.home, '.local', 'share', 'boathouse-backups', REPO_DIR)
  const done = s.cleanup
  return Object.assign(s, { linuxLocal: local, cleanup: () => { deps.platform = process.platform; done() } }) // assign, not spread: `mid` is a getter
}

test('Linux: passphrase backup runs unattended from the sealed key store, and a new machine restores with only the passphrase', async () => {
  const s = linuxSetup()
  const b = makeCtx(new FakeClaude([]))
  try {
    assert.equal((await s.call('GET', '')).json.config.mode, 'passphrase') // default off macOS
    assert.equal((await s.call('GET', '')).json.keychain, false) // so the app does not offer a keychain there
    assert.equal((await s.enable({ mode: 'keychain' })).status, 400) // a random key kept only on this box would be lost with it
    assert.equal((await s.enable({ mode: 'passphrase' })).status, 400) // needs a passphrase
    assert.equal((await s.enable({ mode: 'passphrase', passphrase: 'a linux box passphrase' })).status, 200)
    assert.equal((await s.call('POST', '/run', { passphrase: 'a linux box passphrase' })).json.lastRuns.local.status, 'ok')
    assert.ok(fs.existsSync(path.join(s.linuxLocal, s.mid, 'repo.json')), 'local target lives under ~/.local/share, not ~/Library')
    // Unattended run (the scheduler passes no passphrase): the cached key opens the repo.
    const again = await s.call('POST', '/run', {})
    assert.equal(again.json.lastRuns.local.status, 'ok', JSON.stringify(again.json))
    // The cache is a sealed credential, never plain: no hex key, no passphrase, in any file under credentials/.
    const cred = path.join(s.root, 'credentials', `backup-key-${s.mid}.passphrase`)
    const raw = fs.readFileSync(cred, 'utf8')
    assert.ok(raw.startsWith('v1:'))
    assert.equal((fs.statSync(cred).mode & 0o777), 0o600)
    assert.ok(!raw.includes('linux box passphrase'))
    const hex = (await sealedKeys(s.root).get(`${s.mid}.passphrase`))!.toString('hex')
    assert.ok(!raw.includes(hex))

    // Another machine: its own data root, secrets.key and (empty) key store. Only the repo folder and the passphrase come across.
    const snap = (await s.call('GET', '/snapshots?target=local')).json[0]
    const bHome = path.join(s.tmp, 'home-b')
    fs.cpSync(s.linuxLocal, path.join(bHome, '.local', 'share', 'boathouse-backups', REPO_DIR), { recursive: true })
    deps.home = bHome
    const app = createApp(b.ctx, 'tok')
    const call2 = async (method: string, p: string, body?: object) => {
      const r = await app.request(`/api/apps/backup${p}`, { method, headers: auth, ...(body ? { body: JSON.stringify(body) } : {}) })
      return { status: r.status, json: (await r.json().catch(() => ({}))) as any }
    }
    const req = { target: 'local', snapshot: snap.id, repo: s.mid, dest: path.join(s.tmp, 'on-b') }
    assert.equal((await call2('POST', '/restore', req)).status, 400) // nothing cached there, no passphrase
    assert.equal((await call2('POST', '/restore', { ...req, passphrase: 'wrong wrong wrong' })).status, 400)
    const ok = await call2('POST', '/restore', { ...req, passphrase: 'a linux box passphrase' })
    assert.equal(ok.status, 200, JSON.stringify(ok.json))
    assert.equal(fs.readFileSync(path.join(req.dest, 'files', 'f0.txt'), 'utf8'), `file 0 ${MARKER}`)
    assert.equal(fs.existsSync(path.join(b.root, 'credentials')), false) // a foreign repo's key is not cached
  } finally { b.cleanup(); s.cleanup() }
})

test('Linux: a config copied from a Mac gets the passphrase mode and a Linux backup folder', async () => {
  const s = linuxSetup()
  try {
    s.ctx.store('backup_config').put({ id: 'main', repoId: 'abc123', enabled: false, mode: 'keychain', intervalHours: 24, keep: 14, targets: { local: { path: '/Users/nate/Library/Application Support/Boathouse Backups' } } })
    const v = (await s.call('GET', '')).json.config
    assert.equal(v.mode, 'passphrase')
    assert.equal(v.targets.local.path, path.join(s.home, '.local', 'share', 'boathouse-backups'))
  } finally { s.cleanup() }
})

test('sealedKeys: round trip, unknown account is undefined, and a replaced secrets.key rejects instead of reading as "no key"', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sealed-keys-'))
  try {
    const keys = sealedKeys(root)
    assert.equal(await keys.get('acct.passphrase'), undefined)
    const k = Buffer.alloc(32, 7)
    await keys.set('acct.passphrase', k)
    assert.deepEqual(await sealedKeys(root).get('acct.passphrase'), k)
    await assert.rejects(keys.set('../escape', k), /Invalid credential name/)
    fs.writeFileSync(path.join(root, 'secrets.key'), Buffer.alloc(32, 9))
    await assert.rejects(keys.get('acct.passphrase'), /Could not read the saved backup key/)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a missing `security` binary rejects with a plain message and never an unhandled stream error', async () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'no-security-'))
  const oldPath = process.env.PATH
  const crashed: Error[] = []
  const onErr = (e: Error) => crashed.push(e)
  process.on('uncaughtException', onErr)
  try {
    process.env.PATH = empty
    await assert.rejects(keychain.set('acct', Buffer.alloc(32, 1)), /no macOS "security" tool/)
    await assert.rejects(keychain.get('acct'), /no macOS "security" tool/)
    await new Promise((r) => setTimeout(r, 50)) // a stdin 'error' would arrive on a later tick
    assert.deepEqual(crashed, [])
  } finally { process.off('uncaughtException', onErr); process.env.PATH = oldPath; fs.rmSync(empty, { recursive: true, force: true }) }
})

const SECRET = 'KEPT-OUTSIDE-THE-FOLDER-7hQ2'
/** Two plugins with the hook pair, and what each was handed on restore. */
function keepers(ctx: ReturnType<typeof makeCtx>['ctx'], read: () => Record<string, string> | undefined = () => ({ token: SECRET })) {
  const got: Record<string, { root: string; values?: Record<string, string> }> = {}
  const mk = (id: string, own: Partial<PluginManifest>): PluginManifest => ({
    id, name: `Name of ${id}`, icon: 'key', version: '1.0.0', description: 'test', tools: [], hot: [], outbound: [], defaultEnabled: false, hidden: true,
    restoreSecrets: async (_c, root, values) => { got[id] = { root, ...(values && { values }) }; return values ? undefined : `${id} will not open` }, ...own,
  })
  ctx.plugins.register(mk('keeper', { backupSecrets: async () => read() }))
  ctx.plugins.register(mk('nosy', {})) // asks for values on restore but never kept any
  return got
}

test('what plugins keep outside the folder travels sealed, goes back only to its own plugin, and an older Tabs reads the snapshot as before', async () => {
  const s = setup()
  try {
    const got = keepers(s.ctx)
    await s.enable({ mode: 'passphrase', passphrase: 'a passphrase to keep', keep: 1 })
    await s.call('POST', '/run', {}); await sleep()
    const run = (await s.call('POST', '/run', {})).json.lastRuns.local // the second one pushed the first out, and its sealed object with it
    assert.equal(run.status, 'ok', JSON.stringify(run))
    assert.equal(run.message, undefined)
    const key = s.map.get(`${s.mid}.passphrase`)!
    const id = snapshots(s.local)[0]!
    const entries = readSnapshot(s.local, key, id)
    assert.equal(entries.filter((e) => e.path === SECRETS_ENTRY).length, 1)
    assert.equal(run.files, entries.length - 1, 'it is not one of the owner\'s files')
    assert.equal((await s.call('POST', '/verify', {})).json.ok, true)
    // The cloud copy goes by this list, so the object is in it at its real size.
    for (const n of await snapshotNeeds(s.ctx, s.mid, id)) assert.equal(fs.statSync(path.join(s.local, 'objects', n.object.slice(0, 2), `${n.object}.bin`)).size, n.bytes)

    const dest = path.join(s.tmp, 'back')
    const r = await s.call('POST', '/restore', { target: 'local', snapshot: id, dest })
    assert.deepEqual(got, { keeper: { root: dest, values: { token: SECRET } }, nosy: { root: dest } })
    assert.deepEqual(r.json.warnings, ['nosy will not open'])
    assert.ok(!JSON.stringify(r.json).includes(SECRET))
    assert.ok(!fs.existsSync(path.join(dest, SECRETS_ENTRY)))

    // What the version before this one does with it: every entry is a file. It gets bytes that even the backup's own key does not open.
    const older = path.join(s.tmp, 'older')
    for (const e of entries) {
      const f = path.join(older, e.path)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, unseal(key, fs.readFileSync(path.join(s.local, 'objects', e.object.slice(0, 2), `${e.object}.bin`))))
    }
    const left = fs.readFileSync(path.join(older, SECRETS_ENTRY))
    assert.ok(!left.includes(SECRET) && !left.includes('token') && !left.includes('keeper'))
    assert.throws(() => unseal(key, left))
    // Such a leftover in a data folder is not taken for one of its files.
    fs.copyFileSync(path.join(older, SECRETS_ENTRY), path.join(s.root, SECRETS_ENTRY))
    await sleep()
    assert.equal((await s.call('POST', '/run', {})).json.lastRuns.local.status, 'ok')
    assert.equal(readSnapshot(s.local, key, snapshots(s.local)[0]!).filter((e) => e.path === SECRETS_ENTRY).length, 1)
  } finally { s.cleanup() }
})

test('a plugin that cannot read its secret does not fail the backup: the run says so, without the secret, and the restore hands it nothing', async () => {
  const s = setup()
  try {
    const got = keepers(s.ctx, () => { throw new Error(`The key store is locked (password: ${SECRET}).`) })
    await s.enable()
    const run = (await s.call('POST', '/run', {})).json.lastRuns.local
    assert.equal(run.status, 'ok')
    assert.match(run.message, /^The key store is locked/)
    assert.ok(!run.message.includes(SECRET))
    const dest = path.join(s.tmp, 'back')
    const r = await s.call('POST', '/restore', { target: 'local', snapshot: snapshots(s.local)[0], dest })
    assert.equal(r.status, 200)
    assert.equal(got.keeper!.values, undefined)
    assert.deepEqual(r.json.warnings, ['keeper will not open', 'nosy will not open'])
  } finally { s.cleanup() }
})

test('a damaged sealed object is caught by verify, and costs the restore only the secrets', async () => {
  const s = setup()
  try {
    const got = keepers(s.ctx)
    await s.enable()
    await s.call('POST', '/run', {})
    const key = s.map.get(s.mid)!, id = snapshots(s.local)[0]!
    const e = readSnapshot(s.local, key, id).find((x) => x.path === SECRETS_ENTRY)!
    const f = path.join(s.local, 'objects', e.object.slice(0, 2), `${e.object}.bin`)
    const b = fs.readFileSync(f); b[b.length - 1]! ^= 1; fs.writeFileSync(f, b)
    const v = (await s.call('POST', '/verify', {})).json
    assert.deepEqual([v.ok, v.errors.map((x: { path: string }) => x.path)], [false, [SECRETS_ENTRY]])
    const dest = path.join(s.tmp, 'back')
    const r = await s.call('POST', '/restore', { target: 'local', snapshot: id, dest })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.equal(fs.readFileSync(path.join(dest, 'files', 'f0.txt'), 'utf8'), `file 0 ${MARKER}`)
    assert.equal(got.keeper!.values, undefined)
  } finally { s.cleanup() }
})

test('a throwing restore hook is a line for the owner, not a failed restore', async () => {
  const s = setup()
  try {
    keepers(s.ctx)
    s.ctx.plugins.register({ ...s.ctx.plugins.get('nosy')!, restoreSecrets: () => { throw new Error('disk trouble') } })
    await s.enable()
    await s.call('POST', '/run', {})
    const r = await s.call('POST', '/restore', { target: 'local', snapshot: snapshots(s.local)[0], dest: path.join(s.tmp, 'back') })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.warnings, ['Name of nosy: some of its data may not open in the restored folder (disk trouble)'])
  } finally { s.cleanup() }
})
