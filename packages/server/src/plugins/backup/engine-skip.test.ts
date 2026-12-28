import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { backup, listFiles, prune, snapshots } from './engine.js'

test('a vanished file is skipped, and one unreadable snapshot does not block prune', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-skip-'))
  try {
    const key = crypto.randomBytes(32)
    const repo = path.join(d, 'repo'), root = path.join(d, 'root')
    fs.mkdirSync(root)
    fs.writeFileSync(path.join(root, 'a.txt'), 'a')
    fs.writeFileSync(path.join(d, 'db'), 'db')
    const r = await backup(repo, key, root, path.join(d, 'db'), ['a.txt', 'gone.txt'])
    assert.deepEqual(r.skipped, ['gone.txt'])
    assert.equal(r.files, 2)
    fs.writeFileSync(path.join(repo, 'snapshots', '2000-01-01T00-00-00.000Z.bin'), 'junk') // older, unreadable
    assert.equal(snapshots(repo).length, 2)
    assert.doesNotThrow(() => prune(repo, key, 5))
    assert.equal(snapshots(repo).length, 1)
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})

test('the note of which port this server listens on stays out: a restored copy must not take the running server for its own', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-at-'))
  try {
    fs.mkdirSync(path.join(d, 'files'))
    for (const f of ['server-at.json', 'cli.json', 'files/server-at.json']) fs.writeFileSync(path.join(d, f), '{}')
    assert.deepEqual(listFiles(d, []).sort(), ['cli.json', path.join('files', 'server-at.json')])
  } finally { fs.rmSync(d, { recursive: true, force: true }) }
})
