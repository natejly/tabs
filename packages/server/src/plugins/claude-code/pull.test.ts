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

test('pull request references and origin addresses parse the same way', async () => {
  const { parsePrRef, originRepo } = await import('./prref.js')
  assert.deepEqual(parsePrRef('#42'), { n: 42 })
  assert.deepEqual(parsePrRef('https://github.com/o/r/pull/7/files'), { n: 7, kind: 'pull', repo: 'github.com/o/r' })
  assert.deepEqual(parsePrRef('https://gitlab.com/g/sub/r/-/merge_requests/9'), { n: 9, kind: 'mr', repo: 'gitlab.com/g/sub/r' })
  assert.equal(parsePrRef('javascript:alert(1)'), undefined)
  assert.equal(parsePrRef('--upload-pack=x'), undefined)
  for (const u of ['https://github.com/o/r.git', 'git@github.com:o/r.git', 'ssh://git@github.com:22/o/r']) assert.equal(originRepo(u), 'github.com/o/r')
})

test('a forge pull ref is fetched and checked out as a branch through the allowlist', async () => {
  const f = fixture()
  try {
    const tip = f.advance('pr.txt')
    f.g(f.bare, 'update-ref', 'refs/pull/5/head', tip)
    await git(f.repo, ['fetch', 'origin', 'pull/5/head'])
    await git(f.repo, ['switch', '-c', 'pr-5', 'FETCH_HEAD'])
    assert.equal(f.g(f.repo, 'rev-parse', 'HEAD').trim(), tip)
    assert.match(await git(f.repo, ['rev-list', '--left-right', '--count', 'origin/main...HEAD', '--']), /^0\s+1/) // behind 0, ahead 1 (origin/main was not fetched, so the tip counts as new)
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }) }
})
