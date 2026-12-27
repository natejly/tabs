import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { backup, listFiles, prune, readSnapshot, snapshots } from './engine.js'

test('a vanished file is not one that was left out, and one unreadable snapshot does not block prune', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-skip-'))
  try {
    const key = crypto.randomBytes(32)
    const repo = path.join(d, 'repo'), root = path.join(d, 'root')
    fs.mkdirSync(root)
    fs.writeFileSync(path.join(root, 'a.txt'), 'a')
    fs.writeFileSync(path.join(d, 'db'), 'db')
    const r = await backup(repo, key, root, path.join(d, 'db'), ['a.txt', 'gone.txt'])
    assert.deepEqual(r.skipped, [])
    assert.equal(r.files, 2)
    fs.writeFileSync(path.join(repo, 'snapshots', '2000-01-01T00-00-00.000Z.bin'), 'junk') // older, unreadable
    assert.equal(snapshots(repo).length, 2)
    assert.doesNotThrow(() => prune(repo, key, 5))
    assert.equal(snapshots(repo).length, 1)
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})

test('a file over 2 GB, one that cannot be read and a folder that cannot be opened are named with the reason; the rest is backed up', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-left-'))
  const root = path.join(d, 'root'), locked = path.join(root, 'files', 'locked')
  try {
    fs.mkdirSync(locked, { recursive: true })
    fs.writeFileSync(path.join(locked, 'inside.txt'), 'x')
    fs.writeFileSync(path.join(root, 'files', 'a.txt'), 'a')
    fs.writeFileSync(path.join(root, 'files', 'secret.txt'), 's', { mode: 0 })
    fs.writeFileSync(path.join(root, 'files', 'movie.mp4'), '')
    fs.truncateSync(path.join(root, 'files', 'movie.mp4'), 2 ** 31) // sparse: 2 GB of nothing on disk
    fs.chmodSync(locked, 0)
    fs.writeFileSync(path.join(d, 'db'), 'db')
    const key = crypto.randomBytes(32), repo = path.join(d, 'repo')
    const r = await backup(repo, key, root, path.join(d, 'db'), listFiles(root, []))
    assert.deepEqual(r.skipped.sort((a, b) => a.path.localeCompare(b.path)), [{ path: 'files/locked/', why: 'read' }, { path: 'files/movie.mp4', why: 'large' }, { path: 'files/secret.txt', why: 'read' }])
    assert.deepEqual(readSnapshot(repo, key, r.snapshot).map((e) => e.path), ['server.db', 'files/a.txt'])
  } finally { fs.chmodSync(locked, 0o700); fs.rmSync(d, { recursive: true, force: true }) }
})

test('a backup folder that refuses a write fails the run instead of blaming the file', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-write-'))
  const write = fs.openSync
  try {
    const root = path.join(d, 'root'), repo = path.join(d, 'repo')
    fs.mkdirSync(root)
    fs.writeFileSync(path.join(root, 'a.txt'), 'a')
    fs.writeFileSync(path.join(d, 'db'), 'db')
    let n = 0
    fs.openSync = ((f: string, flags: string, mode?: number) => { // only the second object is refused
      if (flags === 'w' && n++ === 1) throw Object.assign(new Error('denied'), { code: 'EACCES', path: f })
      return write(f, flags, mode)
    }) as typeof write
    await assert.rejects(backup(repo, crypto.randomBytes(32), root, path.join(d, 'db'), ['a.txt']), /denied/)
    assert.deepEqual(snapshots(repo), [])
  } finally { fs.openSync = write; fs.rmSync(d, { recursive: true, force: true }) }
})

test('a folder that cannot be listed for any reason, such as a dead mount, is named and never fails the run; one deleted meanwhile is not', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-mount-'))
  const { readdirSync, statSync } = fs
  try {
    const root = path.join(d, 'root'), mount = path.join(root, 'files', 'mount')
    fs.mkdirSync(mount, { recursive: true })
    fs.writeFileSync(path.join(root, 'files', 'a.txt'), 'a')
    fs.writeFileSync(path.join(d, 'db'), 'db')
    const key = crypto.randomBytes(32)
    for (const code of ['EIO', 'ENOTCONN', 'ELOOP', 'ENOENT']) {
      const dead = (real: Function) => (f: string, ...a: unknown[]) => { // everything on it fails, as on a mount whose other end is gone
        if (path.resolve(f) === mount) throw Object.assign(new Error(`${code}: stubbed`), { code, path: f })
        return real(f, ...a)
      }
      Object.assign(fs, { readdirSync: dead(readdirSync), statSync: dead(statSync) })
      const repo = path.join(d, code)
      const r = await backup(repo, key, root, path.join(d, 'db'), listFiles(root, []))
      Object.assign(fs, { readdirSync, statSync })
      assert.deepEqual(r.skipped, code === 'ENOENT' ? [] : [{ path: 'files/mount/', why: 'read' }], code)
      assert.deepEqual(readSnapshot(repo, key, r.snapshot).map((e) => e.path), ['server.db', 'files/a.txt'], code)
    }
  } finally { Object.assign(fs, { readdirSync, statSync }); fs.rmSync(d, { recursive: true, force: true }) }
})
