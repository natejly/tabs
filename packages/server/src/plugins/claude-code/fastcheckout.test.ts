// The Linux path of the fast checkout: it clones only where the disk can, and otherwise leaves git's own checkout and no cache.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fastIo } from './fastcheckout.js'
import { addWorktree, git } from './git.js'
import { fixture } from './gitfix.js'

const skip = process.platform !== 'linux'

test('a disk that cannot clone takes the ordinary checkout and keeps no cache', { skip }, async () => {
  const f = fixture({ remote: false })
  const real = fastIo.reflinks
  fastIo.reflinks = () => false
  try {
    const cache = path.join(f.dir, 'cache', 'r')
    const w = await addWorktree(f.repo, 'one', 'HEAD', { dir: path.join(f.dir, 'wts'), fast: cache }, false)
    assert.ok(fs.existsSync(path.join(w.path, 'README.md')))
    assert.equal(fs.existsSync(cache), false)
  } finally { fastIo.reflinks = real; f.cleanup() }
})

test('where it can, the second worktree is cloned from the cache and ends clean', { skip }, async () => {
  const f = fixture({ remote: false })
  const real = { ...fastIo }
  const used: string[] = []
  // this disk may not clone: take the same steps with a copy that does not insist on it
  fastIo.reflinks = () => true
  fastIo.cpArgs = (p) => { used.push(...real.cpArgs(p)); return ['-a', '--reflink=auto'] }
  try {
    fs.writeFileSync(path.join(f.repo, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 })
    f.g(f.repo, 'add', '.'); f.g(f.repo, 'commit', '-q', '-m', 'exe')
    const cache = path.join(f.dir, 'cache', 'r'), dir = path.join(f.dir, 'wts')
    await addWorktree(f.repo, 'one', 'HEAD', { dir, fast: cache }, false)
    const two = await addWorktree(f.repo, 'two', 'HEAD', { dir, fast: cache }, false)
    assert.ok(used.includes('--reflink=always'))
    assert.equal((await git(two.path, ['status', '--porcelain'])).trim(), '')
    assert.ok(fs.statSync(path.join(two.path, 'run.sh')).mode & 0o100)
  } finally { Object.assign(fastIo, real); f.cleanup() }
})
