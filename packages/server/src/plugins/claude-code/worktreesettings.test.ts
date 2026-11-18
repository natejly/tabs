import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { addWorktree, checkPrefix, git, worktreeParent, worktrees } from './git.js'
import { fixture } from './gitfix.js'
import os from 'node:os'
import { editsAllowed } from './perms.js'
import { safeDir } from './routes.sessions.js'
import { ownWorktree, shipAllowed } from './ship.js'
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
    assert.match(worktreeParent(rec, { worktreeLocation: 'folder', worktreeFolder: out }), new RegExp(`^${out}/My-Repo-[0-9a-f]{10}$`))
    assert.equal(worktreeParent(repoRec(f.repo, { worktreeDir: out }), { worktreeLocation: 'perRepo' }), out)
    assert.equal(worktreeParent(rec, { worktreeLocation: 'perRepo' }), path.join(f.repo, '.claude', 'worktrees'))
    assert.equal(worktreeParent(rec, { worktreeLocation: 'folder', worktreeFolder: 'relative/dir' }), path.join(f.repo, '.claude', 'worktrees'))
    assert.equal(worktreeParent(repoRec(f.repo, { worktreeDir: out }), { worktreeLocation: 'repo' }), path.join(f.repo, '.claude', 'worktrees'))
    const a = await addWorktree(f.repo, 'a1', 'origin/main', { dir: worktreeParent(rec, { worktreeLocation: 'folder', worktreeFolder: out }) }, false)
    assert.equal(a.path, path.join(worktreeParent(rec, { worktreeLocation: 'folder', worktreeFolder: out }), 'a1'))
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

test('ownWorktree trusts the recorded path, with the default layout as the fallback for old records', () => {
  const folder = { cwd: '/o/Repo-abc/fix-1', branch: 'bh/fix-1', madeWt: '/o/Repo-abc/fix-1' }
  assert.equal(ownWorktree(folder), true)
  assert.equal(ownWorktree({ ...folder, cwd: '/repo' }), false) // recorded elsewhere
  assert.equal(ownWorktree({ cwd: '/o/Repo-abc/fix-1', branch: 'bh/fix-1' }), false) // no record, not the default layout
  assert.equal(ownWorktree({ cwd: '/r/.claude/worktrees/x', branch: 'x' }), true) // old record: exact default layout
  assert.equal(ownWorktree({ cwd: '/r/.claude/worktrees/x', branch: 'x' }, '/r'), true)
  assert.equal(ownWorktree({ cwd: '/r/.claude/worktrees/x', branch: 'x', madeWt: '' }), false) // a record that says it made nothing
  assert.equal(ownWorktree({ cwd: '/tmp/x/worktrees/other', branch: 'other' }), false) // hand-made, loose path
  assert.equal(ownWorktree({ cwd: '/r/.claude/worktrees/manual', branch: 'manual', madeWt: '' }), false)
  assert.equal(ownWorktree({ cwd: '/r/.claude/worktrees/x', branch: 'x' }, '/elsewhere'), false)
  const ship = { mode: 'pr' as const, base: 'origin/main', authorised: true }
  assert.equal(shipAllowed({ ...folder, ship }, 'Bash', { command: 'git push -u origin bh/fix-1' }), true)
  assert.equal(editsAllowed({ ...folder, cwd: os.tmpdir(), madeWt: os.tmpdir() }, { id: 'r', label: 'r', path: '/r', base: 'b', permissionMode: 'edits' }, 'Edit', { file_path: 'a.ts' }), true)
})

test('a valid 40-character prefix never makes the directory name too long', async () => {
  const f = fixture()
  try {
    const long = 'a'.repeat(39) + '-'
    for (const prefix of [long, 'team/' + long.slice(0, 34) + '/']) {
      assert.equal(await checkPrefix(prefix), undefined)
      const b = defaultBranch('x'.repeat(200), prefix)
      assert.ok(b.split('/').pop()!.length <= 64, b)
      const made = await addWorktree(f.repo, b, 'origin/main', {}, false)
      assert.equal(made.branch, b)
    }
  } finally { f.cleanup() }
})

test('repo ids that share a prefix get different folders; refs/ is refused', async () => {
  const a = worktreeParent({ path: '/r', id: 'boathouse-web', label: 'web' }, { worktreeLocation: 'folder', worktreeFolder: '/o' })
  const b = worktreeParent({ path: '/r', id: 'boathouse-web-2', label: 'web' }, { worktreeLocation: 'folder', worktreeFolder: '/o' })
  assert.notEqual(a, b)
  assert.ok(await checkPrefix('refs/'))
  const f = fixture()
  try { await assert.rejects(addWorktree(f.repo, 'refs/heads/x', 'origin/main', {}, false), /refs\//) } finally { f.cleanup() }
})

test('safeDir refuses hostile folders', () => {
  const f = fixture()
  const link = path.join(f.dir, 'home-link')
  try {
    fs.symlinkSync(os.homedir(), link)
    fs.writeFileSync(path.join(f.dir, 'file'), 'x')
    assert.equal(safeDir(f.dir), undefined)
    for (const bad of ['/', os.homedir(), link, 'rel/dir', path.join(f.dir, 'file'), path.join(f.dir, 'missing'), path.join(f.repo, '.git'), path.join(f.repo, '.git', 'objects'), '/a\0b']) assert.ok(safeDir(bad), bad)
  } finally { f.cleanup() }
})
