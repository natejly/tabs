import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { git, GitRefused } from './git.js'
import { fixture } from './gitfix.js'

test('fast-forward pull, create branch and remote branch list go through the git allowlist', async () => {
  const f = fixture()
  try {
    const tip = f.advance('new.txt')
    await git(f.repo, ['fetch', 'origin', 'main'])
    await git(f.repo, ['merge', '--ff-only', 'origin/main'])
    assert.equal(f.g(f.repo, 'rev-parse', 'HEAD').trim(), tip)
    assert.ok(fs.existsSync(`${f.repo}/new.txt`))
    await git(f.repo, ['switch', '-c', 'feat/x'])
    assert.equal(f.g(f.repo, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'feat/x')
    assert.match(await git(f.repo, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/']), /origin\/main/)
    await assert.rejects(git(f.repo, ['merge', 'origin/main']), GitRefused) // only a fast-forward is allowed
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }) }
})
