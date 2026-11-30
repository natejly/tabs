import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { classify, parseWorktrees } from './wt-prune.mjs'

test('parseWorktrees: primary, branch, detached, locked, prunable', () => {
  const text = [
    'worktree /r\nHEAD aaa\nbranch refs/heads/main\n',
    'worktree /r/a\nHEAD bbb\nbranch refs/heads/feat/a\n',
    'worktree /r/d\nHEAD ccc\ndetached\n',
    'worktree /r/l\nHEAD ddd\nbranch refs/heads/l\nlocked reason here\n',
    'worktree /r/p\nHEAD eee\nbranch refs/heads/p\nprunable gitdir file points to non-existent location\n',
  ].join('\n')
  assert.deepEqual(parseWorktrees(text), [
    { path: '/r', branch: 'main', locked: false, prunable: false },
    { path: '/r/a', branch: 'feat/a', locked: false, prunable: false },
    { path: '/r/d', branch: null, locked: false, prunable: false },
    { path: '/r/l', branch: 'l', locked: true, prunable: false, lockReason: 'reason here' },
    { path: '/r/p', branch: 'p', locked: false, prunable: true },
  ])
})

test('classify returns the first matching reason, in order', () => {
  const wt = { path: '/r/a', branch: 'a', locked: false, prunable: false }
  const ok = { current: false, missing: false, merged: true, ownCommits: true, dirty: false, cwds: ['/elsewhere'], idleMs: 3 * 86400_000 }
  const t = (w, f) => classify({ ...wt, ...w }, { ...ok, ...f })
  assert.equal(t({}, {}), 'removable')
  assert.equal(t({ primary: true, locked: true }, { current: true }), 'primary')
  assert.equal(t({ locked: true }, { current: true }), 'current')
  assert.equal(t({ locked: true, prunable: true }, {}), 'missing')
  assert.equal(t({ locked: true, branch: null }, {}), 'locked')
  assert.equal(t({ branch: null }, { merged: false }), 'detached')
  assert.equal(t({ branch: 'build' }, { merged: false }), 'protected-branch')
  assert.equal(t({}, { merged: false, dirty: true }), 'not-merged')
  assert.equal(t({}, { ownCommits: false, dirty: true }), 'no-commits') // a fresh session branch is an ancestor of the base, so "merged" alone proves nothing
  assert.equal(t({}, { dirty: true, cwds: ['/r/a'] }), 'dirty')
  assert.equal(t({}, { cwds: ['/r/a/sub'], idleMs: 0 }), 'in-use')
  assert.equal(t({}, { cwds: ['/r/a-other'] }), 'removable') // prefix needs the slash
  assert.equal(t({}, { cwds: null, idleMs: 0 }), 'lsof-unavailable')
  assert.equal(t({}, { idleMs: 1000 }), 'recent')
})

test('end to end against a real repo: only the merged, clean, idle worktree goes', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wt-prune-')))
  const repo = join(root, 'repo')
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
  const script = resolve(import.meta.dirname, 'wt-prune.mjs')
  const prune = (...a) => spawnSync('node', [script, ...a], { cwd: repo, encoding: 'utf8' })
  const old = (name) => { // backdate the worktree's index to 3 days ago
    const idx = resolve(root, name, git(join(root, name), 'rev-parse', '--git-path', 'index').trim())
    const t = Date.now() / 1000 - 3 * 86400
    utimesSync(idx, t, t)
  }
  try {
    git(root, 'init', '-q', '-b', 'main', repo)
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'base')
    git(repo, 'update-ref', 'refs/remotes/origin/build', 'HEAD')
    const merged = ['merged-clean', 'merged-dirty', 'merged-fresh', 'merged-locked']
    for (const n of [...merged, 'zero-commit']) git(repo, 'worktree', 'add', '-q', '-b', n, join(root, n))
    for (const n of merged) { git(join(root, n), 'commit', '-q', '--allow-empty', '-m', `own ${n}`); git(repo, 'merge', '-q', '--no-ff', '-m', `merge ${n}`, n) }
    git(repo, 'update-ref', 'refs/remotes/origin/build', 'HEAD') // zero-commit stays an ancestor of this too
    git(repo, 'worktree', 'add', '-q', '-b', 'unmerged', join(root, 'unmerged'))
    git(join(root, 'unmerged'), 'commit', '-q', '--allow-empty', '-m', 'own')
    git(repo, 'worktree', 'add', '-q', '--detach', join(root, 'detached'))
    git(repo, 'branch', 'origin/build', 'unmerged') // stray local branch: short names would be ambiguous
    git(repo, 'worktree', 'lock', join(root, 'merged-locked'))
    writeFileSync(join(root, 'merged-dirty', 'untracked.txt'), 'x')
    for (const n of [...merged.filter((m) => m !== 'merged-fresh'), 'zero-commit', 'unmerged', 'detached']) old(n) // merged-fresh stays recent
    const listed = () => git(repo, 'worktree', 'list', '--porcelain')

    let r = prune('--delet')
    assert.equal(r.status, 2)
    assert.equal(existsSync(join(root, 'merged-clean')), true)

    r = prune()
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /removable=1 /)
    assert.match(r.stdout, /merged-clean/)
    assert.match(r.stdout, /dry run: nothing deleted/)
    assert.match(r.stdout, /skip \S*zero-commit  zero-commit  branch has never had a commit/) // each kept worktree says why
    assert.match(r.stdout, /skip \S*merged-locked  merged-locked  locked/)
    assert.equal(existsSync(join(root, 'merged-clean')), true)

    r = prune('--delete')
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /removed=1 failed=0/)
    assert.equal(existsSync(join(root, 'merged-clean')), false)
    for (const n of ['merged-dirty', 'merged-fresh', 'merged-locked', 'zero-commit', 'unmerged', 'detached']) assert.ok(listed().includes(join(root, n)), n)
    assert.ok(git(repo, 'branch', '--list', 'merged-clean').includes('merged-clean'), 'branch ref kept')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
