import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { addWorktree, checkPrefix, git, worktreeParent, worktrees } from './git.js'
import { fixture } from './gitfix.js'
import { defaultBranch } from './runner.js'

const repoRec = (path: string, over = {}) => ({ path, id: 'r1', label: 'My Repo', ...over })
const branchList = (f: ReturnType<typeof fixture>) => f.g(f.repo, 'branch', '--list').trim()

test('checkPrefix accepts ref-safe prefixes and refuses the rest', async () => {
  for (const ok of ['', 'boathouse/', 'bh-', 'team/ai/', 'v1.x/']) assert.equal(await checkPrefix(ok), undefined, ok)
  for (const bad of ['a b', '-x', 'a..b/', 'x/.hidden/', 'a//b/', '/x', 'x.lock/', 'a~b/', 'a:b/', 'a'.repeat(41)]) assert.ok(await checkPrefix(bad), bad)
})

test('defaultBranch puts the prefix in front of the slug', () => {
  assert.match(defaultBranch('Fix the login'), /^fix-the-login-[0-9a-f]{4}$/)
  assert.match(defaultBranch('Fix the login', 'boathouse/'), /^boathouse\/fix-the-login-[0-9a-f]{4}$/)
})

test('default location is <repo>/.claude/worktrees and a prefixed branch keeps its directory flat', async () => {
  const f = fixture()
  try {
    const rec = repoRec(f.repo)
    assert.equal(worktreeParent(rec, {}), path.join(f.repo, '.claude', 'worktrees'))
    const made = await addWorktree(f.repo, 'boathouse/fix-1', 'origin/main', { dir: worktreeParent(rec, {}) }, false)
    assert.equal(made.branch, 'boathouse/fix-1')
    assert.equal(made.path, path.join(f.repo, '.claude', 'worktrees', 'fix-1'))
    assert.match(branchList(f), /boathouse\/fix-1/)
    assert.ok((await worktrees(f.repo)).some((w) => w.branch === 'boathouse/fix-1'))
    await git(f.repo, ['worktree', 'remove', made.path]); await git(f.repo, ['branch', '-d', 'boathouse/fix-1'])
    assert.doesNotMatch(branchList(f), /boathouse/)
    // old call shape still works
    const old = await addWorktree(f.repo, 'plain', 'origin/main', '.claude', false)
    assert.equal(old.path, path.join(f.repo, '.claude', 'worktrees', 'plain'))
  } finally { f.cleanup() }
})

test('folder mode: one folder, a subfolder per repo; perRepo uses the repo dir; unusable settings fall back to the repo', async () => {
  const f = fixture()
  const out = fs.mkdtempSync(path.join(f.dir, 'out-'))
  try {
    const rec = repoRec(f.repo)
    assert.equal(worktreeParent(rec, { worktreeLocation: 'folder', worktreeFolder: out }), path.join(out, 'My-Repo-r1'))
    assert.equal(worktreeParent(repoRec(f.repo, { worktreeDir: out }), { worktreeLocation: 'perRepo' }), out)
    assert.equal(worktreeParent(rec, { worktreeLocation: 'perRepo' }), path.join(f.repo, '.claude', 'worktrees'))
    assert.equal(worktreeParent(rec, { worktreeLocation: 'folder', worktreeFolder: 'relative/dir' }), path.join(f.repo, '.claude', 'worktrees'))
    assert.equal(worktreeParent(repoRec(f.repo, { worktreeDir: out }), { worktreeLocation: 'repo' }), path.join(f.repo, '.claude', 'worktrees'))
    const a = await addWorktree(f.repo, 'a1', 'origin/main', { dir: worktreeParent(rec, { worktreeLocation: 'folder', worktreeFolder: out }) }, false)
    assert.equal(a.path, path.join(out, 'My-Repo-r1', 'a1'))
    assert.ok(fs.existsSync(path.join(a.path, 'README.md')))
    const b = await addWorktree(f.repo, 'b1', 'origin/main', { dir: out }, false)
    assert.equal(b.path, path.join(out, 'b1'))
  } finally { f.cleanup() }
})

test('addWorktree still refuses bad names', async () => {
  const f = fixture()
  try {
    for (const bad of ['../x', 'a/../b', '-x', 'a b', 'x/.y', '']) await assert.rejects(addWorktree(f.repo, bad, 'origin/main', {}, false), Error, bad)
  } finally { f.cleanup() }
})
